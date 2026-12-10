import "server-only";
import { OtpPurpose, Prisma, StudentAuthProvider } from "@prisma/client";
import type { AuthResponse, AuthTokens, DeviceInfo, StudentMe } from "@mts/api-contracts";
import { prisma } from "@/lib/prisma";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { hashDeviceId, hashToken, randomToken } from "@/lib/device-cookie";
import {
  admitStudentSignIn,
  revokeStudentSession,
  SESSION_TTL_MS,
  TOUCH_INTERVAL_MS,
  type RequestSignals,
  type SignInMethod,
} from "@/lib/student-devices";
import { getAuthProviderConfig } from "@/lib/auth-provider-config";
import { assertPlatformOpen } from "@/lib/platform-controls";
import { assertOtpVerifyAllowed } from "@/lib/auth-rate-limit";
import { requestOtp, verifyOtp, OtpError } from "@/lib/otp";
import { INDIAN_MOBILE_ERROR, parseIndianMobile } from "@/lib/indian-mobile";
import { findOtpSignInStudent, findStudentsByMobile, isMobileVerificationRequired } from "@/lib/mobile-verification";
import { GoogleLinkUnverifiedError, isStudentAuthEligible, resolveGoogleStudent } from "@/lib/student-lifecycle";
import { nextStudentId } from "@/lib/student-id";
import { ensureDefaultExamEnrollmentSafely } from "@/lib/default-enrollment";
import { queueFirstLoginEmail, queueWelcomeEmail } from "@/lib/email/events";
import { MobileApiError } from "@/lib/mobile/http";
import { signAccessToken, verifyAccessToken } from "@/lib/mobile/tokens";
import { assertMobileLimit, recordMobileEvent } from "@/lib/mobile/rate-limit";
import { verifyGoogleIdToken } from "@/lib/mobile/google";
import { allowedGoogleAudiences } from "@/lib/mobile/config";
import { installIdSchema } from "@/lib/mobile/schemas";

/**
 * MOBILE AUTH — one identity with the website.
 *
 * Sign-in goes through the same checks as web (provider toggles, Platform
 * Controls, OTP verification + limits, resolveGoogleStudent, eligibility) and
 * the same device admission (admitStudentSignIn: device limit, one live
 * session per device). The device is the app install: deviceHash =
 * hashDeviceId("mobile:<X-Install-Id>"). The StudentSession row it creates is
 * re-labelled method "MOBILE" and its tokenHash holds the SHA-256 of the
 * opaque refresh token, rotated on every refresh; a replayed old refresh token
 * revokes the session (except a single-use, latest-only same-install replay
 * within REFRESH_REUSE_GRACE_MS, see refreshTokens). Every authenticated request re-reads session, device
 * and student (authenticate below), so suspension, device revocation, "log out
 * all" and admin resets apply to the app on the very next request.
 */

export const MOBILE_SESSION_METHOD = "MOBILE";
const MOBILE_DEVICE_PREFIX = "mobile:";

export interface MobileStudent {
  id: string;
  studentId: string;
  deviceId: string;
  sessionId: string;
}

export function requestIp(request: Request): string {
  return clientIpFromHeaders(request.headers);
}

function signalsFor(request: Request, device: DeviceInfo): RequestSignals {
  return {
    userAgent: `MockTestSeriesApp/${device.appVersion} (${device.platform === "ios" ? "iOS" : "Android"} ${device.osVersion ?? ""}; ${device.model ?? ""})`,
    ip: requestIp(request),
  };
}

export const mobileDeviceHash = (installId: string) => hashDeviceId(`${MOBILE_DEVICE_PREFIX}${installId}`);

