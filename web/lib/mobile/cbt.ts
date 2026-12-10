import "server-only";
import { AttemptAnswerMode, AttemptDurationMode, AttemptEntryMode, AttemptStatus, TestType } from "@prisma/client";
import type {
  AnswerChange,
  ApiErrorCode,
  AttemptListItem,
  AttemptResponse,
  CbtQuestion,
  ResultResponse,
  ReviewQuestion,
  SaveAnswersResponse,
  StartAttemptRequest,
  SubmitResponse,
  TestKind,
} from "@mts/api-contracts";
import { prisma } from "@/lib/prisma";
import {
  assertAttemptNotReset,
  finalizeIfExpired,
  FUTURE_SEQ_TOLERANCE_MS,
  revealAnswer,
  revealAnswerLabels,
  saveAnswer,
  saveAnswerLabels,
  startMockTestAttempt,
  startPreviousYearPaperAttempt,
  startSubjectTestAttempt,
  submitAttempt,
  toServerTimedAttempt,
  type QuestionSnapshot,
} from "@/lib/test-attempt";
import { effectiveEndFor, isExpired } from "@/lib/attempt-timing";
import { claimAttemptLease, OTHER_DEVICE_MESSAGE } from "@/lib/attempt-device-lease";
import { FORMAL_TIME_MODES, PRACTICE_TIME_MODES, parseAttemptConfigForm } from "@/lib/attempt-config";
import { TestEngineError, logEngine, SLOW_OP_MS } from "@/lib/test-engine-log";
import { toPlayerQuestions, hindiView, type SerializedPlayerQuestion } from "@/lib/test-player-data";
import { explanationView, matchView, richQuestionView } from "@/lib/rich-content";
import { snapshotCorrectLabels, snapshotQuestionType } from "@/lib/question-types";
import { getOwnedAttempt, isAttemptAnswerKeyHeld } from "@/lib/student-data";
import { getAttemptContentAccess, getAttemptReviewAccess } from "@/lib/payments/access";
import { isMockResultReleased, mockResultReleaseInstant } from "@/lib/mock-test-schedule";
import { attemptTitle } from "@/lib/attempt-title";
import { getAttemptRanking } from "@/lib/leaderboard";
import type { ExplanationView } from "@/lib/rich-content-types";
import { MobileApiError, accessErrorCode } from "@/lib/mobile/http";
import type { MobileStudent } from "@/lib/mobile/auth";

/**
 * MOBILE CBT — thin JSON adapters over the ONE test engine (lib/test-attempt.ts,
 * see ops/TEST-ENGINE.md). Start/resume, save (seq-ordered conditional
 * UPDATE), practice reveal, heartbeat (device lease), submit (idempotent),
 * scoring, timing and access all run in the engine exactly as for the web
 * player; this file only validates input, maps shapes and never serializes a
 * correct answer except where toPlayerQuestions / revealAnswer / the review
 * gate already would.
 */

/** A seq more than this ahead of server time is refused (a fast clock would otherwise poison ordering). */
const MAX_FUTURE_SEQ_MS = 5 * 60_000;

type OwnedAttempt = NonNullable<Awaited<ReturnType<typeof getOwnedAttempt>>>;

export function attemptKind(a: { sourceType: string; mockTest?: { enrollmentEnabled?: boolean | null } | null }): TestKind {
  switch (a.sourceType) {
    case "MOCK_TEST":
      return a.mockTest?.enrollmentEnabled ? "LIVE" : "MOCK";
    case "PREVIOUS_YEAR_PAPER":
      return "PYQ";
    case "LIVE_TEST":
      return "LIVE";
    case "GRAND_TEST":
      return "MOCK";
    default:
      // SUBJECT_TEST and CUSTOM_MODULE (web-only builder) are both practice sets.
      return "SUBJECT";
  }
}

function deadlineOf(attempt: Parameters<typeof toServerTimedAttempt>[0] & { durationMode: AttemptDurationMode }): Date | null {
  return attempt.durationMode === AttemptDurationMode.UNLIMITED ? null : effectiveEndFor(toServerTimedAttempt(attempt));
}

