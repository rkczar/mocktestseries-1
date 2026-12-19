"use server";

import { revalidatePath } from "next/cache";
import { AiImportPaperType } from "@prisma/client";
import { requirePermission, UnauthorizedError } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { ImportJobError, logEvent, type ContinueResult, cancelJob, changeJobPaper, confirmJob, createJob, deleteJob, setExpectedQuestions, deleteJobPreview, discardUpload, pauseJob, recoverJob, removeFile, requestAnalysis, resetJob, resumeJob, retryJob, type DeletedJob, type JobDeletePreview, type RemovedFile, type ResetCheck } from "@/lib/ai-import/jobs";
import {
  acknowledgeSequence,
  addMissingQuestion,
  allowDuplicate,
  resolveVerify2Disagreement,
  applyRescan,
  approveAllClean,
  approveQuestions,
  confirmTextOnly,
  discardRescan,
  editQuestion,
  applyVerifySuggestion,
  markFigureUncertain,
  markImageMissing,
  cropFigureFromPage,
  reclassifyQuestions,
  rescanQuestions,
  rescanMissingQuestion,
  keepTaxonomy,
  clearAcademicReview,
  unapproveQuestions,
  type ApproveResult,
  type RescanScope,
  extendRetention,
  rejectQuestions,
  reprocessQuestions,
  requestImport,
  restoreQuestion,
  revalidateQuestions,
  setAnswer,
  setFigure,
  renewFigure,
  decideFigureCandidate,
  restoreFigure,
  setTaxonomy,
  bulkSetTaxonomy,
  type QuestionEdit,
} from "@/lib/ai-import/review";
import { confirmKeyPaper, keyPaperChecks } from "@/lib/ai-import/key-check";
import { verifyAnswers, type AnswerVerdict } from "@/lib/ai-import/verify-answers";
import { getImporterSettings, saveImporterSettings } from "@/lib/ai-import/settings";
import { importerSpendSummary, type SpendSummary } from "@/lib/ai-import/ledger";
import { saveProfileFromJob, updateFormatProfile, type FormatProfile, type FormatRules } from "@/lib/ai-import/format-profile";
import { FORMAT_RULES, addConfusion, addFormatRule, addHeadingAlias, addSynonym, removeMemoryEntry, type FormatRuleCode, reactivateExample } from "@/lib/ai-import/taxonomy-memory";
import { settleJobStatus } from "@/lib/ai-import/summary";
import { normalizeImporterSettings, type ImporterSettings } from "@/lib/ai-import/config";
import { importerModelCatalog, importerSettingsProblems } from "@/lib/ai-import/models";
import { refreshRoutes } from "@/lib/ai-import/routes";
import type { ImporterCatalog } from "@/lib/ai-import/model-options";
import { AssistantApplyError, applyRecommendedModels, modelAssistant, testImporterModels } from "@/lib/ai-import/assistant";
import type { ApplyResult, AssistantResult, ModelTestReport } from "@/lib/ai-import/assistant-types";
import { AutoConfigError, applyAutoConfig, previewAutoConfig } from "@/lib/ai-import/autoconfig";
import { ReconfigureError, reconfigureJob, reconfigurePreview } from "@/lib/ai-import/reconfigure";
import type { AutoConfigApplied, AutoConfigPreview, ReconfigurePreview, ReconfigureResult } from "@/lib/ai-import/autoconfig-types";
import { CLEANUP_CATEGORIES, executeCleanup, findCandidates, findDuplicates, scanStorage, type CleanupCategory, type CleanupItem, type CleanupResult, type StorageReport } from "@/lib/ai-import/storage";
import type { ImportMode } from "@/lib/ai-import/adapter";
import { applyReferenceAnswers, importAndPublishEligible, publishEligibleQuestion, requestVerify2, runVerify1, verify2Preview, type Verify1Result, type Verify2Preview, type Verify2Request } from "@/lib/ai-import/paper-verify";
import { unlinkReference } from "@/lib/ai-import/reference";
import { referenceOcrPreview, requestLocalReferenceOcr, requestReferenceOcr, type ReferenceOcrPreview, type ReferenceOcrRequest } from "@/lib/ai-import/reference-ocr";
import { applySourceReread, sourceRereadPreview, type RereadChoice, type RereadPreview } from "@/lib/ai-import/source-reread";
import { learnPaperMemory } from "@/lib/ai-import/paper-learn";
import { confirmEligiblePaperRules, decidePaperRule } from "@/lib/ai-import/taxonomy-memory";
import { getUsdInr } from "@/lib/ai-engine/fx";
import { forceImportQuestion, type ForceResult } from "@/lib/ai-import/force-publish";
import { requestVerifyAnswers, stopVerifyAnswers, vaPublic, verifyAnswersPreview, type VaPreview } from "@/lib/ai-import/verify-answers-run";

/**
 * AI Question Importer Server Actions. USE (upload, process, review, import,
 * publish) and MANAGE (settings, budgets, privacy, retention, cleanup) are
 * MASTER_ADMIN permissions, enforced in every action; FULL_ADMIN can only view.
 */

export type ImporterResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function requireUse(): Promise<string | null> {
  try {
    return (await requirePermission(PERMISSIONS.AI_IMPORTER_USE)).user.id ?? null;
  } catch (error) {
    if (error instanceof UnauthorizedError) return null;
    throw error;
  }
}

async function requireView(): Promise<string | null> {
  try {
    return (await requirePermission(PERMISSIONS.AI_IMPORTER_VIEW)).user.id ?? null;
  } catch (error) {
    if (error instanceof UnauthorizedError) return null;
    throw error;
  }
}

async function requireManage(): Promise<string | null> {
  try {
    return (await requirePermission(PERMISSIONS.AI_IMPORTER_MANAGE)).user.id ?? null;
  } catch (error) {
    if (error instanceof UnauthorizedError) return null;
    throw error;
  }
}

/** Publishing also needs the Question Bank publish right. */
/** Format profiles: Master Admin only (the manage permission AND the role, re-read on every call). */
async function requireMasterAdmin(): Promise<string | null> {
  try {
    const session = await requirePermission(PERMISSIONS.AI_IMPORTER_MANAGE);
    return session.user.role === "MASTER_ADMIN" ? (session.user.id ?? null) : null;
  } catch (error) {
    if (error instanceof UnauthorizedError) return null;
    throw error;
  }
}

async function requirePublish(): Promise<string | null> {
  try {
    await requirePermission(PERMISSIONS.QUESTIONS_MANAGE);
    return (await requirePermission(PERMISSIONS.AI_IMPORTER_USE)).user.id ?? null;
  } catch (error) {
    if (error instanceof UnauthorizedError) return null;
    throw error;
  }
}

async function run<T>(actorId: string | null, fn: (actorId: string) => Promise<T>, paths: string[] = ["/admin/ai-importer"]): Promise<ImporterResult<T>> {
  if (!actorId) return { ok: false, error: "You do not have permission for this AI Question Importer action." };
  try {
    const data = await fn(actorId);
    for (const p of paths) revalidatePath(p, "layout");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof ImportJobError) {
      // Expected refusals are logged too, so an error an administrator reports can be traced in the pm2 log.
      console.warn("[ai-importer] refused:", error.message.slice(0, 200));
      return { ok: false, error: error.message };
    }
    console.error("[ai-importer]", error instanceof Error ? error.message.slice(0, 200) : "error");
    return { ok: false, error: "Something went wrong. Nothing was changed." };
  }
}

