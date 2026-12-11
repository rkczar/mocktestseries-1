import "server-only";
import type { AnalyticsResponse, OverallRank, ReportQuestionRequest, SavedQuestionsResponse } from "@mts/api-contracts";
import { prisma } from "@/lib/prisma";
import {
  getEnrolledExams,
  getSavedQuestions,
  getSavedQuestionsCount,
  getStudentAnalytics,
  isQuestionSaved,
  reportQuestion,
  toggleSavedQuestion,
} from "@/lib/student-data";
import { getOverallStanding, getStudentRankedTests, OVERALL_MIN_RANKED_TESTS } from "@/lib/leaderboard";
import { toOverallRankView } from "@/app/student/(dashboard)/dashboard/metrics-view";
import { MobileApiError } from "@/lib/mobile/http";
import { resolveActiveExamId } from "@/lib/mobile/catalog";

/**
 * Study features — thin adapters over the SAME lib functions the website uses:
 * Saved Questions (saved/page.tsx, toggleSaveQuestionAction), Report
 * (reportAttemptQuestionAction / reportSavedQuestionAction) and Analytics
 * (analytics/page.tsx + the dashboard Overall Rank block).
 */

/** Web /student/saved: ?exam= filters only for an enrolled exam when the student has more than one. */
export async function listSaved(studentId: string, examParam: string | null): Promise<SavedQuestionsResponse> {
  const enrolled = await getEnrolledExams(studentId);
  const examId = examParam && enrolled.length > 1 && enrolled.some((e) => e.id === examParam) ? examParam : undefined;
  return { questions: await getSavedQuestions(studentId, examId) };
}

/** Idempotent wrapper over the web's toggle: only flips when the stored state differs (a retried request can't undo itself). */
export async function setSaved(studentId: string, questionId: string, saved: boolean) {
  if ((await isQuestionSaved(studentId, questionId)) === saved) return { saved };
  try {
    return { saved: await toggleSavedQuestion(studentId, questionId) };
  } catch (e) {
    // toggleSavedQuestion refuses a question outside the student's own attempts.
    throw new MobileApiError("FORBIDDEN", e instanceof Error ? e.message : "This question can't be saved.", 403);
  }
}

/**
 * Same reportQuestion row as the website. The website has no report rate limit; the app may only
 * report a question from its own attempts (the attempt it names, else any of them), so ids can't be probed.
 */
export async function report(studentId: string, questionId: string, body: ReportQuestionRequest) {
  const inOwnAttempt = await prisma.testAttemptQuestion.findFirst({
    where: { questionId, attempt: { studentId, ...(body.attemptId ? { id: body.attemptId } : {}) } },
    select: { id: true },
  });
  if (!inOwnAttempt) throw new MobileApiError("NOT_FOUND", "Question not found.", 404);
  await reportQuestion(studentId, questionId, body.reportType, body.message?.trim() || undefined, body.attemptId);
  return { reported: true as const };
}

function overallRankOf(exam: { id: string; name: string }, standing: Parameters<typeof toOverallRankView>[1] | null): OverallRank | null {
  return standing ? toOverallRankView(exam, standing, OVERALL_MIN_RANKED_TESTS) : null;
}

/** Web /student/analytics: totals across exams + Ranking & Progress for one enrolled exam (param, else active, else first). */
export async function getAnalytics(studentId: string, examParam: string | null): Promise<AnalyticsResponse> {
  const [a, enrolled, activeId] = await Promise.all([getStudentAnalytics(studentId), getEnrolledExams(studentId), resolveActiveExamId(studentId)]);
  const exam = enrolled.find((e) => e.id === examParam) ?? enrolled.find((e) => e.id === activeId) ?? enrolled[0] ?? null;
  const [standing, rankedTests, savedQuestionsCount] = await Promise.all([
    exam ? getOverallStanding(exam.id, studentId).catch(() => null) : null,
    exam ? getStudentRankedTests(exam.id, studentId) : [],
    getSavedQuestionsCount(studentId, exam?.id),
  ]);
  return {
    attempted: a.attempted,
    unattempted: a.unattempted,
    correct: a.correct,
    incorrect: a.incorrect,
    accuracyPercent: a.accuracy === null ? null : Math.round(a.accuracy * 10) / 10,
    examPerformance: a.examPerformance,
    subjectPerformance: a.subjectPerformance,
    weakTopics: a.weakTopics,
    performanceOverTime: a.performanceOverTime.map((p) => ({ ...p, date: p.date?.toISOString() ?? null })),
    savedQuestionsCount,
    ranking: exam
      ? {
          examId: exam.id,
          examName: exam.name,
          overallRank: overallRankOf(exam, standing),
          rankedTests: rankedTests.map(({ accuracy, submittedAt, ...r }) => ({
            ...r,
            accuracyPercent: Math.round(accuracy * 1000) / 10,
            submittedAt: submittedAt?.toISOString() ?? null,
          })),
        }
      : null,
  };
}
