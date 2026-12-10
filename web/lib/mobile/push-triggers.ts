import "server-only";
import { prisma } from "@/lib/prisma";
import { getVisibleAnnouncementsForStudent } from "@/lib/notifications";
import { MOBILE_SESSION_METHOD } from "@/lib/mobile/auth";
import { pushEnabled } from "@/lib/mobile/config";
import { checkReceipts, dispatchDue, enqueuePush, type PushEvent } from "@/lib/mobile/push";

/**
 * Push triggers. Everything is a no-op unless MOBILE_PUSH_ENABLED=1, and every
 * event has a stable eventKey so re-running a trigger never re-sends.
 *
 * - Announcements: fire-and-forget from Admin → Announcements publish, behind
 *   its OWN flag MOBILE_PUSH_ANNOUNCEMENT_HOOK=1 (default off, approved
 *   separately); the worker catches scheduled publishAt ones. Key "ann:<id>":
 *   an edited/re-published announcement never re-sends to the same student.
 * - Test reminders / results / premium access: derived by the worker from
 *   existing website data (no website code changes): Live CBT start
 *   (enrolled students), delayed result release, entitlement granted/revoked.
 * Only students who use the app (have ever had a mobile session) get log rows.
 */
const LOOKBACK_MS = 6 * 3_600_000;
/** Set on the worker's first enabled run; the lookback never reaches before it (no back-fill on enable). */
export const PUSH_WATERMARK_KEY = "mobile.push.enabledAt";
const REMIND_AHEAD_MS = 30 * 60_000;
const appUser = { sessions: { some: { method: MOBILE_SESSION_METHOD } } };

/** Website hook: never throws, never awaited by the admin action. */
export function notifyAnnouncementPublished(announcementId: string): void {
  if (process.env.MOBILE_PUSH_ANNOUNCEMENT_HOOK !== "1" || !pushEnabled()) return;
  void pushAnnouncement(announcementId).catch((error) => console.error(`[mobile-push] ${JSON.stringify({ event: "announcement-hook-failed", name: error instanceof Error ? error.name : typeof error })}`));
}

async function pushAnnouncement(announcementId: string): Promise<number> {
  const a = await prisma.announcement.findUnique({ where: { id: announcementId }, select: { id: true, title: true, message: true, status: true } });
  if (!a || a.status !== "PUBLISHED") return 0;
  // Only students holding a live token can receive it; the announcement itself is the in-app item.
  const holders = await prisma.mobilePushToken.findMany({ where: { revokedAt: null }, distinct: ["studentId"], select: { studentId: true } });
  const events: PushEvent[] = [];
  // shortcut: one visibility query per token holder, upgrade to a set query when holders reach the thousands.
  for (const { studentId } of holders) {
    const visible = await getVisibleAnnouncementsForStudent(studentId, { limit: 200 });
    if (visible.some((v) => v.id === a.id)) events.push({ studentId, eventKey: `ann:${a.id}`, category: "examAnnouncements", title: a.title, body: a.message, link: "/notifications" });
  }
  return enqueuePush(events);
}

