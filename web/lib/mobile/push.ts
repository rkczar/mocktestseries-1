import "server-only";
import type { PushPreferences } from "@mts/api-contracts";
import { prisma } from "@/lib/prisma";
import { MobileApiError } from "@/lib/mobile/http";
import { MOBILE_SESSION_METHOD, mobileDeviceHash, type MobileStudent } from "@/lib/mobile/auth";
import { pushEnabled } from "@/lib/mobile/config";

/**
 * Mobile push via the Expo Push Service (the app registers Expo push tokens from
 * getExpoPushTokenAsync; Expo forwards to FCM/APNs). Server-side only. Nothing is
 * queued or sent unless MOBILE_PUSH_ENABLED=1, and nothing is sent unless
 * EXPO_ACCESS_TOKEN is set too (turn on "Enhanced push security" in the Expo
 * project so only token-authenticated sends are accepted; docs/MOBILE_PUSH.md).
 *
 *   enqueuePush(events)  → one MobilePushDelivery per (student, eventKey) — the unique
 *                          key makes every trigger idempotent — then dispatches them.
 *   dispatchDue()        → claims due rows (lease), checks preferences + live tokens,
 *                          sends in batches of 100, records tickets, backs off on
 *                          retryable errors, revokes DeviceNotRegistered tokens.
 *   checkReceipts()      → polls receipts for tickets older than 15 min (≤1000 ids/request).
 */
export const EXPO_SEND_URL = "https://exp.host/--/api/v2/push/send";
export const EXPO_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
const SEND_BATCH = 100;
const RECEIPT_BATCH = 1000;
const MAX_ATTEMPTS = 5;
const LEASE_MS = 5 * 60_000;
const RECEIPT_DELAY_MS = 15 * 60_000;
const DEFAULT_TTL_MS = 24 * 3_600_000;
const RETRYABLE = new Set(["MessageRateExceeded", "HTTP_429", "HTTP_5XX", "NETWORK"]);

export const PUSH_CATEGORIES = ["examAnnouncements", "testReminders", "results", "premiumAccess"] as const;
export type PushCategory = (typeof PUSH_CATEGORIES)[number];
const DEFAULT_PREFS: PushPreferences = { examAnnouncements: true, testReminders: true, results: true, premiumAccess: true };

function log(event: string, extra: Record<string, unknown> = {}) {
  console.error(`[mobile-push] ${JSON.stringify({ event, ...extra })}`);
}

// ─── Registration ──────────────────────────────────────────────────────────

