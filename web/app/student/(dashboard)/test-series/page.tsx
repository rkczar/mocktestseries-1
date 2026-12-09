import Link from "next/link";
import { cookies } from "next/headers";
import { requireStudentOrLogin } from "@/lib/student-session";
import { ACTIVE_EXAM_COOKIE } from "@/lib/active-exam";
import { examShortName } from "@/lib/exam-editorial-facts";
import { ExamTabLink, ExamTabList } from "@/components/student/exam-tabs";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { isMockResultReleased, mockResultReleaseInstant } from "@/lib/mock-test-schedule";
import { getEnrolledExams, getScheduledMockTestsForStudent } from "@/lib/student-data";
import { getStudentExamAccessSummaries, isCheckoutGatewayReady } from "@/lib/payments/student-access";
import { AccessPanel } from "@/components/student/access-panel";
import { prisma } from "@/lib/prisma";
import { loadAccessContext, evaluateContentAccess, paywallHref } from "@/lib/payments/access";
import { BackButton } from "@/components/student/back-button";
import { subjectMockSubjectId } from "@/lib/subject-mocks";
import { TestSeriesExplorer, type ExplorerGroup } from "./test-series-explorer";

const COVERAGE_LABELS = { FULL_SYLLABUS: "Full Syllabus", PARTIAL_SYLLABUS: "Partial Syllabus", SUBJECT_WISE: "Subject Mock" } as const;

export const metadata = { title: "Test Series — Mock Test Series.in" };

