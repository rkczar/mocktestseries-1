import "server-only";
import { AttemptStatus, QuestionStatus } from "@prisma/client";
import type {
  Countdown,
  DashboardResponse,
  DeviceSummary,
  EntitlementSummary,
  ExamSummary,
  LeaderboardResponse,
  NotificationsResponse,
  PlansResponse,
  TestCard,
  TestDetailResponse,
  TestKind,
} from "@mts/api-contracts";
import { prisma } from "@/lib/prisma";
import {
  getActiveExamsCatalog,
  computeStudyStreak,
  getDashboardPreviousYearPapers,
  getEnrolledExams,
  getExamScopedDashboardMetrics,
  getMockTestDetailForStudent,
  getPreviousYearPaperForStudent,
  getScheduledMockTestsForStudent,
  getSubjectTestSetup,
  isStudentEnrolledInExam,
} from "@/lib/student-data";
import { evaluateContentAccess, hasPaidPlanForEveryEnrolledExam, loadAccessContext, type AccessResult, type ContentDescriptor } from "@/lib/payments/access";
import { examShortName, examStatusNote } from "@/lib/exam-editorial-facts";
import { examCountdown } from "@/lib/exam-countdown";
import { studentConfigAllowed } from "@/lib/test-attempt";
import { getLeaderboard, getOverallStanding, getRankingConfig, OVERALL_MIN_RANKED_TESTS, type RankingTestRef } from "@/lib/leaderboard";
import { toOverallRankView } from "@/app/student/(dashboard)/dashboard/metrics-view";
import { isMockResultReleased } from "@/lib/mock-test-schedule";
import { getTrialStatus } from "@/lib/premium-trial";
import { getPublicPlanCatalog } from "@/lib/plans-catalog";
import { getVisibleAnnouncementsForStudent, markAnnouncementRead } from "@/lib/notifications";
import { getStudentDeviceSettings } from "@/lib/student-device-settings";
import { MobileApiError } from "@/lib/mobile/http";
import { getPublicPaperDownloads, PAPER_PDF_LANG_LABEL } from "@/lib/paper-pdfs";
import { getMobileConfig } from "@/lib/mobile/config";
import { toListItem } from "@/lib/mobile/cbt";

/**
 * Catalog, dashboard, premium and account reads for the app — adapters over
 * the same lib functions the web pages use (student-data, payments/access,
 * leaderboard, notifications, premium-trial, plans-catalog). No access rule
 * is re-implemented: every card's lock state is evaluateContentAccess.
 */

type ExamRow = { id: string; code: string; name: string; publicSlug: string | null; examDate: Date | null; upcomingDate: Date | null };

function examSummary(e: ExamRow, enrolled: boolean): ExamSummary {
  return {
    id: e.id,
    slug: e.publicSlug ?? e.code.toLowerCase(),
    name: e.name,
    shortName: examShortName(e.code, e.name),
    enrolled,
    examDate: (e.examDate ?? e.upcomingDate)?.toISOString() ?? null,
    examDateNote: examStatusNote(e.code),
  };
}

/** The app's Active Exam: StudentProfile.targetExamId when still enrolled + active, else the first enrolled exam. */
export async function resolveActiveExamId(studentId: string): Promise<string | null> {
  const [profile, enrolled] = await Promise.all([
    prisma.studentProfile.findUnique({ where: { studentId }, select: { targetExamId: true } }),
    getEnrolledExams(studentId),
  ]);
  if (profile?.targetExamId && enrolled.some((e) => e.id === profile.targetExamId)) return profile.targetExamId;
  return enrolled[0]?.id ?? null;
}

export async function listExams(studentId: string) {
  const [catalog, activeExamId] = await Promise.all([getActiveExamsCatalog(studentId), resolveActiveExamId(studentId)]);
  return { exams: catalog.map((e) => examSummary(e, e.isEnrolled)), activeExamId };
}

export async function setActiveExam(studentId: string, examId: string) {
  if (!(await isStudentEnrolledInExam(studentId, examId))) throw new MobileApiError("FORBIDDEN", "Enroll in this exam first.", 403);
  await prisma.studentProfile.upsert({ where: { studentId }, update: { targetExamId: examId }, create: { studentId, targetExamId: examId } });
  return listExams(studentId);
}

