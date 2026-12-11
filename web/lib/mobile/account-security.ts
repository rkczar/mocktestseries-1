import "server-only";
import type {
  AccountSecurityResponse,
  ChangePasswordResponse,
  EmailVerifyConfirmResponse,
  EmailVerifySendResponse,
  LogoutOthersResponse,
  RecoveryResponse,
  RecoveryView,
} from "@mts/api-contracts";
import { StudentAuthProvider } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ChangePasswordError, changeStudentPassword, logoutOtherStudentSessions } from "@/lib/student-password";
import { confirmOwnEmailVerification, EmailOtpError, isEmailOtpAvailable, sendOwnEmailVerification } from "@/lib/email-otp";
import { sendMobileVerificationOtpOnWhatsApp } from "@/lib/mobile-verification";
import {
  AccountRecoveryError,
  cancelRecoveryRequest,
  confirmHolderEmailProof,
  getStudentRecoveryState,
  sendHolderEmailProof,
  submitRecoveryRequest,
  type StudentRecoveryView,
} from "@/lib/account-recovery";
import { MobileApiError } from "@/lib/mobile/http";
import { loadStudentMe, OTP_RESEND_SECONDS, requestIp, type MobileStudent } from "@/lib/mobile/auth";

/**
 * Website account/security parity for the app. Every rule lives in the
 * website's own libs (student-password, email-otp, account-recovery,
 * mobile-verification); this file only maps them to the mobile API.
 * The MOBILE session is a tracked StudentSession, so it is the kept session.
 */

export async function getAccountSecurity(student: MobileStudent): Promise<AccountSecurityResponse> {
  const row = await prisma.student.findUniqueOrThrow({ where: { id: student.id }, select: { authProvider: true, passwordHash: true } });
  return {
    canChangePassword: row.authProvider === StudentAuthProvider.CREDENTIALS && !!row.passwordHash,
    emailVerificationAvailable: await isEmailOtpAvailable(),
  };
}

export async function changePassword(
  student: MobileStudent,
  body: { currentPassword: string; newPassword: string; confirmPassword: string }
): Promise<ChangePasswordResponse> {
  try {
    const { otherSessionsSignedOut } = await changeStudentPassword(student.id, student.sessionId, body);
    // Website wording (profile changePasswordAction).
    return { otherSessionsSignedOut, message: otherSessionsSignedOut ? "Password changed. Your other devices have been signed out." : "Password changed." };
  } catch (error) {
    if (error instanceof ChangePasswordError) throw new MobileApiError("VALIDATION", error.message, 400);
    throw error;
  }
}

export async function logoutOthers(student: MobileStudent): Promise<LogoutOthersResponse> {
  const { sessionsRevoked } = await logoutOtherStudentSessions(student.id, student.sessionId);
  return { sessionsRevoked, message: sessionsRevoked > 0 ? "All other devices have been signed out." : "No other device was signed in." };
}

function emailError(error: unknown): unknown {
  if (!(error instanceof EmailOtpError)) return error;
  const m = error.message;
  if (/too many|wait/i.test(m)) return new MobileApiError("RATE_LIMITED", m, 429, true);
  if (/expired|no active code|already been used/i.test(m)) return new MobileApiError("OTP_EXPIRED", m, 400);
  if (/incorrect code/i.test(m)) return new MobileApiError("OTP_INVALID", m, 400);
  if (/not available|couldn't send/i.test(m)) return new MobileApiError("NOT_AVAILABLE", m, 503, true);
  return new MobileApiError("VALIDATION", m, 400);
}

export async function sendEmailVerification(request: Request, student: MobileStudent): Promise<EmailVerifySendResponse> {
  try {
    const { maskedEmail } = await sendOwnEmailVerification(student.id, requestIp(request));
    return { sent: true, maskedEmail };
  } catch (error) {
    throw emailError(error);
  }
}

export async function confirmEmailVerification(student: MobileStudent, code: string): Promise<EmailVerifyConfirmResponse> {
  try {
    await confirmOwnEmailVerification(student.id, code);
  } catch (error) {
    throw emailError(error);
  }
  return { student: await loadStudentMe(student.id) };
}

/** Website sendVerifyMobileOtpWhatsAppAction (MobileVerificationError → 400 via http.ts). */
export async function sendVerifyOtpWhatsApp(request: Request, student: MobileStudent, mobile: string) {
  await sendMobileVerificationOtpOnWhatsApp(student.id, mobile, requestIp(request));
  return { sent: true as const, resendAfterSeconds: OTP_RESEND_SECONDS, channel: "WHATSAPP" as const };
}

// ─── Recovery (website verify-mobile/actions.ts recoveryAction) ─────────────

const toView = (v: StudentRecoveryView | null): RecoveryView | null =>
  v ? { ...v, submittedAt: v.submittedAt ? v.submittedAt.toISOString() : null } : null;

export async function recoveryState(student: MobileStudent): Promise<RecoveryResponse> {
  return { recovery: toView(await getStudentRecoveryState(student.id)) };
}

/** Runs one recovery step for the signed-in student's OWN request, then answers the fresh state. */
async function recoveryStep(student: MobileStudent, run: () => Promise<string | void>): Promise<RecoveryResponse> {
  try {
    const notice = (await run()) ?? undefined;
    return { ...(await recoveryState(student)), ...(notice ? { notice } : {}) };
  } catch (error) {
    if (error instanceof AccountRecoveryError) throw new MobileApiError("VALIDATION", error.message, 409);
    throw error;
  }
}

export const recoverySendEmailProof = (request: Request, student: MobileStudent, requestId: string) =>
  recoveryStep(student, async () => {
    const { holderEmailMasked } = await sendHolderEmailProof(student.id, requestId, requestIp(request));
    return `We sent a 6-digit code to ${holderEmailMasked}.`;
  });

export const recoveryConfirmEmailProof = (student: MobileStudent, requestId: string, code: string) =>
  recoveryStep(student, async () => {
    await confirmHolderEmailProof(student.id, requestId, code);
    return "Email confirmed.";
  });

export const recoverySubmit = (student: MobileStudent, requestId: string, note: string | undefined) =>
  recoveryStep(student, () => submitRecoveryRequest(student.id, requestId, note ?? ""));

export const recoveryCancel = (student: MobileStudent, requestId: string) =>
  recoveryStep(student, async () => {
    await cancelRecoveryRequest(student.id, requestId);
    return "Request cancelled.";
  });