const paperType = (v: unknown): AiImportPaperType => (v === "SINGLE_SUBJECT" ? AiImportPaperType.SINGLE_SUBJECT : v === "MIXED" ? AiImportPaperType.MIXED : AiImportPaperType.FULL_PAPER);
/** An optional count from a form: blank / null / undefined → null; anything else is validated by expectedCount(). */
/** The confirmed maximum cost sent by the page: a finite number, or null (the server then asks for confirmation). */
const costOf = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const countOf = (v: unknown): number | null => (v === undefined || v === null || (typeof v === "string" && !v.trim()) ? null : typeof v === "number" ? v : Number(String(v).trim()));
const yearOf = (v: unknown) => (typeof v === "string" && /^\d{4}$/.test(v) ? Number(v) : typeof v === "number" ? v : null);

export interface JobFormInput {
  title: string;
  examId: string;
  paperType: string;
  subjectId: string | null;
  year: string | number | null;
  paperCode: string | null;
  previousYearPaperId: string | null;
  /** Confirm only: the estimated maximum cost the administrator saw and confirmed (null when no paid AI is needed). */
  confirmedMaxInr?: number | null;
  /** Idempotency key generated by the browser per upload: a repeated submission returns the same job. */
  clientKey?: string | null;
  /** The number of questions the administrator expects in the paper (confirmed again before starting). */
  expectedQuestions?: number | string | null;
  /** Independent verification: "risk" (default) or "all" pages. */
  verifyMode?: string | null;
  /** Optional paper source (see lib/ai-import/paper-source.ts); invalid values are ignored. */
  sourceType?: string | null;
}

export async function createJobAction(input: JobFormInput): Promise<ImporterResult<{ jobId: string }>> {
  return run(await requireUse(), async (actorId) => ({
    jobId: await createJob({ actorId, title: input.title, examId: input.examId, paperType: paperType(input.paperType), subjectId: input.subjectId || null, year: yearOf(input.year), paperCode: input.paperCode, previousYearPaperId: input.previousYearPaperId || null, clientKey: input.clientKey ?? null, expectedQuestions: countOf(input.expectedQuestions), sourceType: input.sourceType ?? null }),
  }));
}

/**
 * The one-page importer's Start Import: confirms the analyzed job with its stored exam and Previous Year
 * Paper, the expected question count the administrator confirmed and the verification choice, then
 * processes it. The administrator confirms the displayed cost (confirmedMaxInr); every privacy, model and
 * price check of a normal confirmation applies. Nothing enters
 * the Question Bank here: questions are reviewed and approved first. A repeated click is harmless.
 */
export async function processAndImportAction(jobId: string, opts: { modelOverride?: string | null; expectedQuestions?: number | string | null; verifyMode?: string | null; confirmedMaxInr?: number | null } = {}): Promise<ImporterResult<{ alreadyStarted: boolean }>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof jobId !== "string" || !jobId) throw new ImportJobError("Select an import.");
    const job = await prisma.aiImportJob.findUnique({ where: { id: jobId } });
    if (!job) throw new ImportJobError("Import job not found.", 404);
    if (job.status !== "AWAITING_CONFIRMATION") {
      if (["QUEUED", "PROCESSING", "IMPORTING", "NEEDS_REVIEW", "COMPLETED", "COMPLETED_WITH_ISSUES"].includes(job.status) && job.confirmedAt) return { alreadyStarted: true };
      throw new ImportJobError(job.status === "ANALYZING" || job.status === "DRAFT" ? "The file is still being analyzed. The button becomes available when the analysis is ready." : "This import cannot be started from its current state.");
    }
    // The Bulk Import refuses questions without a year: stop here with the reason instead of failing every question later.
    if (!job.year && !job.previousYearPaperId && !(await prisma.exam.findUnique({ where: { id: job.examId }, select: { year: true } }))?.year) {
      throw new ImportJobError("This import has no paper year and its exam has no year set, so the Question Bank would refuse every question. Nothing was started — select the Previous Year Paper (or delete this import and upload again with the paper's year).");
    }
    const expected = countOf(opts.expectedQuestions) ?? job.expectedQuestions;
    try {
      await confirmJob({ jobId, actorId, examId: job.examId, paperType: job.paperType, subjectId: job.subjectId, year: job.year, paperCode: job.paperCode, previousYearPaperId: job.previousYearPaperId, confirmedMaxInr: costOf(opts.confirmedMaxInr), autoImport: null, modelOverride: typeof opts.modelOverride === "string" && opts.modelOverride ? opts.modelOverride : null, expectedQuestions: expected, requireExpected: true, verifyMode: opts.verifyMode === "all" ? "all" : "risk" });
    } catch (e) {
      // A second click that lost the race to the first one.
      const now = await prisma.aiImportJob.findUnique({ where: { id: jobId }, select: { status: true, confirmedAt: true } });
      if (now?.confirmedAt && now.status !== "AWAITING_CONFIRMATION") return { alreadyStarted: true };
      throw e;
    }
    return { alreadyStarted: false };
  });
}

/** Explicitly changes (or removes) the Previous Year Paper of an import whose questions are not stored yet. */
export async function changeJobPaperAction(jobId: string, previousYearPaperId: string | null): Promise<ImporterResult<{ previousYearPaperId: string | null; year: number | null }>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof jobId !== "string" || !jobId) throw new ImportJobError("Select an import.");
    return changeJobPaper({ jobId, actorId, previousYearPaperId: typeof previousYearPaperId === "string" && previousYearPaperId ? previousYearPaperId : null });
  });
}

export async function setExpectedQuestionsAction(jobId: string, expected: number | string | null): Promise<ImporterResult<{ expected: number | null }>> {
  return run(await requireUse(), async (actorId) => {
    const r = await setExpectedQuestions({ jobId, actorId, expected });
    await settleJobStatus(jobId);
    return { expected: r };
  });
}

/**
 * "Change model" on the one-page importer, saved only when the administrator asks: a model from the
 * importer's own list becomes the importer's manual choice for page and key reading, or null returns
 * to Automatic. Importer settings only — global AI Engine approvals and routing are never touched.
 */
export async function saveModelPreferenceAction(model: string | null): Promise<ImporterResult<{ mode: "auto" | "manual"; model: string | null }>> {
  return run(await requireManage(), async (actorId) => {
    const current = await getImporterSettings();
    if (model !== null && (typeof model !== "string" || !current.importerModels.includes(model))) throw new ImportJobError("That model is not on the importer's own model list. Nothing was saved.");
    const next: ImporterSettings = model === null ? { ...current, selection: { mode: "auto" } } : { ...current, selection: { mode: "manual" }, models: { ...current.models, extract: model, extractFallbacks: [], key: model } };
    const normalized = normalizeImporterSettings(next);
    const problems = await importerSettingsProblems(next, normalized);
    if (problems.length) throw new ImportJobError(`Not saved. ${problems.join(" ")}`);
    await saveImporterSettings(normalized, actorId);
    return { mode: normalized.selection.mode, model };
  });
}

