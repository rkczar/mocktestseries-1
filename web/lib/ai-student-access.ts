import "server-only";
import { prisma } from "@/lib/prisma";
import { getOrCreateExplanation, AiNotConfiguredError, AiGenerationInProgressError, type ExplanationContent } from "@/lib/ai-explanation";
import { getOrCreateExplanationVariant, HINDI_DEFAULT_STYLE } from "@/lib/ai-explanation-variants";
import { hindiVariantKey, resolveAiLanguage, type AiLang } from "@/lib/ai-language";
import { ensureQuestionVariants, getActiveVariants, getDefaultVariantTarget, InvalidVariantSourceError, type VariantView } from "@/lib/ai-variant";
import {
  getStoredAiExplanation,
  getStoredAiExplanationVariant,
  isAiGenerationRateLimited,
  getAnswerRevealStatus,
  type AnswerRevealStatus,
  logActivity,
  checkAiAccessQuota,
  logAiAccess,
  isQuestionReviewableInAttempt,
} from "@/lib/student-data";
import { AI_UNSUPPORTED_TYPE_MESSAGE } from "@/lib/question-types";
import { AI_LOCKED_MESSAGES as LOCKED_MESSAGES } from "@/lib/ai-lock-messages";
import { EXPLANATION_VARIANTS } from "@/lib/ai-explanation-variants-catalog";

/**
 * The student Ask AI core (explanation + AI Question Variants), shared by the
 * website server actions (app/student/ai-actions.ts) and the mobile API
 * (lib/mobile/account.ts, app/api/mobile/v1/ai/*) so both run the exact same
 * gates in the same order: answer-reveal rule → supported type → daily access
 * quota → new-generation rate limit → OpenRouter engine → activity/access log.
 *
 * Results are the website action's shapes plus a trailing `reason` the mobile
 * API maps to its error codes; the website strips it (forWeb) so its payload
 * is unchanged.
 */

export type AiFailReason = "PREMIUM_LOCKED" | "LOCKED" | "UNAVAILABLE" | "LIMIT" | "RATE" | "IN_PROGRESS" | "NOT_CONFIGURED" | "FAILED";

export interface AiCoreOptions {
  reviewAttemptId?: unknown;
  lang?: unknown;
  /** Extra activity-log tag (mobile: "mobile"); absent for the website. */
  client?: string;
}

type StripReason<T> = T extends unknown ? Omit<T, "reason"> : never;

/** The website action's exact result: the core result without `reason`. */
export function forWeb<T extends object>(result: T): StripReason<T> {
  if (!("reason" in result)) return result as unknown as StripReason<T>;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { reason, ...rest } = result as T & { reason: unknown };
  return rest as StripReason<T>;
}

/** Server-side output language for this question (the client can only ask for Hindi; see lib/ai-language.ts). */
export async function aiLanguageFor(questionId: string, requested: unknown): Promise<AiLang> {
  if (requested !== "hi") {
    // Fast path for every English request: only a Hindi-only question overrides it.
    const q = await prisma.question.findUnique({ where: { id: questionId }, select: { text: true } });
    return q ? resolveAiLanguage(q, requested) : "en";
  }
  const q = await prisma.question.findUnique({ where: { id: questionId }, select: { text: true, textHi: true } });
  return q ? resolveAiLanguage(q, requested) : "en";
}

/**
 * Every Ask AI surface serves answer-revealing content, so each one goes
 * through the canonical answer-reveal rule (lib/student-data.ts
 * #getAnswerRevealStatus): the question must be in one of this student's
 * SUBMITTED attempts with a released answer key, and in no running or held
 * attempt. Any other question id — never attempted, draft, paid, another
 * test's — is refused before cache reads or provider calls.
 */