/** The exam a request is scoped to: the explicit one (must be enrolled) or the Active Exam. */
async function scopedExamId(studentId: string, examId: string | null): Promise<string | null> {
  if (!examId) return resolveActiveExamId(studentId);
  if (!(await isStudentEnrolledInExam(studentId, examId))) throw new MobileApiError("FORBIDDEN", "Enroll in this exam first.", 403);
  return examId;
}

// ─── Tests ──────────────────────────────────────────────────────────────────

function accessLabel(a: AccessResult): TestCard["access"] {
  return a.status === "FREE_ACCESS" ? "FREE" : a.allowed ? "UNLOCKED" : "LOCKED";
}

export async function listTests(studentId: string, examIdParam: string | null, kind: TestKind | null): Promise<TestCard[]> {
  const examId = await scopedExamId(studentId, examIdParam);
  if (!examId) return [];
  const [ctx, exam, attempts] = await Promise.all([
    loadAccessContext(studentId),
    prisma.exam.findUniqueOrThrow({ where: { id: examId }, select: { durationMinutes: true, negativeMarking: true } }),
    prisma.testAttempt.findMany({
      where: { studentId, examId, invalidatedAt: null, status: { in: [AttemptStatus.IN_PROGRESS, AttemptStatus.SUBMITTED] } },
      orderBy: { startedAt: "desc" },
      select: { id: true, status: true, mockTestId: true, previousYearPaperId: true, subjectId: true, sourceType: true },
    }),
  ]);
  const latest = (pick: (a: (typeof attempts)[number]) => boolean) => ({
    inProgressAttemptId: attempts.find((a) => pick(a) && a.status === AttemptStatus.IN_PROGRESS)?.id ?? null,
    lastAttemptId: attempts.find((a) => pick(a) && a.status === AttemptStatus.SUBMITTED)?.id ?? null,
  });
  const access = (c: ContentDescriptor) => accessLabel(evaluateContentAccess(ctx, c));
  const cards: TestCard[] = [];

  if (!kind || kind === "MOCK" || kind === "LIVE") {
    const { all } = await getScheduledMockTestsForStudent(studentId, examId);
    for (const { mockTest: m } of all) {
      const k: TestKind = m.enrollmentEnabled ? "LIVE" : "MOCK";
      if (kind && kind !== k) continue;
      cards.push({
        id: m.id,
        kind: k,
        title: m.title,
        questionCount: m._count.questions,
        durationMinutes: m.durationMinutes,
        negativeMarking: m.negativeMarking,
        access: access({ kind: "MOCK_TEST", id: m.id, examId: m.examId, testSeriesId: m.testSeriesId, accessType: m.accessType }),
        availableFrom: m.availableFrom?.toISOString() ?? null,
        availableUntil: m.availableUntil?.toISOString() ?? null,
        ...latest((a) => a.mockTestId === m.id),
      });
    }
  }
  if (!kind || kind === "PYQ") {
    for (const p of await getDashboardPreviousYearPapers(studentId, examId)) {
      cards.push({
        id: p.id,
        kind: "PYQ",
        title: p.year ? `${p.title} (${p.year})` : p.title,
        questionCount: p.questionCount,
        durationMinutes: exam.durationMinutes ?? null,
        negativeMarking: exam.negativeMarking ?? 0,
        access: access({ kind: "PREVIOUS_YEAR_PAPER", id: p.id, examId }),
        availableFrom: null,
        availableUntil: null,
        inProgressAttemptId: p.inProgressAttemptId,
        lastAttemptId: p.lastSubmittedAttemptId,
        year: p.year,
      });
    }
  }
  if (!kind || kind === "SUBJECT") {
    const setup = await getSubjectTestSetup(examId);
    const counts = await prisma.question.groupBy({
      by: ["subjectId"],
      where: { examId, status: QuestionStatus.PUBLISHED, excludeFromPractice: false },
      _count: { _all: true },
    });
    const countBy = new Map(counts.map((c) => [c.subjectId, c._count._all]));
    for (const s of setup?.exam.subjects ?? []) {
      cards.push({
        id: s.id,
        kind: "SUBJECT",
        title: s.name,
        questionCount: countBy.get(s.id) ?? 0,
        durationMinutes: null,
        negativeMarking: exam.negativeMarking ?? 0,
        access: access({ kind: "SUBJECT_TEST", id: null, examId }),
        availableFrom: null,
        availableUntil: null,
        ...latest((a) => a.sourceType === "SUBJECT_TEST" && a.subjectId === s.id),
      });
    }
  }
  return cards;
}

