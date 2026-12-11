/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- verify script: loose JSON bodies, discarded clone fields */
/**
 * MOBILE parity: dashboard layout, config support/legal/telegram, unenroll, notification dismiss,
 * trial start, payment history. Synthetic scratch DB only.
 *   . /root/mts-scratch/mobile-env.sh
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-mobile-dashboard.ts
 */
import { randomBytes } from "node:crypto";
import argon2 from "argon2";

if (!/\/mts_mobile_flows(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL must be the synthetic scratch DB mts_mobile_flows.");
  process.exit(2);
}
for (const k of Object.keys(process.env)) if (/^(MSG91_|SMS_|MOBILE_STORE_|OPENROUTER|ANTHROPIC|OPENAI|GEMINI|OLLAMA)/.test(k)) delete process.env[k];

const EXAM = "cmxfhpfrp00003mkzrx2h6gaq";
const RUN = randomBytes(3).toString("hex");
let pass = 0, failCount = 0;
function check(name: string, cond: unknown, detail?: unknown) {
  if (cond) { pass++; console.log(`PASS ${name}`); } else { failCount++; console.log(`FAIL ${name}${detail === undefined ? "" : ` :: ${JSON.stringify(detail).slice(0, 400)}`}`); }
}
type Json = Record<string, any>;
type Handler = (req: Request, ctx?: { params?: Promise<any> }) => Promise<Response>;

async function main() {
  const { prisma } = await import("@/lib/prisma");
  const R = {
    config: await import("@/app/api/mobile/v1/config/route"),
    otpVerify: await import("@/app/api/mobile/v1/auth/otp/verify/route"),
    dashboard: await import("@/app/api/mobile/v1/dashboard/route"),
    enroll: await import("@/app/api/mobile/v1/exams/[id]/enroll/route"),
    dismiss: await import("@/app/api/mobile/v1/notifications/dismiss/route"),
    notifications: await import("@/app/api/mobile/v1/notifications/route"),
    trial: await import("@/app/api/mobile/v1/entitlements/trial/route"),
    payments: await import("@/app/api/mobile/v1/payments/route"),
  };
  const lay = await import("@/lib/student-dashboard-layout");
  const blocks = await import("@/lib/student-dashboard-blocks");
  const created: string[] = [];
  const keys = ["website.whatsapp_support", "website.telegram_channel"];
  const prevSettings = await prisma.setting.findMany({ where: { key: { in: [...keys, lay.STUDENT_DASHBOARD_LAYOUT_KEY] } } });
  const ann: string[] = [];

  async function call(h: Handler, method: string, path: string, opts: { token?: string; installId?: string; body?: unknown; params?: Json } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json", "x-app-version": "1.0.0", "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.1.1` };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.installId) headers["x-install-id"] = opts.installId;
    const res = await h(new Request(`http://localhost/api/mobile/v1${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), { params: Promise.resolve(opts.params ?? {}) });
    return { status: res.status, body: (await res.json()) as Json };
  }

  try {
    const digits = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    const e164 = `+91${digits}`;
    const installId = `verify_${RUN}_dash`;
    const code = "123456";
    await prisma.otpRequest.create({ data: { mobile: e164, purpose: "REGISTER", otpHash: await argon2.hash(code), expiresAt: new Date(Date.now() + 300_000), ipAddress: "10.0.0.1", maxAttempts: 5 } });
    const login = await call(R.otpVerify.POST, "POST", "/auth/otp/verify", { body: { mobile: digits, code, purpose: "register", name: `Verify ${RUN}`, device: { installId, platform: "android", model: "V", osVersion: "14", appVersion: "1.0.0" } } });
    const sid = login.body.student?.id as string;
    created.push(sid);
    const as = { token: login.body.tokens?.accessToken as string, installId };
    check("login ok", !!sid && !!as.token, login.body);

    // 1. dashboard layout honours admin order + visibility
    const all = blocks.STUDENT_DASHBOARD_BLOCKS.map((b) => b.id);
    const custom = [...all].reverse().map((id) => ({ id, visible: id !== "weak-topics" && id !== "recent-activity" }));
    await lay.saveStudentDashboardLayout(custom as any);
    const d = await call(R.dashboard.GET as Handler, "GET", "/dashboard", as);
    const expected = custom.filter((b) => b.visible).map((b) => b.id);
    check("dashboard: layout = ordered visible ids", d.status === 200 && JSON.stringify(d.body.layout) === JSON.stringify(expected), d.body.layout);
    check("dashboard: hidden blocks absent", !d.body.layout.includes("weak-topics") && !d.body.layout.includes("recent-activity"));
    await lay.resetStudentDashboardLayout();
    const d2 = await call(R.dashboard.GET as Handler, "GET", "/dashboard", as);
    const def = (await lay.getStudentDashboardLayout()).filter((b) => b.visible).map((b) => b.id);
    check("dashboard: default layout when none saved", JSON.stringify(d2.body.layout) === JSON.stringify(def), d2.body.layout);

    // 2/3. config support + legal + telegram from website settings
    const cfg0 = await call(R.config.GET as Handler, "GET", "/config");
    check("config: refundUrl + terms + privacy", /\/refund-policy$/.test(cfg0.body.refundUrl) && /\/terms$/.test(cfg0.body.termsUrl) && /\/privacy$/.test(cfg0.body.privacyUrl), cfg0.body);
    await prisma.setting.upsert({ where: { key: "website.whatsapp_support" }, update: { value: { enabled: true, number: "919876543210", message: "Hi", label: "Chat with Us", showOnHomepage: true, showInStudentArea: true } }, create: { key: "website.whatsapp_support", value: { enabled: true, number: "919876543210", message: "Hi", label: "Chat with Us", showOnHomepage: true, showInStudentArea: true } } });
    await prisma.setting.upsert({ where: { key: "website.telegram_channel" }, update: { value: { url: "https://t.me/verifychannel", showOnHomepage: false, showOnDashboard: true } }, create: { key: "website.telegram_channel", value: { url: "https://t.me/verifychannel", showOnHomepage: false, showOnDashboard: true } } });
    const cfg1 = await call(R.config.GET as Handler, "GET", "/config");
    check("config: WhatsApp link from website setting", cfg1.body.supportWhatsapp?.href === "https://wa.me/919876543210?text=Hi", cfg1.body.supportWhatsapp);
    check("config: Telegram link from website setting", cfg1.body.telegramUrl === "https://t.me/verifychannel", cfg1.body.telegramUrl);
    await prisma.setting.deleteMany({ where: { key: { in: keys } } });
    const cfg2 = await call(R.config.GET as Handler, "GET", "/config");
    check("config: channels null when website hides them", cfg2.body.supportWhatsapp === null && cfg2.body.telegramUrl === null, cfg2.body);

    // 4. unenroll
    const en = await call(R.enroll.POST as Handler, "POST", `/exams/${EXAM}/enroll`, { ...as, params: { id: EXAM } });
    check("enroll ok", en.status === 200 && en.body.exams.find((e: Json) => e.id === EXAM)?.enrolled === true, en.body);
    const un = await call(R.enroll.DELETE as Handler, "DELETE", `/exams/${EXAM}/enroll`, { ...as, params: { id: EXAM } });
    check("unenroll: exam no longer enrolled", un.status === 200 && un.body.exams.find((e: Json) => e.id === EXAM)?.enrolled === false, un.body);
    check("unenroll: DB row gone + EXAM_UNENROLLED logged", (await prisma.studentExamEnrollment.count({ where: { studentId: sid, examId: EXAM } })) === 0 && (await prisma.studentActivity.count({ where: { studentId: sid, activity: "EXAM_UNENROLLED" } })) >= 1);
    const un2 = await call(R.enroll.DELETE as Handler, "DELETE", `/exams/${EXAM}/enroll`, { ...as, params: { id: EXAM } });
    check("unenroll: repeat is idempotent", un2.status === 200);

    // 5. notification dismiss
    const a = await prisma.announcement.create({ data: { title: `Verify ${RUN}`, message: "m", status: "PUBLISHED", audience: "ALL_STUDENTS", publishAt: new Date(Date.now() - 60_000) } });
    ann.push(a.id);
    const n0 = await call(R.notifications.GET as Handler, "GET", "/notifications", as);
    check("notifications: announcement listed", n0.body.notifications.some((n: Json) => n.id === a.id), n0.body);
    const dm = await call(R.dismiss.POST as Handler, "POST", "/notifications/dismiss", { ...as, body: { id: a.id } });
    check("dismiss: gone from list", dm.status === 200 && !dm.body.notifications.some((n: Json) => n.id === a.id), dm.body);
    const row = await prisma.studentNotificationState.findUnique({ where: { studentId_announcementId: { studentId: sid, announcementId: a.id } } });
    check("dismiss: dismissedAt + readAt stored", !!row?.dismissedAt && !!row?.readAt, row);
    const dm2 = await call(R.dismiss.POST as Handler, "POST", "/notifications/dismiss", { ...as, body: { id: "nope" } });
    check("dismiss: unknown id is a no-op 200", dm2.status === 200, dm2.body);
    check("dismiss: missing id → 400", (await call(R.dismiss.POST as Handler, "POST", "/notifications/dismiss", { ...as, body: {} })).status === 400);

    // 6. trial: same engine as website
    const { startPremiumTrial, INELIGIBLE_MESSAGES } = await import("@/lib/premium-trial");
    const tr = await call(R.trial.POST as Handler, "POST", "/entitlements/trial", { ...as, body: { examId: EXAM } });
    const ok = tr.status === 200 && typeof tr.body.endsAt === "string" && !!tr.body.entitlements;
    const refused = tr.status === 403 && Object.values(INELIGIBLE_MESSAGES).includes(tr.body.error?.message);
    check("trial: started, or refused with the website's exact message", ok || refused, tr.body);
    if (ok) {
      const again = await call(R.trial.POST as Handler, "POST", "/entitlements/trial", { ...as, body: { examId: EXAM } });
      check("trial: repeat is idempotent (started=false, same endsAt)", again.status === 200 && again.body.started === false && again.body.endsAt === tr.body.endsAt, again.body);
      const w = await startPremiumTrial(sid, undefined, EXAM);
      check("trial: website function agrees on the stored window", w.ok && w.endsAt.toISOString() === tr.body.endsAt);
    }
    check("trial: bad examId → 400", (await call(R.trial.POST as Handler, "POST", "/entitlements/trial", { ...as, body: { examId: "bad id!" } })).status === 400);

    // 7. payment history
    const p0 = await call(R.payments.GET as Handler, "GET", "/payments", as);
    check("payments: empty for a new student", p0.status === 200 && Array.isArray(p0.body.payments) && p0.body.payments.length === 0, p0.body);
    const product = await prisma.product.findFirst({ select: { id: true } });
    if (product) {
      const o = await prisma.paymentOrder.findFirst({ where: { NOT: { studentId: sid } }, select: { id: true } });
      if (o) {
        const mine = await prisma.paymentOrder.findFirst({ where: { studentId: sid } });
        check("payments: other students' orders never listed", !mine && p0.body.payments.length === 0);
      }
    }
    const unauth = await call(R.payments.GET as Handler, "GET", "/payments");
    check("payments: unauthenticated → 401", unauth.status === 401, unauth.body);
  } catch (error) {
    failCount++;
    console.log(`FAIL unexpected exception :: ${error instanceof Error ? `${error.name}: ${error.message}\n${error.stack}` : String(error)}`);
  } finally {
    await prisma.announcement.deleteMany({ where: { id: { in: ann } } }).catch(() => {});
    await prisma.setting.deleteMany({ where: { key: { in: [...keys, lay.STUDENT_DASHBOARD_LAYOUT_KEY] } } }).catch(() => {});
    for (const s of prevSettings) await prisma.setting.create({ data: { key: s.key, value: s.value as object } }).catch(() => {});
    if (created.length) await prisma.student.deleteMany({ where: { id: { in: created } } }).catch((e) => console.log(`cleanup failed: ${e}`));
    await prisma.otpRequest.deleteMany({ where: { mobile: { startsWith: "+919" }, ipAddress: "10.0.0.1", createdAt: { gt: new Date(Date.now() - 600_000) } } }).catch(() => {});
    await prisma.mobileRateEvent.deleteMany({}).catch(() => {});
    console.log(`\nverify-mobile-dashboard: ${pass} PASS, ${failCount} FAIL`);
    await prisma.$disconnect().catch(() => {});
    process.exit(failCount ? 1 : 0);
  }
}
void main();
