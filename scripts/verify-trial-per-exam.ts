/**
 * CMS Phase 3: one Premium Trial per student PER EXAM, the CMS Premium product
 * (prepared SQL), CMS purchase + expiry, and RUHS (primary policy) unchanged.
 *
 * SAFETY: writes settings, products, trials, orders. REFUSES unless DATABASE_URL names a scratch
 * database containing "premium". Razorpay is faked in-process (no network). Needs AUTH_SECRET.
 *
 *   DATABASE_URL=<scratch *premium*> PRODUCT_SQL=<path to cms-premium-product.sql> \
 *     NODE_OPTIONS="--conditions=react-server" npx tsx scripts/verify-trial-per-exam.ts
 */
import "dotenv/config";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { QuestionDifficulty, QuestionStatus, StudentAuthProvider } from "@prisma/client";
import { createFixtureSubject } from "./fixture-taxonomy";

const DB_URL = process.env.DATABASE_URL ?? "";
if (!/premium/.test(DB_URL) || !process.env.PRODUCT_SQL) {
  console.error("Refusing to run: DATABASE_URL must point at a *premium* scratch database and PRODUCT_SQL must be set.");
  process.exit(2);
}

// --- fake Razorpay (orders + payments only), real HMAC signatures ---
const KEY_ID = "rzp_test_Trial3Key";
const KEY_SECRET = "t3_secret_" + crypto.randomBytes(8).toString("hex");
type FakeOrder = { id: string; amount: number; currency: string; receipt: string; status: string };
type FakePayment = { id: string; order_id: string; amount: number; currency: string; status: string; method: string; amount_refunded: number };
const fake = { orders: new Map<string, FakeOrder>(), payments: new Map<string, FakePayment>() };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (!url.startsWith("https://api.razorpay.com/v1")) return realFetch(input, init);
  const path = url.replace("https://api.razorpay.com/v1", "").split("?")[0];
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  let m: RegExpMatchArray | null;
  if (init?.method === "POST" && path === "/orders") {
    const o = { id: "order_" + crypto.randomBytes(7).toString("hex"), amount: body.amount, currency: body.currency, receipt: body.receipt, status: "created" };
    fake.orders.set(o.id, o);
    return json(o);
  }
  if ((m = path.match(/^\/orders\/([^/]+)\/payments$/))) return json({ items: [...fake.payments.values()].filter((p) => p.order_id === m![1]) });
  if ((m = path.match(/^\/orders\/([^/]+)$/))) return fake.orders.has(m[1]) ? json(fake.orders.get(m[1])) : json({}, 404);
  if ((m = path.match(/^\/payments\/([^/]+)$/))) return fake.payments.has(m[1]) ? json(fake.payments.get(m[1])) : json({}, 404);
  return json({}, 404);
}) as typeof fetch;
function fakePay(orderId: string) {
  const o = fake.orders.get(orderId)!;
  const p = { id: "pay_" + crypto.randomBytes(7).toString("hex"), order_id: o.id, amount: o.amount, currency: o.currency, status: "captured", method: "upi", amount_refunded: 0 };
  fake.payments.set(p.id, p);
  return { payment: p, signature: crypto.createHmac("sha256", KEY_SECRET).update(`${o.id}|${p.id}`).digest("hex") };
}

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
}
const HOUR = 3_600_000;