async function answerLockStatus(studentId: string, questionId: unknown, reviewAttemptId?: unknown): Promise<Exclude<AnswerRevealStatus, "REVEALABLE"> | null> {
  if (typeof questionId !== "string" || questionId.length === 0 || questionId.length > 64) return "NO_ACCESS";
  // Opened from a submitted attempt's Review page: that page already shows
  // this question's answer, so a different running attempt containing the
  // same question must not lock it here (lib/student-data.ts
  // #isQuestionReviewableInAttempt re-checks ownership, SUBMITTED and release).
  if (
    typeof reviewAttemptId === "string" &&
    reviewAttemptId.length > 0 &&
    reviewAttemptId.length <= 64 &&
    (await isQuestionReviewableInAttempt(studentId, reviewAttemptId, questionId))
  ) {
    return null;
  }
  const status = await getAnswerRevealStatus(studentId, questionId);
  return status === "REVEALABLE" ? null : status;
}

export async function answerLockMessage(studentId: string, questionId: unknown, reviewAttemptId?: unknown): Promise<string | null> {
  const status = await answerLockStatus(studentId, questionId, reviewAttemptId);
  return status ? LOCKED_MESSAGES[status] : null;
}

/**
 * NEET Phase 4: Ask AI models one correct option, so a MULTIPLE_CORRECT or
 * MATCH_THE_FOLLOWING question is refused before quota or cache (a cached
 * explanation from before a type change would claim a single answer).
 */
export async function aiUnsupportedTypeMessage(questionId: string): Promise<string | null> {
  const row = await prisma.question.findUnique({ where: { id: questionId }, select: { questionType: true, status: true } });
  // Withdrawn in the official key: there is no answer to explain (and no paid call for it).
  if (row?.status === "WITHDRAWN") return "This question was withdrawn in the official answer key, so there is no answer to explain.";
  return row && row.questionType !== "SINGLE_CORRECT" ? AI_UNSUPPORTED_TYPE_MESSAGE : null;
}

const lockReason = (status: Exclude<AnswerRevealStatus, "REVEALABLE">): AiFailReason => (status === "PREMIUM_LOCKED" ? "PREMIUM_LOCKED" : "LOCKED");

/** Ask AI explanation (cached per Question, not per attempt or page). See app/student/ai-actions.ts#getExplanationAction. */
export async function explainForStudent(studentId: string, questionId: string, opts: AiCoreOptions = {}) {
  // Neither caller carries an attemptId, so this is the one place that can
  // catch an unreviewed, still-running or held question regardless of which
  // surface asked — blocks both a fresh generation and a cache read.
  const lock = await answerLockStatus(studentId, questionId, opts.reviewAttemptId);
  if (lock) return { ok: false as const, error: LOCKED_MESSAGES[lock], reason: lockReason(lock) };
  const unsupported = await aiUnsupportedTypeMessage(questionId);
  if (unsupported) return { ok: false as const, error: unsupported, reason: "UNAVAILABLE" as const };

  // Daily AI ACCESS quota (spec: student access ≠ provider call) — checked
  // before cache/generation so an exhausted student never reaches the
  // provider, and reopening an already-counted question today is always free.
  const quota = await checkAiAccessQuota(studentId, questionId);
  if (!quota.allowed) {
    return { ok: false as const, error: "Daily AI limit reached.", limitReached: true as const, reason: "LIMIT" as const };
  }

  // Hindi: its own cache row ("default@hi"); the English AIExplanation row is never read or overwritten for it.
  const outLang = await aiLanguageFor(questionId, opts.lang);
  const cached = outLang === "hi" ? await getStoredAiExplanationVariant(questionId, hindiVariantKey(HINDI_DEFAULT_STYLE)) : await getStoredAiExplanation(questionId);
  const isNewGeneration = cached?.status !== "COMPLETED";

  if (isNewGeneration && (await isAiGenerationRateLimited(studentId))) {
    return { ok: false as const, error: "You've requested a lot of new AI explanations recently — please wait a bit and try again.", reason: "RATE" as const };
  }

  try {
    const explanation = outLang === "hi" ? await getOrCreateExplanationVariant(questionId, HINDI_DEFAULT_STYLE, "hi") : await getOrCreateExplanation(questionId);
    if (isNewGeneration) await logActivity(studentId, "AI_EXPLANATION_GENERATED", { questionId, ...(outLang === "hi" ? { lang: "hi" } : {}), ...(opts.client ? { client: opts.client } : {}) });
    await logAiAccess(studentId, questionId, { cacheHit: !isNewGeneration, provider: explanation.provider, model: explanation.model, feature: outLang === "hi" ? "EXPLANATION:hi" : "EXPLANATION" });

    return {
      ok: true as const,
      content: explanation.content as unknown as ExplanationContent,
      remainingToday: quota.remainingToday,
      // The question changed after this explanation was generated (spec:
      // cache staleness) — still served, just flagged so the student knows.
      isStale: explanation.isStale,
    };
  } catch (error) {
    if (error instanceof AiNotConfiguredError) return { ok: false as const, error: error.message, reason: "NOT_CONFIGURED" as const };
    if (error instanceof AiGenerationInProgressError) return { ok: false as const, error: error.message, retry: true as const, reason: "IN_PROGRESS" as const };
    return { ok: false as const, error: error instanceof Error ? error.message : "Something went wrong generating the explanation.", reason: "FAILED" as const };
  }
}

