// ─── Account parity: WhatsApp OTP, password, email, recovery, sessions ───────
import type { StudentMe } from './index';

/**
 * POST /auth/otp/whatsapp — "Get OTP on WhatsApp": re-delivers the pending SMS
 * code (same body as /auth/otp/send). Answers OtpSendResponse with channel WHATSAPP.
 * POST /me/mobile/otp/whatsapp — same for the in-app mobile verification ({ mobile }).
 * Offered only when ConfigResponse.features.whatsappOtp is true.
 */

/** GET /me/security */
export interface AccountSecurityResponse {
  /** Website rule: only CREDENTIALS accounts with a password can change it. */
  canChangePassword: boolean;
  /** Email OTP switch ON and a provider configured (website shows the verify-email card only then). */
  emailVerificationAvailable: boolean;
}

/** POST /me/password — on success every other session (web + app) is signed out; this one stays. */
export interface ChangePasswordRequest { currentPassword: string; newPassword: string; confirmPassword: string }
export interface ChangePasswordResponse { message: string; otherSessionsSignedOut: boolean }

/** POST /me/email/verify/send — code goes to the email already on the account. */
export interface EmailVerifySendResponse { sent: true; maskedEmail: string | null }
/** POST /me/email/verify/confirm */
export interface EmailVerifyConfirmRequest { code: string }
export interface EmailVerifyConfirmResponse { student: StudentMe }

/** POST /me/sessions/logout-others */
export interface LogoutOthersResponse { sessionsRevoked: number; message: string }

/** Duplicate-number recovery request (website lib/account-recovery.ts StudentRecoveryView). */
export interface RecoveryView {
  id: string;
  status: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  mobile: string;
  holderEmailMasked: string | null;
  holderEmailProved: boolean;
  emailProofAvailable: boolean;
  proofExpired: boolean;
  submittedAt: string | null;
  studentNote: string | null;
}
/**
 * GET /me/recovery and every POST below answer RecoveryResponse.
 * POST /me/recovery/email-proof/send { requestId }
 * POST /me/recovery/email-proof/confirm { requestId, code }
 * POST /me/recovery/submit { requestId, note? }
 * POST /me/recovery/cancel { requestId }
 */
export interface RecoveryResponse { recovery: RecoveryView | null; notice?: string }
export interface RecoveryRequestBody { requestId: string; code?: string; note?: string }
