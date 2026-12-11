import "server-only";
import argon2 from "argon2";
import { z } from "zod";
import { OtpPurpose, Prisma, StudentAuthProvider, type Student } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { nextStudentId } from "@/lib/student-id";
import { verifyOtp, OtpError } from "@/lib/otp";
import { getAuthProviderConfig } from "@/lib/auth-provider-config";
import { assertPlatformOpen } from "@/lib/platform-controls";
import { assertOtpVerifyAllowed, assertStudentPasswordLoginAllowed, AuthRateLimitError } from "@/lib/auth-rate-limit";
import { isStudentAuthEligible, resolveGoogleStudent } from "@/lib/student-lifecycle";
import { ensureDefaultExamEnrollmentSafely } from "@/lib/default-enrollment";
import { queueFirstLoginEmail, queueWelcomeEmail } from "@/lib/email/events";
import { findOtpSignInStudent, findStudentsByMobile } from "@/lib/mobile-verification";
import { normalizeStudentName } from "@/lib/student-name";
import { INDIAN_MOBILE_ERROR, parseIndianMobile, storedMobileVariants, type IndianMobile } from "@/lib/indian-mobile";
import type { SignInMethod } from "@/lib/student-devices";

/**
 * SHARED STUDENT SIGN-IN — the one password, OTP and Google sign-in sequence used by the
 * website (lib/auth-student.ts, Auth.js providers) and the mobile API
 * (lib/mobile/auth.ts). Adapters keep only what is platform-specific: input
 * parsing, extra rate limits, how a device is admitted (`admit`: web cookie
 * device vs app install + refresh token) and how errors become a response
 * (web message / redirect, mobile MobileApiError).
 *
 * Errors: StudentSignInError (code + the website's message), OtpError,
 * PlatformPausedError, AuthRateLimitError, DeviceLimitError,
 * GoogleLinkUnverifiedError.
 */

export type StudentSignInErrorCode =
  | "OTP_DISABLED"
  | "REGISTER_DISABLED"
  | "ACCOUNT_EXISTS"
  | "NO_ACCOUNT"
  | "MOBILE_UNVERIFIED"
  | "NAME_INVALID"
  | "ACCOUNT_BLOCKED"
  | "NO_EMAIL"
  | "PASSWORD_DISABLED"
  | "INVALID_INPUT";

const MESSAGES: Record<StudentSignInErrorCode, string> = {
  OTP_DISABLED: "Mobile OTP login is currently disabled.",
  REGISTER_DISABLED: "New account creation is currently disabled.",
  ACCOUNT_EXISTS: "An account with this mobile number already exists. Please sign in instead.",
  NO_ACCOUNT: "No account is linked to this mobile number. Please create a new account.",
  MOBILE_UNVERIFIED:
    "This mobile number isn't verified on your account yet. Please sign in with your password or Google, then verify your number.",
  NAME_INVALID: "Enter your full name (2–80 characters).",
  ACCOUNT_BLOCKED: "This account is not active. Please contact support.",
  NO_EMAIL: "Your Google account did not share an email address.",
  PASSWORD_DISABLED: "Password login is currently disabled.",
  INVALID_INPUT: "Please check the form and try again.",
};

export class StudentSignInError extends Error {
  constructor(readonly code: StudentSignInErrorCode, message?: string) {
    super(message ?? MESSAGES[code]);
    this.name = "StudentSignInError";
  }
}

/** Admits the device and opens the platform's session (web: cookie device; app: install + refresh token). */
export type AdmitFn<T> = (studentDbId: string, method: SignInMethod, identifier: string) => Promise<T>;

export interface SignInResult<T> {
  student: Student;
  created: boolean;
  admitted: T;
}

const activityMeta = (method: "otp" | "google" | "password", client?: "mobile") => (client ? { method, client } : { method });

