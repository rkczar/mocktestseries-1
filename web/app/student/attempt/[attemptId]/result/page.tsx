import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AttemptStatus, TestType } from "@prisma/client";
import { CheckCircle2, Clock, MinusCircle, Trophy, XCircle } from "lucide-react";
import { requireStudentOrLogin } from "@/lib/student-session";
import { getOwnedAttempt } from "@/lib/student-data";
import { attemptTitle } from "@/lib/attempt-title";
import { prisma } from "@/lib/prisma";
import { getExamFeatures } from "@/lib/exam-features";
import { getAttemptRanking } from "@/lib/leaderboard";
import { isMockResultReleased, mockResultReleaseInstant } from "@/lib/mock-test-schedule";
import { formatIst } from "@/lib/ist-time";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { WhatsAppShareButton } from "@/components/student/whatsapp-share-button";
import { AccessibilityControls } from "@/components/student/accessibility-controls";
import { StudentShell } from "@/components/student/shell";
import { SubjectPerformance } from "./subject-performance";
import { RankSummaryCard } from "@/components/student/leaderboard";
import { PrintPracticeKit } from "./print-practice-kit";
import { getAttemptPerformance, type AttemptPerformance } from "@/lib/attempt-performance";
import { describeAttemptContent, getAttemptReviewAccess, paywallHref } from "@/lib/payments/access";

export const metadata = { title: "Test Result — Mock Test Series.in" };

