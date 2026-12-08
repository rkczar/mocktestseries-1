/**
 * Multi-exam Premium access (exam policies, lib/premium-policy.ts + lib/payments/access.ts).
 * A primary policy (RUHS-like exam "A") and an exam policy (CMS-like exam "C", free 2026 P1+P2)
 * must never affect each other; a third exam "F" (FSO-like, no policy) keeps the legacy rules.
 *
 * SAFETY: writes settings, products, entitlements and trials, so it REFUSES to run unless
 * DATABASE_URL names a scratch database containing "premium". No network call is made.
 *
 *   DATABASE_URL=<scratch *premium*> NODE_OPTIONS="--conditions=react-server" npx tsx scripts/verify-exam-policies.ts
 */
import "dotenv/config";
import { MockTestStatus, QuestionDifficulty, QuestionStatus, StudentAuthProvider } from "@prisma/client";
import { createFixtureSubject } from "./fixture-taxonomy";

if (!/premium/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL must point at a *premium* scratch database.");
  process.exit(2);
}

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
}
const DAY = 86_400_000;

async function main() {
  const { prisma } = await import("../lib/prisma");
  const { setPaymentMode, bumpPaymentSettingsCache } = await import("../lib/payments/settings");
  const pp = await import("../lib/premium-policy");
  const access = await import("../lib/payments/access");
  const { validatePremiumPolicy, examPolicyBlockers, PolicyValidationError } = await import("../lib/premium-admin");

  console.log("=== Exam policies (multi-exam Premium access) — scratch DB ===\n");
  const sfx = Date.now().toString(36);
  await setPaymentMode("PAID", undefined);
  bumpPaymentSettingsCache();
  await prisma.setting.deleteMany({ where: { key: { startsWith: pp.PREMIUM_POLICY_KEY } } });
  pp.bumpPremiumPolicyCache();

  // ---------------- fixture: exams A (primary), C (exam policy), F (no policy) ----------------
  const mkExam = (t: string) => prisma.exam.create({ data: { name: `EP ${t} ${sfx}`, code: `EP${t}-${sfx}`, durationMinutes: 30 } });
  const [A, C, F] = await Promise.all([mkExam("A"), mkExam("C"), mkExam("F")]);
  const subj = Object.fromEntries(
    await Promise.all([A, C, F].map(async (e) => [e.id, (await createFixtureSubject(prisma, { examId: e.id, name: `Subj ${e.code}` })).id] as const))
  );
  let qn = 0;
  const mkQ = (examId: string, paperId?: string) =>
    prisma.question.create({
      data: {
        examId,
        subjectId: subj[examId],
        code: `Q-EP-${sfx}-${++qn}`,
        text: `Q${qn}?`,
        difficulty: QuestionDifficulty.EASY,
        status: QuestionStatus.PUBLISHED,
        previousYearPaperId: paperId,
        options: { create: [{ label: "A", text: "x", isCorrect: true }, { label: "B", text: "y", isCorrect: false }] },
      },
    });
  const paper = (examId: string, year: number, title: string) => prisma.previousYearPaper.create({ data: { examId, year, title } });
  const aFree = await paper(A.id, 2024, "A 2024");
  const aPaid = await paper(A.id, 2020, "A 2020");
  const c26p1 = await paper(C.id, 2026, "C 2026 Paper I");
  const c26p2 = await paper(C.id, 2026, "C 2026 Paper II");
  const c25p1 = await paper(C.id, 2025, "C 2025 Paper I");
  const fPaper = await paper(F.id, 2022, "F 2022");
  for (const p of [aFree, aPaid, c26p1, c26p2, c25p1, fPaper]) await mkQ(p.examId, p.id);

  const series = async (examId: string) => prisma.testSeries.create({ data: { examId, name: `EP series ${examId.slice(-4)}`, status: "PUBLISHED", testCount: 50 } });
  const [sA, sC] = await Promise.all([series(A.id), series(C.id)]);
  const mock = (examId: string, seriesId: string, title: string, accessType: "FREE" | "PAID") =>
    prisma.mockTest.create({ data: { examId, testSeriesId: seriesId, title, durationMinutes: 30, status: MockTestStatus.PUBLISHED, accessType } });
  const aFreeMock = await mock(A.id, sA.id, "A free mock", "FREE");
  const aPaidMock = await mock(A.id, sA.id, "A paid mock", "PAID");
  const aSubjMock = await mock(A.id, sA.id, "A subject mock", "PAID");
  const cFreeMock = await mock(C.id, sC.id, "C free mock (owner-selected)", "PAID");
  const cMock2 = await mock(C.id, sC.id, "C mock 2", "FREE"); // legacy FREE flag must be ignored under the CMS policy

  const product = (examId: string, code: string, extra: Record<string, unknown>) =>
    prisma.product.create({ data: { code: `${code}-${sfx}`, name: code, examId, accessType: "PAID", mrpPaise: 200000, accessDurationType: "DAYS", accessDays: 100, ...extra } as never });
  const aPremium = await product(A.id, "a-premium", { productType: "TEST_SERIES", testSeriesId: sA.id, sellingPricePaise: 99900 });
  const cPremium = await product(C.id, "c-premium", { productType: "TEST_SERIES", testSeriesId: sC.id, sellingPricePaise: 9900, isVisible: false, purchaseEnabled: false });
  const fAccess = await product(F.id, "f-access", { productType: "EXAM_ACCESS", sellingPricePaise: 5000 });

  const mkStudent = (t: string) =>
    prisma.student.create({ data: { studentId: `EP-${t}-${sfx}`, name: `EP ${t}`, email: `ep-${t}-${sfx}@example.test`, authProvider: StudentAuthProvider.CREDENTIALS } });
  const [guest, aPaidS, cPaidS, fPaidS, aTrialS, cExpiredS] = await Promise.all(["guest", "apaid", "cpaid", "fpaid", "atrial", "cexpired"].map(mkStudent));
  const now = new Date();
  const ent = (studentId: string, productId: string, startsAt: Date, expiresAt: Date) =>
    prisma.studentEntitlement.create({ data: { studentId, productId, source: "PURCHASE", startsAt, expiresAt } });
  await ent(aPaidS.id, aPremium.id, now, new Date(now.getTime() + 100 * DAY));
  await ent(cPaidS.id, cPremium.id, now, new Date(now.getTime() + 100 * DAY));
  await ent(fPaidS.id, fAccess.id, now, new Date(now.getTime() + 100 * DAY));
  await ent(cExpiredS.id, cPremium.id, new Date(now.getTime() - 120 * DAY), new Date(now.getTime() - 20 * DAY));
  await prisma.studentPremiumTrial.create({ data: { studentId: aTrialS.id, examId: A.id, startedAt: new Date(now.getTime() - 3_600_000), endsAt: new Date(now.getTime() + 3_600_000) } });

  type D = Parameters<typeof access.getContentAccess>[1];
  const pyq = (examId: string, id: string): D => ({ kind: "PREVIOUS_YEAR_PAPER", id, examId });
  const mk = (examId: string, m: { id: string; testSeriesId: string | null; accessType: "FREE" | "PAID" }): D => ({ kind: "MOCK_TEST", id: m.id, examId, testSeriesId: m.testSeriesId, accessType: m.accessType });
  const subjectTest = (examId: string): D => ({ kind: "SUBJECT_TEST", id: null, examId });
  const custom = (examId: string): D => ({ kind: "CUSTOM_MODULE", id: "cm-x", examId, accessType: "FREE" });
  const status = async (sid: string, c: D) => (await access.getContentAccess(sid, c)).status;
  const ok = async (sid: string, c: D) => (await access.getContentAccess(sid, c)).allowed;

  const aItems: D[] = [pyq(A.id, aFree.id), pyq(A.id, aPaid.id), mk(A.id, aFreeMock), mk(A.id, aPaidMock), mk(A.id, aSubjMock), subjectTest(A.id), custom(A.id)];
  const fItems: D[] = [pyq(F.id, fPaper.id), subjectTest(F.id)];
  const snapshot = async () => {
    const out: string[] = [];
    for (const s of [guest, aPaidS, cPaidS, fPaidS, aTrialS, cExpiredS]) for (const c of [...aItems, ...fItems]) out.push(`${s.studentId}:${c.kind}:${c.id}:${await status(s.id, c)}`);
    return out.join("|");
  };

  // ---------------- 1. primary policy only (RUHS-like) ----------------
  await pp.savePremiumPolicy(
    {
      ...pp.DEFAULT_PREMIUM_POLICY,
      enforcementEnabled: true,
      enforcedSince: new Date(now.getTime() - DAY).toISOString(),
      examId: A.id,
      premiumProductIds: [aPremium.id],
      freePyqId: aFree.id,
      freeMockTestId: aFreeMock.id,
      freeSubjectMockTestId: aSubjMock.id,
      trialEnabled: true,
    },
    undefined
  );
  pp.bumpPremiumPolicyCache();
  const beforeA = await snapshot();
  const primaryRowBefore = JSON.stringify((await prisma.setting.findUnique({ where: { key: pp.PREMIUM_POLICY_KEY } }))?.value);
  console.log("1. Without a CMS policy: CMS content follows legacy rules (the gap exam policies close)");
  check("C 2025 PYQ is FREE for a guest when no CMS policy exists (legacy: no covering product)", await ok(guest.id, pyq(C.id, c25p1.id)));
  check("C subject test is FREE for a guest when no CMS policy exists", await ok(guest.id, subjectTest(C.id)));

  // ---------------- 2. CMS exam policy ON ----------------
  const cPolicy = {
    ...pp.parseExamPolicy(C.id, null),
    enforcementEnabled: true,
    enforcedSince: now.toISOString(),
    premiumProductIds: [cPremium.id],
    freePyqIds: [c26p1.id, c26p2.id],
    freeMockTestId: cFreeMock.id,
  };
  check("CMS policy passes validation", (await validatePremiumPolicy(cPolicy).then(() => true).catch(() => false)) === true);
  check("CMS policy has no blockers", examPolicyBlockers(cPolicy).length === 0, examPolicyBlockers(cPolicy));
  await pp.saveExamPolicy(C.id, { ...cPolicy, popups: { ...cPolicy.popups, welcome: true }, reminders: { ...cPolicy.reminders, started: true }, tillExamProductIds: [cPremium.id], examDate: "2027-07-18" }, undefined);
  pp.bumpPremiumPolicyCache();
  const stored = (await pp.getExamPolicies({ fresh: true })).get(C.id)!;
  check("exam policy row keeps its own Till-Exam date/plans; popups/reminders forced off; trial OFF by default", !stored.trialEnabled && stored.tillExamProductIds.length === 1 && stored.examDate === "2027-07-18" && !stored.popups.welcome && !stored.reminders.started);
  check("primary policy row byte-identical after saving the CMS policy", JSON.stringify((await prisma.setting.findUnique({ where: { key: pp.PREMIUM_POLICY_KEY } }))?.value) === primaryRowBefore);

  console.log("\n2. CMS access matrix (policy ON)");
  const cases: [string, D, Record<string, boolean>][] = [
    ["2026 Paper I", pyq(C.id, c26p1.id), { guest: true, apaid: true, cpaid: true, fpaid: true, atrial: true, cexpired: true }],
    ["2026 Paper II", pyq(C.id, c26p2.id), { guest: true, apaid: true, cpaid: true, fpaid: true, atrial: true, cexpired: true }],
    ["2025 Paper I (premium)", pyq(C.id, c25p1.id), { guest: false, apaid: false, cpaid: true, fpaid: false, atrial: false, cexpired: false }],
    ["selected free mock", mk(C.id, cFreeMock), { guest: true, apaid: true, cpaid: true, fpaid: true, atrial: true, cexpired: true }],
    ["mock 2 (legacy FREE flag ignored)", mk(C.id, cMock2), { guest: false, apaid: false, cpaid: true, fpaid: false, atrial: false, cexpired: false }],
    ["subject test", subjectTest(C.id), { guest: false, apaid: false, cpaid: true, fpaid: false, atrial: false, cexpired: false }],
    ["custom module", custom(C.id), { guest: false, apaid: false, cpaid: true, fpaid: false, atrial: false, cexpired: false }],
  ];
  const who = { guest, apaid: aPaidS, cpaid: cPaidS, fpaid: fPaidS, atrial: aTrialS, cexpired: cExpiredS };
  for (const [label, c, exp] of cases)
    for (const [k, s] of Object.entries(who)) {
      const got = await ok(s.id, c);
      check(`CMS ${label} — ${k}: ${exp[k] ? "open" : "locked"}`, got === exp[k], got);
    }
  check("CMS premium for guest = NOT_AVAILABLE while the ₹ product is hidden", (await status(guest.id, pyq(C.id, c25p1.id))) === "NOT_AVAILABLE");
  check("CMS premium for expired buyer = EXPIRED", (await status(cExpiredS.id, pyq(C.id, c25p1.id))) === "EXPIRED");
  const lockedGuest = await access.getContentAccess(guest.id, subjectTest(C.id));
  check("CMS denial is premium, never offers the RUHS trial", lockedGuest.premium === true && !lockedGuest.trialUnused && !lockedGuest.viaTrial);
  check("RUHS trial does not unlock CMS", !(await ok(aTrialS.id, subjectTest(C.id))));

  console.log("\n3. RUHS (primary) and FSO (no policy) unchanged with the CMS policy present");
  check("RUHS + FSO access snapshot identical before/after CMS policy (6 students × 9 items)", (await snapshot()) === beforeA);
  check("RUHS trial still unlocks RUHS premium", await ok(aTrialS.id, pyq(A.id, aPaid.id)));
  check("FSO exam-access buyer still open, guest locked (legacy)", (await ok(fPaidS.id, subjectTest(F.id))) && !(await ok(guest.id, subjectTest(F.id))));

  console.log("\n4. Checkout / product level");
  const cProd = await access.canStudentAccessProduct(guest.id, cPremium.id);
  check("hidden CMS product cannot be bought (NOT_AVAILABLE)", cProd.status === "NOT_AVAILABLE");
  check("CMS buyer: product ACTIVE_SUBSCRIPTION", (await access.canStudentAccessProduct(cPaidS.id, cPremium.id)).status === "ACTIVE_SUBSCRIPTION");
  check("RUHS product unchanged for RUHS buyer", (await access.canStudentAccessProduct(aPaidS.id, aPremium.id)).status === "ACTIVE_SUBSCRIPTION");

  console.log("\n5. Safety rules");
  await prisma.setting.create({ data: { key: pp.examPolicyKey(A.id), value: { enforcementEnabled: true, examId: A.id, premiumProductIds: [aPremium.id], freePyqIds: [aPaid.id] } } });
  pp.bumpPremiumPolicyCache();
  check("an exam-policy row for the primary exam is ignored (primary wins)", !(await ok(guest.id, pyq(A.id, aPaid.id))));
  await prisma.setting.delete({ where: { key: pp.examPolicyKey(A.id) } });
  const bad = await validatePremiumPolicy({ ...cPolicy, freePyqIds: [aFree.id] }).then(() => null, (e) => e);
  check("validation rejects a free PYQ of another exam", bad instanceof PolicyValidationError);
  const badProd = await validatePremiumPolicy({ ...cPolicy, premiumProductIds: [aPremium.id] }).then(() => null, (e) => e);
  check("validation rejects a Premium product of another exam", badProd instanceof PolicyValidationError);
  await pp.saveExamPolicy(C.id, { ...stored, enforcementEnabled: false }, undefined);
  pp.bumpPremiumPolicyCache();
  check("CMS policy OFF → legacy rules again (2025 PYQ free, no covering product for PYQ)", await ok(guest.id, pyq(C.id, c25p1.id)));
  check("CMS policy OFF → RUHS snapshot still identical", (await snapshot()) === beforeA);

  console.log(`\n${passed} passed, ${failed} failed`);
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
