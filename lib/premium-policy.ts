import "server-only";
import { prisma } from "@/lib/prisma";

/**
 * Free Access & Trial policy — Admin → Payments → Free Access & Trial,
 * stored in the existing `Setting` table under `access.premium_policy` so it
 * changes without a deploy. No row = enforcement OFF = today's access rules
 * exactly (lib/payments/access.ts falls through to the legacy product rules).
 *
 * When enforcement is ON (and the policy is complete: an exam and at least
 * one Premium product), content of the policy exam is decided ONLY by:
 *   1. the admin-selected free offerings (one PYQ, one Mock Test, one fixed
 *      Subject Mock Test, optional free Live CBT tests) → open to every
 *      signed-in student;
 *   2. an active paid entitlement on a Premium product (it unlocks every
 *      test of the exam) or on a product that covers the item itself (e.g.
 *      an individual Mock Test purchase);
 *   3. an active one-time Premium Trial (lib/premium-trial.ts).
 * Everything else is locked. Legacy per-test FREE flags and FREE products
 * are ignored for that exam while enforcement is ON — switching it OFF
 * restores them untouched (nothing here writes to tests or products).
 */

export const PREMIUM_POLICY_KEY = "access.premium_policy";
const CACHE_TTL_MS = 5_000;

export type ReminderKind = "started" | "h24" | "h6" | "h1" | "expired";
export const REMINDER_KINDS: ReminderKind[] = ["started", "h24", "h6", "h1", "expired"];

export interface PremiumPolicy {
  enforcementEnabled: boolean;
  /** ISO instant enforcement was last switched ON. Attempts started earlier may finish (grace rules). */
  enforcedSince: string | null;
  examId: string | null;
  /** Products whose active entitlement counts as Premium (unlocks every test of the exam). */
  premiumProductIds: string[];
  freePyqId: string | null;
  /** Additional free PYQ papers (exam policies, e.g. UPSC CMS 2026 Paper I + II). The primary policy leaves this empty. */
  freePyqIds: string[];
  freeMockTestId: string | null;
  freeSubjectMockTestId: string | null;
  /** Extra Live CBT tests (enrollment-enabled mocks) that stay free; every other Live CBT is Premium. */
  freeLiveCbtMockTestIds: string[];
  trialEnabled: boolean;
  trialHours: number;
  /** Only students with a verified mobile may start a trial (one trial per number). */
  requireVerifiedMobile: boolean;
  /** Untimed attempts started before a cut-off (trial end / enforcement start) may continue this long after it. */
  attemptGraceMinutes: number;
  popups: { welcome: boolean; activeDaily: boolean; expired: boolean; expiredEveryDays: number };
  reminders: Record<ReminderKind, boolean>;
  /** "YYYY-MM-DD" (IST). Premium plans listed in tillExamProductIds run until the end of this day. Null = not configured. */
  examDate: string | null;
  tillExamProductIds: string[];
  updatedAt: string | null;
  updatedBy: string | null;
}

export const DEFAULT_PREMIUM_POLICY: PremiumPolicy = {
  enforcementEnabled: false,
  enforcedSince: null,
  examId: null,
  premiumProductIds: [],
  freePyqId: null,
  freePyqIds: [],
  freeMockTestId: null,
  freeSubjectMockTestId: null,
  freeLiveCbtMockTestIds: [],
  trialEnabled: false,
  // Fallback only when the saved row has no valid value; the saved Admin value always wins.
  trialHours: 12,
  requireVerifiedMobile: true,
  attemptGraceMinutes: 60,
  popups: { welcome: true, activeDaily: true, expired: true, expiredEveryDays: 1 },
  reminders: { started: true, h24: true, h6: true, h1: true, expired: true },
  examDate: null,
  tillExamProductIds: [],
  updatedAt: null,
  updatedBy: null,
};