function toStudentMe(s: {
  id: string;
  studentId: string;
  name: string;
  email: string | null;
  mobile: string | null;
  emailVerifiedAt: Date | null;
  mobileVerifiedAt: Date | null;
  status: string;
  profile?: { photoUrl: string | null; targetExamId: string | null } | null;
}): StudentMe {
  return {
    id: s.id,
    studentId: s.studentId,
    name: s.name,
    email: s.email,
    mobile: s.mobile,
    emailVerified: !!s.emailVerifiedAt,
    mobileVerified: !!s.mobileVerifiedAt,
    avatarUrl: s.profile?.photoUrl ?? null,
    status: s.status as StudentMe["status"],
    activeExamId: s.profile?.targetExamId ?? null,
  };
}

export async function loadStudentMe(studentDbId: string): Promise<StudentMe> {
  const s = await prisma.student.findUniqueOrThrow({
    where: { id: studentDbId },
    include: { profile: { select: { photoUrl: true, targetExamId: true } } },
  });
  return toStudentMe(s);
}

async function mintTokens(session: { id: string; studentId: string; deviceId: string; expiresAt: Date }, refreshToken: string): Promise<AuthTokens> {
  const access = await signAccessToken({ sub: session.studentId, sid: session.id, did: session.deviceId });
  return {
    accessToken: access.token,
    accessTokenExpiresAt: access.expiresAt.toISOString(),
    refreshToken,
    refreshTokenExpiresAt: session.expiresAt.toISOString(),
  };
}

/** Device admission (same rules as web) + a MOBILE session for it. Throws DeviceLimitError. */
async function issueSession(
  request: Request,
  studentDbId: string,
  method: SignInMethod,
  device: DeviceInfo,
  identifier: string
): Promise<AuthTokens> {
  const admitted = await admitStudentSignIn(studentDbId, method, {
    deviceIdRaw: `${MOBILE_DEVICE_PREFIX}${device.installId}`,
    signals: signalsFor(request, device),
    identifier,
  });
  const now = Date.now();
  const refresh = randomToken(32);
  const tokenHash = await hashToken(refresh);
  const expiresAt = new Date(now + SESSION_TTL_MS);
  const [, session] = await prisma.$transaction([
    prisma.studentDevice.update({
      where: { id: admitted.deviceId },
      data: {
        displayName: (device.model?.trim() || (device.platform === "ios" ? "iPhone" : "Android phone")).slice(0, 80),
        deviceType: "MOBILE",
        browser: "MockTestSeries app",
        os: `${device.platform === "ios" ? "iOS" : "Android"}${device.osVersion ? ` ${device.osVersion}` : ""}`.slice(0, 40),
      },
    }),
    admitted.sessionRowId
      ? prisma.studentSession.update({
          where: { id: admitted.sessionRowId },
          data: { tokenHash, method: MOBILE_SESSION_METHOD, expiresAt },
        })
      : // Session tracking switched off for web: the app still needs a server-side session to refresh against.
        prisma.studentSession.create({
          data: { studentId: studentDbId, deviceId: admitted.deviceId, tokenHash, method: MOBILE_SESSION_METHOD, expiresAt },
        }),
  ]);
  return mintTokens(session, refresh);
}

async function authResponse(studentDbId: string, tokens: AuthTokens, isNewStudent: boolean, needsProfile: boolean): Promise<AuthResponse> {
  return { tokens, student: await loadStudentMe(studentDbId), isNewStudent, needsProfile };
}

// ─── Per-request authentication ─────────────────────────────────────────────

/**
 * The bearer token's session must still be live: not revoked/expired, device
 * active and bound to this X-Install-Id, student eligible, not cut off by
 * "log out all". Mirrors checkStudentToken (lib/student-devices.ts) for the
 * session-row case, plus the install binding and the mobile-verification gate
 * requireStudent() applies on web.
 */