/** Existing student: last login, LOGIN activity, success attempt, first-login email (both OTP and Google). */
async function recordReturningSignIn(student: Student, ip: string, attempt: { identifier: string; method: string }, activity: object) {
  await prisma.student.update({ where: { id: student.id }, data: { lastLoginAt: new Date() } });
  await prisma.studentActivity.create({ data: { studentId: student.id, activity: "LOGIN", metadata: activity } });
  await prisma.studentLoginAttempt.create({
    data: { identifier: attempt.identifier, ipAddress: ip, success: true, method: attempt.method, studentId: student.id },
  });
  await queueFirstLoginEmail(student.id);
}

// ─── Password ───────────────────────────────────────────────────────────────

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_IN_WINDOW = 8;

export interface PasswordSignInInput<T> {
  /** User ID (MTS-000123), email or mobile (any Indian spelling). */
  identifier: string;
  password: string;
  ip: string;
  client?: "mobile";
  admit: AdmitFn<T>;
  /** Extra platform checks after the website's limits, before the password is checked (the app's per-install limit). */
  beforeVerify?: () => Promise<void>;
}

/**
 * The website "password" sign-in. Returns null for a wrong identifier or
 * password (one answer for both: no account enumeration); throws for the
 * toggle (PASSWORD_DISABLED), Platform Controls, rate limits and device limit.
 */
export async function signInWithPassword<T>(input: PasswordSignInInput<T>): Promise<SignInResult<T> | null> {
  const identifier = input.identifier.trim().toLowerCase();
  const { password, ip } = input;
  if (!identifier || !password) return null;
  const config = await getAuthProviderConfig();
  if (!config.passwordEnabled) throw new StudentSignInError("PASSWORD_DISABLED");
  // Platform Controls → Student Login (also Lockdown / Maintenance). Refuses NEW sessions only.
  await assertPlatformOpen("login");

  const recentAttempts = await prisma.studentLoginAttempt.count({
    where: { identifier, ipAddress: ip, createdAt: { gte: new Date(Date.now() - LOGIN_WINDOW_MS) } },
  });
  if (recentAttempts >= MAX_ATTEMPTS_IN_WINDOW) throw new AuthRateLimitError("Too many login attempts. Please try again later.");
  await assertStudentPasswordLoginAllowed(identifier, ip);
  await input.beforeVerify?.();

  // User IDs are stored upper-case (MTS-000123). A verified mobile is stored as
  // +91XXXXXXXXXX: match the other spellings a student may type too.
  const asMobile = parseIndianMobile(identifier);
  const student = await prisma.student.findFirst({
    where: {
      OR: [
        { email: identifier },
        { mobile: identifier },
        ...(asMobile ? [{ mobile: { in: storedMobileVariants(asMobile) } }] : []),
        { studentId: identifier.toUpperCase() },
      ],
    },
  });

  let success = false;
  if (student?.passwordHash && isStudentAuthEligible(student.status)) {
    success = await argon2.verify(student.passwordHash, password).catch(() => false);
  }

  // Device limit, before any session exists. A blocked device records its own
  // DEVICE_LIMIT attempt and throws the student-facing message.
  const admitted = student && success ? await input.admit(student.id, "PASSWORD", identifier) : null;

  await prisma.studentLoginAttempt.create({
    data: { identifier, ipAddress: ip, success, method: "PASSWORD", studentId: student?.id },
  });

  if (!student || !success || admitted === null) return null;

  await prisma.student.update({ where: { id: student.id }, data: { lastLoginAt: new Date() } });
  await prisma.studentActivity.create({ data: { studentId: student.id, activity: "LOGIN", metadata: activityMeta("password", input.client) } });
  await queueFirstLoginEmail(student.id);
  return { student, created: false, admitted };
}

// ─── One-form registration: verified mobile + email + password ──────────────

