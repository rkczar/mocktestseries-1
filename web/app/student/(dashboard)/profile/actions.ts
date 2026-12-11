"use server";

import { revalidatePath } from "next/cache";
import { requireStudentOrLogin } from "@/lib/student-session";
import { updateStudentProfile, requestAccountDeletion } from "@/lib/student-data";
import { DeletionLifecycleError } from "@/lib/student-lifecycle";
import { getClientIp } from "@/lib/client-ip";
import { sendOwnEmailVerification, confirmOwnEmailVerification, EmailOtpError } from "@/lib/email-otp";
import { DeviceActionError, revokeStudentSession, studentRemoveOwnDevice } from "@/lib/student-devices";
import { ChangePasswordError, changeStudentPassword, logoutOtherStudentSessions } from "@/lib/student-password";

export interface ProfileActionState {
  error?: string;
  success?: string;
}

/**
 * Student-facing profile edit. The account `name` is a Student-Profile field
 * a student must never be able to change themselves (see Admin -> Students
 * for the authorized correction path) — this handler intentionally never
 * reads a "name" field from formData, so a modified form, a raw fetch to
 * this Server Action, or DevTools-edited HTML cannot rename the account
 * either; only `bio` is ever forwarded to updateStudentProfile.
 */
export async function updateProfileAction(_prev: ProfileActionState, formData: FormData): Promise<ProfileActionState> {
  const student = await requireStudentOrLogin();
  const bio = String(formData.get("bio") ?? "").trim();

  await updateStudentProfile(student.id, { bio });
  revalidatePath("/student/profile");
  return { success: "Profile updated." };
}

export async function changePasswordAction(_prev: ProfileActionState, formData: FormData): Promise<ProfileActionState> {
  const student = await requireStudentOrLogin();
  try {
    const { otherSessionsSignedOut } = await changeStudentPassword(student.id, student.sessionRowId ?? null, {
      currentPassword: String(formData.get("currentPassword") ?? ""),
      newPassword: String(formData.get("newPassword") ?? ""),
      confirmPassword: String(formData.get("confirmPassword") ?? ""),
    });
    return { success: otherSessionsSignedOut ? "Password changed. Your other devices have been signed out." : "Password changed." };
  } catch (error) {
    if (error instanceof ChangePasswordError) return { error: error.message };
    throw error;
  }
}

export async function requestDeletionAction(_prev: ProfileActionState, formData: FormData): Promise<ProfileActionState> {
  // A revoked (e.g. already-deleted) session lands on login, never on a second request.
  const student = await requireStudentOrLogin();
  const reason = String(formData.get("reason") ?? "").trim();

  try {
    await requestAccountDeletion(student.id, reason || undefined);
  } catch (error) {
    if (error instanceof DeletionLifecycleError) return { error: error.message };
    throw error;
  }
  revalidatePath("/student/profile");
  return { success: "Your request has been submitted." };
}

// ---------------------------------------------------------------------------
// Devices & Security (lib/student-devices.ts). Every id is re-scoped to the
// signed-in student server-side; a forged id for someone else's device or
// session is simply "not found".
// ---------------------------------------------------------------------------

export interface DeviceActionState {
  error?: string;
  success?: string;
}

function deviceActionError(error: unknown): DeviceActionState {
  if (error instanceof DeviceActionError) return { error: error.message };
  throw error;
}

/** Sign out one other session. The device keeps its slot. */
export async function logoutDeviceSessionAction(sessionRowId: string): Promise<DeviceActionState> {
  const student = await requireStudentOrLogin();
  if (typeof sessionRowId !== "string" || !sessionRowId) return { error: "Session not found." };
  if (sessionRowId === student.sessionRowId) return { error: "This is your current session. Use Logout instead." };
  try {
    await revokeStudentSession(student.id, sessionRowId, { studentId: student.id }, "STUDENT_LOGOUT");
  } catch (error) {
    return deviceActionError(error);
  }
  revalidatePath("/student/profile");
  return { success: "That device has been signed out." };
}

/** Sign out everywhere except this session. */
export async function logoutOtherSessionsAction(): Promise<DeviceActionState> {
  const student = await requireStudentOrLogin();
  const { sessionsRevoked } = await logoutOtherStudentSessions(student.id, student.sessionRowId ?? null);
  revalidatePath("/student/profile");
  return { success: sessionsRevoked > 0 ? "All other devices have been signed out." : "No other device was signed in." };
}

/** Remove a registered device (frees a slot) — only when Admin allows it, rate-limited. */
export async function removeOwnDeviceAction(deviceId: string): Promise<DeviceActionState> {
  const student = await requireStudentOrLogin();
  if (typeof deviceId !== "string" || !deviceId) return { error: "Device not found." };
  try {
    await studentRemoveOwnDevice(student.id, deviceId, student.deviceId);
  } catch (error) {
    return deviceActionError(error);
  }
  revalidatePath("/student/profile");
  return { success: "Device removed." };
}

// ------------------------------------------------------- Email verification
// Codes go to the address already on the account; the student can't choose
// another one here (lib/email-otp.ts).

export interface EmailVerifyState {
  error?: string;
  sent?: boolean;
  maskedEmail?: string | null;
  verified?: boolean;
}

export async function sendEmailVerificationAction(): Promise<EmailVerifyState> {
  const student = await requireStudentOrLogin();
  try {
    const { maskedEmail } = await sendOwnEmailVerification(student.id, await getClientIp());
    return { sent: true, maskedEmail };
  } catch (error) {
    if (error instanceof EmailOtpError) return { error: error.message };
    throw error;
  }
}

export async function confirmEmailVerificationAction(prev: EmailVerifyState, formData: FormData): Promise<EmailVerifyState> {
  if (prev.verified) return prev;
  const student = await requireStudentOrLogin();
  try {
    await confirmOwnEmailVerification(student.id, String(formData.get("code") ?? ""));
  } catch (error) {
    if (error instanceof EmailOtpError) return { ...prev, error: error.message };
    throw error;
  }
  // No revalidate here: the card stays to show the success message; the
  // "Verified" badge appears on the next load of the profile.
  return { sent: true, verified: true };
}