/** Retry; `confirmedMaxInr`: the new maximum the administrator confirmed after it was shown (else the cost is returned, nothing started). */
export async function retryJobAction(jobId: string, confirmedMaxInr?: number | null): Promise<ImporterResult<ContinueResult>> {
  return run(await requireUse(), async (actorId) => retryJob(jobId, actorId, costOf(confirmedMaxInr)));
}

export async function recoverJobAction(jobId: string): Promise<ImporterResult<{ restarted: boolean; message: string }>> {
  return run(await requireUse(), async (actorId) => recoverJob(jobId, actorId));
}

export async function deleteJobPreviewAction(jobId: string): Promise<ImporterResult<JobDeletePreview | null>> {
  return run(await requireManage(), async () => deleteJobPreview(jobId), []);
}

/** Deletes an import job and its importer-only files (Master Admin; typed confirmation; audited). */
export async function deleteJobAction(jobId: string, confirmation: string): Promise<ImporterResult<DeletedJob>> {
  return run(await requireManage(), async (actorId) => {
    if (typeof jobId !== "string" || !jobId) throw new ImportJobError("Select an import.");
    if (confirmation !== "DELETE") throw new ImportJobError("Type DELETE to confirm.");
    return deleteJob({ jobId, actorId });
  });
}

export async function analyzeJobAction(jobId: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await requestAnalysis(jobId, actorId);
    return null;
  });
}

export async function confirmJobAction(jobId: string, input: JobFormInput): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await confirmJob({ jobId, actorId, examId: input.examId, paperType: paperType(input.paperType), subjectId: input.subjectId || null, year: yearOf(input.year), paperCode: input.paperCode, previousYearPaperId: input.previousYearPaperId || null, confirmedMaxInr: costOf(input.confirmedMaxInr), ...(countOf(input.expectedQuestions) !== null ? { expectedQuestions: countOf(input.expectedQuestions) } : {}), verifyMode: input.verifyMode === "all" ? "all" : "risk" });
    return null;
  });
}

export async function pauseJobAction(jobId: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await pauseJob(jobId, actorId);
    return null;
  });
}

export async function resumeJobAction(jobId: string, confirmedMaxInr?: number | null): Promise<ImporterResult<ContinueResult>> {
  return run(await requireUse(), async (actorId) => resumeJob(jobId, actorId, costOf(confirmedMaxInr)));
}

export async function cancelJobAction(jobId: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await cancelJob(jobId, actorId);
    return null;
  });
}

export async function discardUploadAction(fileId: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await discardUpload(fileId, actorId);
    return null;
  });
}

/** Removes one uploaded paper or answer key from a job that has not started processing (re-checked on the server). */
export async function removeFileAction(jobId: string, fileId: string): Promise<ImporterResult<RemovedFile>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof jobId !== "string" || typeof fileId !== "string" || !jobId || !fileId) throw new ImportJobError("Select a file to remove.");
    return removeFile({ jobId, fileId, actorId });
  });
}

/** Returns a processed job that produced nothing to Uploading (every server-side check must pass; typed confirmation). */
export async function resetJobAction(jobId: string, confirmation: string): Promise<ImporterResult<{ checks: ResetCheck[] }>> {
  return run(await requireManage(), async (actorId) => {
    if (typeof jobId !== "string" || !jobId) throw new ImportJobError("Select an import.");
    if (confirmation !== "RESET") throw new ImportJobError("Type RESET to confirm.");
    return resetJob({ jobId, actorId });
  });
}

async function jobOf(questionIds: string[]): Promise<string | null> {
  const q = questionIds.length ? await prisma.aiImportQuestion.findUnique({ where: { id: questionIds[0] }, select: { jobId: true } }) : null;
  return q?.jobId ?? null;
}

export async function editQuestionAction(questionId: string, edit: QuestionEdit): Promise<ImporterResult<{ warning: string } | null>> {
  return run(await requireUse(), async (actorId) => {
    await editQuestion(questionId, actorId, edit);
    // The edit is committed above: a failing re-check must never be reported as "Nothing was changed".
    const answerOf = async () => (await prisma.aiImportQuestion.findUnique({ where: { id: questionId }, select: { finalAnswer: true, answerStatus: true } }))!;
    const before = await answerOf();
    try {
      const jobId = await jobOf([questionId]);
      if (jobId) {
        await revalidateQuestions(jobId, [questionId]);
        // The re-check may set the saved answer from the official key: never silently — logged, audited and shown
        // (as a warning, so Save & Next stays on this question until the administrator has seen it).
        const after = await answerOf();
        if (before.finalAnswer.join() !== after.finalAnswer.join()) {
          const was = before.finalAnswer.join(", ") || "none";
          const now = after.finalAnswer.join(", ") || "none";
          await logEvent(jobId, "ANSWER_CHANGED_BY_RECHECK", `Saved answer changed by the re-check after an edit: ${was} → ${now} (${after.answerStatus}).`, { questionId, before: before.finalAnswer, after: after.finalAnswer, answerStatus: after.answerStatus }, actorId);
          await prisma.auditLog.create({ data: { actorId, action: "AI_IMPORT_ANSWER_CHANGED_BY_RECHECK", entityType: "AiImportQuestion", entityId: questionId, metadata: { jobId, before: before.finalAnswer, after: after.finalAnswer, answerStatus: after.answerStatus } } });
          return { warning: `Saved. The automatic re-check changed this question's saved answer from ${was} to ${now} (${after.answerStatus.replace(/_/g, " ").toLowerCase()}). Check it before moving on.` };
        }
      }
    } catch (error) {
      console.error("[ai-importer] re-check after a saved edit failed:", error instanceof Error ? error.message.slice(0, 200) : "error");
      return { warning: "Your edit WAS saved, but the automatic re-check failed — the status and flags shown may be out of date. Reload the page; any later action or import re-checks the question." };
    }
    return null;
  });
}

/** Takes ONE question-text / option suggestion of a current Verify 1 / Verify 2 result (a normal, recorded correction). */
export async function applyVerifySuggestionAction(questionId: string, field: string, by: "V1" | "V2"): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof questionId !== "string" || !questionId || typeof field !== "string" || (by !== "V1" && by !== "V2")) throw new ImportJobError("Choose the suggestion.");
    await applyVerifySuggestion(questionId, actorId, field, by);
    const jobId = await jobOf([questionId]);
    if (jobId) await revalidateQuestions(jobId, [questionId]);
    return null;
  });
}

export async function approveQuestionsAction(ids: string[]): Promise<ImporterResult<ApproveResult>> {
  return run(await requireUse(), async (actorId) => {
    if (!Array.isArray(ids) || !ids.length) throw new ImportJobError("Select the questions to approve.");
    const jobId = await jobOf(ids);
    const result = await approveQuestions(ids.slice(0, 2000), actorId);
    if (jobId) await revalidateQuestions(jobId, ids);
    return result;
  });
}