export async function authenticate(request: Request, opts: { allowUnverified?: boolean } = {}): Promise<MobileStudent> {
  const header = request.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
  if (!bearer) throw new MobileApiError("UNAUTHENTICATED", "Please sign in.", 401);
  const claims = await verifyAccessToken(bearer);

  const session = await prisma.studentSession.findUnique({
    where: { id: claims.sid },
    select: {
      id: true,
      studentId: true,
      deviceId: true,
      method: true,
      createdAt: true,
      lastSeenAt: true,
      expiresAt: true,
      revokedAt: true,
      device: { select: { active: true, deviceHash: true } },
      student: { select: { studentId: true, status: true, sessionsValidAfter: true, mobileVerifiedAt: true } },
    },
  });
  const signedOut = (reason: string) => {
    console.warn(`[mobile-auth] ${JSON.stringify({ event: "session-rejected", student: claims.sub, reason })}`);
    return new MobileApiError("UNAUTHENTICATED", "You have been signed out. Please sign in again.", 401);
  };
  if (!session || session.studentId !== claims.sub || session.deviceId !== claims.did || session.method !== MOBILE_SESSION_METHOD) {
    throw signedOut("SESSION_UNKNOWN");
  }
  if (!isStudentAuthEligible(session.student.status)) {
    throw new MobileApiError("ACCOUNT_BLOCKED", "This account is not active. Please contact support.", 403);
  }
  const now = Date.now();
  if (session.revokedAt) throw signedOut("SESSION_REVOKED");
  if (session.expiresAt.getTime() < now) throw signedOut("SESSION_EXPIRED");
  if (!session.device.active) throw signedOut("DEVICE_REVOKED");
  if (session.student.sessionsValidAfter && session.createdAt < session.student.sessionsValidAfter) throw signedOut("LOGGED_OUT_ALL");
  const installId = installIdSchema.safeParse(request.headers.get("x-install-id") ?? "");
  if (!installId.success || (await mobileDeviceHash(installId.data)) !== session.device.deviceHash) throw signedOut("INSTALL_MISMATCH");

  if (!opts.allowUnverified && !session.student.mobileVerifiedAt && (await isMobileVerificationRequired())) {
    throw new MobileApiError("MOBILE_VERIFICATION_REQUIRED", "Please verify your mobile number to continue.", 403);
  }

  if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    const at = new Date(now);
    await Promise.all([
      prisma.studentSession.updateMany({ where: { id: session.id, revokedAt: null }, data: { lastSeenAt: at } }),
      prisma.studentDevice.updateMany({ where: { id: session.deviceId, active: true }, data: { lastSeenAt: at } }),
    ]).catch(() => {});
  }
  return { id: session.studentId, studentId: session.student.studentId, deviceId: session.deviceId, sessionId: session.id };
}

// ─── Refresh / logout ───────────────────────────────────────────────────────

/**
 * Lost-response grace: the most recently retired refresh token of a session,
 * retired under this long ago (DB clock), presented from the same install
 * while the session is live, rotates the session once more instead of
 * revoking it. That rotation retires the current token, so the presented one
 * is no longer the latest: grace is single-use and latest-only. Anything else
 * (older token, second use, other install, dead session) revokes the session.
 */
export const REFRESH_REUSE_GRACE_MS = 60_000;
/**
 * A duplicate retry still in flight: the token was just consumed by a grace
 * (or normal) rotation that retired its successor under this long ago. It gets
 * a retryable 409 (no tokens, no revocation); the client re-reads its stored pair.
 */
export const REFRESH_IN_FLIGHT_MS = 10_000;