function resultHeld(attempt: Parameters<typeof isAttemptAnswerKeyHeld>[0]): boolean {
  return isAttemptAnswerKeyHeld(attempt);
}

function explanationText(view: ExplanationView | null | undefined): string | null {
  return view?.body?.format === "PLAIN" ? view.body.text : null;
}

async function requireOwned(student: MobileStudent, attemptId: string): Promise<OwnedAttempt> {
  const attempt = await getOwnedAttempt(attemptId, student.id); // also finalizes an expired attempt
  if (!attempt || attempt.invalidatedAt) throw new MobileApiError("NOT_FOUND", "Attempt not found.", 404);
  return attempt;
}

async function assertDevice(attemptId: string, student: MobileStudent) {
  const lease = await claimAttemptLease(attemptId, student.id, student.deviceId);
  if (!lease.ok) throw new TestEngineError("OTHER_DEVICE", OTHER_DEVICE_MESSAGE);
}

// ─── Start ──────────────────────────────────────────────────────────────────

/** The web setup forms' parser, fed the app's choice, so both clients validate identically. */
function parseConfig(config: StartAttemptRequest["config"], allowed: readonly ("FIXED" | "PER_QUESTION" | "CUSTOM" | "UNLIMITED")[], fallback: "FIXED" | "PER_QUESTION") {
  if (!config) return null;
  const form = new FormData();
  form.set("answerMode", config.answerMode === "PRACTICE" ? "INSTANT" : "EXAM");
  if (config.durationMode) form.set("durationMode", config.durationMode);
  if (config.customMinutes !== undefined) form.set("customMinutes", String(config.customMinutes));
  const parsed = parseAttemptConfigForm(form, allowed, fallback);
  if (!parsed.ok) throw new MobileApiError("VALIDATION", parsed.error, 400);
  return parsed.config;
}

export async function startAttempt(student: MobileStudent, body: StartAttemptRequest): Promise<{ attemptId: string; resumed: boolean }> {
  const t0 = Date.now();
  // The engine resumes an open attempt instead of creating one: "resumed" = it was already open before this call.
  const open = new Set(
    (await prisma.testAttempt.findMany({ where: { studentId: student.id, status: AttemptStatus.IN_PROGRESS }, select: { id: true } })).map((a) => a.id)
  );
  let attempt: { id: string; startedAt: Date; entryMode?: AttemptEntryMode };
  if (body.kind === "MOCK" || body.kind === "LIVE") {
    attempt = await startMockTestAttempt(student.id, body.testId, AttemptEntryMode.ONLINE, parseConfig(body.config, FORMAL_TIME_MODES, "FIXED"));
  } else if (body.kind === "PYQ") {
    attempt = await startPreviousYearPaperAttempt(student.id, body.testId, parseConfig(body.config, FORMAL_TIME_MODES, "FIXED"));
  } else {
    if (!body.subject) throw new MobileApiError("VALIDATION", "subject: examId and count are required for a subject test.", 400);
    const config = parseConfig(body.config ?? { answerMode: "EXAM" }, PRACTICE_TIME_MODES, "PER_QUESTION")!;
    attempt = await startSubjectTestAttempt(student.id, {
      examId: body.subject.examId,
      subjectId: body.testId,
      topicId: body.subject.topicId,
      count: body.subject.count,
      durationMode: AttemptDurationMode[config.durationMode],
      customMinutes: config.customMinutes,
      durationMinutes: config.customMinutes ?? 0,
      answerMode: AttemptAnswerMode[config.answerMode],
    });
  }
  const ms = Date.now() - t0;
  if (ms > SLOW_OP_MS) logEngine({ op: "start", attemptId: attempt.id, code: "SLOW", ms });
  return { attemptId: attempt.id, resumed: open.has(attempt.id) };
}

// ─── Read ───────────────────────────────────────────────────────────────────

