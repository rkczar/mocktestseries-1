/**
 * Browser-QA fixture for the CMS launch (trial per exam, CMS Premium product, Till Exam).
 * SCRATCH ONLY: refuses unless DATABASE_URL names a database containing "cmsqa". Synthetic data.
 * Prints JSON (student session tokens for the scratch AUTH_SECRET) to stdout.
 *
 *   DATABASE_URL=<scratch *cmsqa*> AUTH_SECRET=<scratch> PRODUCT_SQL=<cms-premium-product.sql> \
 *     NODE_OPTIONS=--conditions=react-server npx tsx scripts/cms-launch-qa-fixture.ts > fixture.json
 */
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { QuestionDifficulty, QuestionStatus, StudentAuthProvider } from "@prisma/client";
import { encode } from "next-auth/jwt";

const DB_URL = process.env.DATABASE_URL ?? "";
if (!/cmsqa/.test(DB_URL) || !process.env.AUTH_SECRET || !process.env.PRODUCT_SQL) {
  console.error("Refusing: DATABASE_URL must name a *cmsqa* scratch database; AUTH_SECRET and PRODUCT_SQL are required.");
  process.exit(2);
}
const HOUR = 3_600_000;

async function main() {
  const { prisma } = await import("../lib/prisma");
  const pp = await import("../lib/premium-policy");
  const { setPaymentMode } = await import("../lib/payments/settings");
  const { saveRazorpayConfig } = await import("../lib/razorpay-config");
  await setPaymentMode("PAID", undefined);
  await saveRazorpayConfig({ slot: "TEST", keyId: "rzp_test_CmsQaKey", keySecret: "cmsqa_secret_not_real", webhookSecret: "cmsqa_wh" });
  await saveRazorpayConfig({ environment: "TEST", enabled: true });

  const R = await prisma.exam.findUniqueOrThrow({ where: { code: "RUHSMO" } });
  const C = await prisma.exam.findUniqueOrThrow({ where: { code: "CMS" } });
  await prisma.setting.deleteMany({ where: { key: { startsWith: pp.PREMIUM_POLICY_KEY } } });

  // A premium CMS year (2025) next to the free 2026 papers.
  const src = await prisma.question.findMany({ where: { examId: C.id }, take: 5, orderBy: { code: "asc" }, include: { options: true } });
  const c25 = await prisma.previousYearPaper.create({ data: { examId: C.id, year: 2025, title: "SYNTHETIC CMS 2025 Paper I" } });
  for (const [i, q] of src.entries())
    await prisma.question.create({
      data: {
        examId: C.id, subjectId: q.subjectId, code: `QA25-${i}-${Date.now().toString(36)}`, text: q.text, difficulty: QuestionDifficulty.EASY, status: QuestionStatus.PUBLISHED,
        previousYearPaperId: c25.id, options: { create: q.options.map((o) => ({ label: o.label, text: o.text, isCorrect: o.isCorrect })) },
      },
    });
  const c26 = await prisma.previousYearPaper.findMany({ where: { examId: C.id, year: 2026 }, select: { id: true } });

  execFileSync("psql", [DB_URL.split("?")[0], "-q", "-v", "ON_ERROR_STOP=1", "-f", process.env.PRODUCT_SQL!], { stdio: "inherit" });
  const cms = await prisma.product.findUniqueOrThrow({ where: { code: "upsc-cms-2027-full-access" } });
  // Launch simulation (scratch only): series published, product on sale.
  await prisma.testSeries.update({ where: { id: cms.testSeriesId! }, data: { status: "PUBLISHED" } });
  await prisma.product.update({ where: { id: cms.id }, data: { isVisible: true, purchaseEnabled: true } });

  // RUHS = the live configuration shape: Premium product, 12 h trial, no mobile.
  const rSeries = await prisma.testSeries.findFirstOrThrow({ where: { examId: R.id } });
  const rPapers = await prisma.previousYearPaper.findMany({ where: { examId: R.id }, orderBy: { year: "desc" } });
  const rPremium = await prisma.product.create({
    data: { code: "qa-ruhs-full-access", name: "RUHS QA Complete Mock Test Series", productType: "TEST_SERIES", examId: R.id, testSeriesId: rSeries.id, accessType: "PAID", mrpPaise: 200000, sellingPricePaise: 99900, accessDurationType: "DAYS", accessDays: 100 },
  });
  await pp.savePremiumPolicy(
    { ...pp.DEFAULT_PREMIUM_POLICY, enforcementEnabled: true, enforcedSince: new Date(Date.now() - 24 * HOUR).toISOString(), examId: R.id, premiumProductIds: [rPremium.id], freePyqId: rPapers[0].id, trialEnabled: true, trialHours: 12, requireVerifiedMobile: false },
    undefined
  );
  await pp.saveExamPolicy(
    C.id,
    { ...pp.parseExamPolicy(C.id, null), enforcementEnabled: true, enforcedSince: new Date().toISOString(), premiumProductIds: [cms.id], freePyqIds: c26.map((p) => p.id), trialEnabled: true, trialHours: 12, requireVerifiedMobile: false, examDate: "2027-07-18", tillExamProductIds: [cms.id] },
    undefined
  );

  const sfx = Date.now().toString(36);
  const persona = async (name: string, exams: string[], mobile: string | null) => {
    const s = await prisma.student.create({
      data: {
        studentId: `CMSQA-${name.toUpperCase()}-${sfx}`, name: `Cmsqa ${name}`, email: `cmsqa-${name}-${sfx}@example.test`, authProvider: StudentAuthProvider.CREDENTIALS,
        mobile, mobileVerifiedAt: mobile ? new Date() : null, examEnrollments: { create: exams.map((examId) => ({ examId })) },
      },
    });
    const token = await encode({ token: { studentDbId: s.id, studentId: s.studentId, authProvider: "CREDENTIALS", sub: s.id, name: s.name, email: s.email }, secret: process.env.AUTH_SECRET!, salt: "student-session-token" });
    return { id: s.id, token };
  };
  const out = {
    exams: { ruhs: R.id, cms: C.id },
    papers: { cms2026: c26.map((p) => p.id), cms2025: c25.id, ruhsFree: rPapers[0].id, ruhsPremium: rPapers[rPapers.length - 1].id },
    products: { cms: cms.code, ruhs: rPremium.code },
    students: {
      // No mobile at all; enrolled in both exams; never used any trial.
      fresh: await persona("fresh", [C.id, R.id], null),
      // Used (expired) RUHS trial; must still get a CMS trial.
      ruhsUsed: await persona("ruhsused", [R.id, C.id], "6100000001"),
      // Active CMS buyer (Till Exam entitlement).
      cmsBuyer: await persona("cmsbuyer", [C.id], "6100000002"),
      // CMS buyer whose access has expired.
      cmsExpired: await persona("cmsexpired", [C.id], "6100000003"),
    },
  };
  await prisma.studentPremiumTrial.create({ data: { studentId: out.students.ruhsUsed.id, examId: R.id, mobile: "6100000001", startedAt: new Date(Date.now() - 30 * HOUR), endsAt: new Date(Date.now() - 18 * HOUR) } });
  const end = new Date("2027-07-18T18:29:59.999Z");
  await prisma.studentEntitlement.create({ data: { studentId: out.students.cmsBuyer.id, productId: cms.id, source: "PURCHASE", startsAt: new Date(), expiresAt: end } });
  await prisma.studentEntitlement.create({ data: { studentId: out.students.cmsExpired.id, productId: cms.id, source: "PURCHASE", startsAt: new Date(Date.now() - 200 * 24 * HOUR), expiresAt: new Date(Date.now() - HOUR) } });
  console.log(JSON.stringify(out, null, 2));
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