/** The Approve button of one LIST row: the question is not opened, so every unresolved conflict is refused (review.ts LIST_PROTECTED). */
export async function approveFromListAction(id: string): Promise<ImporterResult<ApproveResult>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof id !== "string" || !id) throw new ImportJobError("Choose the question to approve.");
    const jobId = await jobOf([id]);
    const result = await approveQuestions([id], actorId, { from: "list" });
    if (jobId) await revalidateQuestions(jobId, [id]);
    return result;
  });
}

/** The Publish button of one LIST row (after an explicit confirmation): only an eligible question, checked again here. */
export async function publishFromListAction(id: string): Promise<ImporterResult<{ requested: boolean; reason: string | null }>> {
  return run(await requirePublish(), async (actorId) => {
    if (typeof id !== "string" || !id) throw new ImportJobError("Choose the question to publish.");
    return publishEligibleQuestion(id, actorId);
  });
}

/** "Confirm text-only, no image needed" (or withdraw it) for one question. */
export async function confirmTextOnlyAction(id: string, confirm: boolean): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof id !== "string" || !id) throw new ImportJobError("Choose the question.");
    await confirmTextOnly(id, actorId, confirm !== false);
    return null;
  });
}

export async function approveAllCleanAction(jobId: string): Promise<ImporterResult<ApproveResult>> {
  return run(await requireUse(), async (actorId) => {
    const result = await approveAllClean(jobId, actorId);
    return result;
  });
}

export async function unapproveQuestionsAction(ids: string[]): Promise<ImporterResult<{ withdrawn: number }>> {
  return run(await requireUse(), async (actorId) => {
    const withdrawn = await unapproveQuestions(ids.slice(0, 2000), actorId);
    const jobId = await jobOf(ids);
    if (jobId) await revalidateQuestions(jobId, ids);
    return { withdrawn };
  });
}

export async function rejectQuestionsAction(ids: string[], reason: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await rejectQuestions(ids.slice(0, 2000), actorId, reason);
    return null;
  });
}

export async function restoreQuestionAction(id: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await restoreQuestion(id, actorId);
    const jobId = await jobOf([id]);
    if (jobId) await revalidateQuestions(jobId, [id]);
    return null;
  });
}

export async function setAnswerAction(id: string, labels: string[]): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await setAnswer(id, actorId, labels);
    const jobId = await jobOf([id]);
    if (jobId) await revalidateQuestions(jobId, [id]);
    return null;
  });
}

export async function setTaxonomyAction(id: string, subjectId: string, topicId: string | null, subTopicId: string | null = null, remember = false): Promise<ImporterResult<{ remembered: boolean }>> {
  return run(await requireUse(), async (actorId) => {
    const r = await setTaxonomy(id, actorId, subjectId, topicId, subTopicId || null, { remember: remember === true });
    const jobId = await jobOf([id]);
    if (jobId) await revalidateQuestions(jobId, [id]);
    return { remembered: r.remembered };
  });
}

export async function setFigureAction(figureId: string, owner: "STEM" | "OPTION" | "REMOVE", optionLabel: string | null): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    const f = await prisma.aiImportFigure.findUnique({ where: { id: figureId }, select: { questionId: true, jobId: true } });
    await setFigure(figureId, actorId, owner, optionLabel);
    if (f?.questionId) await revalidateQuestions(f.jobId, [f.questionId]);
    return null;
  });
}

/** A new version of a figure: ENHANCE (no AI) or AI renewal (OpenRouter, optional approved model). Kept as a candidate. */
export async function renewFigureAction(figureId: string, mode: "ENHANCE" | "AI", model: string | null): Promise<ImporterResult<{ candidateId: string }>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof figureId !== "string" || (mode !== "ENHANCE" && mode !== "AI") || (model !== null && typeof model !== "string")) throw new ImportJobError("Choose an image and how to renew it.");
    return renewFigure({ figureId, actorId, mode, model: model || null });
  });
}

/** Accept or discard a renewed / enhanced candidate image. */
export async function decideFigureCandidateAction(candidateId: string, accept: boolean): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof candidateId !== "string" || typeof accept !== "boolean") throw new ImportJobError("Choose a version.");
    const c = await prisma.aiImportFigure.findUnique({ where: { id: candidateId }, select: { jobId: true, box: true } });
    await decideFigureCandidate(candidateId, actorId, accept);
    const qid = (c?.box as { candidate?: { forQuestion?: string } } | null)?.candidate?.forQuestion;
    if (c && qid && accept) await revalidateQuestions(c.jobId, [qid]);
    return null;
  });
}

/** Put an earlier image of a question back (undo a replacement / removal). */
export async function restoreFigureAction(figureId: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof figureId !== "string") throw new ImportJobError("Choose an image.");
    const f = await prisma.aiImportFigure.findUnique({ where: { id: figureId }, select: { jobId: true, box: true } });
    await restoreFigure(figureId, actorId);
    const qid = (f?.box as { history?: { detachedFrom?: string } } | null)?.history?.detachedFrom;
    if (f && qid) await revalidateQuestions(f.jobId, [qid]);
    return null;
  });
}

/** Resolves the current Verify 2 disagreement of one question (audited; never an approval). */
export async function resolveVerify2DisagreementAction(id: string, reason: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof id !== "string" || !id || typeof reason !== "string") throw new ImportJobError("Select a question and give a reason.");
    await resolveVerify2Disagreement(id, actorId, reason);
    return null;
  });
}

/** Confirms that an answer key whose paper identity could not be checked belongs to this paper (audited; never for a mismatch). */
export async function confirmKeyPaperAction(jobId: string, keyFileId: string, note: string, source: "OFFICIAL" | "PROVISIONAL"): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof jobId !== "string" || !jobId || typeof keyFileId !== "string" || !keyFileId || typeof note !== "string") throw new ImportJobError("Select the answer key and give a note.");
    try {
      await confirmKeyPaper({ jobId, keyFileId, actorId, note, source: source === "OFFICIAL" ? "OFFICIAL" : "PROVISIONAL" });
    } catch (e) {
      throw e instanceof ImportJobError ? e : new ImportJobError(e instanceof Error ? e.message : "The key could not be confirmed.");
    }
    // The key's identity changed: re-match it on every question now (deterministic, no AI; admin answers are kept).
    const ids = (await prisma.aiImportQuestion.findMany({ where: { jobId }, select: { id: true } })).map((q) => q.id);
    if (ids.length) await revalidateQuestions(jobId, ids);
    return null;
  });
}

export async function allowDuplicateAction(id: string, allow: boolean): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await allowDuplicate(id, actorId, allow);
    const jobId = await jobOf([id]);
    if (jobId) await revalidateQuestions(jobId, [id]);
    return null;
  });
}

export async function markFigureUncertainAction(figureId: string, note: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    const f = await prisma.aiImportFigure.findUnique({ where: { id: figureId }, select: { questionId: true, jobId: true } });
    await markFigureUncertain(figureId, actorId, typeof note === "string" ? note : "");
    if (f?.questionId) await revalidateQuestions(f.jobId, [f.questionId]);
    return null;
  });
}