/** The website registerSchema (app/login/actions.ts) rules and messages; the mobile is Indian-only (OTP-verified). */
const registerFormSchema = z
  .object({
    name: z
      .string()
      .max(200)
      .refine((v) => normalizeStudentName(v) !== null, "Enter your full name (2–80 characters).")
      .transform((v) => normalizeStudentName(v)!),
    email: z.string().trim().toLowerCase().email("Enter a valid email address."),
    mobile: z.string().transform((v, ctx) => {
      const parsed = parseIndianMobile(v);
      if (!parsed) {
        ctx.addIssue({ code: "custom", message: INDIAN_MOBILE_ERROR });
        return z.NEVER;
      }
      return parsed;
    }),
    password: z.string().min(8, "Password must be at least 8 characters."),
    confirmPassword: z.string(),
    acceptTerms: z.boolean(),
  })
  .refine((d) => d.password === d.confirmPassword, { message: "Passwords do not match.", path: ["confirmPassword"] })
  .refine((d) => d.acceptTerms === true, { message: "You must accept the Terms & Conditions.", path: ["acceptTerms"] });

export interface RegisterWithOtpInput<T> {
  name: string;
  mobile: string;
  email: string;
  password: string;
  confirmPassword: string;
  acceptTerms: boolean;
  /** The REGISTER code sent to `mobile` (lib/otp.ts requestOtp, purpose REGISTER). */
  code: string;
  ip: string;
  client?: "mobile";
  admit: AdmitFn<T>;
  beforeVerify?: () => Promise<void>;
  onVerifyFailed?: () => Promise<void>;
}

const ACCOUNT_EXISTS_EMAIL_OR_MOBILE = "An account with this email or mobile number already exists. Please sign in instead.";

/**
 * Create Account in one form: proves the mobile with its REGISTER OTP (the
 * register-mode checks of signInWithOtp), then creates ONE student with the
 * verified mobile, email and password, with the website registration's
 * side-effects (profile, REGISTERED, default exam, welcome email).
 */
export async function registerWithOtpAndPassword<T>(input: RegisterWithOtpInput<T>): Promise<SignInResult<T>> {
  const { ip } = input;
  const config = await getAuthProviderConfig();
  if (!config.registerEnabled) throw new StudentSignInError("REGISTER_DISABLED");
  if (!config.passwordEnabled) throw new StudentSignInError("PASSWORD_DISABLED");
  await assertPlatformOpen("registrations");
  await assertOtpVerifyAllowed(ip);
  await input.beforeVerify?.();

  const parsed = registerFormSchema.safeParse(input);
  if (!parsed.success) throw new StudentSignInError("INVALID_INPUT", parsed.error.issues[0]?.message);
  const { name, email, password } = parsed.data;
  const mobile = parsed.data.mobile.e164;

  const failedAttempt = (studentId?: string) =>
    prisma.studentLoginAttempt.create({ data: { identifier: mobile, ipAddress: ip, success: false, method: "CREATE_ACCOUNT", studentId } });
  // Email OR any spelling of the number on any account. Answered only after the
  // OTP is proven (as signInWithOtp does), so it can't be used to look up accounts.
  const refuseIfTaken = async () => {
    const taken = await prisma.student.findFirst({
      where: { OR: [{ email }, { mobile: { in: storedMobileVariants(parsed.data.mobile) } }] },
      select: { id: true },
    });
    if (!taken) return;
    await failedAttempt(taken.id);
    await input.onVerifyFailed?.();
    throw new StudentSignInError("ACCOUNT_EXISTS", ACCOUNT_EXISTS_EMAIL_OR_MOBILE);
  };
  try {
    await verifyOtp(mobile, OtpPurpose.REGISTER, input.code);
  } catch (error) {
    await failedAttempt();
    await input.onVerifyFailed?.();
    throw error instanceof OtpError ? error : new OtpError("Verification failed. Please try again.");
  }
  await refuseIfTaken();

  const passwordHash = await argon2.hash(password);
  let student: Student;
  try {
    student = await prisma.student.create({
      data: {
        studentId: await nextStudentId(),
        name,
        email,
        mobile,
        mobileVerifiedAt: new Date(),
        passwordHash,
        authProvider: StudentAuthProvider.CREDENTIALS,
      },
    });
  } catch (error) {
    // Unique(email | mobile): a parallel sign-up won the race.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new StudentSignInError("ACCOUNT_EXISTS", ACCOUNT_EXISTS_EMAIL_OR_MOBILE);
    }
    throw error;
  }
  await prisma.studentProfile.create({ data: { studentId: student.id } });
  await prisma.studentActivity.create({ data: { studentId: student.id, activity: "REGISTERED", metadata: activityMeta("password", input.client) } });
  await ensureDefaultExamEnrollmentSafely(student.id);
  const admitted = await input.admit(student.id, "CREATE_ACCOUNT", mobile);
  await prisma.studentLoginAttempt.create({
    data: { identifier: mobile, ipAddress: ip, success: true, method: "CREATE_ACCOUNT", studentId: student.id },
  });
  await queueWelcomeEmail(student.id);
  await queueFirstLoginEmail(student.id);
  return { student, created: true, admitted };
}