function toCbtQuestion(q: SerializedPlayerQuestion, index: number): CbtQuestion {
  const reveal = q.reveal
    ? {
        correctLabel: q.reveal.correctLabel,
        ...(q.reveal.correctLabels ? { correctLabels: q.reveal.correctLabels } : {}),
        explanation: explanationText(q.reveal.explanation),
        ...(q.reveal.explanation ? { explanationRich: q.reveal.explanation } : {}),
      }
    : null;
  return {
    questionId: q.questionId,
    index,
    section: null,
    text: q.text,
    imageUrl: q.imageUrl,
    options: q.options,
    questionType: q.questionType ?? "SINGLE_CORRECT",
    ...(q.hi ? { hi: q.hi } : {}),
    ...(q.withdrawn ? { withdrawn: true as const } : {}),
    ...(q.rich ? { rich: q.rich } : {}),
    ...(q.match ? { match: q.match } : {}),
    selected: q.selectedOptionLabel,
    ...(q.selectedLabels ? { selectedLabels: q.selectedLabels } : {}),
    marked: q.markForReview,
    reveal,
  };
}

function statusOf(attempt: OwnedAttempt): AttemptResponse["status"] {
  if (attempt.status === AttemptStatus.IN_PROGRESS) return "IN_PROGRESS";
  if (attempt.status === AttemptStatus.ABANDONED) throw new TestEngineError("RESET", "This test was updated. Your attempt was closed — start it again for the corrected version.");
  // Finalized by the deadline (sweep / request-time reconciliation) rather than by the student.
  const deadline = deadlineOf(attempt);
  return deadline && attempt.submittedAt && attempt.submittedAt.getTime() >= deadline.getTime() ? "EXPIRED" : "SUBMITTED";
}

export async function getAttempt(student: MobileStudent, attemptId: string): Promise<AttemptResponse> {
  const attempt = await requireOwned(student, attemptId);
  const status = statusOf(attempt);
  const base = {
    attemptId: attempt.id,
    title: attemptTitle(attempt),
    status,
    answerMode: attempt.answerMode === AttemptAnswerMode.INSTANT ? ("PRACTICE" as const) : ("EXAM" as const),
    deadlineAt: deadlineOf(attempt)?.toISOString() ?? null,
    // A poisoned future seq (fast web clock) is overwritable server-side; reporting it would make the app outrun MAX_FUTURE_SEQ_MS.
    lastSeq: Math.max(0, ...attempt.questions.map((q) => q.answer?.saveSeq ?? 0).filter((s) => s <= Date.now() + FUTURE_SEQ_TOLERANCE_MS)),
  };
  // A finished attempt carries no question payload here: results/review have their own gates.
  if (status !== "IN_PROGRESS") return { ...base, questions: [] };

  // Same order as the web run page: access (incl. grace), then the one-active-device lease.
  const access = await getAttemptContentAccess(student.id, attempt);
  if (!access.allowed) throw new MobileApiError(accessErrorCode(access), "You no longer have access to this test.", 403);
  await assertDevice(attempt.id, student);
  const instantMode = attempt.answerMode === AttemptAnswerMode.INSTANT;
  const questions = toPlayerQuestions(attempt.questions, { instantMode }).map(toCbtQuestion);
  return { ...base, questions };
}

// ─── Save ───────────────────────────────────────────────────────────────────

const REJECT_CODES: Record<string, ApiErrorCode> = {
  EXPIRED: "EXPIRED",
  NOT_EDITABLE: "NOT_EDITABLE",
  OTHER_DEVICE: "OTHER_DEVICE",
  RESET: "RESET",
  LOCKED: "LOCKED",
  NOT_ALLOWED: "FORBIDDEN",
  NO_SELECTION: "VALIDATION",
  INVALID_OPTION: "VALIDATION",
  NOT_IN_ATTEMPT: "NOT_FOUND",
  ACCESS_REVOKED: "NO_ACCESS",
};

function revealDto(r: { correctLabel?: string; correctLabels?: string[]; explanation?: ExplanationView }) {
  return {
    correctLabel: r.correctLabel ?? "",
    ...(r.correctLabels ? { correctLabels: r.correctLabels } : {}),
    explanation: explanationText(r.explanation),
    ...(r.explanation ? { explanationRich: r.explanation } : {}),
  };
}

/**
 * Batch save. Each change goes through the engine's own save (conditional on
 * seq, IN_PROGRESS, not revealed) — so per question the highest seq wins, a
 * replay is a no-op (STALE) and a late save after the deadline is REJECTED
 * with EXPIRED. Practice Mode: a change with a selection on an unrevealed
 * question is the commit (revealAnswer), exactly like a tap in the web player.
 */
