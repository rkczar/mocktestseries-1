import "server-only";
import { LIVE_MOCK_TEST_WHERE, isMockResultReleased, type MockResultReleaseRow } from "@/lib/mock-test-schedule";
import {
  AttemptAnswerMode,
  AttemptSourceType,
  AttemptStatus,
  CustomModuleStatus,
  MockResultRelease,
  MockTestStatus,
  QuestionStatus,
  ReportType,
  TestType,
  type Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PAPER_PUBLISHED_QUESTION_COUNT } from "@/lib/pyq-membership";
import { getExamSubjects, getExamTaxonomy } from "@/lib/exam-taxonomy";
import { toIstDateString, istStartOfDay } from "@/lib/ist-time";
import { getAiSettings } from "@/lib/ai-settings";
import { attemptTitle } from "@/lib/attempt-title";
import { createDeletionRequest } from "@/lib/student-lifecycle";
import { liveMatchView, liveRichViews } from "@/lib/rich-content";
import { evaluateAttemptReviewAccess, loadAccessContext, type AccessContext } from "@/lib/payments/access";
import type { ExplanationView, MatchView, RichQuestionView } from "@/lib/rich-content-types";

/**
 * Every function here takes the authenticated studentId as a required
 * argument and threads it into the query as an ownership filter — there is
 * no code path in this module that reads or writes student-owned data
 * without it. Content reads (exams, mock tests, custom modules, questions)
 * are read-only from this side; Admin is the only writer.
 */

// Statuses visible to students. "Draft, Inactive and Archived must not
// appear in the normal student listing" — visible = PUBLISHED or ACTIVE.
const VISIBLE_CUSTOM_MODULE_STATUSES = [CustomModuleStatus.PUBLISHED, CustomModuleStatus.ACTIVE];

