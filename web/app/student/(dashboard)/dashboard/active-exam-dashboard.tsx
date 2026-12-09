"use client";

import { Fragment, useEffect, useState, useTransition } from "react";
import { TelegramChannelCta } from "@/components/support/telegram-channel-cta";
import Link from "next/link";
import {
  GraduationCap,
  ClipboardList,
  ListChecks,
  History as HistoryIcon,
  ArrowRight,
  BookOpen,
  Flame,
  CheckCircle2,
  ListTodo,
  Trophy,
  CalendarClock,
  AlertTriangle,
  BarChart3,
  Bookmark,
  FileDown,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ACTIVE_EXAM_COOKIE } from "@/lib/active-exam";
import { formatIst } from "@/lib/ist-time";
import { examShortName } from "@/lib/exam-editorial-facts";
import { examCountdown } from "@/lib/exam-countdown";
import { ExamTabList, examTabClass } from "@/components/student/exam-tabs";
import { getActiveExamDashboardDataAction } from "./actions";
import { TestOnTheGo } from "./test-on-the-go";
import type { DashboardMetricsView } from "./metrics-view";
import type { DashboardPaperView } from "./pyq-view";
import { PreviousYearPapers } from "./previous-year-papers";
import {
  studentDashboardBlock,
  type StudentDashboardBlockId,
  type StudentDashboardGroup,
  type StudentDashboardLayout,
} from "@/lib/student-dashboard-blocks";
import { omrDownloadHref } from "@/components/omr/omr-practice-card";
import { InstallAppCard } from "@/components/pwa/install-app";
import type { LiveCbtPromotionView } from "@/lib/live-cbt";
import { LiveCbtPromotionCard } from "./live-cbt-promotion";

// Practice & Tests — every test/practice entry point, one card per action.
// Mock Tests covers the schedule too (it lives on the Test Series page).
const PRACTICE_LINKS = {
  mockTests: { label: "Mock Tests", href: "/student/test-series", icon: ClipboardList, description: "Test series & schedule" },
  subjectTest: { label: "Subject Test", href: "/student/subject-test", icon: BookOpen, description: "Practice by subject" },
  customModule: { label: "Custom Module", href: "/student/custom-module", icon: ListChecks, description: "Build your own practice set" },
};

// Overview links — where the numbers in Performance Summary come from.
const OVERVIEW_LINKS = [
  { label: "Analytics", href: "/student/analytics", icon: BarChart3, description: "Your performance breakdown" },
  { label: "History", href: "/student/history", icon: HistoryIcon, description: "Your past attempts" },
  { label: "My Exams", href: "/student/exams", icon: GraduationCap, description: "Browse exams, subjects and papers" },
];

interface NextTestCard {
  mockTestId: string;
  title: string;
  examName: string;
  availability: "UPCOMING" | "AVAILABLE" | "LIVE_NOW" | "CLOSED";
  availableFrom: string | null; // ISO
  availableUntil: string | null; // ISO — Fixed Window end
  enrollmentEnabled: boolean;
  enrolled: boolean;
}