export async function cropFigureAction(input: { questionId: string; pageNumber: number; box: { x: number; y: number; w: number; h: number }; owner: "STEM" | "OPTION"; optionLabel: string | null; replaceFigureId: string | null }): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    const box = input?.box ?? { x: NaN, y: NaN, w: NaN, h: NaN };
    await cropFigureFromPage({
      questionId: String(input?.questionId ?? ""),
      actorId,
      pageNumber: Math.trunc(Number(input?.pageNumber)),
      box: { x: Number(box.x), y: Number(box.y), w: Number(box.w), h: Number(box.h) },
      owner: input?.owner === "OPTION" ? "OPTION" : "STEM",
      optionLabel: typeof input?.optionLabel === "string" ? input.optionLabel.toUpperCase() : null,
      replaceFigureId: typeof input?.replaceFigureId === "string" && input.replaceFigureId ? input.replaceFigureId : null,
    });
    const jobId = await jobOf([String(input.questionId)]);
    if (jobId) await revalidateQuestions(jobId, [String(input.questionId)]);
    return null;
  });
}

export async function markImageMissingAction(questionId: string, owner: "STEM" | "OPTION", optionLabel: string | null, note: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await markImageMissing(questionId, actorId, owner === "OPTION" ? "OPTION" : "STEM", optionLabel, typeof note === "string" ? note : "");
    const jobId = await jobOf([questionId]);
    if (jobId) await revalidateQuestions(jobId, [questionId]);
    return null;
  });
}

/** "Keep current" on a subject / topic suggestion (no content change; an approval stays). */
export async function keepTaxonomyAction(questionId: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await keepTaxonomy(String(questionId), actorId);
    const jobId = await jobOf([String(questionId)]);
    if (jobId) await revalidateQuestions(jobId, [String(questionId)]);
    return null;
  });
}

/**
 * Clears a taxonomy academic-review hold after an explicit academic decision (Master Admin only; a tick confirming the
 * decision and a reason are required). Approval is not given here; the question is approved separately.
 */
export async function clearAcademicReviewAction(questionId: string, input: { confirmed: boolean; note: string }): Promise<ImporterResult<null>> {
  return run(await requireMasterAdmin(), async (actorId) => {
    if (input?.confirmed !== true) throw new ImportJobError("Tick the confirmation first: clearing a hold records your academic decision.");
    await clearAcademicReview(String(questionId), actorId, typeof input.note === "string" ? input.note.slice(0, 500) : "");
    const jobId = await jobOf([String(questionId)]);
    if (jobId) await revalidateQuestions(jobId, [String(questionId)]);
    return null;
  });
}

/** Row-level Re-scan of a missing number: placeholder + targeted re-scan (the result waits as a candidate). */
export async function rescanMissingQuestionAction(input: { jobId: string; fileId: string; section: string; number: number }): Promise<ImporterResult<{ questionId: string; reads: string[] }>> {
  return run(await requireUse(), async (actorId) => rescanMissingQuestion({ jobId: String(input.jobId), fileId: String(input.fileId), section: typeof input.section === "string" ? input.section : "", number: Number(input.number), actorId }));
}

export async function rescanQuestionsAction(ids: string[], scope: RescanScope): Promise<ImporterResult<{ pages: number; questions: number; reads: string[] }>> {
  return run(await requireUse(), async (actorId) => rescanQuestions(Array.isArray(ids) ? ids.slice(0, 500) : [], scope === "page" || scope === "ocr" ? scope : "question", actorId));
}

export async function applyRescanAction(versionId: string, fields: string[]): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    const v = await prisma.aiImportQuestionVersion.findUnique({ where: { id: versionId }, select: { questionId: true, jobId: true } });
    await applyRescan(versionId, actorId, Array.isArray(fields) ? fields : []);
    if (v) await revalidateQuestions(v.jobId, [v.questionId]);
    return null;
  });
}

export async function discardRescanAction(versionId: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    const v = await prisma.aiImportQuestionVersion.findUnique({ where: { id: versionId }, select: { questionId: true, jobId: true } });
    await discardRescan(versionId, actorId);
    if (v) await revalidateQuestions(v.jobId, [v.questionId]);
    return null;
  });
}

export async function reclassifyQuestionsAction(ids: string[]): Promise<ImporterResult<{ queued: number }>> {
  return run(await requireUse(), async (actorId) => ({ queued: await reclassifyQuestions(Array.isArray(ids) ? ids.slice(0, 2000) : [], actorId) }));
}

/** Re-matches the official answer key and re-runs every deterministic check for these questions (no AI). */
export async function reverifyAnswerKeyAction(ids: string[]): Promise<ImporterResult<{ answerStatus: Record<string, number> }>> {
  return run(await requireUse(), async () => {
    const jobId = await jobOf(ids);
    if (!jobId) throw new ImportJobError("Select the questions to re-verify.");
    await revalidateQuestions(jobId, ids);
    const rows = await prisma.aiImportQuestion.findMany({ where: { id: { in: ids } }, select: { answerStatus: true } });
    const answerStatus: Record<string, number> = {};
    for (const r of rows) answerStatus[r.answerStatus] = (answerStatus[r.answerStatus] ?? 0) + 1;
    return { answerStatus };
  });
}

export async function acknowledgeSequenceAction(jobId: string, note: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await acknowledgeSequence(jobId, actorId, typeof note === "string" ? note : "");
    return null;
  });
}

export async function addMissingQuestionAction(input: { jobId: string; fileId: string; number: number; section: string; page: number }): Promise<ImporterResult<{ questionId: string }>> {
  return run(await requireUse(), async (actorId) => ({ questionId: await addMissingQuestion({ jobId: input.jobId, fileId: input.fileId, number: Number(input.number), section: typeof input.section === "string" ? input.section : "", page: Number(input.page), actorId }) }));
}

export async function reprocessQuestionsAction(ids: string[]): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await reprocessQuestions(ids.slice(0, 500), actorId);
    return null;
  });
}

export async function importAction(jobId: string, mode: ImportMode, questionIds: string[] | null): Promise<ImporterResult<null>> {
  const actor = mode === "DRAFT" ? await requireUse() : await requirePublish();
  return run(actor, async (actorId) => {
    await requestImport(jobId, actorId, mode, questionIds ? questionIds.slice(0, 5000) : null);
    return null;
  });
}

export async function extendRetentionAction(fileId: string, days: number): Promise<ImporterResult<null>> {
  return run(await requireManage(), async (actorId) => {
    await extendRetention(fileId, actorId, days);
    return null;
  });
}

export async function saveSettingsAction(next: ImporterSettings): Promise<ImporterResult<ImporterSettings>> {
  return run(await requireManage(), async (actorId) => {
    const normalized = normalizeImporterSettings(next);
    // Unsupported, unapproved or unpriced model IDs are refused (never saved and never silently cleared).
    const problems = await importerSettingsProblems(next, normalized);
    if (problems.length) throw new ImportJobError(`Not saved. ${problems.join(" ")}`);
    return saveImporterSettings(normalized, actorId);
  });
}

/**
 * Re-reads the model catalog, provider status, prices and the automatic choice for Import Settings
 * (read-only; no OpenRouter call). `draft` = the unsaved form values the choice is shown for.
 */
export async function importerModelsAction(draft?: ImporterSettings): Promise<ImporterResult<ImporterCatalog>> {
  return run(await requireView(), async () => importerModelCatalog(draft ? normalizeImporterSettings(draft) : undefined), []);
}