export async function refreshTokens(request: Request, refreshToken: string, installId: string): Promise<AuthTokens> {
  await assertMobileLimit("refresh_fail_install", installId);
  const presented = await hashToken(refreshToken);
  const installHash = await mobileDeviceHash(installId);
  const fail = async (reason: string) => {
    await recordMobileEvent("refresh_fail_install", installId);
    console.warn(`[mobile-auth] ${JSON.stringify({ event: "refresh-rejected", reason })}`);
    return new MobileApiError("UNAUTHENTICATED", "You have been signed out. Please sign in again.", 401);
  };
  const blocked = () => new MobileApiError("ACCOUNT_BLOCKED", "This account is not active. Please contact support.", 403);
  const inFlight = (reason: string) => {
    console.warn(`[mobile-auth] ${JSON.stringify({ event: "refresh-in-flight", reason })}`);
    // shortcut: reuses the contract's NOT_AVAILABLE code (409, retryable) instead of adding a new ApiErrorCode.
    return new MobileApiError("NOT_AVAILABLE", "Your sign-in was just refreshed. Please try again.", 409, true);
  };
  const loadSession = (where: { tokenHash: string } | { id: string }) =>
    prisma.studentSession.findUnique({
      where,
      include: { device: { select: { active: true, deviceHash: true } }, student: { select: { status: true, sessionsValidAfter: true } } },
    });
  type Loaded = NonNullable<Awaited<ReturnType<typeof loadSession>>>;
  const deadReason = (s: Loaded, now: number): string | null => {
    if (s.method !== MOBILE_SESSION_METHOD) return "NOT_MOBILE";
    if (s.device.deviceHash !== installHash) return "INSTALL_MISMATCH";
    if (s.revokedAt || s.expiresAt.getTime() < now || !s.device.active) return "DEAD";
    if (s.student.sessionsValidAfter && s.createdAt < s.student.sessionsValidAfter) return "LOGGED_OUT_ALL";
    return null;
  };
  const revokeForReuse = (studentId: string, sessionId: string) =>
    revokeStudentSession(studentId, sessionId, { system: "MOBILE_REFRESH_REUSE" }, "REFRESH_REUSE").catch(() => {});
  /** Swaps `current` for a fresh token (conditional: of two parallel rotations exactly one wins); only hashes are stored. */
  const rotate = async (s: Loaded, current: string, now: number): Promise<AuthTokens | null> => {
    const next = randomToken(32);
    const nextHash = await hashToken(next);
    const expiresAt = new Date(now + SESSION_TTL_MS);
    const rotated = await prisma.$transaction(async (tx) => {
      const r = await tx.studentSession.updateMany({
        where: { id: s.id, tokenHash: current, revokedAt: null },
        data: { tokenHash: nextHash, expiresAt, lastSeenAt: new Date(now) },
      });
      if (r.count !== 1) return false;
      // retiredAt on the DB clock (UTC, like every Prisma DateTime): the grace window is measured there too.
      await tx.$executeRaw`INSERT INTO "MobileRetiredRefreshToken" ("tokenHash", "sessionId", "retiredAt") VALUES (${current}, ${s.id}, now() AT TIME ZONE 'UTC')`;
      return true;
    });
    return rotated ? mintTokens({ id: s.id, studentId: s.studentId, deviceId: s.deviceId, expiresAt }, next) : null;
  };
  /** One DB snapshot: the two most recently retired tokens of the presented token's session, aged on the DB clock. */
  const latestRetired = () => prisma.$queryRaw<{ tokenHash: string; sessionId: string; ageMs: number }[]>`
    SELECT t."tokenHash", t."sessionId", (EXTRACT(EPOCH FROM ((now() AT TIME ZONE 'UTC') - t."retiredAt")) * 1000)::float8 AS "ageMs"
    FROM "MobileRetiredRefreshToken" t
    WHERE t."sessionId" = (SELECT r."sessionId" FROM "MobileRetiredRefreshToken" r WHERE r."tokenHash" = ${presented})
    ORDER BY t."retiredAt" DESC, t."tokenHash" DESC
    LIMIT 2`;
  /** A retired token: single-use latest-only grace (lost response), duplicate in flight (409), or reuse → revoke the session. */
  const handleRetired = async (): Promise<AuthTokens> => {
    const [latest, previous] = await latestRetired();
    if (!latest) throw await fail("UNKNOWN");
    const s = await loadSession({ id: latest.sessionId });
    if (!s) throw await fail("REUSE");
    const dead = deadReason(s, Date.now());
    if (dead !== "NOT_MOBILE" && dead !== "INSTALL_MISMATCH" && !isStudentAuthEligible(s.student.status)) throw blocked();
    if (!dead) {
      if (latest.tokenHash === presented && latest.ageMs <= REFRESH_REUSE_GRACE_MS) {
        const tokens = await rotate(s, s.tokenHash, Date.now());
        if (tokens) {
          console.warn(`[mobile-auth] ${JSON.stringify({ event: "refresh-grace", student: s.studentId, session: s.id })}`);
          return tokens;
        }
        throw inFlight("GRACE_RACE"); // a parallel retry with the same token won the rotation
      }
      if (previous?.tokenHash === presented && previous.ageMs <= REFRESH_REUSE_GRACE_MS && latest.ageMs <= REFRESH_IN_FLIGHT_MS) {
        throw inFlight("GRACE_DUPLICATE");
      }
    }
    await revokeForReuse(s.studentId, s.id);
    throw await fail(dead ? `REUSE_${dead}` : latest.tokenHash === presented ? "REUSE_LATE" : "REUSE");
  };

  const session = await loadSession({ tokenHash: presented });
  if (!session) return handleRetired();
  const now = Date.now();
  const dead = deadReason(session, now);
  if (dead === "NOT_MOBILE" || dead === "INSTALL_MISMATCH") throw await fail(dead);
  if (!isStudentAuthEligible(session.student.status)) throw blocked();
  if (dead) throw await fail(dead);

  const tokens = await rotate(session, presented, now);
  if (tokens) return tokens;
  // Lost the race to a parallel refresh with the same token: it now holds the new pair.
  if (await prisma.mobileRetiredRefreshToken.findUnique({ where: { tokenHash: presented } })) throw inFlight("ROTATE_RACE");
  throw await fail("RACE_UNKNOWN");
}

