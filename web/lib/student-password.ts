import "server-only";
import argon2 from "argon2";
import { StudentAuthProvider } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logoutAllStudentSessions } from "@/lib/student-devices";

/** Message is the website's wording, shown as-is by the profile dialog and the app. */
export class ChangePasswordError extends Error {}

/**
 * Signed-in "Change Password" (website profile dialog + mobile POST /me/password).
 * Same checks, argon2 hashing and session handling for both: on success every
 * other session (web and mobile) is signed out and `currentSessionRowId` is
 * kept. An untracked (pre-device-security) session (null) is skipped: the
 * cut-off would sign out the current session too.
 */
export async function changeStudentPassword(
  studentDbId: string,
  currentSessionRowId: string | null,
  input: { currentPassword: string; newPassword: string; confirmPassword: string }
): Promise<{ otherSessionsSignedOut: boolean }> {
  if (input.newPassword.length < 8) throw new ChangePasswordError("New password must be at least 8 characters.");
  if (input.newPassword !== input.confirmPassword) throw new ChangePasswordError("New passwords do not match.");

  const record = await prisma.student.findUniqueOrThrow({ where: { id: studentDbId } });
  if (record.authProvider !== StudentAuthProvider.CREDENTIALS || !record.passwordHash) {
    throw new ChangePasswordError("Password change is not available for this account type.");
  }

  const valid = await argon2.verify(record.passwordHash, input.currentPassword).catch(() => false);
  if (!valid) throw new ChangePasswordError("Current password is incorrect.");

  const passwordHash = await argon2.hash(input.newPassword);
  await prisma.student.update({ where: { id: studentDbId }, data: { passwordHash } });
  if (!currentSessionRowId) return { otherSessionsSignedOut: false };
  await logoutAllStudentSessions(studentDbId, { studentId: studentDbId }, { exceptSessionRowId: currentSessionRowId, reason: "PASSWORD_CHANGED" });
  return { otherSessionsSignedOut: true };
}

/** Website "Log out all other devices": every session except the current one; untracked tokens are cut off only when the current session is tracked. */
export function logoutOtherStudentSessions(studentDbId: string, currentSessionRowId: string | null) {
  return logoutAllStudentSessions(
    studentDbId,
    { studentId: studentDbId },
    { exceptSessionRowId: currentSessionRowId, reason: "STUDENT_LOGOUT_OTHERS", cutoffUntracked: Boolean(currentSessionRowId) }
  );
}