export async function saveAnswers(student: MobileStudent, attemptId: string, changes: AnswerChange[]): Promise<SaveAnswersResponse> {
  const attempt = await prisma.testAttempt.findFirst({
    where: { id: attemptId, studentId: student.id },
    select: {
      id: true,
      status: true,
      answerMode: true,
      startedAt: true,
      durationMinutes: true,
      durationMode: true,
      liveTest: { select: { endAt: true } },
      mockTest: { select: { availableUntil: true } },
      questions: { select: { questionId: true, questionSnapshot: true, answer: { select: { revealedAt: true } } } },
    },
  });
  if (!attempt) throw new MobileApiError("NOT_FOUND", "Attempt not found.", 404);
  await assertDevice(attemptId, student);
  const deadline = deadlineOf(attempt);
  const practice = attempt.answerMode === AttemptAnswerMode.INSTANT;
  const byId = new Map(attempt.questions.map((q) => [q.questionId, q]));
  const results: SaveAnswersResponse["results"] = [];
  const reveals: NonNullable<SaveAnswersResponse["reveals"]> = {};

  for (const c of changes) {
    const t0 = Date.now();
    if (c.seq > Date.now() + MAX_FUTURE_SEQ_MS) {
      results.push({ questionId: c.questionId, seq: c.seq, status: "REJECTED", code: "STALE_SEQ" });
      continue;
    }
    const q = byId.get(c.questionId);
    const multi = q ? snapshotQuestionType(q.questionSnapshot as unknown as QuestionSnapshot) === "MULTIPLE_CORRECT" : false;
    try {
      let applied = true;
      const selection = multi ? (c.selectedLabels ?? []) : c.selected;
      // Practice: a non-empty selection on an unrevealed question is the commit. On an already revealed
      // question the engine's save refuses any different selection (REJECTED LOCKED); the same one only updates the mark.
      const commits = practice && !q?.answer?.revealedAt && (multi ? (selection as string[]).length > 0 : !!selection);
      if (commits) {
        const r = multi
          ? await revealAnswerLabels(attemptId, student.id, c.questionId, selection, c.seq)
          : await revealAnswer(attemptId, student.id, c.questionId, selection as string, c.seq);
        reveals[c.questionId] = revealDto(r);
        if (q?.answer) q.answer.revealedAt = new Date();
        // The mark flag is a separate, non-revealing write (like the web palette's Mark for Review).
        if (c.marked) {
          await (multi
            ? saveAnswerLabels(attemptId, student.id, c.questionId, selection, true, c.seq + 0.001)
            : saveAnswer(attemptId, student.id, c.questionId, selection as string, true, c.seq + 0.001));
        }
      } else {
        ({ applied } = multi
          ? await saveAnswerLabels(attemptId, student.id, c.questionId, selection, c.marked, c.seq)
          : await saveAnswer(attemptId, student.id, c.questionId, c.selected, c.marked, c.seq));
      }
      results.push({ questionId: c.questionId, seq: c.seq, status: applied ? "SAVED" : "STALE" });
    } catch (error) {
      if (!(error instanceof TestEngineError)) throw error;
      results.push({ questionId: c.questionId, seq: c.seq, status: "REJECTED", code: REJECT_CODES[error.code] ?? "INTERNAL" });
      if (error.code !== "EXPIRED" && error.code !== "NOT_EDITABLE" && error.code !== "RESET") {
        logEngine({ op: practice ? "reveal" : "save", attemptId, questionId: c.questionId, code: error.code, ms: Date.now() - t0 });
      }
    }
  }
  return { results, deadlineAt: deadline?.toISOString() ?? null, ...(Object.keys(reveals).length ? { reveals } : {}) };
}

// ─── Heartbeat / submit ─────────────────────────────────────────────────────