/** Reads every candidate model's provider routes and the ZDR route list from OpenRouter (free, public endpoints; no AI request). */
export async function refreshRoutesAction(draft?: ImporterSettings): Promise<ImporterResult<ImporterCatalog>> {
  return run(
    await requireManage(),
    async () => {
      const settings = draft ? normalizeImporterSettings(draft) : await getImporterSettings();
      // OpenRouter failures are recorded inside the snapshot; what throws here is the database read or write.
      try {
        await refreshRoutes(settings.importerModels);
        // Prices need a USD→INR rate; the catalog only peeks, so a missing or >14-day-old rate is renewed here (free ECB fetch, only when due).
        await getUsdInr();
      } catch (error) {
        console.error("[ai-importer] route refresh", error instanceof Error ? error.message.slice(0, 200) : "error");
        throw new ImportJobError("The provider routes could not be saved (database error), so the previous route data is unchanged.");
      }
      return importerModelCatalog(settings);
    },
    []
  );
}

/**
 * Model Assistant: recommendations per purpose for the SAVED settings. Deterministic and catalog-based —
 * no AI request and no network call (AI reasoning for recommendations is not approved).
 */
export async function findBestModelsAction(): Promise<ImporterResult<AssistantResult>> {
  return run(await requireView(), async () => modelAssistant(await getImporterSettings()), []);
}

/** Model Assistant: configuration checks of the importer's listed models (no AI request, no network call). */
export async function testModelsAction(): Promise<ImporterResult<ModelTestReport>> {
  return run(await requireView(), async () => testImporterModels(await getImporterSettings()), []);
}

/**
 * Model Assistant: adds the confirmed recommended models to the importer's OWN list (never a global
 * approval), then re-reads the provider routes and re-validates route, price, privacy and budget.
 */
export async function applyRecommendedModelsAction(add: string[], expectedList: string[]): Promise<ImporterResult<ApplyResult>> {
  return run(
    await requireManage(),
    async (actorId) => {
      try {
        return await applyRecommendedModels({ settings: await getImporterSettings(), add: Array.isArray(add) ? add.filter((x) => typeof x === "string").slice(0, 50) : [], expectedList: Array.isArray(expectedList) ? expectedList.filter((x) => typeof x === "string") : [], actorId });
      } catch (error) {
        if (error instanceof AssistantApplyError) throw new ImportJobError(error.message);
        throw error;
      }
    },
    ["/admin/ai-importer/settings"]
  );
}

/**
 * "AI Auto-Configure Everything": the preview for the SAVED settings. Deterministic and catalog-based —
 * provider routes are read from OpenRouter (free metadata) but nothing is saved and no AI request is sent.
 */
export async function autoConfigPreviewAction(): Promise<ImporterResult<AutoConfigPreview>> {
  return run(await requireManage(), async () => previewAutoConfig(), []);
}

/** "Apply Configuration" after confirmation: re-validated on the server; saved atomically with an audit entry. */
export async function autoConfigApplyAction(baselineKey: string, proposalKey: string): Promise<ImporterResult<AutoConfigApplied>> {
  return run(
    await requireManage(),
    async (actorId) => {
      if (typeof baselineKey !== "string" || typeof proposalKey !== "string" || !baselineKey || !proposalKey) throw new ImportJobError("Run the preview first. Nothing was saved.");
      try {
        return await applyAutoConfig({ baselineKey, proposalKey, actorId });
      } catch (error) {
        if (error instanceof AutoConfigError) throw new ImportJobError(error.message);
        throw error;
      }
    },
    ["/admin/ai-importer/settings"]
  );
}

/** The enforced importer budget and what it holds now — read-only, for the approval dialogs (BudgetCheck). */
export async function importerBudgetAction(): Promise<ImporterResult<SpendSummary["budget"]>> {
  return run(await requireUse(), async () => (await importerSpendSummary(null)).budget, []);
}

/** "Reconfigure Models for This Job": a new model and cost preview for a paused import (nothing is changed). */
export async function reconfigurePreviewAction(jobId: string): Promise<ImporterResult<ReconfigurePreview>> {
  return run(
    await requireUse(),
    async () => {
      try {
        return await reconfigurePreview(String(jobId));
      } catch (error) {
        if (error instanceof ReconfigureError) throw new ImportJobError(error.message);
        throw error;
      }
    },
    []
  );
}

export async function reconfigureJobAction(jobId: string, proposalKey: string): Promise<ImporterResult<ReconfigureResult>> {
  return run(await requireUse(), async (actorId) => {
    try {
      return await reconfigureJob({ jobId: String(jobId), proposalKey: String(proposalKey), actorId });
    } catch (error) {
      if (error instanceof ReconfigureError) throw new ImportJobError(error.message);
      throw error;
    }
  });
}

export async function scanStorageAction(): Promise<ImporterResult<StorageReport>> {
  return run(await requireManage(), async () => scanStorage(), []);
}

export async function previewCleanupAction(categories: CleanupCategory[]): Promise<ImporterResult<{ items: CleanupItem[]; bytes: number }>> {
  return run(
    await requireManage(),
    async () => {
      const valid = categories.filter((c) => c in CLEANUP_CATEGORIES);
      const items = (await findCandidates()).filter((i) => valid.includes(i.category));
      return { items: items.slice(0, 5000), bytes: items.reduce((a, i) => a + i.bytes, 0) };
    },
    []
  );
}

export async function executeCleanupAction(categories: CleanupCategory[], keys: string[], confirmation: string): Promise<ImporterResult<CleanupResult>> {
  return run(await requireManage(), async (actorId) => {
    if (confirmation !== "DELETE") throw new ImportJobError('Type DELETE to confirm the cleanup.');
    const valid = categories.filter((c) => c in CLEANUP_CATEGORIES);
    if (!valid.length || !keys.length) throw new ImportJobError("Nothing selected.");
    return executeCleanup({ actorId, categories: valid, keys: keys.slice(0, 20_000) });
  });
}

export async function findDuplicatesAction(): Promise<ImporterResult<Awaited<ReturnType<typeof findDuplicates>>>> {
  return run(await requireManage(), async () => findDuplicates(), []);
}

// ---- Full-paper verification (Review Exceptions) ----------------------------------------------------

/** Verify 1 — the whole job, deterministic (no AI, nothing paid). */
export async function verifyPaperAction(jobId: string): Promise<ImporterResult<Verify1Result>> {
  return run(await requireUse(), async (actorId) => runVerify1(jobId, actorId));
}

/** Verify 2 — the price (estimate + maximum) and the suitable models; nothing is sent. */
export async function verify2PreviewAction(jobId: string, model: string | null): Promise<ImporterResult<Verify2Preview>> {
  return run(await requireUse(), async () => verify2Preview(jobId, typeof model === "string" && model ? model : null));
}

/** Verify 2 — starts only when `confirmedMaxInr` covers the freshly computed maximum; otherwise the new price comes back. */
export async function verify2StartAction(jobId: string, model: string, confirmedMaxInr: number | null): Promise<ImporterResult<Verify2Request>> {
  return run(await requireUse(), async (actorId) => {
    if (typeof model !== "string" || !model) throw new ImportJobError("Choose the model for Verify 2.");
    return requestVerify2({ jobId, actorId, model, confirmedMaxInr: costOf(confirmedMaxInr) });
  });
}

