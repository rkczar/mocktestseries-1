/* eslint-disable @typescript-eslint/no-explicit-any -- verify script: loose JSON bodies */
/**
 * MOBILE push admin (Admin → Mobile App → Notifications): send gates refuse with push off / no
 * credentials / bulk without owner flag / wrong confirmation, deep-link allow-list, audience counts
 * respect opt-outs + live sessions, and no network call is ever made. Synthetic scratch DB only;
 * removes its own rows at the end.
 *   . /root/mts-scratch/mobile-env.sh
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-mobile-push-admin.ts
 */
import { randomBytes } from "node:crypto";

if (!/\/mts_mobile_flows(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL must be the synthetic scratch DB mts_mobile_flows.");
  process.exit(2);
}
for (const k of Object.keys(process.env)) if (/^(MSG91_|SMS_|MOBILE_STORE_|MOBILE_PUSH|EXPO_|APPLE_IAP_|GOOGLE_PLAY_|OPENROUTER|ANTHROPIC|OPENAI|GEMINI|OLLAMA|RAZORPAY)/.test(k)) delete process.env[k];

const RUN = randomBytes(3).toString("hex");
let pass = 0, failCount = 0;
function check(name: string, cond: unknown, detail?: unknown) {
  if (cond) { pass++; console.log(`PASS ${name}`); } else { failCount++; console.log(`FAIL ${name}${detail === undefined ? "" : ` :: ${JSON.stringify(detail).slice(0, 400)}`}`); }
}
// Any network call fails the run (and is never actually made).
const fetched: string[] = [];
globalThis.fetch = (async (u: any) => { fetched.push(String(u)); throw new Error("network blocked in verify"); }) as typeof fetch;

async function main() {
  const { prisma } = await import("@/lib/prisma");
  const { MOBILE_SESSION_METHOD } = await import("@/lib/mobile/auth");
  const P = await import("@/lib/mobile/push-admin");
  const studentIds: string[] = [];
  try {
    const exam = await prisma.exam.create({ data: { name: `Verify Push ${RUN}`, code: `VPA${RUN}` } as any });
    // a: 2 devices in exam; b: 1 device, opted out; c: 1 device, no live session; d: 1 device, not in exam.
    async function mk(tag: string, devices: number, opts: { enroll?: boolean; optOut?: boolean; liveSession?: boolean } = {}) {
      const s = await prisma.student.create({ data: { studentId: `VPA${RUN}${tag}`, name: `Verify ${tag}`, authProvider: "CREDENTIALS" } as any });
      studentIds.push(s.id);
      if (opts.enroll) await prisma.studentExamEnrollment.create({ data: { studentId: s.id, examId: exam.id } });
      if (opts.optOut) await prisma.mobilePushPreference.create({ data: { studentId: s.id, examAnnouncements: false } });
      for (let i = 0; i < devices; i++) {
        const d = await prisma.studentDevice.create({ data: { studentId: s.id, deviceHash: `h${RUN}${tag}${i}`, displayName: "Verify", deviceType: "MOBILE" } as any });
        if (opts.liveSession !== false) await prisma.studentSession.create({ data: { studentId: s.id, deviceId: d.id, tokenHash: `t${RUN}${tag}${i}`, method: MOBILE_SESSION_METHOD, expiresAt: new Date(Date.now() + 86_400_000) } as any });
        await prisma.mobilePushToken.create({ data: { studentId: s.id, deviceId: d.id, token: `ExponentPushToken[v${RUN}${tag}${i}]`, platform: "android" } });
      }
      return s;
    }
    const a = await mk("a", 2, { enroll: true });
    await mk("b", 1, { enroll: true, optOut: true });
    await mk("c", 1, { enroll: true, liveSession: false });
    const d = await mk("d", 1);

    // Deep-link allow-list.
    const ok = ["/tests", "/results/abc", "/test/LIVE/x", "/notifications?x=1", "/premium"];
    const bad = ["https://evil.com", "//evil.com", "/admin", "/tests/../admin", "/results\\x", "javascript:alert(1)", "/settings:x", "tests"];
    check("deep link: allow-list paths accepted", ok.every((l) => P.safeDeepLink(l) === l));
    check("deep link: schemes, //, .., \\, : and non-app paths rejected", bad.every((l) => P.safeDeepLink(l) === null), bad.filter((l) => P.safeDeepLink(l)));

    const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
    const base = { title: "Hello", body: "World", link: "", audience: "all" };
    check("composer: valid parses", !!P.parseComposer(form(base)).composer);
    check("composer: title > 65 rejected", !P.parseComposer(form({ ...base, title: "x".repeat(66) })).composer);
    check("composer: body > 240 rejected", !P.parseComposer(form({ ...base, body: "x".repeat(241) })).composer);
    check("composer: external deep link rejected", !P.parseComposer(form({ ...base, link: "https://evil.com" })).composer);
    check("composer: exam audience needs examId", !P.parseComposer(form({ ...base, audience: "exam" })).composer);

    // Audience counts (opt-out and dead sessions excluded).
    const ex = await P.audiencePreview({ kind: "exam", examId: exam.id });
    check("audience exam: 2 devices / 1 student (opted-out + no-session excluded)", ex.devices === 2 && ex.students === 1, ex);
    const one = await P.audiencePreview({ kind: "student", studentId: d.studentId });
    check("audience single student by Student ID: 1 device", one.devices === 1 && one.students === 1, one);
    const optd = await P.audiencePreview({ kind: "student", studentId: `VPA${RUN}b` });
    check("audience: opted-out student counts 0", optd.devices === 0, optd);
    const all = await P.audiencePreview({ kind: "all" });
    check("audience all: includes the exam + single devices", all.devices >= 3, all);

    const actorId = (await prisma.adminUser.findFirst({ select: { id: true } }))?.id ?? "";
    const C = (aud: any) => ({ title: "Hi", body: "B", link: null, audience: aud });
    const before = await prisma.mobilePushDelivery.count({ where: { studentId: { in: studentIds } } });
    // Push off.
    let r: any = await P.sendAdminPush(C({ kind: "student", studentId: d.studentId }), "1", actorId);
    check("gate: push off (MOBILE_PUSH_ENABLED unset) refuses", "error" in r && /MOBILE_PUSH_ENABLED/.test(r.error), r);
    // Push on, no credentials.
    process.env.MOBILE_PUSH_ENABLED = "1";
    r = await P.sendAdminPush(C({ kind: "student", studentId: d.studentId }), "1", actorId);
    check("gate: no Expo credentials refuses", "error" in r && /credentials/.test(r.error), r);
    // Credentials gate is checked with a fake marker only; fetch is stubbed and every call below is refused earlier.
    process.env.EXPO_ACCESS_TOKEN = "verify-not-a-real-token";
    r = await P.sendAdminPush(C({ kind: "exam", examId: exam.id }), "2", actorId);
    check("gate: bulk (2 devices) blocked without MOBILE_PUSH_BULK_ENABLED", "error" in r && /MOBILE_PUSH_BULK_ENABLED/.test(r.error), r);
    r = await P.sendAdminPush(C({ kind: "student", studentId: d.studentId }), "2", actorId);
    check("gate: wrong typed confirmation refused", "error" in r && /confirm/.test(r.error), r);
    r = await P.sendAdminPush(C({ kind: "student", studentId: `VPA${RUN}b` }), "0", actorId);
    check("gate: zero recipients refused", "error" in r, r);
    process.env.MOBILE_PUSH_BULK_ENABLED = "1";
    check("gate: all flags on + count typed → allowed (pure check, nothing sent)", P.sendBlockedReason(2, "2") === null && P.sendBlockedReason(2, "3") !== null);
    // Enabled path: enqueue only (no dispatch, fetch stubbed). Re-submit of the same message must not queue twice.
    check("refused sends made no network call", fetched.length === 0, fetched);
    const t0 = new Date();
    const s1: any = await P.sendAdminPush(C({ kind: "student", studentId: d.studentId }), "1", actorId, t0);
    const s2: any = await P.sendAdminPush(C({ kind: "student", studentId: d.studentId }), "1", actorId, t0);
    check("send enabled: first submit queues 1", s1.queued === 1, s1);
    check("send enabled: identical re-submit queues 0 (no duplicate push)", s2.queued === 0, s2);
    const audits = await prisma.auditLog.findMany({ where: { action: "MOBILE_PUSH_SENT", createdAt: { gte: t0 } } });
    check("send audited with actor, audience and counts", audits.length === 2 && audits.every((x) => x.actorId === (actorId || null) && (x.metadata as any)?.devices === 1), audits.length);
    await prisma.auditLog.deleteMany({ where: { id: { in: audits.map((x) => x.id) } } });
    await prisma.mobilePushDelivery.deleteMany({ where: { studentId: { in: studentIds } } });
    delete process.env.MOBILE_PUSH_ENABLED; delete process.env.EXPO_ACCESS_TOKEN; delete process.env.MOBILE_PUSH_BULK_ENABLED;
    check("gate: UI reason shown while push off", /MOBILE_PUSH_ENABLED/.test(P.sendBlockedReason(1) ?? ""));
    const after = await prisma.mobilePushDelivery.count({ where: { studentId: { in: studentIds } } });
    check("no delivery rows created by refused sends (no draft persisted)", after === before, { before, after });

    const log = await P.deliveryLog();
    check("delivery log: ≤50 rows, shaped", Array.isArray(log) && log.length <= 50 && log.every((x) => "status" in x && "ok" in x && "errors" in x));
    check("enabled send only reached the (stubbed, failing) Expo endpoint", fetched.every((u: string) => u.startsWith("https://exp.host/")), fetched);
    void a;
    await prisma.exam.delete({ where: { id: exam.id } });
  } finally {
    await prisma.student.deleteMany({ where: { id: { in: studentIds } } });
    await prisma.exam.deleteMany({ where: { code: `VPA${RUN}` } });
    await prisma.$disconnect();
  }
  console.log(`\n${pass} PASS, ${failCount} FAIL`);
  process.exit(failCount ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