export async function heartbeat(student: MobileStudent, attemptId: string) {
  const attempt = await prisma.testAttempt.findFirst({
    where: { id: attemptId, studentId: student.id },
    select: {
      id: true,
      studentId: true,
      status: true,
      submittedAt: true,
      startedAt: true,
      durationMinutes: true,
      durationMode: true,
      liveTest: { select: { endAt: true } },
      mockTest: { select: { availableUntil: true } },
    },
  });
  if (!attempt) throw new MobileApiError("NOT_FOUND", "Attempt not found.", 404);
  await assertDevice(attemptId, student);
  await assertAttemptNotReset(attemptId, student.id);
  const deadline = deadlineOf(attempt);
  if (attempt.status === AttemptStatus.IN_PROGRESS && isExpired(toServerTimedAttempt(attempt))) {
    await finalizeIfExpired(attempt);
    return { status: "EXPIRED" as const, deadlineAt: deadline?.toISOString() ?? null };
  }
  const status: AttemptResponse["status"] =
    attempt.status === AttemptStatus.IN_PROGRESS
      ? "IN_PROGRESS"
      : deadline && attempt.submittedAt && attempt.submittedAt >= deadline
        ? "EXPIRED"
        : "SUBMITTED";
  return { status, deadlineAt: deadline?.toISOString() ?? null };
}

/**
 * Idempotent submit: the engine flips IN_PROGRESS → SUBMITTED once and grades
 * once; any later call (same or different submissionId, a retry after a lost
 * response, a web tab) returns the same stored result. Pending `changes` are
 * saved first through the normal save path.
 */
export async function submit(student: MobileStudent, attemptId: string, submissionId: string, changes?: AnswerChange[]): Promise<SubmitResponse> {
  const t0 = Date.now();
  const existing = await prisma.testAttempt.findFirst({ where: { id: attemptId, studentId: student.id }, select: { status: true } });
  if (!existing) throw new MobileApiError("NOT_FOUND", "Attempt not found.", 404);
  if (existing.status === AttemptStatus.ABANDONED) throw new TestEngineError("RESET", "This test was updated. Your attempt was closed — start it again for the corrected version.");
  let results: SubmitResponse["results"];
  if (existing.status === AttemptStatus.IN_PROGRESS) {
    if (changes?.length) results = (await saveAnswers(student, attemptId, changes)).results;
    await assertDevice(attemptId, student); // a second device can't submit an attempt another device is running
  }
  let done;
  try {
    done = await submitAttempt(attemptId, student.id);
  } catch (error) {
    logEngine({ op: "submit", attemptId, code: "INTERNAL", ms: Date.now() - t0 });
    throw error;
  }
  if (done.status === AttemptStatus.ABANDONED) throw new TestEngineError("RESET", "This test was updated. Your attempt was closed — start it again for the corrected version.");
  const ms = Date.now() - t0;
  if (ms > SLOW_OP_MS) logEngine({ op: "submit", attemptId, code: "SLOW", ms });
  console.info(`[mobile-cbt] ${JSON.stringify({ event: "submit", attemptId, submission: submissionId.slice(0, 64), alreadySubmitted: existing.status === AttemptStatus.SUBMITTED })}`);
  const full = await prisma.testAttempt.findUniqueOrThrow({
    where: { id: attemptId },
    select: { testType: true, mockTest: { select: { availableUntil: true, resultReleaseMode: true, resultReleaseAt: true } }, liveTest: { select: { status: true } } },
  });
  const mockHeld = full.testType === TestType.FULL_MOCK && full.mockTest && !isMockResultReleased(full.mockTest);
  return { attemptId, status: "SUBMITTED", resultAvailable: !mockHeld, ...(results ? { results } : {}) };
}

// ─── Results / review / history ─────────────────────────────────────────────

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