export const TRIAL_HOURS_MIN = 1;
export const TRIAL_HOURS_MAX = 168;
export const GRACE_MINUTES_MAX = 24 * 60;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const strOrNull = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 64) : null);
const strList = (v: unknown, max = 20) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim().slice(0, 64)))].slice(0, max) : [];
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const int = (v: unknown, d: number, min: number, max: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : d;

/** Tolerant parse: any missing/invalid field falls back to its default, so a bad row can never crash access checks. */
export function parsePremiumPolicy(raw: unknown): PremiumPolicy {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_PREMIUM_POLICY;
  const popups = (r.popups && typeof r.popups === "object" ? r.popups : {}) as Record<string, unknown>;
  const reminders = (r.reminders && typeof r.reminders === "object" ? r.reminders : {}) as Record<string, unknown>;
  const enforcedSince = strOrNull(r.enforcedSince);
  const examDate = typeof r.examDate === "string" && DATE_RE.test(r.examDate) ? r.examDate : null;
  return {
    enforcementEnabled: r.enforcementEnabled === true,
    enforcedSince: enforcedSince && !Number.isNaN(Date.parse(enforcedSince)) ? enforcedSince : null,
    examId: strOrNull(r.examId),
    premiumProductIds: strList(r.premiumProductIds),
    freePyqId: strOrNull(r.freePyqId),
    freePyqIds: strList(r.freePyqIds),
    freeMockTestId: strOrNull(r.freeMockTestId),
    freeSubjectMockTestId: strOrNull(r.freeSubjectMockTestId),
    freeLiveCbtMockTestIds: strList(r.freeLiveCbtMockTestIds),
    trialEnabled: r.trialEnabled === true,
    trialHours: int(r.trialHours, d.trialHours, TRIAL_HOURS_MIN, TRIAL_HOURS_MAX),
    requireVerifiedMobile: bool(r.requireVerifiedMobile, d.requireVerifiedMobile),
    attemptGraceMinutes: int(r.attemptGraceMinutes, d.attemptGraceMinutes, 0, GRACE_MINUTES_MAX),
    popups: {
      welcome: bool(popups.welcome, d.popups.welcome),
      activeDaily: bool(popups.activeDaily, d.popups.activeDaily),
      expired: bool(popups.expired, d.popups.expired),
      expiredEveryDays: int(popups.expiredEveryDays, d.popups.expiredEveryDays, 1, 30),
    },
    reminders: Object.fromEntries(REMINDER_KINDS.map((k) => [k, bool(reminders[k], d.reminders[k])])) as Record<ReminderKind, boolean>,
    examDate,
    tillExamProductIds: strList(r.tillExamProductIds),
    updatedAt: strOrNull(r.updatedAt),
    updatedBy: strOrNull(r.updatedBy),
  };
}

/** The slice of the policy the access engine needs, with the "is it really in force" decision made once. */
export interface PremiumPolicyRuntime {
  active: boolean;
  examId: string;
  premiumProductIds: ReadonlySet<string>;
  freePyqId: string | null;
  freePyqIds: ReadonlySet<string>;
  freeMockTestIds: ReadonlySet<string>;
  enforcedSince: Date | null;
  attemptGraceMinutes: number;
  trialEnabled: boolean;
}

/** Enforcement is in force only when switched ON AND complete — a half-configured policy never locks anything. */
export function isPolicyComplete(p: PremiumPolicy): boolean {
  return Boolean(p.examId) && p.premiumProductIds.length > 0;
}

export function toPolicyRuntime(p: PremiumPolicy): PremiumPolicyRuntime | null {
  if (!p.enforcementEnabled || !isPolicyComplete(p)) return null;
  const free = [p.freeMockTestId, p.freeSubjectMockTestId, ...p.freeLiveCbtMockTestIds].filter((x): x is string => Boolean(x));
  return {
    active: true,
    examId: p.examId!,
    premiumProductIds: new Set(p.premiumProductIds),
    freePyqId: p.freePyqId,
    freePyqIds: new Set(p.freePyqIds),
    freeMockTestIds: new Set(free),
    enforcedSince: p.enforcedSince ? new Date(p.enforcedSince) : null,
    attemptGraceMinutes: p.attemptGraceMinutes,
    trialEnabled: p.trialEnabled,
  };
}

let cache: { at: number; value: PremiumPolicy } | null = null;

export function bumpPremiumPolicyCache() {
  cache = null;
  examCache = null;
}

/**
 * Cached 5s per worker, like payments.mode — both PM2 workers converge within
 * that window after a change. `fresh` skips the cache (one indexed read): used
 * where a stale value would be persisted, e.g. a new trial's expiry.
 */
export async function getPremiumPolicy(opts: { fresh?: boolean } = {}): Promise<PremiumPolicy> {
  if (!opts.fresh && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  const row = await prisma.setting.findUnique({ where: { key: PREMIUM_POLICY_KEY } });
  const value = parsePremiumPolicy(row?.value ?? null);
  cache = { at: Date.now(), value };
  return value;
}

export async function getPremiumPolicyRuntime(): Promise<PremiumPolicyRuntime | null> {
  return toPolicyRuntime(await getPremiumPolicy());
}

export async function savePremiumPolicy(next: PremiumPolicy, actorId: string | undefined): Promise<PremiumPolicy> {
  const value = { ...next, updatedAt: new Date().toISOString(), updatedBy: actorId ?? null };
  const json = JSON.parse(JSON.stringify(value)) as object;
  await prisma.setting.upsert({ where: { key: PREMIUM_POLICY_KEY }, update: { value: json }, create: { key: PREMIUM_POLICY_KEY, value: json } });
  bumpPremiumPolicyCache();
  return value;
}

/**
 * Exam policies: one extra Setting row per additional exam
 * (`access.premium_policy.exam.<examId>`), same JSON shape and parser as the
 * primary row. An exam policy may run its own Free Trial (one per student per
 * exam, offered from that exam's Premium lock) and its own "Till Exam" date and
 * plans; popups and reminders stay with the primary row and are always OFF
 * here, so the primary policy (RUHS) behaves exactly as before. A row whose exam is the
 * primary policy's exam is ignored (the primary row wins).
 */
export const EXAM_POLICY_KEY_PREFIX = `${PREMIUM_POLICY_KEY}.exam.`;

export function examPolicyKey(examId: string): string {
  return `${EXAM_POLICY_KEY_PREFIX}${examId}`;
}

/** Parse an exam-policy row: exam fixed by the key, popups and reminders forced off. */
export function parseExamPolicy(examId: string, raw: unknown): PremiumPolicy {
  const p = parsePremiumPolicy(raw);
  return {
    ...p,
    examId,
    popups: { ...p.popups, welcome: false, activeDaily: false, expired: false },
    reminders: Object.fromEntries(REMINDER_KINDS.map((k) => [k, false])) as Record<ReminderKind, boolean>,
  };
}

let examCache: { at: number; value: Map<string, PremiumPolicy> } | null = null;

/** Every exam-policy row (not the primary), keyed by exam id. Cached like the primary policy. */
export async function getExamPolicies(opts: { fresh?: boolean } = {}): Promise<Map<string, PremiumPolicy>> {
  if (!opts.fresh && examCache && Date.now() - examCache.at < CACHE_TTL_MS) return examCache.value;
  const rows = await prisma.setting.findMany({ where: { key: { startsWith: EXAM_POLICY_KEY_PREFIX } } });
  const value = new Map<string, PremiumPolicy>();
  for (const r of rows) {
    const examId = r.key.slice(EXAM_POLICY_KEY_PREFIX.length).trim();
    if (examId) value.set(examId, parseExamPolicy(examId, r.value));
  }
  examCache = { at: Date.now(), value };
  return value;
}

/** Runtimes of the exam policies in force, excluding the primary policy's exam. */
export async function getExamPolicyRuntimes(primary?: PremiumPolicyRuntime | null): Promise<Map<string, PremiumPolicyRuntime>> {
  // The primary policy's stored exam is never governed by an exam-policy row, even while its enforcement is OFF.
  const primaryExamId = primary?.examId ?? (await getPremiumPolicy()).examId;
  const out = new Map<string, PremiumPolicyRuntime>();
  for (const [examId, p] of await getExamPolicies()) {
    if (examId === primaryExamId) continue;
    const rt = toPolicyRuntime(p);
    if (rt) out.set(examId, rt);
  }
  return out;
}

/** The policy that governs `examId`: the primary one if it is that exam's, else its exam policy (may be unset/default). */
export async function getPolicyForExam(examId: string, opts: { fresh?: boolean } = {}): Promise<PremiumPolicy> {
  const primary = await getPremiumPolicy(opts);
  if (primary.examId === examId) return primary;
  return (await getExamPolicies(opts)).get(examId) ?? parseExamPolicy(examId, null);
}

export async function saveExamPolicy(examId: string, next: PremiumPolicy, actorId: string | undefined): Promise<PremiumPolicy> {
  const value = { ...parseExamPolicy(examId, next), updatedAt: new Date().toISOString(), updatedBy: actorId ?? null };
  const json = JSON.parse(JSON.stringify(value)) as object;
  const key = examPolicyKey(examId);
  await prisma.setting.upsert({ where: { key }, update: { value: json }, create: { key, value: json } });
  examCache = null;
  return value;
}

/**
 * End of the configured exam day in IST (23:59:59.999 IST) as a UTC instant,
 * or null when no exam date is configured. "Till Exam" access runs until
 * this instant — the whole exam day is included.
 */
export function examDayEnd(examDate: string | null): Date | null {
  if (!examDate || !DATE_RE.test(examDate)) return null;
  const d = new Date(`${examDate}T23:59:59.999+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Is `productId` sold as "Till Exam" right now: listed, an exam date is configured,
 * and that exam day has not ended yet (a passed date never shows the label).
 */
export function isTillExamProduct(policy: PremiumPolicy, productId: string, now: Date = new Date()): boolean {
  const end = examDayEnd(policy.examDate);
  return policy.tillExamProductIds.includes(productId) && end !== null && end > now;
}

export const TILL_EXAM_LABEL = "Till Exam";
export const TILL_EXAM_SUPPORT_TEXT = "Full Premium Access Until RUHS MO 2026 Exam";
/** Till-Exam note: the primary (RUHS) text unchanged; another exam's plan names that exam (e.g. "UPSC CMS 2027"). */
export function tillExamSupportText(otherExamLabel: string | null): string {
  return otherExamLabel ? `Full Premium Access Until ${otherExamLabel} Exam` : TILL_EXAM_SUPPORT_TEXT;
}
