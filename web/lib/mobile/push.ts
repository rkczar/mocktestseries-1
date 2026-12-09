import "server-only";
import { prisma } from "@/lib/prisma";
import { MobileApiError } from "@/lib/mobile/http";
import { mobileDeviceHash, type MobileStudent } from "@/lib/mobile/auth";
import { pushEnabled } from "@/lib/mobile/config";

/**
 * Expo push tokens per app install. Registration is always stored (so turning
 * push on later needs no app update); sending is a no-op unless
 * MOBILE_PUSH_ENABLED=1. There are no per-student push preferences in the
 * schema today (EmailPreference covers email only), so the sender honours
 * only revoked tokens and account status.
 */
export async function registerPushToken(student: MobileStudent, token: string, platform: "android" | "ios", installId: string) {
  const device = await prisma.studentDevice.findUnique({ where: { id: student.deviceId }, select: { deviceHash: true } });
  if (!device || device.deviceHash !== (await mobileDeviceHash(installId))) throw new MobileApiError("FORBIDDEN", "This install is not the signed-in device.", 403);
  await prisma.mobilePushToken.upsert({
    where: { token },
    update: { studentId: student.id, deviceId: student.deviceId, platform, revokedAt: null },
    create: { token, studentId: student.id, deviceId: student.deviceId, platform },
  });
  // One live token per install: an older token of this device is superseded.
  await prisma.mobilePushToken.updateMany({ where: { deviceId: student.deviceId, token: { not: token }, revokedAt: null }, data: { revokedAt: new Date() } });
  return { registered: true };
}

export async function deletePushToken(student: MobileStudent, token?: string) {
  await prisma.mobilePushToken.updateMany({
    where: { studentId: student.id, revokedAt: null, ...(token ? { token } : { deviceId: student.deviceId }) },
    data: { revokedAt: new Date() },
  });
  return { deleted: true };
}

export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, string>;
}

/**
 * Sends to every live token of these students via the Expo push API
 * (https://exp.host/--/api/v2/push/send, batches of 100). Returns how many
 * messages were accepted; 0 and no network call while push is disabled.
 */
export async function sendPushToStudents(studentIds: string[], message: PushMessage): Promise<number> {
  if (!pushEnabled() || studentIds.length === 0) return 0;
  const tokens = await prisma.mobilePushToken.findMany({
    where: { studentId: { in: studentIds }, revokedAt: null, student: { status: "ACTIVE" }, device: { active: true } },
    select: { token: true },
  });
  let accepted = 0;
  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100);
    try {
      const res = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          ...(process.env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}),
        },
        body: JSON.stringify(batch.map((t) => ({ to: t.token, title: message.title, body: message.body, data: message.data ?? {}, sound: "default" }))),
        signal: AbortSignal.timeout(10_000),
      });
      const json = (await res.json().catch(() => null)) as { data?: { status: string; details?: { error?: string } }[] } | null;
      const dead: string[] = [];
      json?.data?.forEach((r, k) => {
        if (r.status === "ok") accepted++;
        else if (r.details?.error === "DeviceNotRegistered") dead.push(batch[k].token);
      });
      if (dead.length) await prisma.mobilePushToken.updateMany({ where: { token: { in: dead } }, data: { revokedAt: new Date() } });
    } catch (error) {
      console.error(`[mobile-push] ${JSON.stringify({ event: "send-failed", name: error instanceof Error ? error.name : typeof error })}`);
    }
  }
  return accepted;
}