export async function getResult(student: MobileStudent, attemptId: string): Promise<ResultResponse> {
  const attempt = await requireOwned(student, attemptId);
  if (attempt.status !== AttemptStatus.SUBMITTED) throw new MobileApiError("NOT_AVAILABLE", "This test has not been submitted yet.", 409);
  const title = attemptTitle(attempt);
  // Same gate as the web Result page: a held Mock result shows only "submitted".
  if (attempt.testType === TestType.FULL_MOCK && attempt.mockTest && !isMockResultReleased(attempt.mockTest)) {
    return {
      attemptId,
      title,
      locked: true,
      lockedUntil: mockResultReleaseInstant(attempt.mockTest)?.toISOString() ?? null,
      review: { available: false, reason: "LOCKED_RESULT" },
      score: null,
      maxScore: null,
      correct: null,
      incorrect: null,
      unattempted: null,
      accuracyPercent: null,
      timeTakenSeconds: null,
      rank: null,
      subjects: [],
      weakTopics: [],
    };
  }
  const reviewAccess = await getAttemptReviewAccess(student.id, attempt);
  const reviewHeld = resultHeld(attempt);
  const ranking = await getAttemptRanking(attempt, { pageSize: 3 });
  const self = ranking?.board?.self ?? null;

  // Subject / topic breakdown from the frozen Answer.isCorrect (taxonomy labels from the live question), like the web.
  const meta = await prisma.question.findMany({
    where: { id: { in: attempt.questions.map((q) => q.questionId) } },
    select: { id: true, subject: { select: { name: true } }, topic: { select: { name: true } } },
  });
  const metaById = new Map(meta.map((m) => [m.id, m]));
  const subjects = new Map<string, { name: string; correct: number; incorrect: number; unattempted: number }>();
  const topics = new Map<string, { correct: number; attempted: number }>();
  for (const q of attempt.questions) {
    if ((q.questionSnapshot as { withdrawn?: boolean } | null)?.withdrawn) continue;
    const m = metaById.get(q.questionId);
    const name = m?.subject?.name ?? "Uncategorized";
    const row = subjects.get(name) ?? { name, correct: 0, incorrect: 0, unattempted: 0 };
    const attempted = q.answer?.selectedOptionLabel != null || (q.answer?.selectedLabels?.length ?? 0) > 0;
    if (q.answer?.isCorrect === true) row.correct++;
    else if (q.answer?.isCorrect === false) row.incorrect++;
    else row.unattempted++;
    subjects.set(name, row);
    if (m?.topic?.name && attempted) {
      const t = topics.get(m.topic.name) ?? { correct: 0, attempted: 0 };
      t.attempted++;
      if (q.answer?.isCorrect === true) t.correct++;
      topics.set(m.topic.name, t);
    }
  }
  const correct = attempt.correctCount ?? 0;
  const incorrect = attempt.incorrectCount ?? 0;
  return {
    attemptId,
    title,
    locked: false,
    lockedUntil: null,
    review: reviewHeld
      ? { available: false, reason: "LOCKED_RESULT" }
      : reviewAccess.allowed
        ? { available: true, reason: null }
        : { available: false, reason: "PREMIUM_REQUIRED" },
    score: attempt.score,
    maxScore: attempt.maxScore,
    correct,
    incorrect,
    unattempted: attempt.unansweredCount,
    accuracyPercent: pct(correct, correct + incorrect),
    timeTakenSeconds: attempt.timeTakenSeconds,
    rank: self ? { rank: self.rank, total: ranking!.board!.totalParticipants, percentile: self.percentile } : null,
    subjects: [...subjects.values()].map((s) => ({ ...s, accuracyPercent: pct(s.correct, s.correct + s.incorrect) })),
    weakTopics: [...topics.entries()]
      .map(([name, t]) => ({ name, accuracyPercent: pct(t.correct, t.attempted) ?? 0 }))
      .filter((t) => t.accuracyPercent < 50)
      .sort((a, b) => a.accuracyPercent - b.accuracyPercent)
      .slice(0, 5),
  };
}

