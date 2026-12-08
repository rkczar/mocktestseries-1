import { cookies } from "next/headers";
import { getPublicTelegramChannel } from "@/lib/telegram-channel";
import { requireStudentOrLogin } from "@/lib/student-session";
import {
  getActiveExamsCatalog,
  getDashboardMetrics,
  getEnrolledExams,
  getExamScopedDashboardMetrics,
  getExamSubjectsOverview,
  getNextScheduledTestForStudent,
} from "@/lib/student-data";
import { getVisibleAnnouncementsForStudent } from "@/lib/notifications";
import { ACTIVE_EXAM_COOKIE } from "@/lib/active-exam";
import { examStatusNote } from "@/lib/exam-editorial-facts";
import { SubscriptionStatusCard } from "@/components/student/subscription-status-card";
import { AccessPanel } from "@/components/student/access-panel";
import { getStudentExamAccessSummaries } from "@/lib/payments/student-access";
import { ActiveExamDashboard } from "./active-exam-dashboard";
import { DashboardAnnouncements } from "./dashboard-announcements";
import { toDashboardMetricsView, toOverallRankView } from "./metrics-view";
import { getOverallStanding, OVERALL_MIN_RANKED_TESTS } from "@/lib/leaderboard";
import { getDashboardPaperViews, type DashboardPaperView } from "./pyq-view";
import { findPracticeOmrSheet } from "@/lib/omr-sheet";
import { ensureDefaultExamEnrollment } from "@/lib/default-enrollment";
import { InstallAppBanner } from "@/components/pwa/install-app";
import { FloatingWhatsAppSupport } from "@/components/support/floating-whatsapp-support";
import { getStudentDashboardLayout } from "@/lib/student-dashboard-layout";
import { getStudentReviewState } from "@/lib/student-review";
import { StudentReviewCard } from "./review-card";
import { getDashboardReviewsSafe } from "@/lib/reviews";
import { ReviewsSection } from "@/components/homepage/reviews-section";
import { getDashboardLiveCbtPromotion } from "@/lib/live-cbt";
import { getSiteUrl } from "@/lib/site-url";
import { TrialPopup } from "./trial-popup";
import { ExamEnrollPopup } from "./exam-enroll-popup";
import { examShortName } from "@/lib/exam-editorial-facts";
import { TrackOnce } from "@/components/analytics/track-once";
import { claimSignupEvent } from "@/lib/signup-tracking";
import { shouldShowUpgradeBanner, UpgradeBanner } from "@/components/student/upgrade-banner";
import { getTrialStatus } from "@/lib/premium-trial";
import { getPremiumPolicy } from "@/lib/premium-policy";

export const metadata = { title: "Dashboard — Mock Test Series.in" };

