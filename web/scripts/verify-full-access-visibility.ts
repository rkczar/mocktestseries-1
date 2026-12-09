/**
 * Self-check for owner D2 (refined): Plans & Access is hidden only when every enrolled exam has a valid entitlement
 * to an active PAID Full Exam Access product (EXAM_ACCESS, or listed in that exam's Premium policy premiumProductIds).
 * Creates its own tagged fixtures, restores the policy settings it touches, and deletes everything it made.
 * SCRATCH DB ONLY:
 *   DATABASE_URL=<mts_* scratch> NODE_OPTIONS="--conditions=react-server" npx tsx scripts/verify-full-access-visibility.ts
 */
import "dotenv/config";
import { StudentAuthProvider } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasPaidPlanForEveryEnrolledExam } from "@/lib/payments/access";
import { PREMIUM_POLICY_KEY, examPolicyKey } from "@/lib/premium-policy";

const db = new URL(process.env.DATABASE_URL ?? "").pathname.slice(1);
if (!db.startsWith("mts_")) throw new Error(`refusing to run on database "${db}" (scratch mts_* only)`);

const TAG = "FAQV";
const DAY = 86_400_000;
const now = Date.now();
let fails = 0;
const check = (name: string, ok: boolean) => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
};

async function cleanup() {
  const exams = await prisma.exam.findMany({ where: { code: { startsWith: `${TAG}-` } }, select: { id: true } });
  const examIds = exams.map((e) => e.id);
  await prisma.student.deleteMany({ where: { studentId: { startsWith: `${TAG}-` } } });
  await prisma.product.deleteMany({ where: { code: { startsWith: `${TAG.toLowerCase()}-` } } });
  await prisma.testSeries.deleteMany({ where: { examId: { in: examIds } } });
  await prisma.setting.deleteMany({ where: { key: { in: examIds.map(examPolicyKey) } } });
  await prisma.exam.deleteMany({ where: { id: { in: examIds } } });
}