async function main() {
  const { prisma } = await import("../lib/prisma");
  const { setPaymentMode, bumpPaymentSettingsCache } = await import("../lib/payments/settings");
  const { saveRazorpayConfig } = await import("../lib/razorpay-config");
  const pp = await import("../lib/premium-policy");
  const access = await import("../lib/payments/access");
  const trialLib = await import("../lib/premium-trial");
  const { computeProductPrice } = await import("../lib/payments/pricing");
  const { createCheckoutOrder, verifyCheckoutPayment } = await import("../lib/payments/orders");

  console.log("=== Trial per exam + CMS product (scratch DB, fake Razorpay) ===\n");
  const sfx = Date.now().toString(36);
  await setPaymentMode("PAID", undefined);
  bumpPaymentSettingsCache();
  await saveRazorpayConfig({ slot: "TEST", keyId: KEY_ID, keySecret: KEY_SECRET, webhookSecret: "t3_wh_" + sfx });
  await saveRazorpayConfig({ environment: "TEST", enabled: true });
  await prisma.setting.deleteMany({ where: { key: { startsWith: pp.PREMIUM_POLICY_KEY } } });
  pp.bumpPremiumPolicyCache();

  // ---------- fixture: R (primary, RUHS-like) and the CMS exam (code CMS, as in production) ----------
  const R = await prisma.exam.create({ data: { name: `T3 RUHS ${sfx}`, code: `T3R-${sfx}`, durationMinutes: 30 } });
  const C = await prisma.exam.create({ data: { name: "UPSC Combined Medical Services 2027", code: "CMS", durationMinutes: 120, year: 2027 } });
  let qn = 0;
  const paperWithQ = async (examId: string, year: number, title: string) => {
    const subj = await createFixtureSubject(prisma, { examId, name: `T3 ${title}` });
    const p = await prisma.previousYearPaper.create({ data: { examId, year, title } });
    await prisma.question.create({
      data: {
        examId, subjectId: subj.id, code: `Q-T3-${sfx}-${++qn}`, text: `Q${qn}?`, difficulty: QuestionDifficulty.EASY, status: QuestionStatus.PUBLISHED,
        previousYearPaperId: p.id, options: { create: [{ label: "A", text: "x", isCorrect: true }, { label: "B", text: "y", isCorrect: false }] },
      },
    });
    return p;
  };
  const rFree = await paperWithQ(R.id, 2024, "R 2024");
  const rPaid = await paperWithQ(R.id, 2020, "R 2020");
  const c26 = await paperWithQ(C.id, 2026, "UPSC CMS PAPER 1");
  const c25 = await paperWithQ(C.id, 2025, "UPSC CMS PAPER 1 2025");
  const rSeries = await prisma.testSeries.create({ data: { examId: R.id, name: "R series", status: "PUBLISHED", testCount: 50 } });
  const rPremium = await prisma.product.create({
    data: { code: `t3-ruhs-${sfx}`, name: "R Premium", productType: "TEST_SERIES", examId: R.id, testSeriesId: rSeries.id, accessType: "PAID", mrpPaise: 200000, sellingPricePaise: 99900, accessDurationType: "DAYS", accessDays: 100 },
  });

  console.log("1. CMS product (prepared SQL applied to this scratch DB only)");
  const psqlUrl = DB_URL.split("?")[0];
  execFileSync("psql", [psqlUrl, "-q", "-v", "ON_ERROR_STOP=1", "-f", process.env.PRODUCT_SQL!], { stdio: "inherit" });
  const cms = await prisma.product.findUniqueOrThrow({ where: { code: "upsc-cms-2027-full-access" }, include: { testSeries: true } });
  check("name 'UPSC CMS 2027 — Full Premium Access', CMS exam only", cms.name === "UPSC CMS 2027 — Full Premium Access" && cms.examId === C.id);
  const EXAM_END = new Date("2027-07-18T18:29:59.999Z"); // 23:59:59.999 IST, 18 Jul 2027 (UPSC calendar, tentative)
  check("MRP ₹2,000 / selling ₹999 / PAID / Till Exam (fixed end = exam day end IST)", cms.mrpPaise === 200000 && cms.sellingPricePaise === 99900 && cms.accessType === "PAID" && cms.accessDurationType === "FIXED_DATE" && cms.accessExpiresAt?.getTime() === EXAM_END.getTime());
  const price = computeProductPrice(cms);
  check("price shown ₹999, MRP ₹2,000, 50% OFF, no sale", price.pricePaise === 99900 && price.mrpPaise === 200000 && price.discountPercent === 50 && !price.saleActive, price);
  check("linked to a CMS series planned for 50 mock tests (DRAFT)", cms.testSeries?.examId === C.id && cms.testSeries.testCount === 50 && cms.testSeries.status === "DRAFT");
  check("created hidden and not purchasable", !cms.isVisible && !cms.purchaseEnabled);
  let sqlRerun = "";
  try {
    execFileSync("psql", [psqlUrl, "-q", "-v", "ON_ERROR_STOP=1", "-f", process.env.PRODUCT_SQL!], { stdio: "pipe" });
  } catch (e) {
    sqlRerun = String((e as { stderr?: Buffer }).stderr ?? e);
  }
  check("SQL refuses a second run (no duplicate product/series)", /already exists/.test(sqlRerun) && (await prisma.product.count({ where: { examId: C.id } })) === 1);

  // ---------- policies: RUHS = live config (12 h, no mobile); CMS = owner's decision (12 h, no mobile) ----------
  await pp.savePremiumPolicy(
    { ...pp.DEFAULT_PREMIUM_POLICY, enforcementEnabled: true, enforcedSince: new Date(Date.now() - 24 * HOUR).toISOString(), examId: R.id, premiumProductIds: [rPremium.id], freePyqId: rFree.id, trialEnabled: true, trialHours: 12, requireVerifiedMobile: false },
    undefined
  );
  await pp.saveExamPolicy(C.id, { ...pp.parseExamPolicy(C.id, null), enforcementEnabled: true, enforcedSince: new Date().toISOString(), premiumProductIds: [cms.id], freePyqIds: [c26.id], trialEnabled: true, trialHours: 12, requireVerifiedMobile: false, examDate: "2027-07-18", tillExamProductIds: [cms.id] }, undefined);
  pp.bumpPremiumPolicyCache();
  const primaryRow = async () => JSON.stringify((await prisma.setting.findUnique({ where: { key: pp.PREMIUM_POLICY_KEY } }))?.value);
  const primaryBefore = await primaryRow();
  const cPol = (await pp.getExamPolicies({ fresh: true })).get(C.id)!;
  check("CMS policy: trial ON, 12 h, no mobile, Till Exam 2027-07-18; popups/reminders forced off", cPol.trialEnabled && cPol.trialHours === 12 && !cPol.requireVerifiedMobile && !cPol.popups.welcome && !cPol.reminders.started && cPol.tillExamProductIds[0] === cms.id && cPol.examDate === "2027-07-18");

  // ---------- 106 historical RUHS trials (as in production: 43 × 48 h, 63 × 12 h, all ended) ----------
  const hist = await Promise.all(
    Array.from({ length: 106 }, (_, i) =>
      prisma.student.create({ data: { studentId: `T3-H${i}-${sfx}`, name: `H${i}`, email: `t3-h${i}-${sfx}@example.test`, authProvider: StudentAuthProvider.CREDENTIALS, mobile: i % 5 ? `98${String(i).padStart(8, "0")}` : null, mobileVerifiedAt: i % 5 ? new Date() : null } })
    )
  );
  const t0 = Date.now() - 60 * 24 * HOUR;
  await prisma.studentPremiumTrial.createMany({
    data: hist.map((s, i) => ({ studentId: s.id, examId: R.id, mobile: s.mobile, startedAt: new Date(t0 + i * 7 * HOUR), endsAt: new Date(t0 + i * 7 * HOUR + (i < 43 ? 48 : 12) * HOUR), createdAt: new Date(t0 + i * 7 * HOUR) })),
  });
  const ruhsSnapshot = async () =>
    JSON.stringify(await prisma.studentPremiumTrial.findMany({ where: { examId: R.id, studentId: { in: hist.map((h) => h.id) } }, orderBy: { id: "asc" } }));
  const histBefore = await ruhsSnapshot();

  const mk = (t: string, mobile: string | null = null) =>
    prisma.student.create({ data: { studentId: `T3-${t}-${sfx}`, name: t, email: `t3-${t}-${sfx}@example.test`, authProvider: StudentAuthProvider.CREDENTIALS, mobile, mobileVerifiedAt: mobile ? new Date() : null } });
  const pyq = (examId: string, id: string) => ({ kind: "PREVIOUS_YEAR_PAPER" as const, id, examId });
  const get = (sid: string, examId: string, id: string) => access.getContentAccess(sid, pyq(examId, id));

  console.log("\n2. CMS 12-hour trial, no verified mobile");
  const N = await mk("nomobile");
  check("student without any mobile is ELIGIBLE for the CMS trial", (await trialLib.getTrialStatus(N.id, undefined, C.id)).phase === "ELIGIBLE");
  check("CMS 2025 paper locked before the trial; offers the CMS trial", await get(N.id, C.id, c25.id).then((r) => !r.allowed && r.trialUnused === true));
  const cLock = await get(N.id, C.id, c25.id);
  check("CMS Unlock link names the CMS exam", access.paywallHref(cLock) === `/student/dashboard?premium=locked&exam=${C.id}`, access.paywallHref(cLock));
  const rLock = await get(N.id, R.id, rPaid.id);
  check("RUHS Unlock link unchanged (no exam parameter)", access.paywallHref(rLock) === "/student/dashboard?premium=locked" && rLock.trialExamId === undefined);
  const before = Date.now();
  const start = await trialLib.startPremiumTrial(N.id, new Date(before), C.id);
  check("CMS trial starts; ends exactly 12 h after the click", start.ok && start.started && start.endsAt.getTime() === before + 12 * HOUR, start);
  const nRow = await prisma.studentPremiumTrial.findUniqueOrThrow({ where: { studentId_examId: { studentId: N.id, examId: C.id } } });
  check("row stored for the CMS exam, no mobile", nRow.examId === C.id && nRow.mobile === null);
  check("CMS premium paper open via the trial", await get(N.id, C.id, c25.id).then((r) => r.allowed && r.viaTrial === true));
  check("CMS trial does NOT unlock RUHS premium", !(await get(N.id, R.id, rPaid.id)).allowed);
  check("RUHS trial still ELIGIBLE for the CMS-trial student", (await trialLib.getTrialStatus(N.id)).phase === "ELIGIBLE");
  check("RUHS popup still lists Premium Live CBT", (await trialLib.claimTrialPopup(N.id, { force: true }))?.premium.includes("Premium Live CBT") === true);

  console.log("\n3. Separate trials per exam (both directions)");
  const nR = await trialLib.startPremiumTrial(N.id);
  check("CMS-trial student can start the RUHS trial", nR.ok && nR.started);
  check("…RUHS premium now open, CMS still open (two rows)", (await get(N.id, R.id, rPaid.id)).allowed && (await get(N.id, C.id, c25.id)).allowed && (await prisma.studentPremiumTrial.count({ where: { studentId: N.id } })) === 2);
  const H = hist[1]; // used (expired) RUHS trial, verified mobile
  check("RUHS trial user: RUHS = EXPIRED / ALREADY_USED", (await trialLib.getTrialStatus(H.id)).phase === "EXPIRED" && (await trialLib.startPremiumTrial(H.id)).ok === false);
  check("…but CMS trial ELIGIBLE", (await trialLib.getTrialStatus(H.id, undefined, C.id)).phase === "ELIGIBLE");
  const hC = await trialLib.startPremiumTrial(H.id, undefined, C.id);
  check("RUHS trial user starts a separate CMS trial (same verified mobile, other exam)", hC.ok && hC.started);

  console.log("\n4. Duplicate prevention within the same exam");
  const X = await mk("conc");
  const conc = await Promise.all(Array.from({ length: 6 }, () => trialLib.startPremiumTrial(X.id, undefined, C.id)));
  check("6 concurrent CMS clicks → one row, one 'started'", (await prisma.studentPremiumTrial.count({ where: { studentId: X.id, examId: C.id } })) === 1 && conc.filter((r) => r.ok && r.started).length === 1);
  const again = await trialLib.startPremiumTrial(X.id, undefined, C.id);
  check("second click returns the same window (not restarted)", again.ok && !again.started && again.endsAt.getTime() === conc.find((r) => r.ok)!.endsAt!.getTime());
  // Student.mobile is unique: the real case is a number that moved to another account after its trial.
  const M1 = await mk("mob1", "9111111111");
  await trialLib.startPremiumTrial(M1.id, undefined, C.id);
  await prisma.student.update({ where: { id: M1.id }, data: { mobile: "9111111112" } });
  const M2 = await mk("mob2", "9111111111");
  const m2c = await trialLib.startPremiumTrial(M2.id, undefined, C.id);
  check("same verified mobile, same exam → MOBILE_USED", !m2c.ok && m2c.reason === "MOBILE_USED");
  check("…same mobile can still take the RUHS trial (other exam)", (await trialLib.startPremiumTrial(M2.id)).ok);

  console.log("\n5. CMS trial expiry");
  await prisma.studentPremiumTrial.update({ where: { studentId_examId: { studentId: X.id, examId: C.id } }, data: { startedAt: new Date(Date.now() - 13 * HOUR), endsAt: new Date(Date.now() - HOUR) } });
  check("ended CMS trial: premium locked again, no trial offer", await get(X.id, C.id, c25.id).then((r) => !r.allowed && !r.viaTrial && !r.trialUnused));
  check("phase EXPIRED; restart refused (ALREADY_USED)", (await trialLib.getTrialStatus(X.id, undefined, C.id)).phase === "EXPIRED" && (await trialLib.startPremiumTrial(X.id, undefined, C.id)).ok === false);
  check("free CMS 2026 paper stays open", (await get(X.id, C.id, c26.id)).allowed);

  console.log("\n6. Popups, reminders and analytics stay RUHS-only");
  const W = await mk("popup");
  check("no CMS entry popup without a Premium lock (popups off)", (await trialLib.claimTrialPopup(W.id, { examId: C.id })) === null);
  const forced = await trialLib.claimTrialPopup(W.id, { force: true, examId: C.id });
  check("from a CMS Premium lock: WELCOME offer, 12 h, lists the free CMS paper", forced?.state === "WELCOME" && forced.trialHours === 12 && forced.free.some((l) => l.includes("UPSC CMS PAPER 1")));
  check("…no buy link while the CMS product is hidden (plans page)", forced?.buyHref === "/plans-and-pricing" && forced.priceLabel === null);
  const rem = await trialLib.runTrialReminders();
  const rActive = await prisma.studentPremiumTrial.count({ where: { examId: R.id, endsAt: { gt: new Date(Date.now() - 12 * HOUR) } } });
  check("reminder sweep checks RUHS trials only", rem.checked === rActive, { rem, rActive });
  const cTrialIds = (await prisma.studentPremiumTrial.findMany({ where: { examId: C.id }, select: { id: true } })).map((t) => t.id);
  check("no trial e-mail queued for any CMS trial (reminders forced off)", (await prisma.emailDeliveryLog.count({ where: { idempotencyKey: { in: cTrialIds.flatMap((id) => ["started", "h24", "h6", "h1", "expired"].map((k) => `trial:${k}:${id}`)) } } })) === 0);
  const an = await trialLib.getTrialAnalytics();
  check("admin trial analytics count RUHS trials only", an.trialsStarted === (await prisma.studentPremiumTrial.count({ where: { examId: R.id } })));

  console.log("\n7. CMS purchase (fake Razorpay) and expiry");
  await prisma.product.update({ where: { id: cms.id }, data: { isVisible: true, purchaseEnabled: true } }); // launch simulation, scratch only
  const B = await mk("buyer");
  const offer = await trialLib.claimTrialPopup(B.id, { force: true, examId: C.id });
  check("once on sale: trial popup offers ₹999 CMS checkout", offer?.priceLabel === "₹999" && offer.buyHref === "/student/checkout/upsc-cms-2027-full-access");
  const order = await createCheckoutOrder(B.id, cms.id);
  check("checkout order amount ₹999 from DB", order.kind === "RAZORPAY" && order.amountPaise === 99900);
  if (order.kind === "RAZORPAY") {
    const pay = fakePay(order.gatewayOrderId);
    const v = await verifyCheckoutPayment(B.id, { orderId: order.orderId, razorpayOrderId: order.gatewayOrderId, razorpayPaymentId: pay.payment.id, razorpaySignature: pay.signature });
    check("verified payment → SUCCESS", v.status === "SUCCESS", v);
  }
  const ent = await prisma.studentEntitlement.findFirst({ where: { studentId: B.id, productId: cms.id } });
  check("one CMS entitlement, ends at the CMS exam day end (Till Exam, not 100 days)", ent?.expiresAt?.getTime() === EXAM_END.getTime(), ent?.expiresAt);
  check("RUHS-style 'Premium Live CBT' not offered in the CMS popup", !offer?.premium.includes("Premium Live CBT"));
  check("buyer: CMS premium open (paid, not trial); trial phase PAID", (await get(B.id, C.id, c25.id)).allowed && !(await get(B.id, C.id, c25.id)).viaTrial && (await trialLib.getTrialStatus(B.id, undefined, C.id)).phase === "PAID");
  check("CMS buyer gets nothing on RUHS premium", !(await get(B.id, R.id, rPaid.id)).allowed);
  const { extendTillExamAccess } = await import("../lib/premium-admin");
  const later = (await pp.getExamPolicies({ fresh: true })).get(C.id)!;
  const moved = await extendTillExamAccess({ ...later, examDate: "2027-08-01" }, { apply: true });
  const ent2 = await prisma.studentEntitlement.findUniqueOrThrow({ where: { id: ent!.id } });
  check("exam date moved to 1 Aug 2027 → CMS buyer extended to that day's end (IST)", moved.count === 1 && ent2.expiresAt?.getTime() === new Date("2027-08-01T18:29:59.999Z").getTime());
  const { getCheckoutQuote } = await import("../lib/payments/orders");
  const quote = await getCheckoutQuote((await mk("buyer2")).id, cms.code);
  check("checkout shows 'Till Exam — … UPSC CMS 2027 Exam' (no RUHS wording)", quote?.product.accessLabel === "Till Exam — Full Premium Access Until UPSC CMS 2027 Exam", quote?.product.accessLabel);
  const rQuote = await getCheckoutQuote((await mk("buyer3")).id, rPremium.code);
  check("RUHS product checkout label unchanged (100 days)", rQuote?.product.accessLabel === "100 days access", rQuote?.product.accessLabel);
  await prisma.studentEntitlement.update({ where: { id: ent!.id }, data: { startsAt: new Date(Date.now() - 101 * 24 * HOUR), expiresAt: new Date(Date.now() - HOUR) } });
  const exp = await get(B.id, C.id, c25.id);
  check("expired CMS buyer: premium locked, status EXPIRED", !exp.allowed && exp.status === "EXPIRED", exp.status);
  check("expired CMS buyer: free 2026 paper still open", (await get(B.id, C.id, c26.id)).allowed);

  console.log("\n8. RUHS unchanged");
  check("106 historical RUHS trial rows byte-identical (ids, exam, mobile, start, end)", (await ruhsSnapshot()) === histBefore);
  check("primary (RUHS) policy row byte-identical after every CMS change", (await primaryRow()) === primaryBefore);
  await prisma.setting.create({ data: { key: pp.examPolicyKey(R.id), value: { trialEnabled: true, trialHours: 72, examId: R.id } } });
  pp.bumpPremiumPolicyCache();
  const R2 = await mk("rprimary");
  const r2 = await trialLib.startPremiumTrial(R2.id, undefined, R.id);
  check("an exam-policy row for the RUHS exam is ignored: RUHS trial still 12 h", r2.ok && Math.round((r2.endsAt.getTime() - Date.now()) / HOUR) === 12);
  const pOn = JSON.parse(primaryBefore);
  await pp.savePremiumPolicy({ ...pOn, enforcementEnabled: false }, undefined);
  await prisma.setting.update({ where: { key: pp.examPolicyKey(R.id) }, data: { value: { enforcementEnabled: true, examId: R.id, premiumProductIds: [rPremium.id], freePyqIds: [] } } });
  pp.bumpPremiumPolicyCache();
  const G = await mk("legacy");
  check("RUHS enforcement OFF + stray exam row for RUHS: row ignored, RUHS stays on legacy rules", (await get(G.id, R.id, rPaid.id)).allowed);
  await pp.savePremiumPolicy(pOn, undefined);
  await prisma.setting.delete({ where: { key: pp.examPolicyKey(R.id) } });
  pp.bumpPremiumPolicyCache();

  console.log(`\n${passed} passed, ${failed} failed`);
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