export default async function StudentDashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const student = await requireStudentOrLogin();
  // Arrived from a Premium lock: show trial / upgrade options right away.
  const sp = await searchParams;
  const premiumLocked = sp.premium === "locked";
  const cookieStore = await cookies();
  const requestedExamId = cookieStore.get(ACTIVE_EXAM_COOKIE)?.value;

  const [globalMetrics, dashboardAnnouncements, initialEnrolledExams] = await Promise.all([
    getDashboardMetrics(student.id),
    getVisibleAnnouncementsForStudent(student.id, { dashboardOnly: true, limit: 5 }),
    getEnrolledExams(student.id),
  ]);

  // Safety net for default enrollment (sign-up paths enroll first): a student
  // with no ACTIVE-exam enrollment is enrolled into the default exam here,
  // idempotently. Already-enrolled students never reach this write. When no
  // default exam exists, the existing "Browse Exams" prompt is shown instead.
  let enrolledExams = initialEnrolledExams;
  if (!enrolledExams.some((e) => e.isActive)) {
    const outcome = await ensureDefaultExamEnrollment(student.id);
    if (outcome.status === "ENROLLED") enrolledExams = await getEnrolledExams(student.id);
    // Two or more active exams and no enrollment yet: the student chooses (never auto-enrolled).
  }

  // No ACTIVE-exam enrollment left (two or more active exams, no default, or opted out): the mandatory
  // "Select Your Exam" popup asks for one; choosing enrolls through the existing /student/welcome action.
  const needsExamChoice = !enrolledExams.some((e) => e.isActive);
  const popupExams = needsExamChoice
    ? (await getActiveExamsCatalog(student.id)).map((e) => ({ id: e.id, code: e.code, name: e.name, shortName: examShortName(e.code, e.name) }))
    : [];

  // If only one Exam is enrolled it's auto-selected; if multiple, the cookie
  // (last switch, if it's still one of this student's enrollments) wins;
  // otherwise the oldest active enrollment (getEnrolledExams order) is the default.
  // Another exam's Premium lock names its exam (lib/payments/access.ts premiumLockedHref); enrolled exams only.
  const lockedExamId = premiumLocked && typeof sp.exam === "string" && enrolledExams.some((e) => e.id === sp.exam) ? sp.exam : null;
  const activeExamId =
    requestedExamId && enrolledExams.some((e) => e.id === requestedExamId) ? requestedExamId : (enrolledExams[0]?.id ?? null);

  const signup = await claimSignupEvent(student.id);
  const siteUrl = await getSiteUrl();
  const [[rawExamMetrics, subjects, nextTest, papers, overall], omrSheet, layout, accessSummaries, reviewState, publicReviews, liveCbt, telegramHref, trialStatus, premiumPolicy] = await Promise.all([
    activeExamId
      ? Promise.all([
          getExamScopedDashboardMetrics(student.id, activeExamId),
          getExamSubjectsOverview(activeExamId),
          getNextScheduledTestForStudent(student.id, activeExamId),
          getDashboardPaperViews(student.id, activeExamId),
          // Overall Rank card; never let it break the dashboard.
          getOverallStanding(activeExamId, student.id).catch(() => null),
        ])
      : Promise.all([null, [], getNextScheduledTestForStudent(student.id), [] as DashboardPaperView[], null]),
    findPracticeOmrSheet(activeExamId),
    getStudentDashboardLayout(),
    getStudentExamAccessSummaries(student.id, enrolledExams),
    // Never let the optional review block break the dashboard.
    getStudentReviewState(student.id).catch(() => null),
    // Same cached query as the homepage section; never throws, null hides the block.
    getDashboardReviewsSafe(),
    // Live CBT card (admin-promoted); never let it break the dashboard.
    getDashboardLiveCbtPromotion(student.id, activeExamId, siteUrl).catch(() => null),
    // Telegram Channel card; null (hidden) on any settings problem.
    getPublicTelegramChannel("dashboard"),
    // Upgrade card copy only (trial active / ended); never let it break the dashboard.
    getTrialStatus(student.id).catch(() => null),
    getPremiumPolicy(),
  ]);
  // Each exam has its own trial: the primary policy exam's (above) and, on another exam's dashboard, that exam's.
  const trialByExam = new Map<string, Awaited<ReturnType<typeof getTrialStatus>> | null>();
  if (premiumPolicy.examId) trialByExam.set(premiumPolicy.examId, trialStatus);
  if (activeExamId && activeExamId !== premiumPolicy.examId) trialByExam.set(activeExamId, await getTrialStatus(student.id, undefined, activeExamId).catch(() => null));
  // Server-rendered per exam; the client picks the active exam's card, so an
  // exam switch never shows another exam's access state.
  const upgradeBlockVisible = layout.some((b) => b.id === "premium-upgrade" && b.visible);
  const showsUpgrade = (s: (typeof accessSummaries)[number]) =>
    upgradeBlockVisible && shouldShowUpgradeBanner(s, trialByExam.get(s.exam.id) ?? null);
  const accessPanels = Object.fromEntries(
    accessSummaries.map((s) => [s.exam.id, <AccessPanel key={s.exam.id} summary={s} upsellElsewhere={showsUpgrade(s)} />])
  );
  const upgradeBanners = Object.fromEntries(
    accessSummaries.flatMap((s) =>
      showsUpgrade(s) ? [[s.exam.id, <UpgradeBanner key={s.exam.id} summary={s} trial={trialByExam.get(s.exam.id) ?? null} />]] : []
    )
  );
  const coveredProductIds = accessSummaries.flatMap((s) => (s.state === "ACTIVE" ? (s.entitlement?.productIds ?? []) : []));
  const initialMetrics = {
    ...toDashboardMetricsView(rawExamMetrics ?? globalMetrics),
    overallRank: rawExamMetrics && overall ? toOverallRankView({ id: rawExamMetrics.examId, name: rawExamMetrics.examName }, overall, OVERALL_MIN_RANKED_TESTS) : null,
  };
  const nextTestCard = nextTest
    ? {
        mockTestId: nextTest.mockTest.id,
        title: nextTest.mockTest.title,
        examName: nextTest.mockTest.exam.name,
        availability: nextTest.availability,
        availableFrom: nextTest.mockTest.availableFrom ? nextTest.mockTest.availableFrom.toISOString() : null,
        availableUntil: nextTest.mockTest.availableUntil ? nextTest.mockTest.availableUntil.toISOString() : null,
        enrollmentEnabled: nextTest.mockTest.enrollmentEnabled,
        enrolled: nextTest.enrolled,
      }
    : null;

  return (
    <div className="flex flex-col gap-6">
      <ActiveExamDashboard
        welcome={
          <>
            <h1 className="text-xl font-semibold text-[var(--color-foreground)]">Welcome back, {student.name?.split(" ")[0] ?? "Student"}</h1>
            <p className="text-sm text-[var(--color-muted-foreground)]">
              {globalMetrics.testsCompleted > 0
                ? `${globalMetrics.testsCompleted} test${globalMetrics.testsCompleted === 1 ? "" : "s"} completed so far.`
                : "Start your first test to see your progress here."}
            </p>
            <InstallAppBanner className="mt-3" />
          </>
        }
        enrolledExams={enrolledExams.map((e) => ({
          id: e.id,
          code: e.code,
          name: e.name,
          examDate: (e.examDate ?? e.upcomingDate)?.toISOString() ?? null,
          statusNote: examStatusNote(e.code),
        }))}
        initialActiveExamId={activeExamId}
        initialMetrics={initialMetrics}
        initialSubjects={subjects}
        studyStreak={globalMetrics.studyStreak}
        nextTest={nextTestCard}
        liveCbt={liveCbt}
        serverNow={Date.now()}
        omrResourceId={omrSheet?.id ?? null}
        initialPapers={papers}
        layout={layout}
        announcements={
          <DashboardAnnouncements
            announcements={dashboardAnnouncements.map((a) => ({
              id: a.id,
              title: a.title,
              message: a.message,
              priority: a.priority,
              ctaLabel: a.ctaLabel,
              ctaRoute: a.ctaRoute,
            }))}
          />
        }
        accessPanels={accessPanels}
        upgradeBanners={upgradeBanners}
        footer={<SubscriptionStatusCard studentId={student.id} excludeProductIds={coveredProductIds} />}
        reviewCard={reviewState ? <StudentReviewCard state={reviewState} /> : null}
        reviewsSection={
          publicReviews ? <ReviewsSection settings={publicReviews.settings} reviews={publicReviews.reviews} variant="dashboard" /> : null
        }
        telegramHref={telegramHref}
      />
      <FloatingWhatsAppSupport surface="dashboard" />
      {/* GA4 sign_up once per new account (server-claimed, lib/signup-tracking.ts), tagged with the exam it landed in. */}
      {signup ? <TrackOnce event="sign_up" onceKey={`sign_up:${student.id}`} params={{ exam_code: enrolledExams.find((e) => e.id === activeExamId)?.code ?? null }} /> : null}
      {/* Keyed: arriving at ?premium=locked from the dashboard itself must remount it, or the once-per-mount claim never runs. */}
      {/* The primary policy exam keeps its entry popup; another exam (its own trial, if its policy has one) is offered only from its Premium lock. */}
      {needsExamChoice ? <ExamEnrollPopup exams={popupExams} /> : null}
      {!needsExamChoice && !(lockedExamId && lockedExamId !== premiumPolicy.examId) && (!activeExamId || !premiumPolicy.examId || activeExamId === premiumPolicy.examId) ? <TrialPopup key={premiumLocked ? "locked" : "entry"} force={premiumLocked} /> : null}
      {!needsExamChoice && lockedExamId && lockedExamId !== premiumPolicy.examId ? <TrialPopup key={`locked-${lockedExamId}`} force examId={lockedExamId} /> : null}
    </div>
  );
}