// ─── Mobile OTP ─────────────────────────────────────────────────────────────

export interface OtpSignInInput<T> {
  mobile: IndianMobile;
  code: string;
  ip: string;
  /**
   * register: Create Account (REGISTER OTP, name required, sign-up must be open).
   * login: sign-in (LOGIN OTP, existing account only; never creates one).
   * Website and app both use these two modes.
   */
  mode: "login" | "register";
  name?: string;
  email?: string;
  client?: "mobile";
  admit: AdmitFn<T>;
  /** Extra platform checks after the toggles/Platform Controls, before the code is checked (the app's per-install limits). */
  beforeVerify?: () => Promise<void>;
  /** Extra bookkeeping after a wrong/expired code (the app's per-install/per-number counters). */
  onVerifyFailed?: () => Promise<void>;
}

export async function signInWithOtp<T>(input: OtpSignInInput<T>): Promise<SignInResult<T>> {
  const { mode, ip } = input;
  const mobile = input.mobile.e164;
  const config = await getAuthProviderConfig();
  // Toggles + Platform Controls, all before the OTP is consumed. The Phone OTP
  // toggle does not apply to Create Account (registerEnabled alone governs it).
  if (mode === "register") {
    if (!config.registerEnabled) throw new StudentSignInError("REGISTER_DISABLED");
  } else if (!config.otpEnabled) {
    throw new StudentSignInError("OTP_DISABLED");
  }
  await assertPlatformOpen(mode === "register" ? "registrations" : "login");
  await assertOtpVerifyAllowed(ip);
  await input.beforeVerify?.();
  // Sign-up: the name is checked before the code is consumed too (input, not account state: nothing is revealed).
  const name = normalizeStudentName(input.name ?? "");
  if (mode === "register" && !name) throw new StudentSignInError("NAME_INVALID");

  const attemptMethod = mode === "register" ? "CREATE_ACCOUNT" : "PHONE_OTP";
  const failedAttempt = (studentId?: string) =>
    prisma.studentLoginAttempt.create({ data: { identifier: mobile, ipAddress: ip, success: false, method: attemptMethod, studentId } });

  try {
    await verifyOtp(mobile, mode === "register" ? OtpPurpose.REGISTER : OtpPurpose.LOGIN, input.code);
  } catch (error) {
    await failedAttempt();
    await input.onVerifyFailed?.();
    throw error instanceof OtpError ? error : new OtpError("Verification failed. Please try again.");
  }

  // Everything below runs only after the OTP succeeded, so only the number's owner sees these answers.
  if (mode === "login") {
    // OTP sign-in reaches only an account that PROVED this number (verified, or
    // created by OTP sign-up). A number merely typed into a password/Google
    // account is never trusted: that student signs in the usual way and verifies.
    const { match, candidates } = await findOtpSignInStudent(input.mobile);
    if (match) {
      if (!match.mobileVerifiedAt) {
        // OTP sign-up account proving its number again: record it as verified (E.164).
        await prisma.student.updateMany({ where: { id: match.id, mobileVerifiedAt: null }, data: { mobile, mobileVerifiedAt: new Date() } });
      }
      const student = await prisma.student.findUniqueOrThrow({ where: { id: match.id } });
      const admitted = await input.admit(student.id, "OTP", mobile);
      await recordReturningSignIn(student, ip, { identifier: mobile, method: attemptMethod }, activityMeta("otp", input.client));
      return { student, created: false, admitted };
    }
    await failedAttempt(candidates[0]?.id);
    throw new StudentSignInError(candidates.length === 0 ? "NO_ACCOUNT" : "MOBILE_UNVERIFIED");
  }

  // Sign-up. The account is created already verified, decided only by the
  // verifyOtp() above. Any spelling of the number on ANY account counts as taken.
  const existing = await findStudentsByMobile(input.mobile);
  if (existing.length > 0) {
    await failedAttempt(existing[0].id);
    throw new StudentSignInError("ACCOUNT_EXISTS");
  }

  let student: Student;
  try {
    student = await prisma.student.create({
      data: {
        studentId: await nextStudentId(),
        name: name!, // register mode only, checked above
        mobile,
        mobileVerifiedAt: new Date(),
        email: input.email?.trim().toLowerCase() || undefined,
        authProvider: StudentAuthProvider.OTP,
      },
    });
  } catch (error) {
    // Unique(mobile): a parallel sign-up with the same number won the race.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new StudentSignInError("ACCOUNT_EXISTS");
    throw error;
  }
  await prisma.studentProfile.create({ data: { studentId: student.id } });
  await prisma.studentActivity.create({ data: { studentId: student.id, activity: "REGISTERED", metadata: activityMeta("otp", input.client) } });
  await ensureDefaultExamEnrollmentSafely(student.id);
  const admitted = await input.admit(student.id, "CREATE_ACCOUNT", mobile);
  await prisma.studentLoginAttempt.create({
    data: { identifier: mobile, ipAddress: ip, success: true, method: "CREATE_ACCOUNT", studentId: student.id },
  });
  await queueWelcomeEmail(student.id);
  await queueFirstLoginEmail(student.id);
  return { student, created: true, admitted };
}