/** Ends the session the refresh token belongs to (idempotent; unknown tokens are a no-op). */
export async function logoutByRefreshToken(refreshToken: string): Promise<void> {
  const session = await prisma.studentSession.findUnique({ where: { tokenHash: await hashToken(refreshToken) } });
  if (!session || session.method !== MOBILE_SESSION_METHOD || session.revokedAt) return;
  await revokeStudentSession(session.studentId, session.id, { studentId: session.studentId }, "LOGOUT");
  // The app also DELETEs /push-tokens, but in parallel with this call; do it here too so it can't lose the race.
  await prisma.mobilePushToken.updateMany({ where: { deviceId: session.deviceId, revokedAt: null }, data: { revokedAt: new Date() } });
  await prisma.studentLoginAttempt
    .create({ data: { identifier: "mobile-app", ipAddress: "n/a", success: true, method: "LOGOUT", studentId: session.studentId } })
    .catch(() => {});
}

// ─── OTP ────────────────────────────────────────────────────────────────────

export const OTP_RESEND_SECONDS = 60;

export async function sendLoginOtp(request: Request, rawMobile: string, device: DeviceInfo) {
  const parsed = parseIndianMobile(rawMobile);
  if (!parsed) throw new MobileApiError("VALIDATION", INDIAN_MOBILE_ERROR, 400);
  const config = await getAuthProviderConfig();
  if (!config.otpEnabled && !config.registerEnabled) throw new MobileApiError("FORBIDDEN", "Mobile OTP login is currently disabled.", 403);
  await assertPlatformOpen("login");
  await assertMobileLimit("otp_send_install", device.installId);
  // Always the LOGIN purpose: whether the number has an account is only revealed after the OTP is proven.
  await requestOtp(parsed.e164, OtpPurpose.LOGIN, requestIp(request));
  await recordMobileEvent("otp_send_install", device.installId);
  return { sent: true as const, resendAfterSeconds: OTP_RESEND_SECONDS, channel: "SMS" as const };
}

const ACCOUNT_EXISTS_MESSAGE = "An account with this mobile number already exists. Please sign in instead.";

/**
 * OTP sign-in, or sign-up when no account holds the number (same rules as
 * the web "otp" provider, lib/auth-student.ts, incl. findOtpSignInStudent).
 * A new account without a name gets "Student" and needsProfile = true.
 */
