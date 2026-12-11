import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { pushEnabled } from "@/lib/mobile/config";
import { MOBILE_SESSION_METHOD } from "@/lib/mobile/auth";
import { enqueuePush } from "@/lib/mobile/push";

/**
 * Admin → Mobile App → Notifications (MASTER_ADMIN). Composer + audience preview + delivery log.
 * Drafts are NOT persisted: MobilePushDelivery is per-student and every row is listed in the
 * student's in-app Alerts (lib/mobile/catalog.ts), so a "DRAFT" row there would leak to students.
 * Sending goes through enqueuePush only when every gate in sendBlockedReason() passes.
 */
export const TITLE_MAX = 65;
export const BODY_MAX = 240;
// Same rule as app/src/features/app/deep-link.ts (IN_APP + safeAppPath): the app ignores anything else.
const IN_APP = /^\/(results|test|premium|tests|exams|notifications|leaderboard|settings)(\/|$|\?)/;
export function safeDeepLink(link: string): string | null {
  if (link.length > 300 || !IN_APP.test(link)) return null;
  return /\/\/|\\|\.\.|:/.test(link) ? null : link;
}

export type Audience = { kind: "all" } | { kind: "exam"; examId: string } | { kind: "student"; studentId: string };
export interface Composer {
  title: string;
  body: string;
  link: string | null;
  audience: Audience;
}

export function parseComposer(fd: FormData): { composer?: Composer; errors: string[] } {
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  const errors: string[] = [];
  const title = s("title");
  const body = s("body");
  const rawLink = s("link");
  if (!title || title.length > TITLE_MAX) errors.push(`Title is required (max ${TITLE_MAX} characters).`);
  if (!body || body.length > BODY_MAX) errors.push(`Body is required (max ${BODY_MAX} characters).`);
  const link = rawLink ? safeDeepLink(rawLink) : null;
  if (rawLink && !link) errors.push("Deep link must be an in-app path (/results, /test, /premium, /tests, /exams, /notifications, /leaderboard, /settings).");
  const kind = s("audience");
  let audience: Audience | null = null;
  if (kind === "all") audience = { kind };
  else if (kind === "exam" && s("examId")) audience = { kind, examId: s("examId") };
  else if (kind === "student" && s("studentId")) audience = { kind, studentId: s("studentId") };
  else errors.push("Choose an audience (an exam or a student id where needed).");
  return errors.length ? { errors } : { composer: { title, body, link, audience: audience! }, errors };
}

/** Same liveness as dispatchDue (active device + live mobile session): live push tokens of ACTIVE students in the audience who have NOT turned announcements off. */
export async function audienceTokens(a: Audience) {
  const student =
    a.kind === "exam" ? { examEnrollments: { some: { examId: a.examId } } } : a.kind === "student" ? { OR: [{ id: a.studentId }, { studentId: a.studentId }] } : {};
  return prisma.mobilePushToken.findMany({
    where: { revokedAt: null, device: { active: true, sessions: { some: { method: MOBILE_SESSION_METHOD, revokedAt: null, expiresAt: { gt: new Date() } } } }, student: { is: { status: "ACTIVE", ...student, NOT: { mobilePushPreference: { is: { examAnnouncements: false } } } } } },
    select: { studentId: true },
  });
}

export async function audiencePreview(a: Audience) {
  const tokens = await audienceTokens(a);
  return { devices: tokens.length, students: new Set(tokens.map((t) => t.studentId)).size };
}

/** Every gate the Send action enforces; null = allowed. The UI shows the same reason. */
export function sendBlockedReason(devices: number, confirm?: string): string | null {
  if (!pushEnabled()) return "Sending is off (MOBILE_PUSH_ENABLED is not 1).";
  if (!process.env.EXPO_ACCESS_TOKEN) return "Sending is off (Expo push credentials are not configured).";
  if (devices < 1) return "No recipient devices.";
  if (devices > 1 && process.env.MOBILE_PUSH_BULK_ENABLED !== "1") return "Bulk sends (more than 1 device) need owner approval (MOBILE_PUSH_BULK_ENABLED=1).";
  if (confirm !== undefined && confirm !== String(devices)) return `Type the recipient count (${devices}) to confirm.`;
  return null;
}

/** Re-counts server-side and re-checks every gate before anything is queued. */
export async function sendAdminPush(c: Composer, confirm: string, actorId: string | undefined, now = new Date()): Promise<{ queued: number } | { error: string }> {
  const tokens = await audienceTokens(c.audience);
  const blocked = sendBlockedReason(tokens.length, confirm);
  if (blocked) return { error: blocked };
  // Same message to the same audience on the same UTC day = same eventKey, so a re-submit (Back + Send,
  // retry after a timeout) is absorbed by the (studentId, eventKey) unique key instead of sending twice (QA29 P2-1).
  const eventKey = `admin:${now.toISOString().slice(0, 10)}:${createHash("sha256").update(JSON.stringify([c.title, c.body, c.link ?? null, c.audience])).digest("hex").slice(0, 24)}`;
  const ids = [...new Set(tokens.map((t) => t.studentId))];
  // examAnnouncements = the opt-out the preview respected (dispatchDue re-checks it).
  const queued = await enqueuePush(ids.map((studentId) => ({ studentId, eventKey, category: "examAnnouncements", title: c.title, body: c.body, link: c.link })));
  await prisma.auditLog.create({
    data: { actorId: actorId || null, action: "MOBILE_PUSH_SENT", entityType: "MobilePushDelivery", entityId: eventKey, metadata: { audience: c.audience, devices: tokens.length, students: ids.length, queued, title: c.title } },
  });
  return { queued };
}

export async function deliveryLog() {
  const rows = await prisma.mobilePushDelivery.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, eventKey: true, category: true, title: true, status: true, skipReason: true, attempts: true, createdAt: true, student: { select: { studentId: true } }, tickets: { select: { status: true, error: true } } },
  });
  return rows.map(({ tickets, student, ...r }) => ({
    ...r,
    studentId: student.studentId,
    ok: tickets.filter((t) => t.status === "OK" || t.status === "DELIVERED").length,
    errors: [...new Set(tickets.map((t) => t.error).filter(Boolean))].join(", "),
    ticketCount: tickets.length,
  }));
}