export async function logActivity(studentId: string, activity: string, metadata?: Record<string, unknown>) {
  await prisma.studentActivity.create({ data: { studentId, activity, metadata: metadata as never } });
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

export async function getStudentProfile(studentId: string) {
  return prisma.student.findUnique({
    where: { id: studentId },
    include: { profile: true, oauthAccounts: { select: { provider: true } } },
  });
}

// ---------------------------------------------------------------------------
// Exams / My Exams
// ---------------------------------------------------------------------------

export async function getActiveExamsCatalog(studentId?: string) {
  const [exams, enrollments] = await Promise.all([
    prisma.exam.findMany({
      where: { isActive: true },
      orderBy: [{ order: "asc" }, { name: "asc" }],
      include: {
        _count: {
          select: {
            previousYearPapers: true,
            mockTests: { where: { status: MockTestStatus.PUBLISHED } },
            customModules: { where: { status: { in: VISIBLE_CUSTOM_MODULE_STATUSES } } },
          },
        },
      },
    }),
    studentId ? prisma.studentExamEnrollment.findMany({ where: { studentId }, select: { examId: true } }) : Promise.resolve([]),
  ]);
  const enrolledIds = new Set(enrollments.map((e) => e.examId));
  return exams.map((exam) => ({ ...exam, isEnrolled: enrolledIds.has(exam.id) }));
}

// ---------------------------------------------------------------------------
// Exam enrollment ("My Exams")
//
// Additive: access to content is NOT gated on enrollment (free/demo behavior
// keeps working everywhere else) — this only gives a student a focused list
// and, later, a first-class dimension for paid-access gating (Step 7.5).
// ---------------------------------------------------------------------------

/** Server-side enrollment gate for anything scoped to a student-selected Active Exam. */
export async function isStudentEnrolledInExam(studentId: string, examId: string): Promise<boolean> {
  const row = await prisma.studentExamEnrollment.findUnique({ where: { studentId_examId: { studentId, examId } } });
  return row !== null;
}

/** Students can only enroll in an ACTIVE exam; returns false (no write) for an inactive or unknown one. */
export async function enrollInExam(studentId: string, examId: string): Promise<boolean> {
  const exam = await prisma.exam.findFirst({ where: { id: examId, isActive: true }, select: { id: true } });
  if (!exam) return false;
  await prisma.studentExamEnrollment.upsert({
    where: { studentId_examId: { studentId, examId } },
    update: {},
    create: { studentId, examId },
  });
  await logActivity(studentId, "EXAM_ENROLLED", { examId });
  return true;
}

export async function unenrollFromExam(studentId: string, examId: string) {
  await prisma.studentExamEnrollment.deleteMany({ where: { studentId, examId } });
  await logActivity(studentId, "EXAM_UNENROLLED", { examId });
}

/**
 * The student's enrolled ACTIVE exams, oldest enrollment first: inactive (draft) exams never reach
 * the switcher, and a student who adds a second exam keeps their original exam as the default view.
 */
export async function getEnrolledExams(studentId: string) {
  const enrollments = await prisma.studentExamEnrollment.findMany({
    where: { studentId, exam: { isActive: true } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { exam: true },
  });
  return enrollments.map((e) => e.exam);
}

export async function getExamDetailForStudent(examId: string) {
  const examRow = await prisma.exam.findFirst({
    where: { id: examId, isActive: true },
    include: {
      previousYearPapers: { where: { isActive: true }, orderBy: { year: "desc" } },
    },
  });
  if (!examRow) return null;
  // Canonical taxonomy: the exam's linked Subjects/Topics, in its own order.
  const exam = { ...examRow, subjects: await getExamTaxonomy(prisma, examId) };

  const [mockTests, customModules] = await Promise.all([
    prisma.mockTest.findMany({
      where: { examId, ...LIVE_MOCK_TEST_WHERE },
      orderBy: { order: "asc" },
      include: { _count: { select: { questions: { where: { excludedAt: null, question: { status: QuestionStatus.PUBLISHED } } } } } },
    }),
    prisma.customModule.findMany({
      where: { examId, status: { in: VISIBLE_CUSTOM_MODULE_STATUSES } },
      orderBy: { order: "asc" },
      include: { _count: { select: { questions: true } } },
    }),
  ]);

  return { exam, mockTests, customModules };
}

// ---------------------------------------------------------------------------
// Test Series / Mock Tests
// ---------------------------------------------------------------------------

/**
 * Scheduled Mock Test Series hub data. Buckets every PUBLISHED MockTest into
 * UPCOMING/AVAILABLE by DERIVED release state (lib/mock-test-schedule.ts),
 * never the raw persisted fields alone — the same "compute from server time"
 * discipline lib/live-test.ts already uses. A test with no availableFrom is
 * always AVAILABLE (legacy behavior preserved). Grouped by TestSeries for
 * the hub page; standalone tests are returned under a null-series group.
 */
export async function getScheduledMockTestsForStudent(studentId: string, onlyExamId?: string) {
  const { deriveMockTestAvailability } = await import("@/lib/mock-test-schedule");

  // Exam isolation: never a draft (inactive) exam's mocks; scoped to the student's enrolled active
  // exams; a student with no active enrollment sees every active exam. With onlyExamId (Test Series
  // exam selector) only that exam, and only if the student is enrolled in it: otherwise nothing.
  const enrolledIds = (
    await prisma.studentExamEnrollment.findMany({ where: { studentId, exam: { isActive: true } }, select: { examId: true } })
  ).map((e) => e.examId);
  const examScope =
    onlyExamId !== undefined
      ? { examId: { in: enrolledIds.includes(onlyExamId) ? [onlyExamId] : [] } }
      : enrolledIds.length > 0
        ? { examId: { in: enrolledIds } }
        : {};
  const mockTests = await prisma.mockTest.findMany({
    where: { AND: [LIVE_MOCK_TEST_WHERE, { exam: { isActive: true } }, examScope] },
    orderBy: [{ order: "asc" }, { createdAt: "desc" }],
    // Students only ever receive PUBLISHED questions (startMockTestAttempt),
    // so the count they see is that number, not the admin's attached total.
    include: { exam: true, testSeries: true, _count: { select: { questions: { where: { excludedAt: null, question: { status: QuestionStatus.PUBLISHED } } } } } },
  });

  const bestAttempts = await prisma.testAttempt.groupBy({
    by: ["mockTestId"],
    where: { studentId, sourceType: AttemptSourceType.MOCK_TEST, status: AttemptStatus.SUBMITTED, ...resultReleasedAttemptWhere() },
    _max: { score: true },
  });
  const bestByMockTest = new Map(bestAttempts.map((b) => [b.mockTestId, b._max.score]));

  const attempts = await prisma.testAttempt.findMany({
    where: { studentId, sourceType: AttemptSourceType.MOCK_TEST, invalidatedAt: null },
    orderBy: { startedAt: "desc" },
    select: { mockTestId: true, id: true, status: true },
  });
  const latestByMockTest = new Map<string, { id: string; status: AttemptStatus }>();
  const submittedMockTestIds = new Set<string>();
  for (const a of attempts) {
    if (!a.mockTestId) continue;
    if (!latestByMockTest.has(a.mockTestId)) latestByMockTest.set(a.mockTestId, { id: a.id, status: a.status });
    if (a.status === AttemptStatus.SUBMITTED) submittedMockTestIds.add(a.mockTestId);
  }

  // Live CBT enrollments (lib/live-cbt.ts): one indexed read, used by the Dashboard's Next Test card.
  const enrolledMockTestIds = new Set(
    (await prisma.mockTestEnrollment.findMany({ where: { studentId }, select: { mockTestId: true } })).map((e) => e.mockTestId)
  );

  const now = new Date();
  const rows = mockTests.map((mockTest) => ({
    mockTest,
    availability: deriveMockTestAvailability(mockTest, now),
    bestScore: bestByMockTest.get(mockTest.id) ?? null,
    latestAttempt: latestByMockTest.get(mockTest.id) ?? null,
    hasSubmittedAttempt: submittedMockTestIds.has(mockTest.id),
    enrolled: enrolledMockTestIds.has(mockTest.id),
  }));

  const groupMap = new Map<string, { series: (typeof mockTests)[number]["testSeries"]; tests: typeof rows }>();
  for (const row of rows) {
    const key = row.mockTest.testSeriesId ?? "__standalone__";
    if (!groupMap.has(key)) groupMap.set(key, { series: row.mockTest.testSeries, tests: [] });
    groupMap.get(key)!.tests.push(row);
  }

  return { groups: Array.from(groupMap.values()), all: rows };
}

export type ScheduledMockTestRow = Awaited<ReturnType<typeof getScheduledMockTestsForStudent>>["all"][number];

/**
 * One LIVE mock test for the student's Mock Test Details / Instructions page
 * (/student/test-series/[mockTestId]) — the step BEFORE any TestAttempt
 * exists, so reading instructions never burns the attempt timer. Same
 * visibility (LIVE_MOCK_TEST_WHERE) and PUBLISHED-question count as the Test
 * Series list; the start gate itself stays startMockTestAttempt.
 */
export async function getMockTestDetailForStudent(studentId: string, mockTestId: string) {
  const { deriveMockTestAvailability } = await import("@/lib/mock-test-schedule");
  const mockTest = await prisma.mockTest.findFirst({
    where: { id: mockTestId, ...LIVE_MOCK_TEST_WHERE, exam: { isActive: true } },
    include: {
      exam: { select: { id: true, name: true, instructions: true, languageMode: true } },
      testSeries: { select: { id: true, name: true, instructions: true } },
      _count: { select: { questions: { where: { excludedAt: null, question: { status: QuestionStatus.PUBLISHED } } } } },
    },
  });
  if (!mockTest) return null;

  const attempts = await prisma.testAttempt.findMany({
    where: { studentId, mockTestId, sourceType: AttemptSourceType.MOCK_TEST, invalidatedAt: null },
    orderBy: { startedAt: "desc" },
    select: { id: true, status: true, entryMode: true },
  });
  return {
    mockTest,
    availability: deriveMockTestAvailability(mockTest),
    inProgressAttempt: attempts.find((a) => a.status === AttemptStatus.IN_PROGRESS) ?? null,
    latestSubmittedAttempt: attempts.find((a) => a.status === AttemptStatus.SUBMITTED) ?? null,
  };
}

/**
 * Picks the single test to surface on the Dashboard's "Next Test" card:
 * a Live CBT that is LIVE NOW and not yet submitted (soonest to close), else
 * an UPCOMING Live CBT the student is enrolled in (soonest start), else an
 * AVAILABLE test the student hasn't submitted yet (soonest by availableFrom,
 * nulls first since they've been open longest), else the soonest UPCOMING
 * test. A Live CBT comes first because it only runs inside its window, while
 * an always-open mock can be taken any time. Optionally scoped to one exam.
 * Display-only — the actual gate is startMockTestAttempt's server-side
 * isMockTestAvailable check, not anything derived here.
 */
export async function getNextScheduledTestForStudent(studentId: string, examId?: string | null) {
  const { all } = await getScheduledMockTestsForStudent(studentId);
  const candidates = examId ? all.filter((row) => row.mockTest.examId === examId) : all;

  const byAvailableFromAsc = (a: ScheduledMockTestRow, b: ScheduledMockTestRow) => {
    const at = a.mockTest.availableFrom?.getTime() ?? 0;
    const bt = b.mockTest.availableFrom?.getTime() ?? 0;
    return at - bt;
  };

  const liveNow = candidates
    .filter((row) => row.availability === "LIVE_NOW" && !row.hasSubmittedAttempt)
    .sort((a, b) => (a.mockTest.availableUntil?.getTime() ?? 0) - (b.mockTest.availableUntil?.getTime() ?? 0));
  if (liveNow.length > 0) return liveNow[0];

  const upcomingEnrolledLive = candidates
    .filter((row) => row.availability === "UPCOMING" && row.enrolled && row.mockTest.availableUntil !== null)
    .sort(byAvailableFromAsc);
  if (upcomingEnrolledLive.length > 0) return upcomingEnrolledLive[0];

  const available = candidates
    .filter((row) => row.availability === "AVAILABLE" && !row.hasSubmittedAttempt)
    .sort(byAvailableFromAsc);
  if (available.length > 0) return available[0];

  const upcoming = candidates.filter((row) => row.availability === "UPCOMING").sort(byAvailableFromAsc);
  return upcoming[0] ?? null;
}

// ---------------------------------------------------------------------------
// Custom Modules
// ---------------------------------------------------------------------------

export async function getPublishedCustomModulesForStudent(studentId: string, examId?: string) {
  const modules = await prisma.customModule.findMany({
    where: { status: { in: VISIBLE_CUSTOM_MODULE_STATUSES }, examId: examId || undefined },
    orderBy: [{ order: "asc" }, { createdAt: "desc" }],
    include: { exam: true, _count: { select: { questions: true } } },
  });

  const bestAttempts = await prisma.testAttempt.groupBy({
    by: ["customModuleId"],
    where: { studentId, sourceType: AttemptSourceType.CUSTOM_MODULE, status: AttemptStatus.SUBMITTED },
    _max: { score: true },
  });
  const bestByModule = new Map(bestAttempts.map((b) => [b.customModuleId, b._max.score]));

  const latestAttempts = await prisma.testAttempt.findMany({
    where: { studentId, sourceType: AttemptSourceType.CUSTOM_MODULE, invalidatedAt: null },
    orderBy: { startedAt: "desc" },
    select: { customModuleId: true, id: true, status: true },
  });
  const latestByModule = new Map<string, { id: string; status: AttemptStatus }>();
  for (const a of latestAttempts) {
    if (a.customModuleId && !latestByModule.has(a.customModuleId)) {
      latestByModule.set(a.customModuleId, { id: a.id, status: a.status });
    }
  }

  return modules.map((m) => ({
    module: m,
    bestScore: bestByModule.get(m.id) ?? null,
    latestAttempt: latestByModule.get(m.id) ?? null,
  }));
}

/**
 * A student-owned module is only visible to its creator here — the `OR`
 * clause is the whole enforcement point, mirroring startCustomModuleAttempt
 * in lib/test-attempt.ts. Shared access goes through the shareToken path
 * (getCustomModuleByShareToken) instead of this id-keyed lookup.
 */
export async function getCustomModuleDetailForStudent(moduleId: string, studentId: string) {
  const customModule = await prisma.customModule.findFirst({
    where: {
      id: moduleId,
      status: { in: VISIBLE_CUSTOM_MODULE_STATUSES },
      OR: [{ isStudentOwned: false }, { createdByStudentId: studentId }],
      exam: { isActive: true },
    },
    include: { exam: true, _count: { select: { questions: true } } },
  });
  if (!customModule) return null;

  const attempts = await prisma.testAttempt.findMany({
    where: { studentId, customModuleId: moduleId },
    orderBy: { startedAt: "desc" },
  });

  return { module: customModule, attempts };
}

/** "My Modules" — every Custom Module V2 the student built themselves, newest first. */
export async function getStudentOwnedCustomModules(studentId: string) {
  const modules = await prisma.customModule.findMany({
    where: { createdByStudentId: studentId, isStudentOwned: true },
    orderBy: { createdAt: "desc" },
    take: 50, // most recent — a student building many modules shouldn't make this list unbounded
    include: { exam: true, _count: { select: { questions: true } } },
  });

  const latestAttempts = await prisma.testAttempt.findMany({
    where: { studentId, sourceType: AttemptSourceType.CUSTOM_MODULE, customModuleId: { in: modules.map((m) => m.id) }, invalidatedAt: null },
    orderBy: { startedAt: "desc" },
    select: { customModuleId: true, id: true, status: true, score: true, maxScore: true },
  });
  const latestByModule = new Map<string, (typeof latestAttempts)[number]>();
  for (const a of latestAttempts) {
    if (a.customModuleId && !latestByModule.has(a.customModuleId)) latestByModule.set(a.customModuleId, a);
  }

  return modules.map((m) => ({ module: m, latestAttempt: latestByModule.get(m.id) ?? null }));
}

/** Looked up by the unguessable share token only — never by id — so a private module can't be reached by guessing. */
export async function getCustomModuleByShareToken(shareToken: string) {
  return prisma.customModule.findFirst({
    where: { shareToken, status: { in: VISIBLE_CUSTOM_MODULE_STATUSES }, exam: { isActive: true } },
    include: { exam: true, _count: { select: { questions: true } } },
  });
}

/** Idempotent — returns the existing token if one was already generated, otherwise mints and persists a new opaque one. */
export async function ensureCustomModuleShareToken(moduleId: string, studentId: string) {
  const existing = await prisma.customModule.findFirst({
    where: { id: moduleId, createdByStudentId: studentId, isStudentOwned: true },
    select: { shareToken: true },
  });
  if (!existing) throw new Error("Module not found.");
  if (existing.shareToken) return existing.shareToken;

  const token = crypto.randomUUID().replace(/-/g, "");
  await prisma.customModule.update({ where: { id: moduleId }, data: { shareToken: token } });
  return token;
}

// ---------------------------------------------------------------------------
// Previous Year Papers
// ---------------------------------------------------------------------------

export async function getPreviousYearPaperForStudent(paperId: string, studentId: string) {
  const paper = await prisma.previousYearPaper.findFirst({
    // An inactive (private / pre-launch) exam hides its papers even by direct id.
    where: { id: paperId, isActive: true, exam: { isActive: true } },
    include: { exam: true, _count: { select: PAPER_PUBLISHED_QUESTION_COUNT } },
  });
  if (!paper) return null;

  const attempts = await prisma.testAttempt.findMany({
    where: { studentId, previousYearPaperId: paperId },
    orderBy: { startedAt: "desc" },
  });

  return { paper, attempts };
}

/**
 * Student Dashboard → Previous Year Papers: the active papers of one exam
 * that have at least one PUBLISHED question (an empty paper can't start),
 * with this student's attempts on them. Two queries total, no per-paper
 * lookups. Attempts come back newest first, so the first IN_PROGRESS /
 * SUBMITTED row per paper is the one to Resume / show the Result for.
 */
export async function getDashboardPreviousYearPapers(studentId: string, examId: string) {
  const papers = await prisma.previousYearPaper.findMany({
    where: { examId, isActive: true, exam: { isActive: true }, questions: { some: { status: QuestionStatus.PUBLISHED } } },
    orderBy: [{ year: "desc" }, { order: "asc" }, { title: "asc" }],
    select: {
      id: true,
      title: true,
      year: true,
      paperCode: true,
      examId: true,
      _count: { select: PAPER_PUBLISHED_QUESTION_COUNT },
    },
  });
  if (papers.length === 0) return [];

  const attempts = await prisma.testAttempt.findMany({
    where: { studentId, previousYearPaperId: { in: papers.map((p) => p.id) }, invalidatedAt: null },
    orderBy: { startedAt: "desc" },
    select: { id: true, previousYearPaperId: true, status: true },
  });
  const inProgress = new Map<string, string>();
  const submitted = new Map<string, string>();
  for (const a of attempts) {
    const map = a.status === AttemptStatus.IN_PROGRESS ? inProgress : a.status === AttemptStatus.SUBMITTED ? submitted : null;
    if (map && a.previousYearPaperId && !map.has(a.previousYearPaperId)) map.set(a.previousYearPaperId, a.id);
  }

  return papers.map((p) => ({
    id: p.id,
    title: p.title,
    year: p.year,
    paperCode: p.paperCode,
    examId: p.examId,
    questionCount: p._count.questions,
    inProgressAttemptId: inProgress.get(p.id) ?? null,
    lastSubmittedAttemptId: submitted.get(p.id) ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Subject Test (unified test engine — Step 3)
// ---------------------------------------------------------------------------

/** Catalog for /student/subject-test — every active exam with a subject count. */
export async function getSubjectTestExams() {
  return prisma.exam.findMany({
    where: { isActive: true },
    orderBy: [{ order: "asc" }, { name: "asc" }],
    include: { _count: { select: { examSubjects: { where: { isActive: true } } } } },
  });
}

/**
 * Everything the subject-test builder screen needs, scoped to one exam:
 * subject/topic/sub-topic hierarchy and the distinct years that have any
 * PUBLISHED question under this exam. Question counts per selection are left
 * to the live `countPublishedQuestions` calls on the form's server action so
 * the numbers always reflect the current question bank.
 */
export async function getSubjectTestSetup(examId: string) {
  const examRow = await prisma.exam.findFirst({
    where: { id: examId, isActive: true },
    select: {
      id: true,
      name: true,
      instructions: true,
      durationMinutes: true,
      negativeMarking: true,
    },
  });
  if (!examRow) return null;
  // Only the taxonomy this exam links (Exam -> Subject -> Topic -> SubTopic).
  const taxonomy = await getExamTaxonomy(prisma, examId);
  const exam = {
    ...examRow,
    subjects: taxonomy.map((s) => ({
      id: s.id,
      name: s.name,
      topics: s.topics.map((t) => ({ id: t.id, name: t.name, subTopics: t.subTopics.map((st) => ({ id: st.id, name: st.name })) })),
    })),
  };

  const years = await prisma.question.groupBy({
    by: ["examYear"],
    where: { examId, status: QuestionStatus.PUBLISHED, excludeFromPractice: false, examYear: { not: null } },
    _count: { _all: true },
    orderBy: { examYear: "desc" },
  });

  return { exam, years: years.map((y) => y.examYear as number).filter((y): y is number => y !== null) };
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

export async function getStudentAttemptHistory(
  studentId: string,
  filters: { examId?: string; sourceType?: AttemptSourceType } = {}
) {
  return prisma.testAttempt.findMany({
    where: {
      studentId,
      examId: filters.examId || undefined,
      sourceType: filters.sourceType || undefined,
      // An attempt invalidated by a content replacement is no longer the
      // student's history (docs/QUESTION-RETIREMENT.md); it stays for audit only.
      invalidatedAt: null,
    },
    orderBy: { startedAt: "desc" },
    include: { exam: true, mockTest: true, customModule: true, previousYearPaper: true, subject: true },
  });
}

/**
 * Ownership-checked attempt fetch — returns null (never another student's
 * row) if not owned by studentId. Also the request-time reconciliation point
 * (Step 5.6): if the attempt is still IN_PROGRESS but its effective window
 * has closed, it's finalized here before being returned, so every page that
 * reads an attempt (run/result/review) always sees settled, consistent
 * state — never a stale IN_PROGRESS row past its own deadline.
 */
export async function getOwnedAttempt(attemptId: string, studentId: string) {
  const attempt = await prisma.testAttempt.findFirst({
    where: { id: attemptId, studentId },
    include: {
      exam: true,
      mockTest: true,
      customModule: true,
      previousYearPaper: true,
      subject: true,
      grandTest: true,
      liveTest: true,
      questions: { orderBy: { order: "asc" }, include: { answer: true } },
    },
  });
  if (!attempt) return null;

  const { finalizeIfExpired } = await import("@/lib/test-attempt");
  if (await finalizeIfExpired(attempt)) {
    return getOwnedAttempt(attemptId, studentId);
  }
  return attempt;
}

/**
 * Prisma `where` fragment excluding SUBMITTED Mock Test attempts whose
 * result is not yet released (lib/mock-test-schedule.ts#isMockResultReleased,
 * expressed as a query). Spread into every student-facing score aggregate
 * (dashboard averages, analytics, weak topics, best score) so a held result
 * can't leak through a derived number before its release time. Attempts
 * with no Mock Test are unaffected.
 */
export function resultReleasedAttemptWhere(now: Date = new Date()) {
  return {
    NOT: {
      mockTest: {
        is: {
          OR: [
            { resultReleaseMode: MockResultRelease.CUSTOM_DATE, resultReleaseAt: { gt: now } },
            { resultReleaseMode: MockResultRelease.AFTER_WINDOW, availableUntil: { gt: now } },
          ],
        },
      },
    },
  } satisfies Prisma.TestAttemptWhereInput;
}

/**
 * The attempt-level answer-key hold, exactly as the Review page applies it: a
 * Full Mock whose result release instant hasn't passed, or a legacy Live Test
 * whose results aren't published. Pure — the one definition every
 * question-keyed surface below derives from.
 */
export function isAttemptAnswerKeyHeld(
  attempt: {
    testType: TestType;
    mockTest?: MockResultReleaseRow | null;
    liveTest?: { status: string } | null;
  },
  now: Date = new Date()
): boolean {
  if (attempt.testType === TestType.FULL_MOCK && attempt.mockTest && !isMockResultReleased(attempt.mockTest, now)) return true;
  if (attempt.testType === TestType.LIVE_TEST && attempt.liveTest?.status !== "RESULT_PUBLISHED") return true;
  return false;
}

/**
 * Why a question's answer may or may not be shown to this student:
 *  - REVEALABLE  — it is in one of their SUBMITTED attempts whose answer key is released
 *                  (or the server already revealed it to them after they committed an answer
 *                  in a running INSTANT attempt), and in no other IN_PROGRESS or held attempt.
 *  - IN_PROGRESS — it is part of a test they are still taking.
 *  - RESULT_HELD — it is in a submitted test whose result isn't released yet.
 *  - PREMIUM_LOCKED — it is only in attempts whose test the student can no longer
 *                  access (e.g. a Premium paper taken during a trial that has since
 *                  ended): an attempt record alone never unlocks its answers.
 *  - NO_ACCESS   — they never legitimately reviewed it (no submitted attempt contains it).
 */
export type AnswerRevealStatus = "REVEALABLE" | "IN_PROGRESS" | "RESULT_HELD" | "PREMIUM_LOCKED" | "NO_ACCESS";

/** Attempt fields the content-access engine needs (lib/payments/access.ts#describeAttemptContent). */
const ATTEMPT_ACCESS_SELECT = {
  sourceType: true,
  testType: true,
  examId: true,
  mockTestId: true,
  grandTestId: true,
  liveTestId: true,
  previousYearPaperId: true,
  customModuleId: true,
  grandTest: { select: { accessType: true } },
  customModule: { select: { accessType: true } },
} as const;

/**
 * Canonical answer-reveal rule for every question-keyed surface that has no
 * attemptId of its own — Saved Questions, Ask AI (explanations, explanation
 * variants, AI Question Variants) and the SAVED/INCORRECT practice filters.
 * Correct answers, isCorrect flags and explanations for a question are only
 * ever served when this returns REVEALABLE; it mirrors the Review page's
 * gate (isAttemptAnswerKeyHeld) so no surface can unlock earlier than Review.
 */
export async function getAnswerRevealStatuses(
  studentId: string,
  questionIds: string[],
  now: Date = new Date()
): Promise<Map<string, AnswerRevealStatus>> {
  const statuses = new Map<string, AnswerRevealStatus>(questionIds.map((id) => [id, "NO_ACCESS"]));
  if (questionIds.length === 0) return statuses;

  const rows = await prisma.testAttemptQuestion.findMany({
    where: {
      questionId: { in: questionIds },
      attempt: { studentId, status: { in: [AttemptStatus.IN_PROGRESS, AttemptStatus.SUBMITTED] } },
    },
    select: {
      questionId: true,
      answer: { select: { revealedAt: true } },
      attempt: {
        select: {
          ...ATTEMPT_ACCESS_SELECT,
          status: true,
          answerMode: true,
          mockTest: { select: { availableUntil: true, resultReleaseMode: true, resultReleaseAt: true, testSeriesId: true, accessType: true } },
          liveTest: { select: { status: true, accessType: true } },
        },
      },
    },
  });
  // Same decision as the Review page (getAttemptReviewAccess): one context for the whole batch.
  let accessCtx: AccessContext | null = null;
  const reviewAllowed = async (attempt: (typeof rows)[number]["attempt"]) =>
    evaluateAttemptReviewAccess((accessCtx ??= await loadAccessContext(studentId, now)), attempt).allowed;

  // Any blocking attempt wins over a released one: a question retaken in a
  // new, still-running test must stay locked until that test is over too.
  // The one exception is a question the server already revealed inside a
  // running "Show answer after each question" (INSTANT) attempt: the student
  // committed their answer and saw the key, so that row counts as REVEALABLE
  // (revealAnswer only stamps revealedAt after its own authorization). Any
  // OTHER running or held attempt containing the question still wins.
  // PREMIUM_LOCKED ranks below REVEALABLE: the same question in another attempt
  // the student may still review (e.g. the free paper) legitimately reveals it.
  const RANK: Record<AnswerRevealStatus, number> = { NO_ACCESS: 0, PREMIUM_LOCKED: 1, REVEALABLE: 2, RESULT_HELD: 3, IN_PROGRESS: 4 };
  for (const row of rows) {
    const committedReveal =
      row.attempt.status === AttemptStatus.IN_PROGRESS &&
      row.attempt.answerMode === AttemptAnswerMode.INSTANT &&
      !!row.answer?.revealedAt &&
      !isAttemptAnswerKeyHeld(row.attempt, now);
    let next: AnswerRevealStatus =
      committedReveal
        ? "REVEALABLE"
        : row.attempt.status === AttemptStatus.IN_PROGRESS
        ? "IN_PROGRESS"
        : isAttemptAnswerKeyHeld(row.attempt, now)
          ? "RESULT_HELD"
          : "REVEALABLE";
    if (next === "REVEALABLE" && !(await reviewAllowed(row.attempt))) next = "PREMIUM_LOCKED";
    if (RANK[next] > RANK[statuses.get(row.questionId) ?? "NO_ACCESS"]) statuses.set(row.questionId, next);
  }
  return statuses;
}

export async function getAnswerRevealStatus(studentId: string, questionId: string, now: Date = new Date()): Promise<AnswerRevealStatus> {
  return (await getAnswerRevealStatuses(studentId, [questionId], now)).get(questionId) ?? "NO_ACCESS";
}

/**
 * True when `questionId` belongs to this student's own SUBMITTED attempt
 * `attemptId` and that attempt's answer key is released — exactly when the
 * attempt's Review page (app/student/attempt/[attemptId]/review) already
 * shows the correct answer. Ask AI opened FROM that review uses this so a
 * second, still-running attempt that happens to contain the same question
 * doesn't show "available once you've submitted this test" on a test that
 * is submitted; nothing becomes visible that the review page isn't showing
 * (including its Premium gate, getAttemptReviewAccess).
 */
export async function isQuestionReviewableInAttempt(studentId: string, attemptId: string, questionId: string, now: Date = new Date()): Promise<boolean> {
  const row = await prisma.testAttemptQuestion.findFirst({
    where: { questionId, attemptId, attempt: { studentId, status: AttemptStatus.SUBMITTED } },
    select: {
      attempt: {
        select: {
          ...ATTEMPT_ACCESS_SELECT,
          mockTest: { select: { availableUntil: true, resultReleaseMode: true, resultReleaseAt: true, testSeriesId: true, accessType: true } },
          liveTest: { select: { status: true, accessType: true } },
        },
      },
    },
  });
  if (!row || isAttemptAnswerKeyHeld(row.attempt, now)) return false;
  return evaluateAttemptReviewAccess(await loadAccessContext(studentId, now), row.attempt).allowed;
}

/** Subset of `questionIds` whose answers this student may see (REVEALABLE). */
export async function getAnswerRevealableQuestionIds(studentId: string, questionIds: string[], now: Date = new Date()): Promise<Set<string>> {
  const statuses = await getAnswerRevealStatuses(studentId, questionIds, now);
  return new Set([...statuses].filter(([, s]) => s === "REVEALABLE").map(([id]) => id));
}

/** True if this student has a SUBMITTED attempt containing this question whose answer key is still held. */
export async function hasUnreleasedResultForQuestion(studentId: string, questionId: string, now: Date = new Date()): Promise<boolean> {
  return (await getAnswerRevealStatus(studentId, questionId, now)) === "RESULT_HELD";
}

/** True if this student currently has an IN_PROGRESS attempt that includes this question. */
export async function hasInProgressAttemptForQuestion(studentId: string, questionId: string): Promise<boolean> {
  return (await getAnswerRevealStatus(studentId, questionId)) === "IN_PROGRESS";
}

// ---------------------------------------------------------------------------
// Saved Questions
// ---------------------------------------------------------------------------

export interface SavedQuestionView {
  id: string;
  code: string;
  text: string;
  imageUrl: string | null;
  examName: string;
  subjectName: string | null;
  topicName: string | null;
  /** False while the answer key is locked (see getAnswerRevealStatuses) — options then carry no isCorrect at all. */
  answerRevealed: boolean;
  /**
   * PREMIUM_LOCKED: the student no longer has access to the test this was
   * saved from — text, options and media are withheld too (empty), not just
   * the answer key.
   */
  lockReason: Exclude<AnswerRevealStatus, "REVEALABLE"> | null;
  options: { label: string; text: string; imageUrl: string | null; isCorrect?: boolean }[];
  /** RICH_V1 only: server-rendered text/options + question/option images. */
  rich?: RichQuestionView;
  /** Human explanation — attached ONLY when answerRevealed, like isCorrect. */
  explanation?: ExplanationView;
  /** NEET Phase 4, advanced types only (absent = SINGLE_CORRECT). */
  questionType?: "MULTIPLE_CORRECT" | "MATCH_THE_FOLLOWING";
  /** MATCH_THE_FOLLOWING only: List I / List II (presentation, not answer-key data). */
  match?: MatchView;
}

/**
 * Saved Questions, serialized for the student. The answer key (isCorrect) is
 * attached ONLY for questions whose answers are REVEALABLE to this student;
 * for anything saved during a running test, from a held result, or never
 * legitimately reviewed, the field is absent from the data itself — never
 * merely hidden by the page.
 */
export async function getSavedQuestions(studentId: string, examId?: string): Promise<SavedQuestionView[]> {
  const rows = await prisma.savedQuestion.findMany({
    // A retired question is never shown again, not even from a bookmark
    // (docs/QUESTION-RETIREMENT.md); the bookmark row itself is kept.
    where: { studentId, question: { retiredAt: null, ...(examId ? { examId } : {}) } },
    orderBy: { createdAt: "desc" },
    select: {
      question: {
        select: {
          id: true,
          code: true,
          text: true,
          imageUrl: true,
          exam: { select: { name: true } },
          subject: { select: { name: true } },
          topic: { select: { name: true } },
          options: { orderBy: { order: "asc" }, select: { label: true, text: true, imageUrl: true, isCorrect: true } },
          contentFormat: true,
          explanation: true,
          questionType: true,
          matchSpec: true,
          assets: { select: { role: true, optionLabel: true, listKey: true, order: true, storageKey: true, alt: true, caption: true, width: true, height: true, darkBacking: true } },
        },
      },
    },
  });
  const statuses = await getAnswerRevealStatuses(studentId, rows.map((r) => r.question.id));

  return rows.map(({ question: q }) => {
    const status = statuses.get(q.id) ?? "NO_ACCESS";
    if (status === "PREMIUM_LOCKED") {
      return {
        id: q.id,
        code: q.code,
        text: "",
        imageUrl: null,
        examName: q.exam.name,
        subjectName: q.subject?.name ?? null,
        topicName: q.topic?.name ?? null,
        answerRevealed: false,
        lockReason: status,
        options: [],
      };
    }
    const answerRevealed = status === "REVEALABLE";
    // The explanation is answer-key data: it never leaves the server while the key is locked.
    const views = liveRichViews({ ...q, explanation: answerRevealed ? q.explanation : null });
    const match = liveMatchView(q);
    return {
      id: q.id,
      code: q.code,
      text: q.text,
      imageUrl: q.imageUrl,
      examName: q.exam.name,
      subjectName: q.subject?.name ?? null,
      topicName: q.topic?.name ?? null,
      answerRevealed,
      lockReason: answerRevealed ? null : status as Exclude<AnswerRevealStatus, "REVEALABLE">,
      options: q.options.map((o) =>
        answerRevealed
          ? { label: o.label, text: o.text, imageUrl: o.imageUrl, isCorrect: o.isCorrect }
          : { label: o.label, text: o.text, imageUrl: o.imageUrl }
      ),
      ...(views.rich ? { rich: views.rich } : {}),
      ...(answerRevealed && views.explanation ? { explanation: views.explanation } : {}),
      ...(q.questionType !== "SINGLE_CORRECT" ? { questionType: q.questionType } : {}),
      ...(match ? { match } : {}),
    };
  });
}

export async function isQuestionSaved(studentId: string, questionId: string) {
  const row = await prisma.savedQuestion.findUnique({ where: { studentId_questionId: { studentId, questionId } } });
  return Boolean(row);
}

/** Bulk-checks which of `questionIds` the student has saved — one query instead of N. */
export async function getSavedQuestionIdSet(studentId: string, questionIds: string[]) {
  if (questionIds.length === 0) return new Set<string>();
  const rows = await prisma.savedQuestion.findMany({
    where: { studentId, questionId: { in: questionIds } },
    select: { questionId: true },
  });
  return new Set(rows.map((r) => r.questionId));
}

/**
 * Save/unsave. Unsaving is always allowed; saving is allowed only for a
 * question in one of this student's own attempts (the test player and
 * Review are the only save surfaces) — including a still-running one, so
 * bookmarking mid-test keeps working. An arbitrary questionId is refused.
 */
export async function toggleSavedQuestion(studentId: string, questionId: string) {
  if (typeof questionId !== "string" || questionId.length === 0 || questionId.length > 64) {
    throw new Error("Unknown question.");
  }
  const existing = await prisma.savedQuestion.findUnique({ where: { studentId_questionId: { studentId, questionId } } });
  if (existing) {
    await prisma.savedQuestion.delete({ where: { id: existing.id } });
    return false;
  }
  const inOwnAttempt = await prisma.testAttemptQuestion.findFirst({
    where: { questionId, attempt: { studentId } },
    select: { id: true },
  });
  if (!inOwnAttempt) throw new Error("Only questions from your own tests can be saved.");
  await prisma.savedQuestion.create({ data: { studentId, questionId } });
  await logActivity(studentId, "QUESTION_SAVED", { questionId });
  return true;
}

// ---------------------------------------------------------------------------
// Reported Questions
// ---------------------------------------------------------------------------

export async function reportQuestion(
  studentId: string,
  questionId: string,
  reportType: ReportType,
  message: string | undefined,
  attemptId?: string,
  customModuleId?: string
) {
  await prisma.reportedQuestion.create({
    data: { studentId, questionId, reportType, message, attemptId, customModuleId },
  });
  await logActivity(studentId, "QUESTION_REPORTED", { questionId, reportType });
}

// ---------------------------------------------------------------------------
// AI Explanation
// ---------------------------------------------------------------------------

export async function getStoredAiExplanation(questionId: string) {
  return prisma.aIExplanation.findUnique({ where: { questionId } });
}

export async function getStoredAiExplanationVariant(questionId: string, variantId: string) {
  return prisma.aIExplanationVariant.findUnique({ where: { questionId_variantId: { questionId, variantId } } });
}

const AI_RATE_LIMIT_WINDOW_MS = 60 * 60_000;
export const AI_RATE_LIMIT_MAX_NEW_GENERATIONS = 30;

/**
 * Sensible per-student cost control (Step 6.4) on DISTINCT, UNCACHED AI
 * generations only — a cache hit is a cheap DB read and is never rate
 * limited. Reuses the existing StudentActivity log rather than a new table:
 * every genuinely new generation is logged as AI_EXPLANATION_GENERATED, and
 * this counts how many a student triggered in the last hour.
 */
export async function isAiGenerationRateLimited(studentId: string): Promise<boolean> {
  const count = await prisma.studentActivity.count({
    where: { studentId, activity: "AI_EXPLANATION_GENERATED", createdAt: { gte: new Date(Date.now() - AI_RATE_LIMIT_WINDOW_MS) } },
  });
  return count >= AI_RATE_LIMIT_MAX_NEW_GENERATIONS;
}

/** Active (started, unexpired, unrevoked) entitlement to any active PAID product — the "Complete / paid plan" test for AI quotas. */
export async function hasPaidAiPlan(studentId: string, now: Date = new Date()): Promise<boolean> {
  const count = await prisma.studentEntitlement.count({
    where: {
      studentId,
      status: "ACTIVE",
      startsAt: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      product: { accessType: "PAID", isActive: true },
    },
  });
  return count > 0;
}

export interface AiAccessQuota {
  allowed: boolean;
  limit: number;
  /** Distinct questions already counted against today's limit, BEFORE this check. Re-opening one of these costs nothing. */
  usedToday: number;
  remainingToday: number;
  alreadyViewedToday: boolean;
}

/** Today's (IST) AI access ledger + plan limit — the one read behind both checkAiAccessQuota and getAiAccessStatus. */
async function readAiAccessToday(studentId: string) {
  const [settings, paidPlan] = await Promise.all([getAiSettings(), hasPaidAiPlan(studentId)]);
  const limit = paidPlan ? settings.paidDailyLimit : settings.freeDailyLimit;
  const todayStart = istStartOfDay(new Date());

  const viewedToday = await prisma.studentActivity.findMany({
    where: { studentId, activity: "AI_EXPLANATION_VIEWED", createdAt: { gte: todayStart } },
    select: { metadata: true },
  });
  const distinctQuestionIds = new Set(
    viewedToday.map((a) => (a.metadata as { questionId?: string } | null)?.questionId).filter((id): id is string => Boolean(id))
  );
  return { settings, paidPlan, limit, distinctQuestionIds };
}

export interface AiAccessStatus {
  /** Plan decided by hasPaidAiPlan — the same entitlement test checkAiAccessQuota applies. */
  paidPlan: boolean;
  /** Credits left today before opening any NEW question; null = unlimited for this student's plan. */
  remainingToday: number | null;
  /** paidDailyLimit is null — only then may upgrade copy promise "Unlimited AI". */
  paidPlanUnlimited: boolean;
}

/**
 * Read-only view of the same daily ledger checkAiAccessQuota enforces — for
 * showing "N AI uses remaining today" before the student clicks anything.
 * Never consumes a credit and never decides access: every Ask AI action
 * still calls checkAiAccessQuota itself.
 */
export async function getAiAccessStatus(studentId: string): Promise<AiAccessStatus> {
  const { settings, paidPlan, limit, distinctQuestionIds } = await readAiAccessToday(studentId);
  return {
    paidPlan,
    remainingToday: limit === null ? null : Math.max(0, limit - distinctQuestionIds.size),
    paidPlanUnlimited: settings.paidDailyLimit === null,
  };
}

/**
 * Student-facing daily AI access entitlement (spec: "STUDENT AI ACCESS ≠
 * PROVIDER API CALL"). Counts DISTINCT questions the student has opened
 * Ask AI on today (IST), from the same StudentActivity log
 * isAiGenerationRateLimited reads — re-opening an already-counted question
 * is free; a new distinct question consumes one credit, whether served from
 * cache or freshly generated. Plan is decided server-side from the
 * entitlement DB (hasPaidAiPlan): a student holding any active entitlement
 * to a PAID product gets `paidDailyLimit` (null = unlimited), everyone else
 * `freeDailyLimit`. AI Explanations, Examiner Traps and AI Trap/Similar
 * questions are all served through this one quota.
 */
export async function checkAiAccessQuota(studentId: string, questionId: string): Promise<AiAccessQuota> {
  const { limit, distinctQuestionIds } = await readAiAccessToday(studentId);
  const alreadyViewedToday = distinctQuestionIds.has(questionId);
  const usedToday = distinctQuestionIds.size;

  if (limit === null || alreadyViewedToday || usedToday < limit) {
    return { allowed: true, limit: limit ?? Infinity, usedToday, remainingToday: limit === null ? Infinity : Math.max(0, limit - usedToday - (alreadyViewedToday ? 0 : 1)), alreadyViewedToday };
  }
  return { allowed: false, limit, usedToday, remainingToday: 0, alreadyViewedToday: false };
}

/** Logs a successful Ask AI access (cached or freshly generated) — the quota ledger checkAiAccessQuota reads, and the "views" side of Admin AI Usage's views/cache-hits/provider-calls split. */
export async function logAiAccess(studentId: string, questionId: string, opts: { cacheHit: boolean; provider: string; model: string; feature?: string }) {
  await logActivity(studentId, "AI_EXPLANATION_VIEWED", { questionId, ...opts });
}

// ---------------------------------------------------------------------------
// Profile / Account
// ---------------------------------------------------------------------------

/**
 * Students may only ever change their own bio here — the account `name` is
 * intentionally excluded from this data shape so a student can never rename
 * themselves through this path, no matter what a caller passes in. Only an
 * authorized Admin (Admin -> Students -> Student Profile, PERMISSIONS.STUDENTS_MANAGE)
 * may correct a student's name, via correctStudentNameAction.
 */
export async function updateStudentProfile(studentId: string, data: { bio: string }) {
  await prisma.studentProfile.upsert({
    where: { studentId },
    update: { bio: data.bio || null },
    create: { studentId, bio: data.bio || null },
  });
  await logActivity(studentId, "PROFILE_UPDATED");
}

/**
 * Delegates to the canonical lifecycle (lib/student-lifecycle.ts). Throws
 * DeletionLifecycleError if a request is already pending or the account is
 * no longer active — a duplicate is rejected, never silently merged.
 */
export async function requestAccountDeletion(studentId: string, reason: string | undefined) {
  return createDeletionRequest(studentId, reason);
}

/** Most recent request of any status — lets the profile show PENDING or a past REJECTED outcome. */
export async function getLatestDeletionRequest(studentId: string) {
  return prisma.deletionRequest.findFirst({
    where: { studentId },
    orderBy: { requestedAt: "desc" },
    select: { status: true, requestedAt: true, reviewedAt: true },
  });
}

// ---------------------------------------------------------------------------
// Dashboard (Step 7.6) — every figure here is a real, server-side aggregate
// against this student's own rows. No hardcoded/demo values.
// ---------------------------------------------------------------------------

const DASHBOARD_ATTEMPT_INCLUDE = {
  exam: true,
  mockTest: true,
  customModule: true,
  previousYearPaper: true,
  grandTest: true,
  liveTest: true,
  subject: true,
} as const;

/** Consecutive-day study streak in IST, walking back from today until a day with no activity is hit. */
export async function computeStudyStreak(studentId: string): Promise<number> {
  const since = new Date(Date.now() - 60 * 24 * 60 * 60_000); // 60 days is more than enough to find any real gap
  const activity = await prisma.studentActivity.findMany({
    where: { studentId, createdAt: { gte: since } },
    select: { createdAt: true },
  });
  if (activity.length === 0) return 0;

  const activeDays = new Set(activity.map((a) => toIstDateString(a.createdAt)));
  let streak = 0;
  const cursor = new Date();
  for (;;) {
    const dayKey = toIstDateString(cursor);
    if (!activeDays.has(dayKey)) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/**
 * Subjects belonging to one exam, each with its real PUBLISHED question count
 * — one groupBy query for every subject's count, never N+1 per-subject
 * queries. Backs both the Dashboard's "Subjects in <Active Exam>" section and
 * the Test on the Go subject picker.
 */
export async function getExamSubjectsOverview(examId: string) {
  const subjects = await getExamSubjects(prisma, examId);
  if (subjects.length === 0) return [];

  const counts = await prisma.question.groupBy({
    by: ["subjectId"],
    // The practice pool (Test on the Go / Subject Test pickers): questions kept out of automatic practice not counted.
    where: { examId, subjectId: { in: subjects.map((s) => s.id) }, status: QuestionStatus.PUBLISHED, excludeFromPractice: false },
    _count: { _all: true },
  });
  const countBySubject = new Map(counts.map((c) => [c.subjectId, c._count._all]));

  return subjects.map((s) => ({ id: s.id, name: s.name, questionCount: countBySubject.get(s.id) ?? 0 }));
}

/** Total saved questions for a student, optionally scoped to one exam. */
export async function getSavedQuestionsCount(studentId: string, examId?: string) {
  return prisma.savedQuestion.count({ where: { studentId, question: { retiredAt: null, ...(examId ? { examId } : {}) } } });
}

export async function getDashboardMetrics(studentId: string) {
  const startOfTodayIst = parseIstDayStartAsUtc(new Date());

  const [mcqSolvedToday, distinctAttemptedRows, testsCompleted, avgScoreAgg, recentAttempt, inProgress, studyStreak, upcomingExam] =
    await Promise.all([
      prisma.answer.count({ where: { studentId, status: { not: "UNANSWERED" }, answeredAt: { gte: startOfTodayIst }, statsExcludedAt: null } }),
      prisma.answer.findMany({ where: { studentId, status: { not: "UNANSWERED" }, statsExcludedAt: null }, select: { questionId: true }, distinct: ["questionId"] }),
      prisma.testAttempt.count({ where: { studentId, status: AttemptStatus.SUBMITTED, ...resultReleasedAttemptWhere() } }),
      prisma.testAttempt.aggregate({ where: { studentId, status: AttemptStatus.SUBMITTED, ...resultReleasedAttemptWhere() }, _avg: { score: true } }),
      prisma.testAttempt.findFirst({
        where: { studentId, status: AttemptStatus.SUBMITTED, ...resultReleasedAttemptWhere() },
        orderBy: { submittedAt: "desc" },
        include: DASHBOARD_ATTEMPT_INCLUDE,
      }),
      prisma.testAttempt.findFirst({
        where: { studentId, status: AttemptStatus.IN_PROGRESS },
        orderBy: { startedAt: "desc" },
        include: DASHBOARD_ATTEMPT_INCLUDE,
      }),
      computeStudyStreak(studentId),
      getUpcomingExamForStudent(studentId),
    ]);

  const weakTopics = await getWeakTopics(studentId, 5);
  const savedQuestionsCount = await getSavedQuestionsCount(studentId);

  return {
    mcqSolvedToday,
    questionsAttempted: distinctAttemptedRows.length,
    testsCompleted,
    averageScore: avgScoreAgg._avg.score,
    studyStreak,
    upcomingExam: upcomingExam
      ? { id: upcomingExam.id, name: upcomingExam.name, daysLeft: daysUntil(upcomingExam.upcomingDate) }
      : null,
    recentTest: recentAttempt ? { id: recentAttempt.id, title: attemptTitle(recentAttempt), score: recentAttempt.score, maxScore: recentAttempt.maxScore } : null,
    inProgress,
    weakTopics,
    savedQuestionsCount,
  };
}

/**
 * Same shape as getDashboardMetrics, scoped to one Active Exam — every
 * TestAttempt row carries a mandatory examId (schema.prisma), and Answer is
 * scoped through its attempt relation, so every figure here reflects only
 * this exam's own attempts/answers. Study streak is intentionally excluded —
 * it's a daily-activity concept that doesn't fragment sensibly per exam, so
 * the Dashboard keeps showing it as a single global, clearly-labelled tile.
 */
export async function getExamScopedDashboardMetrics(studentId: string, examId: string) {
  const startOfTodayIst = parseIstDayStartAsUtc(new Date());

  const [mcqSolvedToday, distinctAttemptedRows, testsCompleted, avgScoreAgg, recentAttempt, inProgress, exam] =
    await Promise.all([
      prisma.answer.count({
        where: { studentId, status: { not: "UNANSWERED" }, answeredAt: { gte: startOfTodayIst }, attempt: { examId }, statsExcludedAt: null },
      }),
      prisma.answer.findMany({
        where: { studentId, status: { not: "UNANSWERED" }, attempt: { examId }, statsExcludedAt: null },
        select: { questionId: true },
        distinct: ["questionId"],
      }),
      prisma.testAttempt.count({ where: { studentId, examId, status: AttemptStatus.SUBMITTED, ...resultReleasedAttemptWhere() } }),
      prisma.testAttempt.aggregate({ where: { studentId, examId, status: AttemptStatus.SUBMITTED, ...resultReleasedAttemptWhere() }, _avg: { score: true } }),
      prisma.testAttempt.findFirst({
        where: { studentId, examId, status: AttemptStatus.SUBMITTED, ...resultReleasedAttemptWhere() },
        orderBy: { submittedAt: "desc" },
        include: DASHBOARD_ATTEMPT_INCLUDE,
      }),
      prisma.testAttempt.findFirst({
        where: { studentId, examId, status: AttemptStatus.IN_PROGRESS },
        orderBy: { startedAt: "desc" },
        include: DASHBOARD_ATTEMPT_INCLUDE,
      }),
      prisma.exam.findUnique({ where: { id: examId }, select: { id: true, name: true, isUpcoming: true, upcomingDate: true } }),
    ]);

  const weakTopics = await getWeakTopics(studentId, 5, 500, examId);
  const savedQuestionsCount = await getSavedQuestionsCount(studentId, examId);

  return {
    examId,
    examName: exam?.name ?? "",
    mcqSolvedToday,
    questionsAttempted: distinctAttemptedRows.length,
    testsCompleted,
    averageScore: avgScoreAgg._avg.score,
    upcomingExam:
      exam?.isUpcoming && exam.upcomingDate ? { id: exam.id, name: exam.name, daysLeft: daysUntil(exam.upcomingDate) } : null,
    recentTest: recentAttempt
      ? { id: recentAttempt.id, title: attemptTitle(recentAttempt), score: recentAttempt.score, maxScore: recentAttempt.maxScore }
      : null,
    inProgress,
    weakTopics,
    savedQuestionsCount,
  };
}

function parseIstDayStartAsUtc(now: Date): Date {
  const istDateStr = toIstDateString(now); // "YYYY-MM-DD" in IST
  return new Date(`${istDateStr}T00:00:00+05:30`);
}

function daysUntil(date: Date | null): number | null {
  if (!date) return null;
  const ms = date.getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / (24 * 60 * 60_000)));
}

/** Nearest upcoming exam among the student's enrolled exams; falls back to any upcoming exam if they haven't enrolled in one yet. */
export async function getUpcomingExamForStudent(studentId: string) {
  const enrolled = await prisma.studentExamEnrollment.findMany({ where: { studentId }, select: { examId: true } });
  const examIds = enrolled.map((e) => e.examId);

  if (examIds.length > 0) {
    const enrolledUpcoming = await prisma.exam.findFirst({
      where: { isActive: true, isUpcoming: true, upcomingDate: { not: null, gte: new Date() }, id: { in: examIds } },
      orderBy: { upcomingDate: "asc" },
    });
    if (enrolledUpcoming) return enrolledUpcoming;
  }

  return prisma.exam.findFirst({
    where: { isActive: true, isUpcoming: true, upcomingDate: { not: null, gte: new Date() } },
    orderBy: { upcomingDate: "asc" },
  });
}

/**
 * Topics with the most incorrect answers, bounded to a recent window of this
 * student's own wrong answers (never the whole bank) — a small, indexed
 * query plus in-memory aggregation over at most `sampleSize` rows, not a
 * huge client-side dataset.
 */
/**
 * Staff views (Teacher Portal): `examIds` limits everything to those exams and
 * `includeUnreleased` also counts results not yet released to the student.
 * Student-facing callers pass nothing and keep the released-only rule.
 */
export interface StaffAnalyticsScope {
  examIds?: string[];
  includeUnreleased?: boolean;
}

export async function getWeakTopics(studentId: string, limit = 5, sampleSize = 500, examId?: string, staff?: StaffAnalyticsScope) {
  const examFilter = staff?.examIds ? { examId: { in: staff.examIds } } : examId ? { examId } : {};
  const wrongAnswers = await prisma.answer.findMany({
    where: { studentId, isCorrect: false, statsExcludedAt: null, attempt: { ...examFilter, ...(staff?.includeUnreleased ? {} : resultReleasedAttemptWhere()) } },
    select: { questionId: true },
    orderBy: { id: "desc" },
    take: sampleSize,
  });
  if (wrongAnswers.length === 0) return [];

  const countByQuestion = new Map<string, number>();
  for (const a of wrongAnswers) countByQuestion.set(a.questionId, (countByQuestion.get(a.questionId) ?? 0) + 1);

  const questions = await prisma.question.findMany({
    where: { id: { in: [...countByQuestion.keys()] } },
    select: { id: true, topicId: true, topic: { select: { name: true } } },
  });

  const countByTopic = new Map<string, { name: string; count: number }>();
  for (const q of questions) {
    if (!q.topicId || !q.topic) continue;
    const add = countByQuestion.get(q.id) ?? 0;
    const existing = countByTopic.get(q.topicId);
    countByTopic.set(q.topicId, { name: q.topic.name, count: (existing?.count ?? 0) + add });
  }

  return [...countByTopic.entries()]
    .map(([topicId, v]) => ({ topicId, name: v.name, incorrectCount: v.count }))
    .sort((a, b) => b.incorrectCount - a.incorrectCount)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Analytics (Step 7.7) — server-side aggregation from attempts/answers.
// ---------------------------------------------------------------------------

export async function getStudentAnalytics(studentId: string, staff?: StaffAnalyticsScope) {
  const examWhere = staff?.examIds ? { examId: { in: staff.examIds } } : {};
  const released = staff?.includeUnreleased ? {} : resultReleasedAttemptWhere();
  const answerScope = staff?.examIds ? { attempt: examWhere } : {};
  const [totals, byExam, bySubject, submittedAttempts] = await Promise.all([
    prisma.answer.groupBy({ by: ["status"], where: { studentId, statsExcludedAt: null, ...answerScope }, _count: { _all: true } }),
    prisma.testAttempt.groupBy({
      by: ["examId"],
      where: { studentId, status: AttemptStatus.SUBMITTED, ...released, ...examWhere },
      _avg: { score: true },
      _count: { _all: true },
    }),
    prisma.testAttempt.groupBy({
      by: ["subjectId"],
      where: { studentId, status: AttemptStatus.SUBMITTED, ...released, ...examWhere, subjectId: { not: null } },
      _avg: { score: true },
      _count: { _all: true },
    }),
    prisma.testAttempt.findMany({
      where: { studentId, status: AttemptStatus.SUBMITTED, ...released, ...examWhere },
      orderBy: { submittedAt: "desc" },
      take: 100, // most recent 100 — a long test history shouldn't ship an unbounded list to the client
      select: { submittedAt: true, score: true, maxScore: true, testType: true },
    }),
  ]);
  submittedAttempts.reverse(); // oldest-first for the on-page history/chart

  const correctByStatus = Object.fromEntries(totals.map((t) => [t.status, t._count._all]));
  const attempted = (correctByStatus.ANSWERED ?? 0) + (correctByStatus.ANSWERED_AND_MARKED ?? 0);
  const unattempted = (correctByStatus.UNANSWERED ?? 0) + (correctByStatus.MARKED_FOR_REVIEW ?? 0);

  const correctIncorrect = await prisma.answer.groupBy({
    by: ["isCorrect"],
    where: { studentId, isCorrect: { not: null }, statsExcludedAt: null, ...answerScope },
    _count: { _all: true },
  });
  const correct = correctIncorrect.find((c) => c.isCorrect === true)?._count._all ?? 0;
  const incorrect = correctIncorrect.find((c) => c.isCorrect === false)?._count._all ?? 0;
  const accuracy = correct + incorrect > 0 ? (correct / (correct + incorrect)) * 100 : null;

  const examIds = byExam.map((e) => e.examId);
  const subjectIds = bySubject.map((s) => s.subjectId).filter((s): s is string => s !== null);
  const [exams, subjects] = await Promise.all([
    prisma.exam.findMany({ where: { id: { in: examIds } }, select: { id: true, name: true } }),
    prisma.subject.findMany({ where: { id: { in: subjectIds } }, select: { id: true, name: true } }),
  ]);
  const examNameById = new Map(exams.map((e) => [e.id, e.name]));
  const subjectNameById = new Map(subjects.map((s) => [s.id, s.name]));

  return {
    attempted,
    unattempted,
    correct,
    incorrect,
    accuracy,
    examPerformance: byExam.map((e) => ({ examId: e.examId, name: examNameById.get(e.examId) ?? "—", attempts: e._count._all, averageScore: e._avg.score })),
    subjectPerformance: bySubject.map((s) => ({
      subjectId: s.subjectId as string,
      name: subjectNameById.get(s.subjectId as string) ?? "—",
      attempts: s._count._all,
      averageScore: s._avg.score,
    })),
    weakTopics: await getWeakTopics(studentId, 8, 500, undefined, staff),
    performanceOverTime: submittedAttempts.map((a) => ({
      date: a.submittedAt,
      score: a.score,
      maxScore: a.maxScore,
      percentage: a.maxScore ? Math.round(((a.score ?? 0) / a.maxScore) * 100) : null,
      testType: a.testType,
    })),
  };
}