/** Verify Answers — the price of the independent AI answers (only questions without a reusable opinion); nothing is sent. */
export async function verifyAnswersPreviewAction(jobId: string, model: string | null): Promise<ImporterResult<VaPreview>> {
  return run(await requireUse(), async () => vaPublic(await verifyAnswersPreview(jobId, typeof model === "string" && model ? model : null)));
}

/** Verify Answers — starts only when `confirmedMaxInr` covers the fresh maximum. Never changes an answer or publishes. */
export async function verifyAnswersStartAction(jobId: string, model: string | null, confirmedMaxInr: number | null, keyOnly = false): Promise<ImporterResult<{ started: boolean; reason?: string; preview: VaPreview }>> {
  return run(await requireUse(), async (actorId) => requestVerifyAnswers({ jobId, actorId, model: typeof model === "string" && model ? model : null, confirmedMaxInr: costOf(confirmedMaxInr), keyOnly: keyOnly === true }));
}

/** Verify Answers — stop (pause); answers received so far are kept and the next run resumes. */
export async function verifyAnswersStopAction(jobId: string): Promise<ImporterResult<{ stopped: true }>> {
  return run(await requireUse(), async (actorId) => {
    await stopVerifyAnswers(jobId, actorId);
    return { stopped: true as const };
  });
}

/** Import & Publish Eligible Questions — both verifications passed and every check clean (needs the publish right). */
export async function importEligibleAction(jobId: string): Promise<ImporterResult<{ approved: number; requested: number; skipped: number }>> {
  return run(await requirePublish(), async (actorId) => importAndPublishEligible(jobId, actorId));
}

/** Bulk subject / topic / subtopic correction (existing records of the job's exam only). */
/**
 * Bulk subject / topic / subtopic correction. The administrator must confirm the exact number of questions shown in
 * the confirmation (checked here too, so a stale or scripted call cannot change more than was reviewed); every
 * question is validated against its exam's own taxonomy one by one and audited.
 */
export async function bulkTaxonomyAction(ids: string[], subjectId: string, topicId: string | null, subTopicId: string | null, confirm?: { count: number; remember?: boolean }): Promise<ImporterResult<{ updated: number; refused: string[]; remembered: number }>> {
  return run(await requireUse(), async (actorId) => {
    const r = await bulkSetTaxonomy(ids, actorId, subjectId, topicId, subTopicId, confirm);
    if (r.jobId) await revalidateQuestions(r.jobId, [...new Set(ids)]);
    return { updated: r.updated, refused: r.refused, remembered: r.remembered };
  });
}

/** Takes the reference paper's answer for selected questions that have none (an explicit administrator decision). */
export async function applyReferenceAnswersAction(jobId: string, ids: string[]): Promise<ImporterResult<{ applied: number }>> {
  return run(await requireUse(), async (actorId) => {
    // No selection = every question of the import that has no answer.
    const target = Array.isArray(ids) && ids.length ? ids.slice(0, 2000) : (await prisma.aiImportQuestion.findMany({ where: { jobId, finalAnswer: { isEmpty: true } }, select: { id: true } })).map((q) => q.id);
    const applied = await applyReferenceAnswers(jobId, target, actorId);
    await revalidateQuestions(jobId, target);
    return { applied };
  });
}

/** Reference OCR (paid, optional): the estimate, the per-request maximum and every budget — nothing is sent by this. */
export async function referenceOcrPreviewAction(jobId: string, refId: string): Promise<ImporterResult<ReferenceOcrPreview>> {
  return run(await requireUse(), async () => referenceOcrPreview(jobId, String(refId)));
}

/** Reference OCR — starts only when `confirmedMaxInr` covers the freshly computed maximum and every budget allows it. */
export async function referenceOcrStartAction(jobId: string, refId: string, confirmedMaxInr: number | null): Promise<ImporterResult<ReferenceOcrRequest>> {
  return run(await requireUse(), async (actorId) => requestReferenceOcr({ jobId, refId: String(refId), actorId, confirmedMaxInr: costOf(confirmedMaxInr) }));
}

/** Free local OCR of a scanned reference (this server's OCR engine, no AI, ₹0) — evidence for Verify 1 only. */
export async function referenceLocalOcrAction(jobId: string, refId: string): Promise<ImporterResult<{ pages: number }>> {
  return run(await requireUse(), async (actorId) => requestLocalReferenceOcr({ jobId, refId: String(refId), actorId }));
}

export async function unlinkReferenceAction(jobId: string, refId: string): Promise<ImporterResult<null>> {
  return run(await requireUse(), async (actorId) => {
    await unlinkReference(jobId, refId, actorId);
    return null;
  });
}

/** Format profile learned from this import's verified questions only (Master Admin). */
export async function saveFormatProfileAction(jobId: string, name: string): Promise<ImporterResult<FormatProfile>> {
  return run(await requireMasterAdmin(), async (actorId) => saveProfileFromJob({ jobId, actorId, name: typeof name === "string" ? name : "" }));
}

/** Edit / enable / disable a format profile (Master Admin); every change is a new version, the old one kept in history. */
export async function updateFormatProfileAction(input: { id: string; name?: string; enabled?: boolean; rules?: Partial<FormatRules>; note?: string }): Promise<ImporterResult<FormatProfile>> {
  return run(await requireMasterAdmin(), async (actorId) => {
    if (!input || typeof input.id !== "string") throw new ImportJobError("Choose a format profile.");
    return updateFormatProfile({ id: input.id, actorId, name: typeof input.name === "string" ? input.name : undefined, enabled: typeof input.enabled === "boolean" ? input.enabled : undefined, rules: input.rules && typeof input.rules === "object" ? input.rules : undefined, note: typeof input.note === "string" ? input.note : undefined });
  });
}

/** Exam taxonomy reference: a synonym / alternative term for a subject or topic of the exam (Manage permission). */
export async function addTaxonomySynonymAction(examId: string, term: string, subjectId: string | null, topicId: string | null): Promise<ImporterResult<null>> {
  return run(await requireManage(), async (actorId) => {
    if (typeof examId !== "string" || !examId) throw new ImportJobError("Choose an exam.");
    await addSynonym(examId, actorId, typeof term === "string" ? term : "", typeof subjectId === "string" && subjectId ? subjectId : null, typeof topicId === "string" && topicId ? topicId : null);
    return null;
  });
}

/** Exam taxonomy reference: two subjects of the exam that are commonly confused (Manage permission). */
export async function addTaxonomyConfusionAction(examId: string, a: string, b: string, note: string): Promise<ImporterResult<null>> {
  return run(await requireManage(), async (actorId) => {
    if (typeof examId !== "string" || !examId) throw new ImportJobError("Choose an exam.");
    await addConfusion(examId, actorId, String(a ?? ""), String(b ?? ""), typeof note === "string" ? note : "");
    return null;
  });
}