/** Exactly the web Review page's gates (SUBMITTED, Premium access, held key) — then the answer key. */
export async function getReview(student: MobileStudent, attemptId: string) {
  const attempt = await requireOwned(student, attemptId);
  if (attempt.status !== AttemptStatus.SUBMITTED) throw new MobileApiError("NOT_AVAILABLE", "This test has not been submitted yet.", 409);
  const reviewAccess = await getAttemptReviewAccess(student.id, attempt);
  if (!reviewAccess.allowed) throw new MobileApiError(accessErrorCode(reviewAccess), "Answer review for this test needs Premium access.", 403);
  if (resultHeld(attempt)) throw new MobileApiError("NOT_AVAILABLE", "Answer review isn't available yet.", 409);

  const questions: ReviewQuestion[] = attempt.questions.map((tq, index) => {
    const snapshot = tq.questionSnapshot as unknown as QuestionSnapshot;
    const type = snapshotQuestionType(snapshot);
    const rich = richQuestionView(snapshot);
    const explanation = explanationView(snapshot);
    const match = type === "MATCH_THE_FOLLOWING" ? matchView(snapshot) : null;
    const hi = hindiView(snapshot, snapshot.options);
    const multi = type === "MULTIPLE_CORRECT";
    const selected = tq.answer?.selectedOptionLabel ?? null;
    const selectedLabels = tq.answer?.selectedLabels ?? [];
    const attempted = multi ? selectedLabels.length > 0 : !!selected;
    const status: ReviewQuestion["status"] = snapshot.withdrawn
      ? "WITHDRAWN"
      : !attempted
        ? "UNATTEMPTED"
        : tq.answer?.isCorrect
          ? "CORRECT"
          : "INCORRECT";
    const marked = tq.answer?.status === "MARKED_FOR_REVIEW" || tq.answer?.status === "ANSWERED_AND_MARKED";
    return {
      questionId: tq.questionId,
      index,
      section: null,
      text: snapshot.text ?? "",
      imageUrl: snapshot.imageUrl ?? null,
      options: (snapshot.options ?? []).map((o) => ({ label: o.label, text: o.text ?? "", imageUrl: o.imageUrl ?? null })),
      questionType: type,
      ...(hi ? { hi } : {}),
      ...(snapshot.withdrawn ? { withdrawn: true as const } : {}),
      ...(rich ? { rich } : {}),
      ...(match ? { match } : {}),
      selected,
      ...(multi ? { selectedLabels } : {}),
      marked,
      correctLabel: snapshot.correctLabel ?? "",
      ...(multi ? { correctLabels: snapshotCorrectLabels(snapshot) } : {}),
      explanation: explanationText(explanation),
      ...(explanation ? { explanationRich: explanation } : {}),
      status,
    };
  });
  return { attemptId, questions };
}

const LIST_INCLUDE = {
  exam: { select: { name: true } },
  mockTest: { select: { title: true, enrollmentEnabled: true, availableUntil: true, resultReleaseMode: true, resultReleaseAt: true } },
  customModule: { select: { title: true } },
  previousYearPaper: { select: { title: true, year: true } },
  subject: { select: { name: true } },
  grandTest: { select: { title: true } },
  liveTest: { select: { title: true, status: true } },
} as const;

type ListRow = Awaited<ReturnType<typeof listRows>>[number];
function listRows(where: object, take: number, cursor?: string) {
  return prisma.testAttempt.findMany({
    where: where as never,
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: LIST_INCLUDE,
  });
}

export function toListItem(a: ListRow): AttemptListItem {
  const held = a.status === AttemptStatus.SUBMITTED && a.testType === TestType.FULL_MOCK && a.mockTest && !isMockResultReleased(a.mockTest);
  const scored = a.status === AttemptStatus.SUBMITTED && !held;
  return {
    attemptId: a.id,
    title: attemptTitle(a),
    kind: attemptKind(a),
    status: a.status,
    score: scored ? a.score : null,
    maxScore: scored ? a.maxScore : null,
    submittedAt: a.submittedAt?.toISOString() ?? null,
  };
}

export async function listAttempts(studentId: string, opts: { examId?: string; cursor?: string; take?: number }) {
  const take = Math.min(Math.max(opts.take ?? 20, 1), 50);
  const where = { studentId, invalidatedAt: null, ...(opts.examId ? { examId: opts.examId } : {}) };
  // An unknown/foreign cursor simply restarts from the top (never another student's rows: `where` still applies).
  const valid = opts.cursor ? await prisma.testAttempt.count({ where: { ...where, id: opts.cursor } }) : 0;
  const rows = await listRows(where, take + 1, valid ? opts.cursor : undefined);
  const page = rows.slice(0, take);
  return { attempts: page.map(toListItem), nextCursor: rows.length > take ? page[page.length - 1].id : null };
}
