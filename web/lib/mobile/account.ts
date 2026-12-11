import "server-only";
import type { AiVariantsResponse, ApiErrorCode, AskAiResponse } from "@mts/api-contracts";
import { prisma } from "@/lib/prisma";
import { createDeletionRequest } from "@/lib/student-lifecycle";
import { confirmMobileVerificationOtp, sendMobileVerificationOtp } from "@/lib/mobile-verification";
import type { ExplanationContent } from "@/lib/ai-explanation";
import type { AiLang } from "@/lib/ai-language";
import { explainForStudent, explanationVariantForStudent, questionVariantsForStudent, type AiFailReason } from "@/lib/ai-student-access";
import { EXPLANATION_VARIANTS } from "@/lib/ai-explanation-variants-catalog";
import { logActivity } from "@/lib/student-data";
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

/** Shared-core refusal → the contract's error codes. */
const FAIL: Record<AiFailReason, [ApiErrorCode, number, boolean]> = {
  PREMIUM_LOCKED: ["PREMIUM_REQUIRED", 403, false],
  LOCKED: ["FORBIDDEN", 403, false],
  UNAVAILABLE: ["NOT_AVAILABLE", 409, false],
  LIMIT: ["RATE_LIMITED", 429, false],
  RATE: ["RATE_LIMITED", 429, true],
  IN_PROGRESS: ["NOT_AVAILABLE", 409, true],
  NOT_CONFIGURED: ["NOT_AVAILABLE", 503, true],
  FAILED: ["INTERNAL", 503, true],
};
function refuse(r: { error: string; reason: AiFailReason }): never {
  const [code, status, retryable] = FAIL[r.reason];
  if (r.reason !== "FAILED") throw new MobileApiError(code, r.error, status, retryable);
  // Provider/server detail stays in the server log; the app gets a safe message (QA25 P2-3).
  console.error("[mobile ai] generation failed:", r.error);
  throw new MobileApiError(code, "AI could not answer right now. Please try again in a minute.", status, retryable);
}

/** Mobile = the website's Ask AI core (lib/ai-student-access.ts) opened from this attempt's review; no app-only settings. */
const mobileOpts = (attemptId: string, lang: AiLang | undefined) => ({ reviewAttemptId: attemptId, lang, client: "mobile" });

/** The web "Ask AI" explanation (app/student/ai-actions.ts#getExplanationAction) — same function, same gates and engine. */
export async function askAi(student: MobileStudent, attemptId: string, questionId: string, lang?: AiLang, variantId?: string): Promise<AskAiResponse> {
  // variantId = the website's "Explain it:" style (getExplanationVariantAction) — same core, same catalog.
  const r = variantId
    ? await explanationVariantForStudent(student.id, questionId, variantId, mobileOpts(attemptId, lang))
    : await explainForStudent(student.id, questionId, mobileOpts(attemptId, lang));
  if (!r.ok) refuse(r);
  const styles = EXPLANATION_VARIANTS.map((v) => ({ id: v.id, label: v.label }));
  return { answer: plain(r.content), remainingToday: r.remainingToday, content: r.content, isStale: r.isStale, styles };
}

/** The web "AI Question Variant" button (app/student/ai-actions.ts#getQuestionVariantsAction) — same function. */
export async function askAiVariants(student: MobileStudent, attemptId: string, questionId: string, lang?: AiLang): Promise<AiVariantsResponse> {
  const r = await questionVariantsForStudent(student.id, questionId, mobileOpts(attemptId, lang));
  if (!r.ok) refuse(r);
  return { variants: r.variants, requested: r.requested, generatedNow: r.generatedNow, remainingToday: r.remainingToday };
}
