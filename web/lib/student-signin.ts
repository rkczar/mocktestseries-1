import "server-only";
import { OtpPurpose, Prisma, StudentAuthProvider, type Student } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { nextStudentId } from "@/lib/student-id";
import { verifyOtp, OtpError } from "@/lib/otp";
import { getAuthProviderConfig } from "@/lib/auth-provider-config";
import { assertPlatformOpen } from "@/lib/platform-controls";
import { assertOtpVerifyAllowed } from "@/lib/auth-rate-limit";
import { isStudentAuthEligible, resolveGoogleStudent } from "@/lib/student-lifecycle";
import { ensureDefaultExamEnrollmentSafely } from "@/lib/default-enrollment";
import { queueFirstLoginEmail, queueWelcomeEmail } from "@/lib/email/events";
import { findOtpSignInStudent, findStudentsByMobile } from "@/lib/mobile-verification";
import type { IndianMobile } from "@/lib/indian-mobile";
import type { SignInMethod } from "@/lib/student-devices";

/**
 * SHARED STUDENT SIGN-IN — the one OTP and Google sign-in sequence used by the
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
  | "NO_EMAIL";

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
};

export class StudentSignInError extends Error {
  constructor(readonly code: StudentSignInErrorCode) {
    super(MESSAGES[code]);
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

const activityMeta = (method: "otp" | "google", client?: "mobile") => (client ? { method, client } : { method });

/** Existing student: last login, LOGIN activity, success attempt, first-login email (both OTP and Google). */
async function recordReturningSignIn(student: Student, ip: string, attempt: { identifier: string; method: string }, activity: object) {
  await prisma.student.update({ where: { id: student.id }, data: { lastLoginAt: new Date() } });
  await prisma.studentActivity.create({ data: { studentId: student.id, activity: "LOGIN", metadata: activity } });
  await prisma.studentLoginAttempt.create({
    data: { identifier: attempt.identifier, ipAddress: ip, success: true, method: attempt.method, studentId: student.id },
  });
  await queueFirstLoginEmail(student.id);
}

// ─── Mobile OTP ─────────────────────────────────────────────────────────────

export interface OtpSignInInput<T> {
  mobile: IndianMobile;
  code: string;
  ip: string;
  /**
   * register: website Create Account (REGISTER OTP, name required).
   * login: website sign-in (LOGIN OTP, existing account only).
   * auto: app — LOGIN OTP, then sign in or create the account (name optional → "Student").
   */
  mode: "login" | "register" | "auto";
  name?: string;
  email?: string;
  client?: "mobile";
  admit: AdmitFn<T>;
  /** Extra bookkeeping after a wrong/expired code (the app's per-install/per-number counters). */
  onVerifyFailed?: () => Promise<void>;
}

export interface OtpSignInResult<T> extends SignInResult<T> {
  /** auto mode only: a new account created without a usable name (named "Student"). */
  needsProfile: boolean;
}

export async function signInWithOtp<T>(input: OtpSignInInput<T>): Promise<OtpSignInResult<T>> {
  const { mode, ip } = input;
  const mobile = input.mobile.e164;
  const config = await getAuthProviderConfig();
  // Toggles + Platform Controls, all before the OTP is consumed. The Phone OTP
  // toggle does not apply to Create Account (registerEnabled alone governs it).
  if (mode === "register") {
    if (!config.registerEnabled) throw new StudentSignInError("REGISTER_DISABLED");
  } else if (!config.otpEnabled && (mode === "login" || !config.registerEnabled)) {
    throw new StudentSignInError("OTP_DISABLED");
  }
  await assertPlatformOpen(mode === "register" ? "registrations" : "login");
  await assertOtpVerifyAllowed(ip);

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
  if (mode !== "register") {
    // OTP sign-in reaches only an account that PROVED this number (verified, or
    // created by OTP sign-up). A number merely typed into a password/Google
    // account is never trusted: that student signs in the usual way and verifies.
    const { match, candidates } = await findOtpSignInStudent(input.mobile);
    if (match) {
      if (!config.otpEnabled) throw new StudentSignInError("OTP_DISABLED"); // auto mode with only registration on
      if (!match.mobileVerifiedAt) {
        // OTP sign-up account proving its number again: record it as verified (E.164).
        await prisma.student.updateMany({ where: { id: match.id, mobileVerifiedAt: null }, data: { mobile, mobileVerifiedAt: new Date() } });
      }
      const student = await prisma.student.findUniqueOrThrow({ where: { id: match.id } });
      const admitted = await input.admit(student.id, "OTP", mobile);
      await recordReturningSignIn(student, ip, { identifier: mobile, method: attemptMethod }, activityMeta("otp", input.client));
      return { student, created: false, admitted, needsProfile: false };
    }
    if (mode === "login" || candidates.length > 0) {
      await failedAttempt(candidates[0]?.id);
      throw new StudentSignInError(candidates.length === 0 ? "NO_ACCOUNT" : "MOBILE_UNVERIFIED");
    }
    // auto mode, no account holds the number: sign-up below.
    // Known P3 (AUTH-OTP-SIGNUP, docs/QA_TRACKER.md): these checks run after the code was consumed.
    if (!config.registerEnabled) throw new StudentSignInError("REGISTER_DISABLED");
    await assertPlatformOpen("registrations");
  }

  // Sign-up. The account is created already verified, decided only by the
  // verifyOtp() above. Any spelling of the number on ANY account counts as taken.
  const existing = await findStudentsByMobile(input.mobile);
  if (existing.length > 0) {
    // shortcut: the app's sign-up path records no failed attempt here (kept as before this refactor).
    if (mode === "register") await failedAttempt(existing[0].id);
    throw new StudentSignInError("ACCOUNT_EXISTS");
  }
  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  const named = name.length >= 2 && name.length <= 80;
  // Known P3 (AUTH-OTP-NAMELESS): the app creates "Student" + needsProfile instead of requiring a name.
  if (!named && mode === "register") throw new StudentSignInError("NAME_INVALID");

  let student: Student;
  try {
    student = await prisma.student.create({
      data: {
        studentId: await nextStudentId(),
        name: named ? name : "Student",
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
  return { student, created: true, admitted, needsProfile: !named };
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