export async function runPushWorker(now = new Date()) {
  const out = { announcements: 0, reminders: 0, results: 0, access: 0, dispatch: {} as Awaited<ReturnType<typeof dispatchDue>>, receipts: {} as Awaited<ReturnType<typeof checkReceipts>>, pruned: 0 };
  if (!pushEnabled()) {
    // Clear the enable watermark so a later re-enable starts from that moment (no back-fill of the off period).
    await prisma.setting.deleteMany({ where: { key: PUSH_WATERMARK_KEY } });
    return { skipped: "MOBILE_PUSH_ENABLED is not 1" as const };
  }
  const mark = await prisma.setting.upsert({ where: { key: PUSH_WATERMARK_KEY }, update: {}, create: { key: PUSH_WATERMARK_KEY, value: now.toISOString() } });
  const enabledAt = new Date(String(mark.value));
  const since = new Date(Math.max(now.getTime() - LOOKBACK_MS, Number.isNaN(enabledAt.getTime()) ? now.getTime() : enabledAt.getTime()));

  // Scheduled announcements whose publishAt fell inside the lookback. Immediate publishes are the
  // hook's job; updatedAt is deliberately not used (an edit must not re-send).
  const anns = await prisma.announcement.findMany({
    where: { status: "PUBLISHED", publishAt: { gt: since, lte: now } },
    select: { id: true },
  });
  for (const a of anns) out.announcements += await pushAnnouncement(a.id);

  // Live CBT starting within 30 min → enrolled app users.
  const live = await prisma.mockTest.findMany({
    where: { status: "PUBLISHED", enrollmentEnabled: true, availableFrom: { gt: now, lte: new Date(now.getTime() + REMIND_AHEAD_MS) } },
    select: { id: true, title: true, availableFrom: true, enrollments: { where: { student: appUser }, select: { studentId: true } } },
  });
  const reminders: PushEvent[] = live.flatMap((m) => {
    const mins = Math.max(1, Math.round((m.availableFrom!.getTime() - now.getTime()) / 60_000));
    return m.enrollments.map((e) => ({
      studentId: e.studentId,
      eventKey: `remind:${m.id}:${m.availableFrom!.getTime()}`, // a rescheduled test gets a fresh reminder
      category: "testReminders" as const,
      title: "Live test starts soon",
      body: `${m.title} starts in ${mins} min.`,
      link: `/test/LIVE/${m.id}`,
    }));
  });
  out.reminders = await enqueuePush(reminders);

  // Held results (custom date / after window) released inside the lookback → submitted attempts.
  const attempts = await prisma.testAttempt.findMany({
    where: {
      status: "SUBMITTED",
      student: appUser,
      mockTest: { OR: [{ resultReleaseMode: "CUSTOM_DATE", resultReleaseAt: { gt: since, lte: now } }, { resultReleaseMode: "AFTER_WINDOW", availableUntil: { gt: since, lte: now } }] },
    },
    select: { id: true, studentId: true, mockTest: { select: { title: true } } },
    take: 5000,
  });
  out.results = await enqueuePush(
    attempts.map((t) => ({ studentId: t.studentId, eventKey: `result:${t.id}`, category: "results" as const, title: "Result published", body: `Your result for ${t.mockTest?.title ?? "your test"} is out.`, link: `/results/${t.id}` })),
  );

  // Premium access granted / revoked (every grant path writes StudentEntitlement).
  const ents = await prisma.studentEntitlement.findMany({
    where: { student: appUser, OR: [{ createdAt: { gt: since }, status: "ACTIVE" }, { revokedAt: { gt: since } }] },
    select: { id: true, studentId: true, productId: true, revokedAt: true, product: { select: { name: true } } },
    take: 5000,
  });
  // "Ended" only when no other active entitlement still covers that product.
  const stillActive = new Set(
    (
      await prisma.studentEntitlement.findMany({
        where: { studentId: { in: ents.filter((e) => e.revokedAt).map((e) => e.studentId) }, status: "ACTIVE", startsAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        select: { studentId: true, productId: true },
      })
    ).map((e) => `${e.studentId}|${e.productId}`),
  );
  out.access = await enqueuePush(
    ents.filter((e) => !(e.revokedAt && stillActive.has(`${e.studentId}|${e.productId}`))).map((e) =>
      e.revokedAt
        ? { studentId: e.studentId, eventKey: `access:${e.id}:revoked`, category: "premiumAccess" as const, title: "Premium access ended", body: `${e.product.name} access is no longer active.`, link: "/premium" }
        : { studentId: e.studentId, eventKey: `access:${e.id}:granted`, category: "premiumAccess" as const, title: "Premium access activated", body: `${e.product.name} is now active on your account.`, link: "/premium" },
    ),
  );

  out.dispatch = await dispatchDue(); // retries whose backoff elapsed + anything a crashed run left
  out.receipts = await checkReceipts();
  out.pruned = (await prisma.mobilePushDelivery.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 90 * 86_400_000) } } })).count;
  return out;
}