/** Exam taxonomy reference: a printed section heading → one subject of the exam (administrator-confirmed; Manage permission). */
export async function addHeadingAliasAction(examId: string, heading: string, subjectId: string, note: string): Promise<ImporterResult<null>> {
  return run(await requireManage(), async (actorId) => {
    if (typeof examId !== "string" || !examId) throw new ImportJobError("Choose an exam.");
    await addHeadingAlias(examId, actorId, typeof heading === "string" ? heading : "", typeof subjectId === "string" ? subjectId : "", typeof note === "string" ? note : null);
    return null;
  });
}

/** Exam taxonomy reference: a confirmed format rule of the exam's papers (Manage permission). */
export async function addFormatRuleAction(examId: string, rule: string, note: string): Promise<ImporterResult<null>> {
  return run(await requireManage(), async (actorId) => {
    if (typeof examId !== "string" || !examId || typeof rule !== "string" || !(rule in FORMAT_RULES)) throw new ImportJobError("Choose an exam and a rule.");
    await addFormatRule(examId, actorId, rule as FormatRuleCode, typeof note === "string" ? note : null);
    return null;
  });
}

/** Removes one entry of an exam's taxonomy reference (audited; Manage permission). */
export async function removeTaxonomyMemoryAction(examId: string, kind: "synonym" | "confusion" | "correction" | "headingAlias" | "formatRule" | "paperRule", id: string): Promise<ImporterResult<null>> {
  return run(await requireManage(), async (actorId) => {
    if (typeof examId !== "string" || !["synonym", "confusion", "correction", "headingAlias", "formatRule", "paperRule"].includes(kind) || typeof id !== "string") throw new ImportJobError("Choose the entry to remove.");
    await removeMemoryEntry(examId, actorId, kind, id);
    return null;
  });
}

/** Re-activates one quarantined classification example — only when its question is approved with the same classification. */
export async function reactivateTaxonomyExampleAction(examId: string, id: string): Promise<ImporterResult<null>> {
  return run(await requireManage(), async (actorId) => {
    if (typeof examId !== "string" || typeof id !== "string" || !id) throw new ImportJobError("Choose the example to re-activate.");
    await reactivateExample(examId, id, actorId);
    return null;
  });
}

/** Source re-read — the dry run: the original paper read again locally and compared question by question; nothing is written. */
export async function sourceRereadPreviewAction(jobId: string): Promise<ImporterResult<RereadPreview>> {
  return run(await requireUse(), async () => {
    if (typeof jobId !== "string" || !jobId) throw new ImportJobError("Choose an import.");
    return sourceRereadPreview(jobId);
  });
}

/** Source re-read — the administrator's per-question choice, applied only if the preview it saw is still current. */
export async function sourceRereadApplyAction(jobId: string, hash: string, choice: RereadChoice): Promise<ImporterResult<{ pending: number; added: number; rejected: number }>> {
  return run(await requireUse(), async (actorId) => {
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 2000) : []);
    if (typeof jobId !== "string" || !jobId || typeof hash !== "string" || !hash) throw new ImportJobError("Open the preview first.");
    return applySourceReread({ jobId, actorId, hash, choice: { pending: list(choice?.pending), add: list(choice?.add), reject: list(choice?.reject) } });
  });
}

/** Paper memory: learns this import's paper-format facts as PROPOSED rules (Manage permission; nothing is applied). */
export async function learnPaperMemoryAction(jobId: string): Promise<ImporterResult<Awaited<ReturnType<typeof learnPaperMemory>>>> {
  return run(await requireManage(), async (actorId) => {
    if (typeof jobId !== "string" || !jobId) throw new ImportJobError("Choose an import.");
    return learnPaperMemory(jobId, actorId);
  });
}

/** Paper memory: confirm (used as a check from now on) or reject one rule (Manage permission, audited). */
export async function decidePaperRuleAction(examId: string, id: string, decision: "CONFIRMED" | "REJECTED", note: string): Promise<ImporterResult<null>> {
  return run(await requireManage(), async (actorId) => {
    if (typeof examId !== "string" || !examId || typeof id !== "string" || !id || (decision !== "CONFIRMED" && decision !== "REJECTED")) throw new ImportJobError("Choose the rule and a decision.");
    await decidePaperRule(examId, actorId, id, decision, typeof note === "string" ? note : null);
    return null;
  });
}

/** Paper memory: "Confirm all eligible" — confirms the eligible rules the administrator was shown (Manage permission, audited). */
export async function confirmEligiblePaperRulesAction(examId: string, ids: string[]): Promise<ImporterResult<{ confirmed: string[] }>> {
  return run(await requireManage(), async (actorId) => {
    const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string").slice(0, 500) : [];
    if (typeof examId !== "string" || !examId || !list.length) throw new ImportJobError("No eligible rule was shown.");
    return confirmEligiblePaperRules(examId, actorId, list);
  });
}

/**
 * FORCE TO PUBLISH / Add as WITHDRAWN (Master Admin only, server-side role re-checked in lib/ai-import/force-publish.ts):
 * publishes the stored content of ONE question past every normal validation blocker after an explicit confirmation and a
 * reason; every bypassed blocker is written to the audit trail. A genuine technical failure is reported as such.
 */
export async function forcePublishQuestionAction(questionId: string, input: { kind: "PUBLISH" | "WITHDRAWN"; reason: string; confirmed: boolean }): Promise<ImporterResult<ForceResult>> {
  return run(await requireMasterAdmin(), async (actorId) => {
    const r = await forceImportQuestion({ importQuestionId: String(questionId), actorId, reason: typeof input?.reason === "string" ? input.reason : "", kind: input?.kind === "WITHDRAWN" ? "WITHDRAWN" : "PUBLISH", confirmed: input?.confirmed === true });
    revalidatePath("/admin/questions", "layout");
    return r;
  });
}

/**
 * Verify All Answers for one paper: re-matches its already-read answer key on every question (deterministic, no AI,
 * no re-scan; admin answers/approvals kept) and returns the totals. A key whose paper identity is UNKNOWN is never
 * applied here: it is returned for an explicit, audited confirmation first (confirmKeyPaperAction).
 */
export async function verifyAllAnswersAction(jobId: string, keepProvisional = false): Promise<ImporterResult<{ needsConfirm: { keyFileId: string; keyFile: string; detail: string; state: string }[]; counts: Record<AnswerVerdict, number> | null }>> {
  return run(await requireUse(), async () => {
    if (typeof jobId !== "string" || !jobId) throw new ImportJobError("Choose a paper.");
    // A PROVISIONAL key is offered for upgrade to OFFICIAL once; keepProvisional = the admin kept it provisional.
    const unknown = (await keyPaperChecks(jobId)).filter((c) => c.state === "UNKNOWN" || (!keepProvisional && c.state === "PROVISIONAL"));
    if (unknown.length) return { needsConfirm: unknown.map((c) => ({ keyFileId: c.keyFileId, keyFile: c.keyFile, detail: c.detail, state: c.state })), counts: null };
    const ids = (await prisma.aiImportQuestion.findMany({ where: { jobId }, select: { id: true } })).map((q) => q.id);
    if (ids.length) await revalidateQuestions(jobId, ids);
    return { needsConfirm: [], counts: (await verifyAnswers(jobId)).counts };
  });
}