export default async function TestSeriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const student = await requireStudentOrLogin();
  const [sp, cookieStore, enrolledExams] = await Promise.all([searchParams, cookies(), getEnrolledExams(student.id)]);

  // Selected exam: ?exam= (bookmarkable, survives refresh), else the Dashboard's active exam, else the
  // oldest enrollment (same default as the Dashboard). Only enrolled exams count; anything else is ignored.
  const isEnrolled = (id: unknown): id is string => typeof id === "string" && enrolledExams.some((e) => e.id === id);
  const cookieExam = cookieStore.get(ACTIVE_EXAM_COOKIE)?.value;
  const selectedExamId = isEnrolled(sp.exam) ? sp.exam : isEnrolled(cookieExam) ? cookieExam : (enrolledExams[0]?.id ?? null);

  const header = (
    <>
      <BackButton href="/student/dashboard" />
      <div>
        <h1 className="text-xl font-semibold text-[var(--color-foreground)]">Test Series</h1>
        <p className="text-sm text-[var(--color-muted-foreground)]">
          Scheduled mock tests from Admin. Times are shown in IST — once a test becomes available it stays open, so
          you can take it anytime afterward.
        </p>
      </div>
    </>
  );

  if (!selectedExamId) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-5">
            <p className="text-sm text-[var(--color-muted-foreground)]">Choose your exam to see its test series.</p>
            <Button asChild size="sm">
              <Link href="/student/exams">Choose Exam</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Server-side exam isolation: only the selected (enrolled) exam's mocks and access cards are loaded.
  const { groups } = await getScheduledMockTestsForStudent(student.id, selectedExamId);
  // Same entitlement decision as the per-test locks below (lib/payments/access.ts).
  const seriesIds = new Set(groups.map((g) => g.series?.id).filter(Boolean));
  const selectedExam = enrolledExams.filter((e) => e.id === selectedExamId);
  const accessSummaries = (await getStudentExamAccessSummaries(student.id, selectedExam)).filter((s) => s.series && seriesIds.has(s.series.id));

  const mockTestIds = groups.flatMap((g) => g.tests.map((t) => t.mockTest.id));
  const paperResources = await prisma.testResource.findMany({
    where: { type: "PAPER_PDF", isActive: true, mockTestId: { in: mockTestIds } },
    select: { id: true, mockTestId: true },
  });
  const paperResourceByMockTest = new Map(paperResources.map((r) => [r.mockTestId, r.id]));
  const [accessCtx, gatewayReady] = await Promise.all([loadAccessContext(student.id), isCheckoutGatewayReady()]);
  const lockFor = (mt: { id: string; examId: string; testSeriesId: string | null; accessType: "FREE" | "PAID" }) => {
    const content = { kind: "MOCK_TEST" as const, id: mt.id, examId: mt.examId, testSeriesId: mt.testSeriesId, accessType: mt.accessType };
    const a = evaluateContentAccess(accessCtx, content);
    if (a.allowed) return null;
    return {
      status: a.status as "PAYMENT_REQUIRED" | "EXPIRED" | "NOT_AVAILABLE",
      // No dead checkout: without a ready gateway the lock shows "Not available".
      href: a.status === "NOT_AVAILABLE" || a.purchasesPaused || !gatewayReady ? null : paywallHref(a, content),
      individual: a.products.some((p) => p.productType === "MOCK_TEST"),
    };
  };

  // Subject Mock Tests: names of the one canonical subject each Subject Mock covers.
  const subjectIds = [...new Set(groups.flatMap((g) => g.tests.map((t) => subjectMockSubjectId(t.mockTest)).filter((id): id is string => Boolean(id))))];
  const subjectNames = new Map(
    (subjectIds.length ? await prisma.subject.findMany({ where: { id: { in: subjectIds } }, select: { id: true, name: true } }) : []).map((sub) => [sub.id, sub.name])
  );
  const subjectMockOf = (mt: Parameters<typeof subjectMockSubjectId>[0]) => {
    const id = subjectMockSubjectId(mt);
    return id && subjectNames.has(id) ? { subjectId: id, subjectName: subjectNames.get(id)! } : null;
  };

  const explorerGroups: ExplorerGroup[] = groups.map((g) => ({
    seriesId: g.series?.id ?? null,
    seriesName: g.series?.name ?? "Standalone Mock Tests",
    seriesDescription: g.series?.description ?? null,
    tests: g.tests.map((row) => ({
      id: row.mockTest.id,
      title: row.mockTest.title,
      testNumber: row.mockTest.testSeriesId ? row.mockTest.order : null,
      coverageLabel: COVERAGE_LABELS[row.mockTest.coverageType],
      subjectMock: subjectMockOf(row.mockTest),
      examName: row.mockTest.exam.name,
      questionCount: row.mockTest._count.questions,
      durationMinutes: row.mockTest.durationMinutes,
      availableFrom: row.mockTest.availableFrom ? row.mockTest.availableFrom.toISOString() : null,
      availableUntil: row.mockTest.availableUntil ? row.mockTest.availableUntil.toISOString() : null,
      availability: row.availability,
      resultPending: row.hasSubmittedAttempt && !isMockResultReleased(row.mockTest),
      resultReleaseAt: mockResultReleaseInstant(row.mockTest)?.toISOString() ?? null,
      attemptPolicy: row.mockTest.attemptPolicy,
      bestScore: row.bestScore,
      latestAttempt: row.latestAttempt,
      hasSubmittedAttempt: row.hasSubmittedAttempt,
      paperResourceId: paperResourceByMockTest.get(row.mockTest.id) ?? null,
      lock: lockFor(row.mockTest),
    })),
  }));

  return (
    <div className="flex flex-col gap-6">
      {header}

      {/* One tab per enrolled exam (also with a single exam, so the page names its exam). */}
      <ExamTabList>
        {enrolledExams.map((e) => (
          <ExamTabLink key={e.id} href={`/student/test-series?exam=${e.id}`} active={e.id === selectedExamId}>
            {examShortName(e.code, e.name)}
          </ExamTabLink>
        ))}
      </ExamTabList>

      {accessSummaries.map((s) => (
        <AccessPanel key={s.exam.id} summary={s} variant="compact" />
      ))}

      <TestSeriesExplorer key={selectedExamId} groups={explorerGroups} />
    </div>
  );
}