async function main() {
  await cleanup();
  const savedPrimary = await prisma.setting.findUnique({ where: { key: PREMIUM_POLICY_KEY } });
  try {
    const exam = (k: string) => prisma.exam.create({ data: { name: `${TAG} ${k} EXAM`, code: `${TAG}-${k}`, isActive: true } });
    const [R, C, F] = [await exam("RUHS"), await exam("CMS"), await exam("FSO")];
    const seriesR = await prisma.testSeries.create({ data: { examId: R.id, name: `${TAG} R full series`, status: "PUBLISHED", isActive: true } });
    const subjR = await prisma.testSeries.create({ data: { examId: R.id, name: `${TAG} R subject pack`, status: "PUBLISHED", isActive: true } });
    const seriesC = await prisma.testSeries.create({ data: { examId: C.id, name: `${TAG} C full series`, status: "PUBLISHED", isActive: true } });
    const mockR = await prisma.mockTest.create({ data: { examId: R.id, testSeriesId: seriesR.id, title: `${TAG} mock`, durationMinutes: 60, accessType: "PAID", status: "PUBLISHED" } });

    const paid = { accessType: "PAID" as const, mrpPaise: 1000, sellingPricePaise: 1000, accessDurationType: "LIFETIME" as const };
    const make = (code: string, data: Record<string, unknown>) =>
      prisma.product.create({ data: { ...paid, code: `${TAG.toLowerCase()}-${code}`, name: `${TAG} ${code}`, ...data } as never });
    const p = {
      ruhsFull: await make("ruhs-full", { productType: "TEST_SERIES", examId: R.id, testSeriesId: seriesR.id }),
      cmsFull: await make("cms-full", { productType: "TEST_SERIES", examId: C.id, testSeriesId: seriesC.id }),
      fsoFull: await make("fso-full", { productType: "EXAM_ACCESS", examId: F.id }),
      fsoOff: await make("fso-off", { productType: "EXAM_ACCESS", examId: F.id, isActive: false }),
      ruhsOff: await make("ruhs-off", { productType: "TEST_SERIES", examId: R.id, testSeriesId: seriesR.id, isActive: false }),
      subject: await make("subject", { productType: "TEST_SERIES", examId: R.id, testSeriesId: subjR.id }),
      mock: await make("mock", { productType: "MOCK_TEST", examId: R.id, mockTestId: mockR.id }),
      pyq: await make("pyq", { productType: "PYQ_PACKAGE", examId: R.id }),
      freeFso: await make("fso-free", { productType: "EXAM_ACCESS", examId: F.id, accessType: "FREE" }),
    };
    // Primary policy = RUHS (enforcement OFF: the full-plan list counts either way); exam policy = CMS. FSO has none.
    const primary = { enforcementEnabled: false, examId: R.id, premiumProductIds: [p.ruhsFull.id, p.ruhsOff.id] };
    await prisma.setting.upsert({ where: { key: PREMIUM_POLICY_KEY }, update: { value: primary }, create: { key: PREMIUM_POLICY_KEY, value: primary } });
    await prisma.setting.create({ data: { key: examPolicyKey(C.id), value: { enforcementEnabled: true, premiumProductIds: [p.cmsFull.id] } } });

    type Ent = { product: { id: string }; start?: number; end?: number | null; revoked?: boolean };
    let n = 0;
    const student = async (enrolled: { id: string }[], ents: Ent[], trial = false) => {
      const s = await prisma.student.create({
        data: { studentId: `${TAG}-${++n}`, name: `${TAG} ${n}`, email: `${TAG.toLowerCase()}${n}@faqv.example.test`, authProvider: StudentAuthProvider.CREDENTIALS },
      });
      for (const e of enrolled) await prisma.studentExamEnrollment.create({ data: { studentId: s.id, examId: e.id } });
      for (const e of ents)
        await prisma.studentEntitlement.create({
          data: {
            studentId: s.id, productId: e.product.id, source: "PURCHASE", status: e.revoked ? "REVOKED" : "ACTIVE",
            startsAt: new Date(now + (e.start ?? -1) * DAY), expiresAt: e.end === undefined ? null : e.end === null ? null : new Date(now + e.end * DAY),
          },
        });
      if (trial) await prisma.studentPremiumTrial.create({ data: { studentId: s.id, examId: enrolled[0].id, endsAt: new Date(now + DAY) } });
      return hasPaidPlanForEveryEnrolledExam(s.id);
    };
    const hidden = (name: string, got: boolean, want: boolean) => check(`${name}: ${want ? "hidden" : "shown"}`, got === want);

    hidden("CMS-only purchase, enrolled CMS", await student([C], [{ product: p.cmsFull }]), true);
    hidden("CMS-only purchase, enrolled RUHS+CMS", await student([R, C], [{ product: p.cmsFull }]), false);
    hidden("RUHS-only purchase, enrolled RUHS", await student([R], [{ product: p.ruhsFull }]), true);
    hidden("RUHS-only purchase, enrolled RUHS+CMS", await student([R, C], [{ product: p.ruhsFull }]), false);
    hidden("both full plans, enrolled RUHS+CMS", await student([R, C], [{ product: p.ruhsFull }, { product: p.cmsFull }]), true);
    hidden("individual mock purchase", await student([R], [{ product: p.mock }]), false);
    hidden("PYQ pack", await student([R], [{ product: p.pyq }]), false);
    hidden("subject-wise pack (TEST_SERIES not in policy)", await student([R], [{ product: p.subject }]), false);
    hidden("expired full plan", await student([R], [{ product: p.ruhsFull, start: -30, end: -1 }]), false);
    hidden("full plan not started yet", await student([R], [{ product: p.ruhsFull, start: 1 }]), false);
    hidden("revoked full plan", await student([R], [{ product: p.ruhsFull, revoked: true }]), false);
    hidden("free trial only", await student([R], [], true), false);
    hidden("switched-off EXAM_ACCESS product", await student([F], [{ product: p.fsoOff }]), false);
    hidden("switched-off policy product", await student([R], [{ product: p.ruhsOff }]), false);
    hidden("FREE EXAM_ACCESS product", await student([F], [{ product: p.freeFso }]), false);
    hidden("FSO full access (EXAM_ACCESS)", await student([F], [{ product: p.fsoFull }]), true);
    hidden("3 exams, all full", await student([R, C, F], [{ product: p.ruhsFull }, { product: p.cmsFull }, { product: p.fsoFull }]), true);
    hidden("3 exams, FSO missing", await student([R, C, F], [{ product: p.ruhsFull }, { product: p.cmsFull }, { product: p.mock }]), false);
    hidden("no enrollment, no plan", await student([], []), false);
    hidden("no enrollment, full plan", await student([], [{ product: p.cmsFull }]), true);
    hidden("no enrollment, mock only", await student([], [{ product: p.mock }]), false);
  } finally {
    if (savedPrimary) await prisma.setting.update({ where: { key: PREMIUM_POLICY_KEY }, data: { value: savedPrimary.value as never } });
    else await prisma.setting.deleteMany({ where: { key: PREMIUM_POLICY_KEY } });
    await cleanup();
  }
  console.log(fails ? `FAILS ${fails}` : "ALL PASS");
  process.exitCode = fails ? 1 : 0;
}

main().finally(() => prisma.$disconnect());