// ─── Google ─────────────────────────────────────────────────────────────────

export interface GoogleSignInInput<T> {
  /** From a verified Google identity: Auth.js OAuth profile (web) or a checked ID token (app). */
  identity: { providerAccountId: string; email?: string; emailVerified: boolean; name: string | null; picture: string | null };
  ip: string;
  client?: "mobile";
  admit: AdmitFn<T>;
}

/**
 * Linking (resolveGoogleStudent: verified-email rules, no duplicates, sign-up
 * gate), eligibility, device admission and the sign-in records. Provider
 * toggles and the login Platform Control stay in the adapters, which answer
 * them differently (web redirect vs app error).
 */
export async function signInWithGoogle<T>(input: GoogleSignInInput<T>): Promise<SignInResult<T>> {
  const email = input.identity.email?.toLowerCase();
  const identifier = email ?? "unknown";
  const resolved = await resolveGoogleStudent({ ...input.identity, email });
  if (!resolved) throw new StudentSignInError("NO_EMAIL");
  const { student, created } = resolved;
  if (!isStudentAuthEligible(student.status)) {
    await prisma.studentLoginAttempt.create({ data: { identifier, ipAddress: input.ip, success: false, method: "GOOGLE", studentId: student.id } });
    throw new StudentSignInError("ACCOUNT_BLOCKED");
  }
  const admitted = await input.admit(student.id, "GOOGLE", identifier);
  if (created) {
    await prisma.studentLoginAttempt.create({ data: { identifier, ipAddress: input.ip, success: true, method: "GOOGLE", studentId: student.id } });
    await queueWelcomeEmail(student.id);
    await queueFirstLoginEmail(student.id);
  } else {
    await recordReturningSignIn(student, input.ip, { identifier, method: "GOOGLE" }, activityMeta("google", input.client));
  }
  return { student, created, admitted };
}