export async function verifyLoginOtp(request: Request, body: { mobile: string; code: string; device: DeviceInfo; name?: string }): Promise<AuthResponse> {
  const parsed = parseIndianMobile(body.mobile);
  if (!parsed) throw new MobileApiError("VALIDATION", INDIAN_MOBILE_ERROR, 400);
  const mobile = parsed.e164;
  const ip = requestIp(request);
  const config = await getAuthProviderConfig();
  if (!config.otpEnabled && !config.registerEnabled) throw new MobileApiError("FORBIDDEN", "Mobile OTP login is currently disabled.", 403);
  // Checked before the code is consumed, like web.
  await assertPlatformOpen("login");
  await assertMobileLimit("otp_verify_fail_install", body.device.installId);
  await assertMobileLimit("otp_verify_fail_mobile", mobile);
  await assertOtpVerifyAllowed(ip);

  try {
    await verifyOtp(mobile, OtpPurpose.LOGIN, body.code);
  } catch (error) {
    await prisma.studentLoginAttempt.create({ data: { identifier: mobile, ipAddress: ip, success: false, method: "PHONE_OTP" } });
    await recordMobileEvent("otp_verify_fail_install", body.device.installId);
    await recordMobileEvent("otp_verify_fail_mobile", mobile);
    throw error instanceof OtpError ? error : new OtpError("Verification failed. Please try again.");
  }

  const { match, candidates } = await findOtpSignInStudent(parsed);
  if (!match && candidates.length > 0) {
    await prisma.studentLoginAttempt.create({ data: { identifier: mobile, ipAddress: ip, success: false, method: "PHONE_OTP", studentId: candidates[0].id } });
    throw new MobileApiError(
      "FORBIDDEN",
      "This mobile number isn't verified on your account yet. Please sign in with Google (or your password on the website), then verify your number.",
      403
    );
  }

  if (!match) {
    // Sign-up. Any spelling of the number on ANY account (also suspended/deleted) counts as taken.
    if (!config.registerEnabled) throw new MobileApiError("FORBIDDEN", "New account creation is currently disabled.", 403);
    await assertPlatformOpen("registrations");
    if ((await findStudentsByMobile(parsed)).length > 0) throw new MobileApiError("FORBIDDEN", ACCOUNT_EXISTS_MESSAGE, 409);
    const name = (body.name ?? "").trim().replace(/\s+/g, " ");
    const named = name.length >= 2 && name.length <= 80;
    let student;
    try {
      student = await prisma.student.create({
        data: { studentId: await nextStudentId(), name: named ? name : "Student", mobile, mobileVerifiedAt: new Date(), authProvider: StudentAuthProvider.OTP },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new MobileApiError("FORBIDDEN", ACCOUNT_EXISTS_MESSAGE, 409);
      throw error;
    }
    await prisma.studentProfile.create({ data: { studentId: student.id } });
    await prisma.studentActivity.create({ data: { studentId: student.id, activity: "REGISTERED", metadata: { method: "otp", client: "mobile" } } });
    await ensureDefaultExamEnrollmentSafely(student.id);
    const tokens = await issueSession(request, student.id, "CREATE_ACCOUNT", body.device, mobile);
    await prisma.studentLoginAttempt.create({ data: { identifier: mobile, ipAddress: ip, success: true, method: "CREATE_ACCOUNT", studentId: student.id } });
    await queueWelcomeEmail(student.id);
    await queueFirstLoginEmail(student.id);
    return authResponse(student.id, tokens, true, !named);
  }

  if (!config.otpEnabled) throw new MobileApiError("FORBIDDEN", "Mobile OTP login is currently disabled.", 403);
  if (!match.mobileVerifiedAt) {
    await prisma.student.updateMany({ where: { id: match.id, mobileVerifiedAt: null }, data: { mobile, mobileVerifiedAt: new Date() } });
  }
  const tokens = await issueSession(request, match.id, "OTP", body.device, mobile);
  await prisma.student.update({ where: { id: match.id }, data: { lastLoginAt: new Date() } });
  await prisma.studentActivity.create({ data: { studentId: match.id, activity: "LOGIN", metadata: { method: "otp", client: "mobile" } } });
  await prisma.studentLoginAttempt.create({ data: { identifier: mobile, ipAddress: ip, success: true, method: "PHONE_OTP", studentId: match.id } });
  await queueFirstLoginEmail(match.id);
  return authResponse(match.id, tokens, false, false);
}

// ─── Google ─────────────────────────────────────────────────────────────────

/** Native Google Sign-In: the ID token is verified here (JWKS, iss, aud, exp); then the web's resolveGoogleStudent. */
export async function googleLogin(request: Request, idToken: string, device: DeviceInfo): Promise<AuthResponse> {
  const ip = requestIp(request);
  await assertMobileLimit("google_fail_install", device.installId);
  const config = await getAuthProviderConfig();
  const audiences = await allowedGoogleAudiences();
  if (!config.google.enabled || audiences.length === 0) throw new MobileApiError("FORBIDDEN", "Google sign-in is not available right now.", 403);
  await assertPlatformOpen("login");

  let claims: Awaited<ReturnType<typeof verifyGoogleIdToken>>;
  try {
    claims = await verifyGoogleIdToken(idToken, audiences);
  } catch {
    await recordMobileEvent("google_fail_install", device.installId);
    await prisma.studentLoginAttempt.create({ data: { identifier: "unknown", ipAddress: ip, success: false, method: "GOOGLE" } });
    throw new MobileApiError("UNAUTHENTICATED", "Google sign-in could not be verified. Please try again.", 401);
  }
  const email = claims.email?.toLowerCase();
  // Mobile-only: an unverified Google email never signs in or creates an account (the website path is unchanged).
  if (claims.email_verified !== true) {
    await recordMobileEvent("google_fail_install", device.installId);
    await prisma.studentLoginAttempt.create({ data: { identifier: email ?? "unknown", ipAddress: ip, success: false, method: "GOOGLE" } });
    throw new MobileApiError("GOOGLE_LINK_UNVERIFIED", "Your Google email address is not verified. Verify it with Google or sign in with your mobile number.", 409);
  }
  let resolved: Awaited<ReturnType<typeof resolveGoogleStudent>>;
  try {
    resolved = await resolveGoogleStudent({
      providerAccountId: claims.sub,
      email,
      emailVerified: claims.email_verified === true,
      name: claims.name ?? null,
      picture: claims.picture ?? null,
    });
  } catch (error) {
    if (error instanceof GoogleLinkUnverifiedError) {
      await recordMobileEvent("google_fail_install", device.installId);
      await prisma.studentLoginAttempt.create({ data: { identifier: email ?? "unknown", ipAddress: ip, success: false, method: "GOOGLE" } });
    }
    throw error;
  }
  if (!resolved) throw new MobileApiError("VALIDATION", "Your Google account did not share an email address.", 400);
  const { student } = resolved;
  if (!isStudentAuthEligible(student.status)) {
    await prisma.studentLoginAttempt.create({ data: { identifier: email ?? "unknown", ipAddress: ip, success: false, method: "GOOGLE", studentId: student.id } });
    throw new MobileApiError("ACCOUNT_BLOCKED", "This account is not active. Please contact support.", 403);
  }
  const tokens = await issueSession(request, student.id, "GOOGLE", device, email ?? "unknown");
  if (!resolved.created) {
    await prisma.student.update({ where: { id: student.id }, data: { lastLoginAt: new Date() } });
    await prisma.studentActivity.create({ data: { studentId: student.id, activity: "LOGIN", metadata: { method: "google", client: "mobile" } } });
  }
  await prisma.studentLoginAttempt.create({ data: { identifier: email ?? "unknown", ipAddress: ip, success: true, method: "GOOGLE", studentId: student.id } });
  if (resolved.created) await queueWelcomeEmail(student.id);
  await queueFirstLoginEmail(student.id);
  return authResponse(student.id, tokens, resolved.created, false);
}