/**
 * "Explain it:" alternate-tone explanation (Simpler, Exam Trick, Step-by-Step — lib/ai-explanation-variants-catalog.ts).
 * Moved verbatim from app/student/ai-actions.ts#getExplanationVariantAction: same gates, quota, rate limit, cache key
 * and engine; only the cache/generation target differs from explainForStudent (keyed by question+variant).
 */
export async function explanationVariantForStudent(studentId: string, questionId: string, variantId: string, opts: AiCoreOptions = {}) {
  if (!EXPLANATION_VARIANTS.some((v) => v.id === variantId)) {
    return { ok: false as const, error: "Unknown AI variant.", reason: "UNAVAILABLE" as const };
  }

  const lock = await answerLockStatus(studentId, questionId, opts.reviewAttemptId);
  if (lock) return { ok: false as const, error: LOCKED_MESSAGES[lock], reason: lockReason(lock) };
  const unsupported = await aiUnsupportedTypeMessage(questionId);
  if (unsupported) return { ok: false as const, error: unsupported, reason: "UNAVAILABLE" as const };

  const quota = await checkAiAccessQuota(studentId, questionId);
  if (!quota.allowed) {
    return { ok: false as const, error: "Daily AI limit reached.", limitReached: true as const, reason: "LIMIT" as const };
  }

  const outLang = await aiLanguageFor(questionId, opts.lang);
  const cached = await getStoredAiExplanationVariant(questionId, outLang === "hi" ? hindiVariantKey(variantId) : variantId);
  const isNewGeneration = cached?.status !== "COMPLETED";

  if (isNewGeneration && (await isAiGenerationRateLimited(studentId))) {
    return { ok: false as const, error: "You've requested a lot of new AI explanations recently — please wait a bit and try again.", reason: "RATE" as const };
  }

  try {
    const variant = await getOrCreateExplanationVariant(questionId, variantId, outLang);
    if (isNewGeneration) await logActivity(studentId, "AI_EXPLANATION_GENERATED", { questionId, variantId, ...(outLang === "hi" ? { lang: "hi" } : {}), ...(opts.client ? { client: opts.client } : {}) });
    await logAiAccess(studentId, questionId, { cacheHit: !isNewGeneration, provider: variant.provider, model: variant.model, feature: `EXPLANATION_VARIANT:${variantId}${outLang === "hi" ? ":hi" : ""}` });

    return {
      ok: true as const,
      content: variant.content as unknown as ExplanationContent,
      remainingToday: quota.remainingToday,
      isStale: variant.isStale,
    };
  } catch (error) {
    if (error instanceof AiNotConfiguredError) return { ok: false as const, error: error.message, reason: "NOT_CONFIGURED" as const };
    if (error instanceof AiGenerationInProgressError) return { ok: false as const, error: error.message, retry: true as const, reason: "IN_PROGRESS" as const };
    return { ok: false as const, error: error instanceof Error ? error.message : "Something went wrong generating this variant.", reason: "FAILED" as const };
  }
}