export default async function AttemptResultPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const { attemptId } = await params;
  const student = await requireStudentOrLogin();
  const attempt = await getOwnedAttempt(attemptId, student.id);
  if (!attempt) notFound();
  if (attempt.status !== AttemptStatus.SUBMITTED) redirect(`/student/attempt/${attemptId}`);

  const title = attemptTitle(attempt);

  // Mock Test result release (server-side): until the configured release
  // instant, the student sees only that the submission was recorded — no
  // score, breakdown, leaderboard, answer key or Review link.
  if (attempt.testType === TestType.FULL_MOCK && attempt.mockTest && !isMockResultReleased(attempt.mockTest)) {
    const releaseAt = mockResultReleaseInstant(attempt.mockTest);
    return (
      <StudentShell student={student}>
        <div className="mx-auto flex w-full max-w-2xl flex-col justify-center gap-6 px-4 py-10 sm:px-6">
          <div className="text-center">
            <Clock className="mx-auto h-10 w-10 text-[var(--color-primary)]" aria-hidden />
            <h1 className="mt-2 text-2xl font-semibold text-[var(--color-foreground)]">{title}</h1>
            <p className="text-sm text-[var(--color-muted-foreground)]">Test submitted successfully</p>
          </div>
          <Card>
            <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--color-primary)]">Result Pending</p>
              <p className="text-sm text-[var(--color-foreground)]">
                Your answers are saved. Your score, answer review and Ask AI unlock
                {releaseAt ? <> on <strong>{formatIst(releaseAt)}</strong></> : " soon"}.
              </p>
            </CardContent>
          </Card>
          <Button asChild variant="outline">
            <Link href="/student/dashboard">Back to Dashboard</Link>
          </Button>
        </div>
      </StudentShell>
    );
  }

  const reviewLocked = attempt.testType === TestType.LIVE_TEST && attempt.liveTest?.status !== "RESULT_PUBLISHED";
  // The Review page enforces the same Premium gate itself; here it only swaps the button.
  const reviewAccess = await getAttemptReviewAccess(student.id, attempt);
  const reviewUnlockHref =
    reviewAccess.allowed || reviewAccess.purchasesPaused || reviewAccess.status === "NOT_AVAILABLE"
      ? null
      : paywallHref({ ...reviewAccess, trialUnused: false }, describeAttemptContent(attempt));

  const percentage = attempt.maxScore ? Math.max(0, Math.round(((attempt.score ?? 0) / attempt.maxScore) * 100)) : 0;
  const minutesTaken = attempt.timeTakenSeconds ? Math.round(attempt.timeTakenSeconds / 60) : 0;

  // Subject-wise breakdown, Topic Insights and Print Practice Kit only make
  // sense for full Mock Test attempts (Subject/Grand/Live/PYQ/Custom Module
  // attempts skip this section entirely).
  const isMockTest = attempt.testType === TestType.FULL_MOCK && attempt.mockTestId;

  // Ranking (lib/leaderboard.ts): Mock Tests and Previous Year Papers only;
  // null for every other test type. Already past the result-release gate.
  const ranking = await getAttemptRanking(attempt, { pageSize: 3 });

  let performance: AttemptPerformance = { subjects: [], strongTopics: [], needsImprovementTopics: [] };
  let paperResourceId: string | null = null;
  let omrResourceId: string | null = null;

  if (isMockTest && attempt.mockTestId) {
    const [breakdown, paperResource, omrResource] = await Promise.all([
      getAttemptPerformance(attempt.questions),
      prisma.testResource.findFirst({
        where: { type: "PAPER_PDF", isActive: true, mockTestId: attempt.mockTestId },
        select: { id: true },
      }),
      resolveOmrResource(attempt.mockTestId, attempt.examId),
    ]);
    performance = breakdown;
    paperResourceId = paperResource?.id ?? null;
    omrResourceId = omrResource;
  }

  return (
    <StudentShell student={student}>
      <div className="mx-auto flex w-full max-w-2xl flex-col justify-center gap-6 px-4 py-10 sm:px-6">
        <AccessibilityControls className="justify-end" />
        <div className="text-center">
          <Trophy className="mx-auto h-10 w-10 text-[var(--color-accent)]" aria-hidden />
          <h1 className="mt-2 text-2xl font-semibold text-[var(--color-foreground)]">{title}</h1>
          <p className="text-sm text-[var(--color-muted-foreground)]">Test submitted successfully</p>
        </div>

        <Card>
          <CardContent className="flex flex-col items-center gap-1 py-8">
            <p className="text-5xl font-bold text-[var(--color-foreground)]">{(attempt.score ?? 0).toFixed(2)}</p>
            <p className="text-sm text-[var(--color-muted-foreground)]">
              out of {attempt.maxScore} ({percentage}%)
            </p>
          </CardContent>
        </Card>

        {ranking ? <RankSummaryCard ranking={ranking} leaderboardHref={`/student/attempt/${attemptId}/leaderboard`} /> : null}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile
            icon={<CheckCircle2 className="h-5 w-5 text-[var(--color-success)]" aria-hidden />}
            label="Correct"
            value={attempt.correctCount ?? 0}
          />
          <StatTile
            icon={<XCircle className="h-5 w-5 text-[var(--color-error)]" aria-hidden />}
            label="Incorrect"
            value={attempt.incorrectCount ?? 0}
          />
          <StatTile
            icon={<MinusCircle className="h-5 w-5 text-[var(--color-muted-foreground)]" aria-hidden />}
            label="Unanswered"
            value={attempt.unansweredCount ?? 0}
          />
          <StatTile
            icon={<Clock className="h-5 w-5 text-[var(--color-primary)]" aria-hidden />}
            label="Time Taken"
            value={`${minutesTaken} min`}
          />
        </div>

        {reviewLocked ? (
          <p className="text-center text-xs text-[var(--color-muted-foreground)]">
            Answer review will be available once results are published for this Live Test.
          </p>
        ) : null}

        {isMockTest ? <SubjectPerformance performance={performance} /> : null}

        {isMockTest && (paperResourceId || omrResourceId) ? (
          <PrintPracticeKit paperResourceId={paperResourceId} omrResourceId={omrResourceId} />
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild variant="outline" className="flex-1">
            <Link href="/student/dashboard">Back to Dashboard</Link>
          </Button>
          {reviewAccess.allowed ? (
            <Button asChild className="flex-1" disabled={reviewLocked}>
              <Link href={`/student/attempt/${attemptId}/review`} aria-disabled={reviewLocked}>
                Review Answers
              </Link>
            </Button>
          ) : reviewUnlockHref ? (
            <Button asChild className="flex-1">
              <Link href={reviewUnlockHref} data-testid="review-unlock">
                Unlock Answer Review
              </Link>
            </Button>
          ) : null}
        </div>
        {reviewAccess.allowed ? null : (
          <p className="text-center text-xs text-[var(--color-muted-foreground)]">
            Answer review for this test needs Premium access. Your score and result summary stay available.
          </p>
        )}

        <WhatsAppShareButton
          text={`I scored ${(attempt.score ?? 0).toFixed(2)}/${attempt.maxScore} (${percentage}%) on "${title}" — Mock Test Series.in`}
        />
      </div>
    </StudentShell>
  );
}

function StatTile({ icon, label, value }: { icon: React.ReactNode; label: string; value: string | number }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-1 py-4">
        {icon}
        <p className="text-lg font-semibold text-[var(--color-foreground)]">{value}</p>
        <p className="text-xs text-[var(--color-muted-foreground)]">{label}</p>
      </CardContent>
    </Card>
  );
}

/** Resolution order for "which OMR applies here": mockTest -> exam -> global. */
async function resolveOmrResource(mockTestId: string, examId: string): Promise<string | null> {
  const byMockTest = await prisma.testResource.findFirst({
    where: { type: "OMR_TEMPLATE", isActive: true, mockTestId },
    select: { id: true },
  });
  if (byMockTest) return byMockTest.id;

  const byExam = await prisma.testResource.findFirst({
    where: { type: "OMR_TEMPLATE", isActive: true, examId, mockTestId: null },
    select: { id: true },
  });
  // The exam's own sheet only while its OMR switch is ON (otherwise the download route would 404).
  if (byExam && (await getExamFeatures(examId)).omrDownloadEnabled) return byExam.id;

  const global = await prisma.testResource.findFirst({
    where: { type: "OMR_TEMPLATE", isActive: true, examId: null, testSeriesId: null, mockTestId: null },
    select: { id: true },
  });
  return global?.id ?? null;
}