export async function registerPushToken(student: MobileStudent, token: string, platform: "android" | "ios", installId: string) {
  const device = await prisma.studentDevice.findUnique({ where: { id: student.deviceId }, select: { deviceHash: true } });
  if (!device || device.deviceHash !== (await mobileDeviceHash(installId))) throw new MobileApiError("FORBIDDEN", "This install is not the signed-in device.", 403);
  // A token still bound to ANOTHER device with a live mobile session is never moved (stops token
  // hijack). It moves only once that binding is dead: revoked, device removed, or session ended
  // (e.g. the previous account on this phone logged out — logout revokes its tokens).
  const now = new Date();
  const held = await prisma.mobilePushToken.findFirst({
    where: { token, revokedAt: null, deviceId: { not: student.deviceId }, device: { active: true, sessions: { some: { method: MOBILE_SESSION_METHOD, revokedAt: null, expiresAt: { gt: now } } } } },
    select: { id: true },
  });
  if (held) throw new MobileApiError("FORBIDDEN", "This push token is registered to another signed-in device.", 403);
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

// ─── Preferences ───────────────────────────────────────────────────────────

export async function getPushPreferences(studentId: string): Promise<PushPreferences> {
  const row = await prisma.mobilePushPreference.findUnique({ where: { studentId } });
  return row ? { examAnnouncements: row.examAnnouncements, testReminders: row.testReminders, results: row.results, premiumAccess: row.premiumAccess } : { ...DEFAULT_PREFS };
}

export async function setPushPreferences(studentId: string, patch: Partial<PushPreferences>): Promise<PushPreferences> {
  await prisma.mobilePushPreference.upsert({ where: { studentId }, update: patch, create: { studentId, ...patch } });
  return getPushPreferences(studentId);
}

// ─── Queue + dispatch ──────────────────────────────────────────────────────

export interface PushEvent {
  studentId: string;
  /** Idempotency key: the same (student, eventKey) is never queued or sent twice. */
  eventKey: string;
  category: PushCategory;
  title: string;
  body: string;
  /** App path opened on tap (e.g. /results/<id>); null opens the Alerts tab. */
  link?: string | null;
}

/** Queues (deduped) and sends now. Never throws; returns how many rows were new. */
export async function enqueuePush(events: PushEvent[]): Promise<number> {
  if (!pushEnabled() || events.length === 0) return 0;
  try {
    const { count } = await prisma.mobilePushDelivery.createMany({
      data: events.map((e) => ({ studentId: e.studentId, eventKey: e.eventKey, category: e.category, title: e.title.slice(0, 200), body: e.body.slice(0, 1000), link: e.link ?? null })),
      skipDuplicates: true,
    });
    if (count) await dispatchDue({ eventKeys: [...new Set(events.map((e) => e.eventKey))] });
    return count;
  } catch (error) {
    log("enqueue-failed", { name: error instanceof Error ? error.name : typeof error });
    return 0;
  }
}

/** Students' tokens that may still receive pushes; tokens of revoked devices / ended sessions are revoked here. */
async function liveTokens(studentIds: string[]) {
  const now = new Date();
  await prisma.mobilePushToken.updateMany({
    where: {
      studentId: { in: studentIds },
      revokedAt: null,
      OR: [{ device: { active: false } }, { device: { sessions: { none: { method: MOBILE_SESSION_METHOD, revokedAt: null, expiresAt: { gt: now } } } } }],
    },
    data: { revokedAt: now },
  });
  return prisma.mobilePushToken.findMany({
    where: { studentId: { in: studentIds }, revokedAt: null, student: { status: "ACTIVE" } },
    select: { token: true, studentId: true },
  });
}

interface ExpoTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

/** POSTs one batch (≤100). Request-level failure → every message gets that error code. */
async function postBatch(messages: object[]): Promise<ExpoTicket[]> {
  try {
    const res = await fetch(EXPO_SEND_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}`,
      },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(10_000),
    });
    const code = res.status === 429 ? "HTTP_429" : res.status >= 500 ? "HTTP_5XX" : res.ok ? null : `HTTP_${res.status}`;
    const json = code ? null : ((await res.json().catch(() => null)) as { data?: ExpoTicket[] } | null);
    if (!code && Array.isArray(json?.data) && json.data.length === messages.length) return json.data;
    return messages.map(() => ({ status: "error" as const, details: { error: code ?? "BAD_RESPONSE" } }));
  } catch {
    return messages.map(() => ({ status: "error" as const, details: { error: "NETWORK" } }));
  }
}

/** Sends are refused without the Expo access token (enhanced push security). */
function sendAllowed(): boolean {
  if (process.env.EXPO_ACCESS_TOKEN) return true;
  log("send-skipped", { reason: "EXPO_ACCESS_TOKEN not set" });
  return false;
}

/**
 * When a queued push stops being worth sending: a Live CBT reminder ("remind:<mockId>:<startMs>")
 * at the test start, everything else 24 h after it was queued. Also sent to Expo as `expiration`.
 */
export function pushExpiry(r: { eventKey: string; createdAt: Date }): Date {
  const start = r.eventKey.startsWith("remind:") ? Number(r.eventKey.split(":")[2]) : NaN;
  return Number.isFinite(start) ? new Date(start) : new Date(r.createdAt.getTime() + DEFAULT_TTL_MS);
}

/** Marks queued rows past their expiry EXPIRED (never sent). Runs even while sends are refused. */
async function expireStale(now: Date): Promise<number> {
  const old = await prisma.mobilePushDelivery.updateMany({
    where: { status: "PENDING", eventKey: { not: { startsWith: "remind:" } }, createdAt: { lte: new Date(now.getTime() - DEFAULT_TTL_MS) } },
    data: { status: "EXPIRED", skipReason: "EXPIRED" },
  });
  const reminders = await prisma.mobilePushDelivery.findMany({ where: { status: "PENDING", eventKey: { startsWith: "remind:" } }, select: { id: true, eventKey: true, createdAt: true } });
  const late = reminders.filter((r) => pushExpiry(r) <= now).map((r) => r.id);
  const rem = late.length ? await prisma.mobilePushDelivery.updateMany({ where: { id: { in: late }, status: "PENDING" }, data: { status: "EXPIRED", skipReason: "EXPIRED" } }) : { count: 0 };
  return old.count + rem.count;
}

const backoff = (attempts: number) => new Date(Date.now() + 60_000 * 2 ** Math.min(attempts, 6));

/**
 * Sends every due delivery (optionally only some eventKeys). Safe to run
 * concurrently: each row is claimed with a lease before any network call.
 */
export async function dispatchDue(opts: { eventKeys?: string[]; limit?: number } = {}) {
  const stats = { claimed: 0, sent: 0, skipped: 0, retry: 0, failed: 0, messages: 0, expired: 0 };
  if (!pushEnabled()) return stats;
  const now = new Date();
  stats.expired = await expireStale(now);
  if (!sendAllowed()) return stats; // rows stay PENDING until configured (or until they expire)
  const lease = new Date(Date.now() + LEASE_MS); // this run's ownership mark
  const due = await prisma.mobilePushDelivery.findMany({
    where: { status: { in: ["PENDING", "SENDING"] }, nextAttemptAt: { lte: now }, ...(opts.eventKeys ? { eventKey: { in: opts.eventKeys } } : {}) },
    orderBy: { nextAttemptAt: "asc" },
    take: opts.limit ?? 1000,
    select: { id: true, studentId: true, eventKey: true, category: true, title: true, body: true, link: true, attempts: true, createdAt: true },
  });
  const rows: typeof due = [];
  for (const d of due) {
    if (pushExpiry(d) <= now) {
      // SENDING rows whose lease lapsed (crashed run) are not covered by expireStale.
      const { count } = await prisma.mobilePushDelivery.updateMany({ where: { id: d.id, status: { in: ["PENDING", "SENDING"] }, nextAttemptAt: { lte: now } }, data: { status: "EXPIRED", skipReason: "EXPIRED" } });
      stats.expired += count;
      continue;
    }
    const { count } = await prisma.mobilePushDelivery.updateMany({
      where: { id: d.id, status: { in: ["PENDING", "SENDING"] }, nextAttemptAt: { lte: now } },
      data: { status: "SENDING", nextAttemptAt: lease, attempts: { increment: 1 } },
    });
    if (count) rows.push({ ...d, attempts: d.attempts + 1 });
  }
  stats.claimed = rows.length;
  if (!rows.length) return stats;

  const studentIds = [...new Set(rows.map((r) => r.studentId))];
  const [prefRows, tokens, okTickets] = await Promise.all([
    prisma.mobilePushPreference.findMany({ where: { studentId: { in: studentIds } } }),
    liveTokens(studentIds),
    prisma.mobilePushTicket.findMany({ where: { deliveryId: { in: rows.map((r) => r.id) }, status: { in: ["OK", "DELIVERED"] } }, select: { deliveryId: true, token: true } }),
  ]);
  const prefs = new Map(prefRows.map((p) => [p.studentId, p as unknown as PushPreferences]));
  const alreadyOk = new Set(okTickets.map((t) => `${t.deliveryId}|${t.token}`));

  type Msg = { deliveryId: string; token: string; payload: object };
  const msgs: Msg[] = [];
  const outcome = new Map<string, { ok: number; retry: number; fail: number; prior: number }>();
  for (const r of rows) {
    const o = { ok: 0, retry: 0, fail: 0, prior: 0 };
    outcome.set(r.id, o);
    if (!(prefs.get(r.studentId) ?? DEFAULT_PREFS)[r.category as PushCategory]) continue; // finalised below as SKIPPED
    for (const t of tokens) {
      if (t.studentId !== r.studentId) continue;
      if (alreadyOk.has(`${r.id}|${t.token}`)) {
        o.prior++;
        continue;
      }
      msgs.push({
        deliveryId: r.id,
        token: t.token,
        // notificationId = the Alerts item to mark read on tap: the announcement itself for "ann:<id>" events.
        payload: { to: t.token, title: r.title, body: r.body, data: { link: r.link ?? "/notifications", notificationId: r.eventKey.startsWith("ann:") ? r.eventKey.slice(4) : r.id }, sound: "default", channelId: "default", priority: "high", expiration: Math.floor(pushExpiry(r).getTime() / 1000) },
      });
    }
  }

  const dead = new Set<string>();
  for (let i = 0; i < msgs.length; i += SEND_BATCH) {
    const batch = msgs.slice(i, i + SEND_BATCH);
    const tickets = await postBatch(batch.map((m) => m.payload));
    stats.messages += batch.length;
    const rowsToCreate: { deliveryId: string; token: string; ticketId: string | null; status: string; error: string | null }[] = [];
    tickets.forEach((t, k) => {
      const m = batch[k];
      const o = outcome.get(m.deliveryId)!;
      const err = t.status === "ok" ? null : (t.details?.error ?? "UNKNOWN");
      if (!err) o.ok++;
      else if (RETRYABLE.has(err)) o.retry++;
      else o.fail++;
      if (err === "DeviceNotRegistered") dead.add(m.token);
      if (!err || !RETRYABLE.has(err)) rowsToCreate.push({ deliveryId: m.deliveryId, token: m.token, ticketId: t.id ?? null, status: err ? "ERROR" : "OK", error: err });
    });
    if (rowsToCreate.length) await prisma.mobilePushTicket.createMany({ data: rowsToCreate, skipDuplicates: true });
  }
  if (dead.size) await prisma.mobilePushToken.updateMany({ where: { token: { in: [...dead] } }, data: { revokedAt: new Date() } });

  for (const r of rows) {
    const o = outcome.get(r.id)!;
    const prefOff = !(prefs.get(r.studentId) ?? DEFAULT_PREFS)[r.category as PushCategory];
    let data: { status: string; skipReason?: string | null; nextAttemptAt?: Date };
    if (prefOff) data = { status: "SKIPPED", skipReason: "PREFERENCE_OFF" };
    else if (o.retry && r.attempts < MAX_ATTEMPTS) data = { status: "PENDING", nextAttemptAt: backoff(r.attempts) };
    else if (o.ok + o.prior > 0) data = { status: "SENT", skipReason: null };
    else if (o.retry + o.fail > 0) data = { status: "FAILED", skipReason: o.retry ? "RETRIES_EXHAUSTED" : "ALL_TOKENS_FAILED" };
    else data = { status: "SKIPPED", skipReason: "NO_TOKEN" };
    // Only while this run still owns the lease; otherwise another run has taken the row over.
    const { count } = await prisma.mobilePushDelivery.updateMany({ where: { id: r.id, status: "SENDING", nextAttemptAt: lease }, data });
    if (!count) {
      log("lease-lost", { deliveryId: r.id });
      continue;
    }
    const key = data.status === "SENT" ? "sent" : data.status === "SKIPPED" ? "skipped" : data.status === "PENDING" ? "retry" : "failed";
    stats[key]++;
  }
  return stats;
}

/**
 * Polls Expo receipts for OK tickets older than 15 minutes. DeviceNotRegistered
 * revokes the token; MessageRateExceeded re-queues that delivery (that token
 * has no OK ticket any more, so only it is re-sent).
 */
export async function checkReceipts(opts: { olderThanMs?: number } = {}) {
  const stats = { checked: 0, delivered: 0, errors: 0, requeued: 0 };
  if (!pushEnabled() || !sendAllowed()) return stats;
  const tickets = await prisma.mobilePushTicket.findMany({
    where: { status: "OK", ticketId: { not: null }, createdAt: { lte: new Date(Date.now() - (opts.olderThanMs ?? RECEIPT_DELAY_MS)) } },
    orderBy: { createdAt: "asc" },
    take: 5000,
    select: { id: true, ticketId: true, token: true, deliveryId: true },
  });
  for (let i = 0; i < tickets.length; i += RECEIPT_BATCH) {
    const batch = tickets.slice(i, i + RECEIPT_BATCH);
    let receipts: Record<string, { status: string; details?: { error?: string } }> = {};
    try {
      const res = await fetch(EXPO_RECEIPTS_URL, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` },
        body: JSON.stringify({ ids: batch.map((t) => t.ticketId) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue; // next run retries
      receipts = ((await res.json()) as { data?: typeof receipts }).data ?? {};
    } catch {
      continue;
    }
    const now = new Date();
    const dead: string[] = [];
    const requeue = new Set<string>();
    for (const t of batch) {
      const r = receipts[t.ticketId!];
      if (!r) continue; // not ready yet (or expired after 24 h — then marked below by age)
      stats.checked++;
      const err = r.status === "ok" ? null : (r.details?.error ?? "UNKNOWN");
      await prisma.mobilePushTicket.update({ where: { id: t.id }, data: { status: err ? "ERROR" : "DELIVERED", error: err, receiptCheckedAt: now } });
      if (!err) stats.delivered++;
      else stats.errors++;
      if (err === "DeviceNotRegistered") dead.push(t.token);
      if (err === "MessageRateExceeded") requeue.add(t.deliveryId);
    }
    if (dead.length) await prisma.mobilePushToken.updateMany({ where: { token: { in: dead } }, data: { revokedAt: now } });
    if (requeue.size) {
      const r = await prisma.mobilePushDelivery.updateMany({ where: { id: { in: [...requeue] }, attempts: { lt: MAX_ATTEMPTS } }, data: { status: "PENDING", nextAttemptAt: backoff(1) } });
      stats.requeued += r.count;
    }
  }
  // Expo keeps receipts 24 h; older unchecked tickets can never be confirmed.
  await prisma.mobilePushTicket.updateMany({ where: { status: "OK", createdAt: { lt: new Date(Date.now() - 24 * 3_600_000) } }, data: { status: "UNCONFIRMED" } });
  return stats;
}