/**
 * Ask AI → AI Question Variants. Same gates as the explanation (post-submission
 * only, result released, one daily-quota unit per source question — reopening
 * is free, the per-hour new-generation rate limit only when a provider call is
 * actually needed). Variants are global per source question (lib/ai-variant.ts):
 * existing ones are reused, only the missing count is generated (target = admin
 * AI → Settings "maxRelatedQuestions"), and everything saved is already in the
 * Question Bank. All metadata is derived server-side from the source row — the
 * client supplies only the question id.
 */
export async function questionVariantsForStudent(studentId: string, questionId: string, opts: AiCoreOptions = {}) {
  if (typeof questionId !== "string" || questionId.length === 0 || questionId.length > 64) {
    return { ok: false as const, error: "Unknown question.", reason: "UNAVAILABLE" as const };
  }

  // Reachable only for a question the student legitimately reviews (the
  // canonical answer-reveal rule — saved-only or never-attempted ids fail).
  const lock = await answerLockStatus(studentId, questionId, opts.reviewAttemptId);
  if (lock) return { ok: false as const, error: LOCKED_MESSAGES[lock], reason: lockReason(lock) };
  const unsupported = await aiUnsupportedTypeMessage(questionId);
  if (unsupported) return { ok: false as const, error: unsupported, reason: "UNAVAILABLE" as const };

  const quota = await checkAiAccessQuota(studentId, questionId);
  if (!quota.allowed) {
    return { ok: false as const, error: "Daily AI limit reached.", limitReached: true as const, reason: "LIMIT" as const };
  }

  const target = await getDefaultVariantTarget();
  const existing = await getActiveVariants(questionId);
  // A rate-limited student still gets whatever already exists; they just
  // can't trigger a new provider call until the window passes.
  const mayGenerate = existing.length < target && !(await isAiGenerationRateLimited(studentId));
  if (existing.length === 0 && !mayGenerate) {
    return { ok: false as const, error: "You've requested a lot of new AI content recently — please wait a bit and try again.", reason: "RATE" as const };
  }

  try {
    const result = mayGenerate
      ? await ensureQuestionVariants(questionId, { target })
      : { variants: existing, requested: target, generatedNow: 0, providerCalls: 0, provider: "", model: "" };
    if (result.providerCalls > 0) {
      await logActivity(studentId, "AI_EXPLANATION_GENERATED", { questionId, kind: "question-variants", generated: result.generatedNow, ...(opts.client ? { client: opts.client } : {}) });
    }
    await logAiAccess(studentId, questionId, { cacheHit: result.providerCalls === 0, provider: result.provider, model: result.model, feature: "QUESTION_VARIANTS" });

    // Generation is global and stores both languages for bilingual sources; only the view follows the reader's language.
    const outLang = await aiLanguageFor(questionId, opts.lang);
    return {
      ok: true as const,
      variants: (outLang === "hi" ? await getActiveVariants(questionId, "hi") : result.variants) satisfies VariantView[],
      requested: result.requested,
      generatedNow: result.generatedNow,
      remainingToday: quota.remainingToday,
    };
  } catch (error) {
    if (error instanceof AiGenerationInProgressError) return { ok: false as const, error: error.message, retry: true as const, reason: "IN_PROGRESS" as const };
    if (error instanceof AiNotConfiguredError) return { ok: false as const, error: error.message, reason: "NOT_CONFIGURED" as const };
    if (error instanceof InvalidVariantSourceError) return { ok: false as const, error: error.message, reason: "UNAVAILABLE" as const };
    console.error("getQuestionVariantsAction failed", error);
    return { ok: false as const, error: "We couldn't generate practice questions right now.", canRetry: true as const, reason: "FAILED" as const };
  }
}
