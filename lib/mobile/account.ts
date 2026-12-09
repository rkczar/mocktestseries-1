import "server-only";
import type { AskAiResponse } from "@mts/api-contracts";
import { prisma } from "@/lib/prisma";
import { createDeletionRequest } from "@/lib/student-lifecycle";
import { confirmMobileVerificationOtp, sendMobileVerificationOtp } from "@/lib/mobile-verification";
import { getOrCreateExplanation, AiNotConfiguredError, AiGenerationInProgressError, type ExplanationContent } from "@/lib/ai-explanation";
import {
  checkAiAccessQuota,
  getAnswerRevealStatus,
  getStoredAiExplanation,
  isAiGenerationRateLimited,
  isQuestionReviewableInAttempt,
  logActivity,
  logAiAccess,
} from "@/lib/student-data";
import { AI_UNSUPPORTED_TYPE_MESSAGE } from "@/lib/question-types";
import { MobileApiError } from "@/lib/mobile/http";
import { loadStudentMe, requestIp, type MobileStudent } from "@/lib/mobile/auth";

export async function updateName(student: MobileStudent, name: string | undefined) {
  if (name !== undefined) {
    const clean = name.trim().replace(/\s+/g, " ");
    await prisma.student.update({ where: { id: student.id }, data: { name: clean } });
    await logActivity(student.id, "PROFILE_UPDATED", { field: "name", client: "mobile" });
  }
  return { student: await loadStudentMe(student.id) };
}

/** Same request as the web profile's "Delete my account" (admin-reviewed; status → DELETION_REQUESTED). */
export async function requestDeletion(student: MobileStudent, reason: string | undefined) {
  const request = await createDeletionRequest(student.id, reason?.trim() || undefined);
  return { requestId: request.id, status: "PENDING" as const };
}

export async function sendVerifyOtp(request: Request, student: MobileStudent, mobile: string) {
  await sendMobileVerificationOtp(student.id, mobile, requestIp(request));
  return { sent: true as const, resendAfterSeconds: 60, channel: "SMS" as const };
}

export async function confirmVerifyOtp(request: Request, student: MobileStudent, mobile: string, code: string) {
  await confirmMobileVerificationOtp(student.id, mobile, code, requestIp(request));
  return { student: await loadStudentMe(student.id) };
}

// ─── Ask AI ─────────────────────────────────────────────────────────────────

const LOCKED: Record<string, string> = {
  IN_PROGRESS: "Ask AI is available once you've submitted this test.",
  RESULT_HELD: "Ask AI unlocks when this test's result is released.",
  PREMIUM_LOCKED: "Ask AI for this question needs Premium access. Upgrade to Premium to continue.",
  NO_ACCESS: "Ask AI is available for questions from your submitted tests.",
};

function plain(c: ExplanationContent): string {
  const parts = [
    c.concept,
    ...Object.entries(c.optionAnalysis ?? {}).map(([k, v]) => `${k}: ${v}`),
    ...(c.pointsToRemember?.length ? ["Points to remember:", ...c.pointsToRemember.map((p) => `• ${p}`)] : []),
    c.memoryTrick ? `Memory trick: ${c.memoryTrick}` : "",
    ...(c.examinerTraps?.length ? ["Examiner traps:", ...c.examinerTraps.map((p) => `• ${p}`)] : []),
  ];
  return parts.filter(Boolean).join("\n");
}

/**
 * The web "Ask AI" explanation (app/student/ai-actions.ts#getExplanationAction)
 * with the same gates in the same order: answer-reveal rule (or the reviewed
 * attempt), supported type, daily access quota, new-generation rate limit,
 * then the OpenRouter-backed explanation engine (lib/ai-explanation.ts).
 * Platform Controls → AI is enforced inside the engine.
 */
export async function askAi(student: MobileStudent, attemptId: string, questionId: string): Promise<AskAiResponse> {
  const reviewable = await isQuestionReviewableInAttempt(student.id, attemptId, questionId);
  if (!reviewable) {
    const status = await getAnswerRevealStatus(student.id, questionId);
    if (status !== "REVEALABLE") throw new MobileApiError(status === "PREMIUM_LOCKED" ? "PREMIUM_REQUIRED" : "FORBIDDEN", LOCKED[status], 403);
  }
  const row = await prisma.question.findUnique({ where: { id: questionId }, select: { questionType: true, status: true } });
  if (row?.status === "WITHDRAWN") throw new MobileApiError("NOT_AVAILABLE", "This question was withdrawn in the official answer key, so there is no answer to explain.", 409);
  if (row && row.questionType !== "SINGLE_CORRECT") throw new MobileApiError("NOT_AVAILABLE", AI_UNSUPPORTED_TYPE_MESSAGE, 409);

  const quota = await checkAiAccessQuota(student.id, questionId);
  if (!quota.allowed) throw new MobileApiError("RATE_LIMITED", "Daily AI limit reached.", 429);
  const cached = await getStoredAiExplanation(questionId);
  const isNew = cached?.status !== "COMPLETED";
  if (isNew && (await isAiGenerationRateLimited(student.id))) {
    throw new MobileApiError("RATE_LIMITED", "You've requested a lot of new AI explanations recently — please wait a bit and try again.", 429, true);
  }
  try {
    const explanation = await getOrCreateExplanation(questionId);
    if (isNew) await logActivity(student.id, "AI_EXPLANATION_GENERATED", { questionId, client: "mobile" });
    await logAiAccess(student.id, questionId, { cacheHit: !isNew, provider: explanation.provider, model: explanation.model, feature: "EXPLANATION" });
    const content = explanation.content as unknown as ExplanationContent;
    return { answer: plain(content), remainingToday: quota.remainingToday, content, isStale: explanation.isStale };
  } catch (error) {
    if (error instanceof AiNotConfiguredError) throw new MobileApiError("NOT_AVAILABLE", error.message, 503, true);
    if (error instanceof AiGenerationInProgressError) throw new MobileApiError("NOT_AVAILABLE", error.message, 409, true);
    throw error;
  }
}
