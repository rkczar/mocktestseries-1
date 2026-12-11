"use server";

import { requireStudentOrLogin } from "@/lib/student-session";
import { AiNotConfiguredError, AiGenerationInProgressError, type ExplanationContent } from "@/lib/ai-explanation";
import { getOrCreateExplanationVariant } from "@/lib/ai-explanation-variants";
import { hindiVariantKey, type AiLang } from "@/lib/ai-language";
import { EXPLANATION_VARIANTS } from "@/lib/ai-explanation-variants-catalog";
import {
  getStoredAiExplanationVariant,
  isAiGenerationRateLimited,
  logActivity,
  checkAiAccessQuota,
  logAiAccess,
  getAiAccessStatus,
} from "@/lib/student-data";
import { aiLanguageFor, aiUnsupportedTypeMessage, answerLockMessage, explainForStudent, forWeb, questionVariantsForStudent } from "@/lib/ai-student-access";
import { prisma } from "@/lib/prisma";

import { getPaymentModeForStudent } from "@/lib/payments/settings";
import { computeProductPrice } from "@/lib/payments/pricing";
import { formatInr } from "@/lib/payments/money";

/**
 * Shared by every context that shows a question with an "Ask AI" button
 * (attempt review, Saved Questions) — the explanation is cached per Question,
 * not per attempt or per page, so one action serves all of them.
 */
export async function getExplanationAction(questionId: string, reviewAttemptId?: string, lang?: AiLang) {
  const student = await requireStudentOrLogin();
  // Gates, cache and generation live in lib/ai-student-access.ts (shared with the mobile API).
  return forWeb(await explainForStudent(student.id, questionId, { reviewAttemptId, lang }));
}

/**
 * Alternate-tone "AI Variant" of the explanation above — same auth/in-progress
 * -attempt/quota/rate-limit gates, reused verbatim, only the cache/generation
 * target differs (lib/ai-explanation-variants.ts, keyed by question+variant
 * instead of just question).
 */
export async function getExplanationVariantAction(questionId: string, variantId: string, reviewAttemptId?: string, lang?: AiLang) {
  const student = await requireStudentOrLogin();

  if (!EXPLANATION_VARIANTS.some((v) => v.id === variantId)) {
    return { ok: false as const, error: "Unknown AI variant." };
  }

  const locked = await answerLockMessage(student.id, questionId, reviewAttemptId);
  if (locked) return { ok: false as const, error: locked };
  const unsupported = await aiUnsupportedTypeMessage(questionId);
  if (unsupported) return { ok: false as const, error: unsupported };

  const quota = await checkAiAccessQuota(student.id, questionId);
  if (!quota.allowed) {
    return { ok: false as const, error: "Daily AI limit reached.", limitReached: true as const };
  }

  const outLang = await aiLanguageFor(questionId, lang);
  const cached = await getStoredAiExplanationVariant(questionId, outLang === "hi" ? hindiVariantKey(variantId) : variantId);
  const isNewGeneration = cached?.status !== "COMPLETED";

  if (isNewGeneration && (await isAiGenerationRateLimited(student.id))) {
    return { ok: false as const, error: "You've requested a lot of new AI explanations recently — please wait a bit and try again." };
  }

  try {
    const variant = await getOrCreateExplanationVariant(questionId, variantId, outLang);
    if (isNewGeneration) await logActivity(student.id, "AI_EXPLANATION_GENERATED", { questionId, variantId, ...(outLang === "hi" ? { lang: "hi" } : {}) });
    await logAiAccess(student.id, questionId, { cacheHit: !isNewGeneration, provider: variant.provider, model: variant.model, feature: `EXPLANATION_VARIANT:${variantId}${outLang === "hi" ? ":hi" : ""}` });

    return {
      ok: true as const,
      content: variant.content as unknown as ExplanationContent,
      remainingToday: quota.remainingToday,
      isStale: variant.isStale,
    };
  } catch (error) {
    if (error instanceof AiNotConfiguredError) return { ok: false as const, error: error.message };
    if (error instanceof AiGenerationInProgressError) return { ok: false as const, error: error.message, retry: true as const };
    return { ok: false as const, error: error instanceof Error ? error.message : "Something went wrong generating this variant." };
  }
}

/**
 * Ask AI → AI Question Variants. Same gates as the explanation actions above
 * (post-submission only, result released, one daily-quota unit per source
 * question — reopening is free, the per-hour new-generation rate limit only
 * when a provider call is actually needed). Variants are global per source
 * question (lib/ai-variant.ts): existing ones are reused, only the missing
 * count is generated, and everything saved is already in the Question Bank.
 * All metadata (exam/subject/topic, codes, answers) is derived server-side
 * from the source row — the client supplies only the question id.
 */
export async function getQuestionVariantsAction(questionId: string, reviewAttemptId?: string, lang?: AiLang) {
  const student = await requireStudentOrLogin();
  return forWeb(await questionVariantsForStudent(student.id, questionId, { reviewAttemptId, lang }));
}

/**
 * The AI usage label + upgrade CTA next to the Ask AI buttons. Read-only:
 * remaining credits come from the same server ledger checkAiAccessQuota
 * enforces (lib/student-data.ts#getAiAccessStatus), so nothing here can
 * grant or consume access — every Ask AI action still re-checks on its own.
 * The upgrade target is the existing Plans → Checkout flow; the price shown
 * is the cheapest active PAID product priced by the one pricing function
 * (computeProductPrice — checkout re-prices server-side anyway), and only
 * while purchases are actually open (payment mode PAID).
 */
export async function getAiUsageStatusAction() {
  const student = await requireStudentOrLogin();
  const [status, mode] = await Promise.all([getAiAccessStatus(student.id), getPaymentModeForStudent(student.id)]);

  let upgrade: { href: string; priceLabel: string | null } | null = null;
  if (!status.paidPlan) {
    upgrade = { href: "/student/plans", priceLabel: null };
    if (mode === "PAID") {
      const now = new Date();
      const products = await prisma.product.findMany({ where: { isActive: true, isVisible: true, accessType: "PAID" } });
      const cheapest = products
        .map((p) => ({ code: p.code, price: computeProductPrice(p, now) }))
        .filter((p) => !p.price.isFree && p.price.pricePaise > 0)
        .sort((a, b) => a.price.pricePaise - b.price.pricePaise)[0];
      if (cheapest) upgrade = { href: `/student/checkout/${encodeURIComponent(cheapest.code)}`, priceLabel: formatInr(cheapest.price.pricePaise) };
    }
  }

  return {
    ok: true as const,
    /** null = unlimited for this student's plan. */
    remainingToday: status.remainingToday,
    subscription: status.remainingToday === null ? ("unlimited" as const) : status.paidPlan ? ("paid" as const) : ("free" as const),
    /** Upgrade copy may promise "Unlimited AI" only when the paid plan really is unlimited. */
    paidPlanUnlimited: status.paidPlanUnlimited,
    upgrade,
  };
}