const lines = (s: string | null | undefined) => (s ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

export async function getTestDetail(studentId: string, kind: TestKind, id: string): Promise<TestDetailResponse> {
  const ctx = await loadAccessContext(studentId);
  if (kind === "MOCK" || kind === "LIVE") {
    const d = await getMockTestDetailForStudent(studentId, id);
    if (!d || (kind === "LIVE") !== d.mockTest.enrollmentEnabled) throw new MobileApiError("NOT_FOUND", "Test not found.", 404);
    const m = d.mockTest;
    const enrolled = m.enrollmentEnabled
      ? !!(await prisma.mockTestEnrollment.findUnique({ where: { mockTestId_studentId: { mockTestId: m.id, studentId } }, select: { id: true } }))
      : false;
    return {
      test: {
        id: m.id,
        kind,
        title: m.title,
        questionCount: m._count.questions,
        durationMinutes: m.durationMinutes,
        negativeMarking: m.negativeMarking,
        access: accessLabel(evaluateContentAccess(ctx, { kind: "MOCK_TEST", id: m.id, examId: m.examId, testSeriesId: m.testSeriesId, accessType: m.accessType })),
        availableFrom: m.availableFrom?.toISOString() ?? null,
        availableUntil: m.availableUntil?.toISOString() ?? null,
        inProgressAttemptId: d.inProgressAttempt?.id ?? null,
        lastAttemptId: d.latestSubmittedAttempt?.id ?? null,
      },
      instructions: lines(m.instructions ?? m.testSeries?.instructions ?? m.exam.instructions),
      sections: [],
      configurable: studentConfigAllowed("MOCK_TEST", m),
      ...(m.enrollmentEnabled ? { enrollment: { required: true, enrolled } } : {}),
    };
  }
  if (kind === "PYQ") {
    const d = await getPreviousYearPaperForStudent(id, studentId);
    if (!d) throw new MobileApiError("NOT_FOUND", "Test not found.", 404);
    const p = d.paper;
    const live = d.attempts.filter((a) => !a.invalidatedAt);
    return {
      test: {
        id: p.id,
        kind,
        title: p.year ? `${p.title} (${p.year})` : p.title,
        questionCount: p._count.questions,
        durationMinutes: p.exam.durationMinutes ?? null,
        negativeMarking: p.exam.negativeMarking ?? 0,
        access: accessLabel(evaluateContentAccess(ctx, { kind: "PREVIOUS_YEAR_PAPER", id: p.id, examId: p.examId })),
        availableFrom: null,
        availableUntil: null,
        inProgressAttemptId: live.find((a) => a.status === AttemptStatus.IN_PROGRESS)?.id ?? null,
        lastAttemptId: live.find((a) => a.status === AttemptStatus.SUBMITTED)?.id ?? null,
        year: p.year,
      },
      instructions: lines(p.exam.instructions),
      sections: [],
      configurable: studentConfigAllowed("PREVIOUS_YEAR_PAPER"),
      // Website paper PDFs (same offer list as the public paper pages); the download page re-checks access.
      paperPdfs: (await getPublicPaperDownloads(p.examId, [p.id])).map((o) => ({
        lang: o.lang,
        label: PAPER_PDF_LANG_LABEL[o.lang],
        path: `/student/papers/download?paperId=${encodeURIComponent(p.id)}&lang=${o.lang}`,
      })),
    };
  }
  const subject = await prisma.subject.findUnique({ where: { id }, select: { id: true, name: true } });
  const examId = await resolveActiveExamId(studentId);
  const card = examId ? (await listTests(studentId, examId, "SUBJECT")).find((c) => c.id === id) : undefined;
  if (!subject || !card) throw new MobileApiError("NOT_FOUND", "Test not found.", 404);
  return { test: card, instructions: [], sections: [], configurable: true };
}

// ─── Dashboard ──────────────────────────────────────────────────────────────

function toCountdown(examDate: string | null, note: string | null): Countdown {
  const c = examCountdown(examDate, note, Date.now());
  switch (c.kind) {
    case "POSTPONED":
      return { status: "POSTPONED", days: null, label: c.note };
    case "TBA":
      return { status: "TBA", days: null, label: "Exam date to be announced" };
    case "TODAY":
      return { status: "TODAY", days: 0, label: "Exam is today" };
    case "PAST":
      return { status: "PAST", days: null, label: "Exam date has passed" };
    default:
      return { status: "UPCOMING", days: c.days, label: `${c.days} day${c.days === 1 ? "" : "s"} to go` };
  }
}

/** Accuracy exactly as web getStudentAnalytics (student scope, lib/student-data.ts): correct ÷ (correct + incorrect) over non-excluded answers. */
async function analyticsAccuracy(studentId: string): Promise<number | null> {
  const rows = await prisma.answer.groupBy({ by: ["isCorrect"], where: { studentId, isCorrect: { not: null }, statsExcludedAt: null }, _count: { _all: true } });
  const correct = rows.find((r) => r.isCorrect === true)?._count._all ?? 0;
  const incorrect = rows.find((r) => r.isCorrect === false)?._count._all ?? 0;
  return correct + incorrect > 0 ? (correct / (correct + incorrect)) * 100 : null;
}

/** Same numbers as the web Student Dashboard and Analytics page: web computeStudyStreak + getExamScopedDashboardMetrics, and the Analytics accuracy formula (analyticsAccuracy; verify-mobile-api checks equality). */
export async function getDashboard(studentId: string, examIdParam: string | null): Promise<DashboardResponse> {
  const examId = await scopedExamId(studentId, examIdParam);
  // Study streak is global on the web ("Study Streak (All Exams)"), as is Analytics accuracy.
  // Only the two numbers needed (QA11 P2: running the whole web dashboard + analytics cost ~78 queries per load).
  const [premium, streakDays, accuracy] = await Promise.all([getEntitlements(studentId, examId), computeStudyStreak(studentId), analyticsAccuracy(studentId)]);
  const accuracyPercent = accuracy === null ? null : Math.round(accuracy * 10) / 10;
  if (!examId) {
    return {
      exam: null,
      countdown: null,
      stats: { testsCompleted: 0, accuracyPercent, averageScorePercent: null, streakDays },
      recent: [],
      premium,
    };
  }
  const [exam, metrics, recent, overall] = await Promise.all([
    prisma.exam.findUniqueOrThrow({ where: { id: examId }, select: { id: true, code: true, name: true, publicSlug: true, examDate: true, upcomingDate: true } }),
    getExamScopedDashboardMetrics(studentId, examId),
    prisma.testAttempt.findMany({
      where: { studentId, examId, invalidatedAt: null },
      orderBy: { startedAt: "desc" },
      take: 5,
      include: {
        exam: { select: { name: true } },
        mockTest: { select: { title: true, enrollmentEnabled: true, availableUntil: true, resultReleaseMode: true, resultReleaseAt: true } },
        customModule: { select: { title: true } },
        previousYearPaper: { select: { title: true, year: true } },
        subject: { select: { name: true } },
        grandTest: { select: { title: true } },
        liveTest: { select: { title: true, status: true } },
      },
    }),
    // Web dashboard Overall Rank block: same call, never breaks the dashboard.
    getOverallStanding(examId, studentId).catch(() => null),
  ]);
  // getWeakTopics returns topicId only; the app links each topic to its Subject Test.
  const topics = await prisma.topic.findMany({ where: { id: { in: metrics.weakTopics.map((w) => w.topicId) } }, select: { id: true, subjectId: true } });
  const subjectOf = new Map(topics.map((x) => [x.id, x.subjectId]));
  const summary = examSummary(exam, true);
  return {
    exam: summary,
    countdown: toCountdown(summary.examDate, summary.examDateNote),
    stats: {
      testsCompleted: metrics.testsCompleted,
      accuracyPercent,
      averageScorePercent: null,
      streakDays,
      mcqSolvedToday: metrics.mcqSolvedToday,
      questionsAttempted: metrics.questionsAttempted,
      averageScore: metrics.averageScore,
    },
    weakTopics: metrics.weakTopics.map((w) => ({ ...w, subjectId: subjectOf.get(w.topicId) ?? null })),
    overallRank: overall ? toOverallRankView({ id: exam.id, name: exam.name }, overall, OVERALL_MIN_RANKED_TESTS) : null,
    recent: recent.map(toListItem),
    premium,
  };
}

// ─── Premium ────────────────────────────────────────────────────────────────

const SOURCE: Record<string, EntitlementSummary["plans"][number]["source"]> = {
  PURCHASE: "WEB",
  COUPON: "WEB",
  ADMIN_GRANT: "ADMIN",
  PROMOTION: "ADMIN",
  FREE: "ADMIN",
};

export async function getEntitlements(studentId: string, examId?: string | null): Promise<EntitlementSummary> {
  const now = new Date();
  const [ents, trials, full, trialStatus] = await Promise.all([
    prisma.studentEntitlement.findMany({
      where: { studentId, status: "ACTIVE", startsAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      orderBy: { createdAt: "asc" },
      select: { productId: true, expiresAt: true, source: true, product: { select: { name: true } }, storeTransaction: { select: { platform: true } } },
    }),
    prisma.studentPremiumTrial.findMany({ where: { studentId, endsAt: { gt: now }, startedAt: { lte: now } }, select: { examId: true, endsAt: true } }),
    hasPaidPlanForEveryEnrolledExam(studentId, now),
    getTrialStatus(studentId, now, examId ?? undefined),
  ]);
  return {
    hasFullAccess: full,
    plans: [
      ...ents.map((e) => ({
        productId: e.productId,
        name: e.product.name,
        validUntil: e.expiresAt?.toISOString() ?? null,
        source: e.storeTransaction ? (e.storeTransaction.platform === "apple" ? ("APPLE" as const) : ("GOOGLE" as const)) : (SOURCE[e.source] ?? "WEB"),
      })),
      ...trials.map((t) => ({ productId: `trial:${t.examId}`, name: "Premium Trial", validUntil: t.endsAt.toISOString(), source: "TRIAL" as const })),
    ],
    trialEligible: trialStatus.phase === "ELIGIBLE",
  };
}

/** Purchasable plans exactly as /plans-and-pricing lists them, plus their store product ids (null until mapped). */
export async function getPlans(): Promise<PlansResponse> {
  const [catalog, cfg] = await Promise.all([getPublicPlanCatalog(), getMobileConfig()]);
  const plans = catalog.groups.flatMap((g) =>
    g.categories.flatMap((c) =>
      c.plans.map((p) => ({
        productId: p.id,
        name: p.title,
        description: p.description,
        webPriceInr: catalog.showPrices ? p.price.pricePaise / 100 : null,
        storeProductIds: cfg.storeProducts[p.id] ?? { apple: null, google: null },
      }))
    )
  );
  return { plans };
}

// ─── Leaderboard ────────────────────────────────────────────────────────────

/**
 * Per-test leaderboard (Mock Tests and PYQs only). Reachable when the web
 * would show it: the student has a SUBMITTED attempt on the test, the test's
 * leaderboard is on and (Mock) its result is released.
 */
export async function getTestLeaderboard(studentId: string, testKind: string, testId: string): Promise<LeaderboardResponse> {
  const test: RankingTestRef | null =
    testKind === "MOCK" || testKind === "LIVE" ? { kind: "MOCK_TEST", id: testId } : testKind === "PYQ" ? { kind: "PREVIOUS_YEAR_PAPER", id: testId } : null;
  if (!test) throw new MobileApiError("VALIDATION", "Leaderboards exist for Mock Tests and Previous Year Papers only.", 400);
  const submitted = await prisma.testAttempt.findFirst({
    where: {
      studentId,
      status: AttemptStatus.SUBMITTED,
      invalidatedAt: null,
      ...(test.kind === "MOCK_TEST" ? { mockTestId: testId } : { previousYearPaperId: testId }),
    },
    select: { mockTest: { select: { availableUntil: true, resultReleaseMode: true, resultReleaseAt: true } } },
  });
  if (!submitted) throw new MobileApiError("NOT_AVAILABLE", "Submit this test to see its leaderboard.", 409);
  if (submitted.mockTest && !isMockResultReleased(submitted.mockTest)) throw new MobileApiError("NOT_AVAILABLE", "The leaderboard opens when results are released.", 409);
  if (!(await getRankingConfig(test)).leaderboardEnabled) throw new MobileApiError("NOT_AVAILABLE", "The leaderboard is off for this test.", 409);
  const board = await getLeaderboard(test, studentId, { pageSize: 50 });
  return {
    entries: board.rows.map((r) => ({ rank: r.rank, name: r.displayName, score: r.score, isMe: r.isSelf })),
    me: board.self ? { rank: board.self.rank, score: board.self.score } : null,
    total: board.totalParticipants,
  };
}

// ─── Notifications / devices ────────────────────────────────────────────────

export async function getNotifications(studentId: string): Promise<NotificationsResponse> {
  // Announcements (website source) + push delivery log items (reminders, results, access). Announcement
  // pushes are not listed twice: their log rows are category examAnnouncements.
  const [allRows, dismissed, pushed] = await Promise.all([
    getVisibleAnnouncementsForStudent(studentId, { limit: 50 }),
    // Dismissed (same StudentNotificationState.dismissedAt the website sets) = hidden from the app's Alerts too.
    prisma.studentNotificationState.findMany({ where: { studentId, dismissedAt: { not: null } }, select: { announcementId: true } }),
    prisma.mobilePushDelivery.findMany({
      where: { studentId, category: { not: "examAnnouncements" } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, title: true, body: true, createdAt: true, readAt: true, link: true },
    }),
  ]);
  const gone = new Set(dismissed.map((d) => d.announcementId));
  const rows = allRows.filter((r) => !gone.has(r.id));
  const notifications = [
    ...rows.map((r) => ({ id: r.id, title: r.title, body: r.message, createdAt: (r.publishAt ?? r.createdAt).toISOString(), read: r.isRead, link: r.ctaRoute })),
    ...pushed.map((d) => ({ id: d.id, title: d.title, body: d.body, createdAt: d.createdAt.toISOString(), read: d.readAt != null, link: d.link })),
  ]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 50);
  return { notifications, unread: notifications.filter((n) => !n.read).length };
}

/** Marks only announcements this student can currently see, and the student's own delivery-log items. */
export async function markNotificationsRead(studentId: string, ids: string[]): Promise<NotificationsResponse> {
  const visible = new Set((await getVisibleAnnouncementsForStudent(studentId, { limit: 200 })).map((r) => r.id));
  for (const id of ids) if (visible.has(id)) await markAnnouncementRead(studentId, id);
  await prisma.mobilePushDelivery.updateMany({ where: { studentId, id: { in: ids }, readAt: null }, data: { readAt: new Date() } });
  return getNotifications(studentId);
}

export async function listDevices(studentId: string, currentDeviceId: string): Promise<{ devices: DeviceSummary[]; limit: number }> {
  const [settings, devices] = await Promise.all([
    getStudentDeviceSettings(),
    prisma.studentDevice.findMany({ where: { studentId, active: true }, orderBy: { lastSeenAt: "desc" } }),
  ]);
  return {
    devices: devices.map((d) => ({ id: d.id, displayName: d.displayName, deviceType: d.deviceType, os: d.os, lastSeenAt: d.lastSeenAt.toISOString(), current: d.id === currentDeviceId })),
    limit: settings.maxDevices,
  };
}