/** Display-only countdown — startMockTestAttempt's server-side check is the real gate regardless of what this shows. */
function Countdown({ target }: { target: Date }) {
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    const tick = () => {
      const diffMs = target.getTime() - Date.now();
      if (diffMs <= 0) {
        setLabel(null);
        return;
      }
      const totalMinutes = Math.floor(diffMs / 60000);
      const days = Math.floor(totalMinutes / (60 * 24));
      const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
      const minutes = totalMinutes % 60;
      setLabel(days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`);
    };
    tick();
    const interval = setInterval(tick, 30_000);
    return () => clearInterval(interval);
  }, [target]);

  if (!label) return null;
  return <p className="text-xs text-[var(--color-muted-foreground)]">Starts in: {label}</p>;
}

interface ExamOption {
  id: string;
  code: string;
  name: string;
  examDate: string | null; // ISO — Exam.examDate (or upcomingDate), shown only when set
  statusNote: string | null; // official status (e.g. postponed), shown instead of the date
}

interface SubjectOverview {
  id: string;
  name: string;
  questionCount: number;
}

/** Same client-set-cookie pattern as ThemeToggle/TextSizeControl — a plain top-level function, never a mutation inline in the component body. */
function persistActiveExamCookie(examId: string) {
  document.cookie = `${ACTIVE_EXAM_COOKIE}=${examId}; path=/; max-age=31536000; SameSite=Lax`;
}

export function ActiveExamDashboard({
  welcome = null,
  enrolledExams,
  initialActiveExamId,
  initialMetrics,
  initialSubjects,
  studyStreak,
  nextTest: initialNextTest,
  liveCbt: initialLiveCbt = null,
  serverNow: initialServerNow,
  omrResourceId = null,
  initialPapers,
  layout,
  announcements = null,
  accessPanels = {},
  upgradeBanners = {},
  footer = null,
  reviewCard = null,
  reviewsSection = null,
  telegramHref = null,
}: {
  /** Server-rendered Welcome Back heading; shares one header row with the exam tabs. */
  welcome?: React.ReactNode;
  enrolledExams: ExamOption[];
  initialActiveExamId: string | null;
  initialMetrics: DashboardMetricsView;
  initialSubjects: SubjectOverview[];
  studyStreak: number;
  nextTest: NextTestCard | null;
  /** Admin-promoted Live CBT card (lib/live-cbt.ts#getDashboardLiveCbtPromotion); null hides the block. */
  liveCbt?: LiveCbtPromotionView | null;
  /** Server clock (ms) at render — the Live CBT countdown corrects the client clock by it. */
  serverNow: number;
  omrResourceId?: string | null;
  initialPapers: DashboardPaperView[];
  /** Admin-managed block order/visibility (lib/student-dashboard-layout.ts). */
  layout: StudentDashboardLayout;
  /** Server-rendered announcements — rendered first, directly under Welcome Back. */
  announcements?: React.ReactNode;
  /** Server-rendered Access & Subscription card per enrolled exam id (lib/payments/student-access.ts). */
  accessPanels?: Record<string, React.ReactNode>;
  /** Server-rendered Upgrade to Premium card per enrolled exam id (components/student/upgrade-banner.tsx); missing/null hides it. */
  upgradeBanners?: Record<string, React.ReactNode>;
  /** Lower-priority server-rendered content (subscription status), rendered last. */
  footer?: React.ReactNode;
  /** "Share your experience" review block (review-card.tsx); null when the student isn't eligible yet. */
  reviewCard?: React.ReactNode;
  /** "What Students Say" — published reviews (components/homepage/reviews-section.tsx, dashboard variant); null hides it. */
  reviewsSection?: React.ReactNode;
  telegramHref?: string | null;
}) {
  const [activeExamId, setActiveExamId] = useState(initialActiveExamId);
  const [metrics, setMetrics] = useState(initialMetrics);
  const [subjects, setSubjects] = useState(initialSubjects);
  const [nextTest, setNextTest] = useState(initialNextTest);
  const [papers, setPapers] = useState(initialPapers);
  const [liveCbt, setLiveCbt] = useState({ promo: initialLiveCbt, serverNow: initialServerNow });
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const activeExam = enrolledExams.find((e) => e.id === activeExamId) ?? null;

  const handleSwitch = (examId: string) => {
    if (examId === activeExamId || isPending) return;
    setSwitchError(null);
    persistActiveExamCookie(examId);
    startTransition(async () => {
      try {
        const data = await getActiveExamDashboardDataAction(examId);
        setActiveExamId(examId);
        setMetrics(data.metrics);
        setSubjects(data.subjects);
        setNextTest(data.nextTest);
        setPapers(data.papers);
        setLiveCbt({ promo: data.liveCbt, serverNow: data.serverNow });
      } catch (error) {
        setSwitchError(error instanceof Error ? error.message : "Could not switch exams.");
      }
    });
  };

  // Starts at the server clock (no hydration mismatch), then ticks so the day count rolls over at IST midnight.
  const [now, setNow] = useState(initialServerNow);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const countdown = activeExam ? examCountdown(activeExam.examDate, activeExam.statusNote, now) : null;
  const istDate = (d: Date) => formatIst(d).split(",")[0];

  // Every registered block (lib/student-dashboard-blocks.ts). null = nothing
  // to show for this student right now; the block is then skipped cleanly.
  const promoShown = liveCbt.promo !== null && layout.some((b) => b.id === "live-cbt-promotion" && b.visible);
  const blocks: Record<StudentDashboardBlockId, React.ReactNode> = {
    "access-status": activeExamId ? (accessPanels[activeExamId] ?? null) : null,
    "premium-upgrade": activeExamId ? (upgradeBanners[activeExamId] ?? null) : null,
    "performance-summary": (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <MetricTile icon={<CheckCircle2 className="h-5 w-5 text-[var(--color-success)]" aria-hidden />} label="MCQs Solved Today" value={metrics.mcqSolvedToday} />
        <MetricTile icon={<ListTodo className="h-5 w-5 text-[var(--color-primary)]" aria-hidden />} label="Questions Attempted" value={metrics.questionsAttempted} />
        <MetricTile icon={<Trophy className="h-5 w-5 text-[var(--color-accent)]" aria-hidden />} label="Tests Completed" value={metrics.testsCompleted} />
        <MetricTile icon={<Flame className="h-5 w-5 text-[var(--color-warning)]" aria-hidden />} label="Study Streak (All Exams)" value={`${studyStreak}d`} />
        <MetricTile
          icon={<BarChart3 className="h-5 w-5 text-[var(--color-info)]" aria-hidden />}
          label="Average Score"
          value={metrics.averageScore !== null ? metrics.averageScore.toFixed(1) : "—"}
        />
      </div>
    ),
    "overall-rank": metrics.overallRank ? <OverallRankCard view={metrics.overallRank} /> : null,
    "analytics-progress": (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {OVERVIEW_LINKS.map((link) => (
          <QuickLinkCard key={link.label} {...link} />
        ))}
        <QuickLinkCard
          label="Saved Questions"
          href="/student/saved"
          icon={Bookmark}
          description={`${metrics.savedQuestionsCount} ${activeExamId ? `saved in ${activeExam?.name ?? "this exam"}` : "saved · All Exams"}`}
        />
      </div>
    ),
    "live-cbt-promotion": liveCbt.promo ? (
      <LiveCbtPromotionCard key={liveCbt.promo.mockTestId} promo={liveCbt.promo} serverNow={liveCbt.serverNow} />
    ) : null,
    // The Live CBT card already shows this test: never show it twice.
    "test-schedule": nextTest && !(promoShown && liveCbt.promo?.mockTestId === nextTest.mockTestId) ? (
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-5">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-muted-foreground)]">
              <CalendarClock className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden />
              Test Schedule · Next Test
            </p>
            <p className="text-sm font-medium text-[var(--color-foreground)]">{nextTest.title}</p>
            <p className="text-xs text-[var(--color-muted-foreground)]">{nextTest.examName}</p>
            {nextTest.availableUntil ? (
              <Badge variant="info" className="mt-1 mr-1 w-fit">
                Live Test{nextTest.enrolled ? " · Enrolled" : ""}
              </Badge>
            ) : null}
            {nextTest.availability === "LIVE_NOW" ? (
              <Badge variant="warning" className="mt-1 w-fit">
                Live Now{nextTest.availableUntil ? ` · Ends ${formatIst(new Date(nextTest.availableUntil))}` : ""}
              </Badge>
            ) : nextTest.availability === "AVAILABLE" ? (
              <Badge variant="success" className="mt-1 w-fit">
                Available Now
              </Badge>
            ) : nextTest.availableFrom ? (
              <>
                <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">{formatIst(new Date(nextTest.availableFrom))}</p>
                <Countdown target={new Date(nextTest.availableFrom)} />
              </>
            ) : null}
          </div>
          <Button asChild variant={nextTest.availability !== "UPCOMING" ? "primary" : "outline"}>
            <Link href={nextTest.availability !== "UPCOMING" || nextTest.availableUntil ? `/student/test-series/${nextTest.mockTestId}` : "/student/test-series"}>
              {nextTest.availability === "LIVE_NOW"
                ? nextTest.enrollmentEnabled && !nextTest.enrolled
                  ? "Enroll / Start Live Test"
                  : "Enter Live Test"
                : nextTest.availability !== "UPCOMING"
                  ? "Start Test"
                  : nextTest.availableUntil
                    ? "View Live Test"
                    : "View Full Schedule"}
            </Link>
          </Button>
        </CardContent>
      </Card>
    ) : null,
    "mock-tests": <QuickLinkCard {...PRACTICE_LINKS.mockTests} />,
    "subject-test": <QuickLinkCard {...PRACTICE_LINKS.subjectTest} />,
    "custom-module": <QuickLinkCard {...PRACTICE_LINKS.customModule} />,
    // Direct download of the canonical branded OMR sheet — no intermediate page.
    "practice-omr": omrResourceId ? (
      <a href={omrDownloadHref(omrResourceId)} download>
        <QuickLinkCardBody label="Practice OMR Sheet" icon={FileDown} description="Download the printable OMR sheet" />
      </a>
    ) : null,
    "test-on-the-go": activeExamId && subjects.length > 0 ? <TestOnTheGo examId={activeExamId} subjects={subjects} /> : null,
    subjects:
      activeExamId && subjects.length > 0 ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-medium text-[var(--color-muted-foreground)]">Subjects in {activeExam?.name ?? "Active Exam"}</h3>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {subjects.map((s) => (
              <Link key={s.id} href={`/student/subject-test/${activeExamId}?subjectId=${s.id}`}>
                <Card className="h-full transition-shadow hover:shadow-md">
                  <CardContent className="flex flex-col gap-1 pt-5">
                    <p className="font-medium text-[var(--color-foreground)]">{s.name}</p>
                    <p className="text-xs text-[var(--color-muted-foreground)]">{s.questionCount} Questions</p>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        </div>
      ) : null,
    "previous-year-papers":
      activeExamId && papers.length > 0 ? <PreviousYearPapers papers={papers} examId={activeExamId} examName={activeExam?.name ?? "Active Exam"} /> : null,
    "continue-attempt": metrics.inProgress ? (
      <Card className="border-[var(--color-primary)]/40">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-5">
          <div>
            <p className="text-sm font-medium text-[var(--color-foreground)]">Continue: {metrics.inProgress.title}</p>
            <p className="text-sm text-[var(--color-muted-foreground)]">{metrics.inProgress.examName}</p>
          </div>
          <Button asChild>
            <Link href={`/student/attempt/${metrics.inProgress.id}/run`}>
              Continue <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </Button>
        </CardContent>
      </Card>
    ) : null,
    "recent-activity": (
      <Card>
        <CardHeader>
          <CardTitle>Recent Test</CardTitle>
        </CardHeader>
        <CardContent>
          {metrics.recentTest ? (
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-[var(--color-foreground)]">{metrics.recentTest.title}</p>
                <p className="text-sm text-[var(--color-muted-foreground)]">
                  {metrics.recentTest.score?.toFixed(1) ?? "—"} / {metrics.recentTest.maxScore}
                </p>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link href={`/student/attempt/${metrics.recentTest.id}/result`}>View</Link>
              </Button>
            </div>
          ) : (
            <p className="text-sm text-[var(--color-muted-foreground)]">No completed tests yet.</p>
          )}
        </CardContent>
      </Card>
    ),
    "weak-topics": (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[var(--color-warning)]" aria-hidden /> Weak Topics
          </CardTitle>
          <CardDescription>Where you&apos;ve gotten the most questions wrong recently</CardDescription>
        </CardHeader>
        <CardContent>
          {metrics.weakTopics.length === 0 ? (
            <p className="text-sm text-[var(--color-muted-foreground)]">Not enough data yet — keep practicing.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {metrics.weakTopics.map((t) => (
                <div key={t.topicId} className="flex items-center justify-between text-sm">
                  <span className="text-[var(--color-foreground)]">{t.name}</span>
                  <span className="text-[var(--color-muted-foreground)]">{t.incorrectCount} wrong</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    ),
    "subscription-status": footer,
    "install-app": <InstallAppCard />,
    "share-review": reviewCard,
    "student-reviews": reviewsSection,
    "telegram-channel": telegramHref ? <TelegramChannelCta href={telegramHref} variant="card" /> : null,
  };

  const sectionHeading: Partial<Record<StudentDashboardGroup, { id: string; title: React.ReactNode }>> = {
    overview: {
      id: "performance-summary",
      title: (
        <>
          Performance Summary{activeExam ? <span className="font-normal text-[var(--color-muted-foreground)]"> · {activeExam.name}</span> : null}
        </>
      ),
    },
    practice: { id: "practice-tests", title: "Practice & Tests" },
    // Previous Year Papers carries its own heading; account needs none.
    recent: { id: "recent-activity", title: "Recent Activity" },
  };

  return (
    <div className="flex flex-col gap-6">
      {/* 1. Welcome Back + compact exam tabs, one row (stacks on mobile) */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        {/* min width keeps many/long exam tabs from squeezing the welcome + install banner; tabs wrap instead */}
        <div className="min-w-0 sm:min-w-[18rem] sm:flex-1">{welcome}</div>
        {enrolledExams.length > 0 ? (
          <ExamTabList label="Active exam" className="sm:justify-end">
            {enrolledExams.map((exam) => (
              <button
                key={exam.id}
                type="button"
                onClick={() => handleSwitch(exam.id)}
                disabled={isPending}
                aria-pressed={exam.id === activeExamId}
                className={examTabClass(exam.id === activeExamId)}
              >
                {examShortName(exam.code, exam.name)}
              </button>
            ))}
          </ExamTabList>
        ) : null}
      </div>

      {/* 2. Active exam + countdown — canonical DB exam name and date */}
      {enrolledExams.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-[var(--color-primary)]/40 bg-[var(--color-surface)] px-4 py-3">
          <div className="min-w-0">
            <p className="font-semibold text-[var(--color-foreground)]">{activeExam?.name ?? "Select an exam"}</p>
            <p className="text-xs text-[var(--color-muted-foreground)]">
              {[
                countdown?.kind === "POSTPONED"
                  ? `${countdown.note} · New Exam Date: To Be Notified Soon`
                  : countdown?.kind === "TBA"
                    ? "Exam Date: To Be Announced"
                    : countdown && "date" in countdown
                      ? `Exam Date: ${istDate(countdown.date)}`
                      : null,
                subjects.length > 0 ? `${subjects.length} subject${subjects.length === 1 ? "" : "s"}` : null,
                subjects.length > 0 ? `${subjects.reduce((n, s) => n + s.questionCount, 0)} practice questions` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {switchError ? <p className="text-xs text-[var(--color-error)]">{switchError}</p> : null}
          </div>
          {countdown?.kind === "DAYS" ? (
            <div className="text-right">
              <p className="text-2xl font-semibold leading-none text-[var(--color-primary)]">{countdown.days}</p>
              <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--color-muted-foreground)]">
                Day{countdown.days === 1 ? "" : "s"} Remaining
              </p>
            </div>
          ) : countdown?.kind === "TODAY" ? (
            <Badge variant="success">Exam Day Today</Badge>
          ) : countdown?.kind === "PAST" ? (
            <Badge variant="neutral">Exam Held</Badge>
          ) : null}
        </div>
      ) : (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-5">
            <p className="text-sm text-[var(--color-muted-foreground)]">
              Enroll in an exam to personalize your dashboard with subjects, Test on the Go, and exam-scoped stats.
            </p>
            <Button asChild size="sm" variant="outline">
              <Link href="/student/exams">Browse Exams</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {/* 3. Announcements */}
      {announcements}

      {/* Registered blocks in the Admin → Website → Student Dashboard order. */}
      {renderDashboardSections(layout, blocks, sectionHeading)}
    </div>
  );
}

/**
 * Renders the visible, non-empty blocks in layout order. Consecutive blocks of
 * one group share a section heading; consecutive `card` blocks share a grid.
 */
function renderDashboardSections(
  layout: StudentDashboardLayout,
  blocks: Record<StudentDashboardBlockId, React.ReactNode>,
  headings: Partial<Record<StudentDashboardGroup, { id: string; title: React.ReactNode }>>
) {
  type Run = { group: StudentDashboardGroup; items: { id: StudentDashboardBlockId; cards: StudentDashboardBlockId[] }[] };
  const runs: Run[] = [];
  for (const entry of layout) {
    if (!entry.visible || blocks[entry.id] == null) continue;
    const meta = studentDashboardBlock(entry.id);
    let run = runs[runs.length - 1];
    if (!run || run.group !== meta.group) runs.push((run = { group: meta.group, items: [] }));
    const last = run.items[run.items.length - 1];
    if (meta.card && last && last.cards.length > 0) last.cards.push(entry.id);
    else run.items.push({ id: entry.id, cards: meta.card ? [entry.id] : [] });
  }

  const usedIds = new Set<string>();
  return runs.map((run, i) => {
    const heading = headings[run.group];
    const headingId = heading ? (usedIds.has(heading.id) ? `${heading.id}-${i}` : heading.id) : undefined;
    if (headingId) usedIds.add(headingId);
    const content = run.items.map((item) =>
      item.cards.length > 0 ? (
        <div key={item.id} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {item.cards.map((id) => (
            <Fragment key={id}>{blocks[id]}</Fragment>
          ))}
        </div>
      ) : (
        <Fragment key={item.id}>{blocks[item.id]}</Fragment>
      )
    );
    return heading ? (
      <section key={`${run.group}-${i}`} aria-labelledby={headingId} data-dashboard-group={run.group} className="flex flex-col gap-3">
        <h2 id={headingId} className="text-sm font-semibold text-[var(--color-foreground)]">
          {heading.title}
        </h2>
        {content}
      </section>
    ) : (
      <div key={`${run.group}-${i}`} data-dashboard-group={run.group} className="flex flex-col gap-3">
        {content}
      </div>
    );
  });
}

type QuickLink = { label: string; href: string; icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>; description: string };

function QuickLinkCard({ href, ...body }: QuickLink) {
  return (
    <Link href={href}>
      <QuickLinkCardBody {...body} />
    </Link>
  );
}

function QuickLinkCardBody({ label, icon: Icon, description }: Omit<QuickLink, "href">) {
  return (
    <Card className="h-full transition-shadow hover:shadow-md">
      <CardContent className="flex flex-col gap-2 pt-5">
        <Icon className="h-6 w-6 text-[var(--color-primary)]" aria-hidden />
        <p className="font-medium text-[var(--color-foreground)]">{label}</p>
        <p className="text-sm text-[var(--color-muted-foreground)]">{description}</p>
      </CardContent>
    </Card>
  );
}

/** One compact Overall Rank card; opens Ranking & Progress in Analytics. */
function OverallRankCard({ view }: { view: NonNullable<DashboardMetricsView["overallRank"]> }) {
  const ranked = view.rank !== null;
  return (
    <Link href={`/student/analytics?exam=${view.examId}#ranking`} data-testid="overall-rank-card" className="block">
      <Card className="transition-shadow hover:shadow-md">
        <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:gap-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
          <Trophy className="h-7 w-7 shrink-0 text-[var(--color-accent)]" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-muted-foreground)]">Overall Rank</p>
            {ranked ? (
              <p className="whitespace-nowrap text-xl font-bold text-[var(--color-foreground)]" data-testid="overall-rank-value">
                #{view.rank!.toLocaleString("en-IN")}{" "}
                <span className="text-sm font-medium text-[var(--color-muted-foreground)]">/ {view.total.toLocaleString("en-IN")}</span>
              </p>
            ) : (
              <>
                <p className="text-base font-semibold text-[var(--color-foreground)]">Not available yet</p>
                <p className="text-xs text-[var(--color-muted-foreground)]" data-testid="overall-rank-pending">
                  Complete {view.required} ranked tests to receive your rank. ({view.rankedTests} of {view.required} done)
                </p>
              </>
            )}
            <p className="truncate text-xs text-[var(--color-muted-foreground)]">{view.examName}</p>
          </div>
          </div>
          {ranked ? (
            <div className="flex gap-6 border-t border-[var(--color-border)] pt-3 text-center sm:border-0 sm:pt-0">
              <div>
                <p className="text-lg font-semibold text-[var(--color-foreground)]">Top {view.topPercent!.toFixed(1)}%</p>
                <p className="text-[11px] text-[var(--color-muted-foreground)]">of ranked students</p>
              </div>
              <div>
                <p className="text-lg font-semibold text-[var(--color-foreground)]">{view.rankedTests}</p>
                <p className="text-[11px] text-[var(--color-muted-foreground)]">Ranked Tests</p>
              </div>
            </div>
          ) : null}
          <ArrowRight className="hidden h-4 w-4 text-[var(--color-muted-foreground)] sm:block" aria-hidden />
        </CardContent>
      </Card>
    </Link>
  );
}

function MetricTile({ icon, label, value }: { icon: React.ReactNode; label: string; value: string | number }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-1 py-4 text-center">
        {icon}
        <p className="text-lg font-semibold text-[var(--color-foreground)]">{value}</p>
        <p className="text-xs text-[var(--color-muted-foreground)]">{label}</p>
      </CardContent>
    </Card>
  );
}
