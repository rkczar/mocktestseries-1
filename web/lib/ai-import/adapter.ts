import "server-only";
import { captureQuestionSource } from "@/lib/question-source/capture";
import { attachTableCrop, pipeTableLines } from "@/lib/question-source/table-crop";
import { duplicatedStem, uniqueParagraphs } from "@/lib/question-source/audit-compare";
import { formulaPlain, structureOnlyText } from "@/lib/ai-import/script-text";
import crypto from "node:crypto";
import sharp from "sharp";
import { AiImportAnswerStatus, AiImportQuestionStatus, BulkImportDuplicateStrategy, BulkImportMode, BulkImportRowStatus, EditorialStage, ImportRowSeverity, QuestionStatus, type AiImportFigure, type AiImportJob, type AiImportQuestion, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { JSON_IMPORT_SCHEMA, JSON_PACKAGE_MANIFEST, questionProblems } from "@/lib/json-import";
import { buildZip, type ZipWriteEntry } from "@/lib/rich-import/zip-writer";
import { CHUNK_BYTES as BUNDLE_CHUNK, completeBundle, createBundle, processBundleSlice, putChunk } from "@/lib/rich-import/bundle";
import { referencedFilenames } from "@/lib/rich-import/validate";
import { stageImportRun, validateImportRun, StageImportError } from "@/lib/bulk-import-stage";
import { executeBulkImport } from "@/lib/bulk-import-execute";
import { mediaStorage } from "@/lib/media-storage";
import { publishQuestions } from "@/lib/question-publish-policy";
import { ISSUE_DEFS, issueLabel, type ImporterSettings } from "@/lib/ai-import/config";
import { explanationIsHeading } from "@/lib/ai-import/local-parse";
import { readVault } from "@/lib/ai-import/vault";
import { effective, IMPORTABLE } from "@/lib/ai-import/post";
import { logEvent } from "@/lib/ai-import/jobs";
import type { ExtractedQuestion } from "@/lib/ai-import/types";
import { CHECK_NAMES, CHECK_STATUS_LABELS, approvalOutdatedBy, checksAllowReady } from "@/lib/ai-import/checks";
import { fingerprintsOf, verifyState } from "@/lib/ai-import/verify-core";
import type { PreviewQuestion } from "@/lib/question-preview";
import type { AssetView } from "@/lib/rich-content-types";

/**
 * THE integration contract with the existing Bulk Import (docs: AI-IMPORTER.md).
 * Approved questions become a Rich-mode JSON package (questions.json + their
 * images) that goes through exactly the code an admin's upload uses:
 *   createBundle/putChunk/completeBundle → stageImportRun → processBundleSlice
 *   → validateImportRun → executeBulkImport
 * so validation, duplicate handling (strategy SKIP), DRAFT-only saving,
 * Import History and "Delete Questions Created By This Import" all apply.
 * Nothing here writes Question rows directly, except recording the answer's
 * provenance (Question.answerVerification) on the rows the import created.
 */

export type ImportMode = "DRAFT" | "PUBLISH_ALL" | "PUBLISH_SELECTED";

export interface ImportPlan {
  mode: ImportMode;
  questionIds: string[] | null;
  requestedById: string;
  requestedAt: string;
}

const MAX_ROWS_PER_RUN = 500;

/**
 * An explicit Master Admin import of ONE question past the normal gates (lib/ai-import/force-publish.ts):
 * PUBLISH = FORCE TO PUBLISH; WITHDRAWN = the question the official key withdrew, added to its paper as WITHDRAWN.
 * The stored content is packaged as-is; only what the Question Bank schema cannot hold is adapted (and reported).
 */
/** PENDING_KEY (2026-11-26): an official-paper question with NO answer yet (key not published / not read) is stored as a
 * DRAFT with every option not-correct — never publishable (publish policy correct-count rule) until the official key
 * is applied in place (lib/question-source/late-key.ts). Only for questions that genuinely have no answer. */
export type ForceKind = "PUBLISH" | "WITHDRAWN" | "PENDING_KEY";
/** Placeholder key a WITHDRAWN question needs to pass the Bulk Import schema; cleared right after (force-publish.ts). */
const WITHDRAWN_PLACEHOLDER_KEY = "A";
/** Rich-import warnings that do not need a human (papers have no explanations). Anything else keeps the review flag. */
const BENIGN_ROW_WARNINGS = [/^Explanation: missing/];

const answerVerification = (q: AiImportQuestion): string =>
  q.answerConfirmedById && q.answerStatus !== AiImportAnswerStatus.OFFICIAL_MATCHED ? "ADMIN_CONFIRMED" : q.answerStatus === AiImportAnswerStatus.OFFICIAL_MATCHED ? "OFFICIAL_KEY" : q.answerStatus === AiImportAnswerStatus.INDEPENDENTLY_VERIFIED ? "INDEPENDENTLY_VERIFIED" : "UNVERIFIED";

/** The answer is verified: the official key matched it, or an administrator confirmed it (never an AI opinion). */
export function answerVerified(q: Pick<AiImportQuestion, "answerStatus" | "answerConfirmedById" | "finalAnswer">): boolean {
  if (!q.finalAnswer.length) return false;
  return q.answerStatus === AiImportAnswerStatus.OFFICIAL_MATCHED || !!q.answerConfirmedById;
}

/**
 * Why a question cannot be imported now (null = importable). Only questions an administrator approved
 * enter the Question Bank; `ignoreApproval` answers "would it be importable once approved?".
 */
const bookOf = (q: Pick<AiImportQuestion, "data">) => (q.data as { book?: { examId?: string | null; year?: number | null; session?: string | null } } | null)?.book ?? null;

export function importBlocker(q: AiImportQuestion & { figures: AiImportFigure[] }, settings: ImporterSettings, opts: { ignoreApproval?: boolean } = {}): string | null {
  if (q.questionId) return "already imported";
  // A question the official key DELETED (withdrawn / bonus) is kept in the import as a historical record only: never
  // imported, so it can never reach a test or practice — whatever answer an administrator might set (2026-11-11).
  if (q.answerStatus === AiImportAnswerStatus.WITHDRAWN) return "deleted in the official answer key (kept for the record, never imported)";
  // Book jobs (Bulk PDF Sorter): each question is imported under its own exam and year (runImport batches them per
  // session); one whose session heading was not found is held until a person sets it (QA 2026-12-19 P1).
  const book = bookOf(q);
  if (book && !book.examId) return "book question with no exam session — the session heading was not found; it is not imported";
  // Subject / topic still under academic review (ambiguous or unmapped): never imported, so never published, until an
  // academic decision clears the status (lib/ai-import/review.ts setAcademicReview).
  // The refusal says how to clear it: choosing a subject / topic alone does not (2026-11-11: 68 refusals on 29 FSO questions).
  if (q.academicReview) return `taxonomy pending academic review (${q.academicReview}) — choosing a subject/topic does not clear this hold: a Master Admin confirms the mapping with "Clear hold — mapping confirmed" in the Academic review hold card on this question's page, then approves`;
  if (q.status === AiImportQuestionStatus.REJECTED) return "rejected";
  if (q.status === AiImportQuestionStatus.NOT_IMPORTABLE) return "not importable";
  if (q.status === AiImportQuestionStatus.DUPLICATE && !q.allowDuplicate) return "duplicate";
  // An approval older than the current failing Verify 1 / Verify 2 result does not cover it (2026-11-12: 77 FSO 2022
  // questions were approved before Verify 2 disagreed). Nothing is changed on the question: it is only not imported.
  if (!opts.ignoreApproval && q.approvedById) {
    const outdated = approvalOutdatedBy(q.approvedAt, verifyState(q.data, fingerprintsOf({ e: effective(q), finalAnswer: q.finalAnswer, subjectId: q.subjectId, topicId: q.topicId, subTopicId: q.subTopicId, figures: q.figures })));
    if (outdated) return outdated;
  }
  const blocking = q.issueCodes.filter((c) => ISSUE_DEFS[c]?.blocking && !(q.allowDuplicate && c.startsWith("DUPLICATE")));
  if (blocking.length) return blocking.map(issueLabel).join(", ");
  if (!q.finalAnswer.length) return "no answer";
  // Owner decision 2, 2026-11-05: only the official key or an administrator's confirmation makes an answer usable —
  // never an AI opinion, two agreeing AI opinions, or an unconfirmed answer printed in the paper.
  if (!answerVerified(q)) return "answer not verified (official key or an administrator's confirmation needed)";
  if (!q.subjectId) return "no subject";
  const e = effective(q);
  if (!IMPORTABLE.has(q.questionType) || e.options.length !== 4) return "not a 4-option question";
  // Same rule as Bulk Import (lib/json-import.ts matchList), from the same parser: one bad list item used to refuse the
  // WHOLE package (2026-11-11: FSO 2022 Q109's keyless List I stopped the import of all 108 approved questions).
  if (q.questionType === "MATCH_THE_FOLLOWING") {
    // Never silently imported as a single-correct question without its lists (owner default, 2026-11-12).
    if (!e.listI?.length || !e.listII?.length) return "match question without List I / List II — correct the lists (Edit) first";
    const bad = matchListProblem(e.listI, e.listII);
    if (bad) return bad;
  }
  const stemImgs = q.figures.filter((f) => f.owner !== "OPTION").length;
  if (stemImgs > 8) return "more than 8 question images";
  for (const l of ["A", "B", "C", "D"]) if (q.figures.filter((f) => f.owner === "OPTION" && f.optionLabel === l).length > 3) return `more than 3 images on option ${l}`;
  if (!opts.ignoreApproval && !q.approvedById) return "not approved yet";
  // Only a question whose last re-check made it Ready is imported (an approval does not override Needs correction).
  // A failed import attempt keeps IMPORT_FAILED; it may be retried while its stored checks would allow Ready.
  if (!opts.ignoreApproval && q.status !== AiImportQuestionStatus.READY) {
    const checks = (q.data as unknown as ExtractedQuestion).checks ?? null;
    if (q.status === AiImportQuestionStatus.IMPORT_FAILED && checksAllowReady(checks) && !q.issueCodes.some((c) => ISSUE_DEFS[c]?.publishBlocking)) return null;
    if (q.status === AiImportQuestionStatus.EXTRACTED) return "not re-checked since the last change — open the import (the re-check runs) and try again";
    const failing = checks ? (["content", "answer", "taxonomy", "independent"] as const).filter((k) => checks[k].required && checks[k].status !== "PASSED").map((k) => `${CHECK_NAMES[k]}: ${CHECK_STATUS_LABELS[checks[k].status].toLowerCase()}`) : [];
    const flags = q.issueCodes.filter((c) => ISSUE_DEFS[c]?.publishBlocking).map(issueLabel);
    return `status is ${q.status.toLowerCase().replace(/_/g, " ")}${failing.length || flags.length ? ` (${[...failing, ...flags].join("; ")})` : ""} — only a question that is Ready after its last check is imported: decide the open checks on its page, then approve it again`;
  }
  return null;
}

/**
 * The REAL import gate minus the approval itself: why this question would still not be imported if an administrator
 * approved it now (null = approving makes it importable). Unlike importBlocker(…, { ignoreApproval: true }) a question
 * whose status is Needs correction is NOT importable once approved — approval never changes the status (2026-11-12:
 * "Eligible for import" counted Needs-correction questions).
 */
export function blockerOnceApproved(q: AiImportQuestion & { figures: AiImportFigure[] }, settings: ImporterSettings): string | null {
  const why = importBlocker(q, settings, { ignoreApproval: true });
  if (why) return why;
  if (q.status === AiImportQuestionStatus.READY) return null;
  const checks = (q.data as unknown as ExtractedQuestion).checks ?? null;
  if (q.status === AiImportQuestionStatus.IMPORT_FAILED && checksAllowReady(checks) && !q.issueCodes.some((c) => ISSUE_DEFS[c]?.publishBlocking)) return null;
  const failing = checks ? (["content", "answer", "taxonomy", "independent"] as const).filter((k) => checks[k].required && checks[k].status !== "PASSED").map((k) => `${CHECK_NAMES[k]}: ${CHECK_STATUS_LABELS[checks[k].status].toLowerCase()}`) : [];
  return `status is ${q.status.toLowerCase().replace(/_/g, " ")}${failing.length ? ` (${failing.join("; ")})` : ""}`;
}

/** The first list item Bulk Import would refuse (lib/json-import.ts questionProblems), as an actionable reason; null = valid. */
export function matchListProblem(listI: { key?: unknown; text?: unknown }[], listII: { key?: unknown; text?: unknown }[]): string | null {
  const strip = (l: { key?: unknown; text?: unknown }[]) => l.map((x) => ({ key: x.key ?? "", text: x.text ?? "" }));
  const problems = questionProblems({ type: "MATCH_THE_FOLLOWING", question: "x", options: ["A", "B", "C", "D"].map((label) => ({ label, text: label })), correct: "A", matchLists: { listI: strip(listI), listII: strip(listII) } }).filter((m) => m.includes("matchLists."));
  const m = problems[0]?.match(/matchLists\.(listI|listII)\[(\d+)\]/);
  if (!m) return problems.length ? `match lists refused by Bulk Import: ${problems[0]} — correct the lists (Edit) first` : null;
  const item = (m[1] === "listI" ? listI : listII)[Number(m[2])];
  return `${m[1] === "listI" ? "List I" : "List II"} item "${String(item?.text ?? "").slice(0, 40)}" needs a key such as A, I or 1 and one line of text — correct the lists (Edit) first`;
}

/** Why an IMPORTED question may not be published by the importer (null = eligible). */
export function publishBlocker(q: AiImportQuestion & { figures: AiImportFigure[] }, settings: ImporterSettings): string | null {
  // Book questions go into the Question Bank as drafts only; publishing is a later Question Bank decision (owner 2026-12-19).
  if (bookOf(q)) return "book question — kept as a draft; publish it from the Question Bank after checking";
  const flags = q.issueCodes.filter((c) => ISSUE_DEFS[c]?.publishBlocking && !(q.allowDuplicate && c.startsWith("DUPLICATE")));
  if (flags.length) return flags.map(issueLabel).join(", ");
  if (!answerVerified(q)) return "answer not verified (official key or an administrator's confirmation needed)";
  if (settings.publish.requireTopic && !q.topicId) return "no topic";
  if (q.figures.some((f) => f.mappingStatus !== "OK" && !f.confirmedById)) return "figure not confirmed";
  return null;
}

function reviewFlags(q: AiImportQuestion, settings: ImporterSettings): string[] {
  const flags = q.issueCodes.filter((c) => ISSUE_DEFS[c]?.publishBlocking).map(issueLabel);
  if (!answerVerified(q)) flags.push("Answer unverified");
  if (settings.publish.requireTopic && !q.topicId) flags.push("No topic");
  return [...new Set(flags)];
}

async function packageImage(f: AiImportFigure): Promise<{ name: string; data: Buffer }> {
  const bytes = await readVault(f.originalKey);
  const ext = f.originalMime === "image/jpeg" ? "jpg" : f.originalMime === "image/png" ? "png" : f.originalMime === "image/webp" ? "webp" : null;
  if (ext) return { name: `${f.originalSha256}.${ext}`, data: bytes };
  // GIF/BMP/TIFF originals: a lossless PNG copy for the package; the vault original is unchanged.
  return { name: `${f.originalSha256}.png`, data: await sharp(bytes).png().toBuffer() };
}

interface BuiltPackage {
  zip: Buffer;
  codes: Map<string, string>;
  /** Bilingual exams: the Hindi version of each question (by code), in the same text format as its English version. */
  hindi: Map<string, { stem: string; options: Record<string, string> }>;
  expectedImages: Map<string, { question: number; options: Record<string, number> }>;
  /** Questions left out of the package, with the exact reason (Bulk Import would refuse the whole file for any one). */
  refused: { id: string; reason: string }[];
}

export interface StudentFigure {
  figure: AiImportFigure;
  alt: string;
}

/**
 * The question exactly as the Question Bank will store it — text, options, images, lists, explanation — shared by the
 * import package (buildPackage) and the review page's student preview, so the preview cannot drift from the import.
 * Throws for a match question without both lists (refused, never downgraded) unless forced.
 */
/** Description prefix of an original table crop (lib/ai-import/pdf-local.ts). */
export const TABLE_CROP = "Original table crop";

export function studentContent(q: Pick<AiImportQuestion, "questionType">, e: ExtractedQuestion, figures: AiImportFigure[], force?: ForceKind, source?: { pyq: boolean; pageText: string | null }) {
  const alt = (f: AiImportFigure, i: number) => (f.description && f.description.length >= 3 ? f.description : `Figure ${i + 1} of question ${e.label}`).slice(0, 300);
  // The original crop of a table that the question holds as a real table is review evidence only (not shown twice).
  const tableText = /^\s*\|.*\|\s*\n\s*\|?\s*:?-{3,}/m.test(e.stem);
  const usable = figures.filter((f) => f.mappingStatus !== "MISSING" && f.originalKey && !(tableText && f.description?.startsWith(TABLE_CROP)));
  // EXPLANATION = a picture of the book's solution (lib/ai-import/book.ts): review evidence, never shown with the question.
  const stemImages: StudentFigure[] = usable.filter((f) => f.owner !== "OPTION" && f.owner !== "EXPLANATION").map((f, i) => ({ figure: f, alt: alt(f, i) }));
  // Owner decision 2026-11-11: an option that is a cropped structure image shows the ORIGINAL image; the AI's formula
  // transcription is not chemically verified, so it becomes the image's alt text (screen readers), never the content.
  const imageOnly = new Set<string>();
  const raw = e.options.slice(0, 4).map((o) => {
    const images: StudentFigure[] = usable.filter((f) => f.owner === "OPTION" && f.optionLabel === o.label).map((f, i) => ({ figure: f, alt: alt(f, i) }));
    if (images.length && structureOnlyText(o.text)) {
      imageOnly.add(o.label);
      images[0] = { ...images[0], alt: `Structure (AI transcription, unverified): ${formulaPlain(o.text)}`.slice(0, 300) };
      return { label: o.label, text: "", images };
    }
    return { label: o.label, text: o.text, images };
  });
  let stem = studentStemText(e.instructions, e.passage, e.stem);
  stem = uniqueParagraphs(stem, null, true) ?? stem; // a paragraph repeated right after itself (reader copy) is shown once
  let hasLists = q.questionType === "MATCH_THE_FOLLOWING" && !!e.listI?.length && !!e.listII?.length;
  // Forced only: lists the Question Bank cannot store (missing / keyless items, FSO 2022 Q109/Q132) are not invented —
  // the question is stored single-correct with the list text kept in the question text (the options name the items).
  if (force && q.questionType === "MATCH_THE_FOLLOWING" && (!hasLists || matchListProblem(e.listI ?? [], e.listII ?? []))) {
    const lines = [...(e.listI ?? []), ...(e.listII ?? [])].filter((x) => x.text?.trim() && !stem.includes(x.text.trim()));
    if (lines.length) stem = `${stem}\n\nList I: ${(e.listI ?? []).map((x) => `${x.key ? `${x.key}. ` : ""}${x.text}`).join("; ")}\nList II: ${(e.listII ?? []).map((x) => `${x.key ? `${x.key}. ` : ""}${x.text}`).join("; ")}`;
    hasLists = false;
  }
  // A match question without both lists is refused by importBlocker; never downgraded to single-correct here.
  else if (q.questionType === "MATCH_THE_FOLLOWING" && !hasLists) throw new Error("match question without List I / List II");
  const type = (q.questionType === "MULTIPLE_CORRECT" ? "MULTIPLE_CORRECT" : hasLists ? "MATCH_THE_FOLLOWING" : "SINGLE_CORRECT") as "MULTIPLE_CORRECT" | "MATCH_THE_FOLLOWING" | "SINGLE_CORRECT";
  const rich = e.contentFormat === "RICH_V1" || stemImages.length > 0 || raw.some((o) => o.images.length > 0);
  /** Plain text gaining images becomes RICH_V1, where a literal "$" must stay literal (also used for the Hindi version). */
  const fix = (t: string) => (rich && e.contentFormat !== "RICH_V1" ? escapeForRich(t) : t);
  return {
    type,
    rich,
    text: fix(stem),
    stemImages,
    options: raw.map((o) => ({ ...o, text: fix(o.text) })),
    matchLists: hasLists ? { listI: e.listI!.map((x) => ({ key: x.key, text: x.text })), listII: e.listII!.map((x) => ({ key: x.key, text: x.text })) } : null,
    // A section heading is never stored as a question's explanation (2026-10-26: two headings were read as explanations).
    // Official previous-year papers print no explanations: an extracted one is the reader's own writing unless its words are
    // on the source page (2026-11-26 owner rule — never store AI-written explanations on official papers).
    explanation: e.hints?.explanation && !explanationIsHeading(e.hints.explanation) && !source?.pyq ? e.hints.explanation : null,
    imageOnly,
    fix,
  };
}

/**
 * The review page's student preview: the stored question shape (studentContent) as QuestionPreviewBody input, with the
 * importer's own figure URLs (the figures are not in public media until imported). Imported assets default to the white
 * plate (QuestionAsset.darkBacking @default(true)), so the preview uses it too.
 */
export function studentPreviewOf(q: Pick<AiImportQuestion, "id" | "questionType" | "finalAnswer">, e: ExtractedQuestion, figures: AiImportFigure[], source?: { pyq: boolean; pageText: string | null }): { q: PreviewQuestion; assets: AssetView[] } {
  const c = studentContent(q, e, figures, undefined, source);
  const asset = (x: StudentFigure, role: "QUESTION" | "OPTION", optionLabel: string | null, order: number): AssetView => ({
    role, optionLabel, order, url: `/api/admin/ai-importer/figures/${x.figure.id}/image`, alt: x.alt, caption: null, width: x.figure.width, height: x.figure.height, darkBacking: true,
  });
  return {
    q: {
      code: `AIQ-${q.id}`,
      text: c.text,
      imageUrl: null,
      contentFormat: c.rich ? "RICH_V1" : "PLAIN",
      explanation: c.explanation,
      questionType: c.type,
      matchSpec: c.matchLists ? { v: 1, ...c.matchLists } : null,
      options: c.options.map((o) => ({ label: o.label, text: o.text, imageUrl: null, isCorrect: q.finalAnswer.includes(o.label) })),
      assets: [],
    },
    assets: [...c.stemImages.map((x, i) => asset(x, "QUESTION", null, i)), ...c.options.flatMap((o) => o.images.map((x, i) => asset(x, "OPTION", o.label, i)))],
  };
}

async function buildPackage(job: AiImportJob, rows: (AiImportQuestion & { figures: AiImportFigure[] })[], names: { subjects: Map<string, string>; topics: Map<string, string>; subTopics: Map<string, string> }, settings: ImporterSettings, paperCode: string | null, force?: ForceKind): Promise<BuiltPackage> {
  const files = new Map<string, Buffer>();
  const codes = new Map<string, string>();
  const expectedImages: BuiltPackage["expectedImages"] = new Map();
  const hindi: BuiltPackage["hindi"] = new Map();
  const questions: unknown[] = [];
  const refused: BuiltPackage["refused"] = [];
  // Printed numbers of the whole import: a number used once in the paper keeps it even inside a reader-invented section.
  const numberUse = new Map<number, number>();
  for (const r of await prisma.aiImportQuestion.findMany({ where: { jobId: job.id, sourceNumber: { not: null } }, select: { sourceNumber: true } })) numberUse.set(r.sourceNumber!, (numberUse.get(r.sourceNumber!) ?? 0) + 1);
  for (const q of rows) {
    // Each question is checked on its own with the Bulk Import parser: one bad question is left out with its reason
    // instead of refusing the package for every other question (2026-11-12).
    try {
      const e: ExtractedQuestion = effective(q);
      const code = `AIQ-${q.id}`;
      const qfiles = new Map<string, Buffer>();
      const c = studentContent(q, e, q.figures, force, { pyq: !!job.previousYearPaperId, pageText: null });
      const img = async (x: StudentFigure) => {
        const p = await packageImage(x.figure);
        qfiles.set(p.name, p.data);
        return { file: p.name, alt: x.alt };
      };
      const stemImages = [];
      for (const x of c.stemImages) stemImages.push(await img(x));
      const options = [];
      const optionCounts: Record<string, number> = {};
      for (const o of c.options) {
        const images = [];
        for (const x of o.images) images.push(await img(x));
        optionCounts[o.label] = images.length;
        options.push({ label: o.label, text: o.text, ...(images.length ? { images } : {}) });
      }
      // Never an invented answer: a forced publish needs the stored key; a withdrawn question gets a placeholder the
      // caller clears in the same step (the official key withdrew it, so it has no answer to keep).
      if (force === "PENDING_KEY" && q.finalAnswer.length) throw new Error("this question has an answer — PENDING_KEY is only for questions with no answer at all");
      if (force === "PUBLISH" && !q.finalAnswer.length) throw new Error("no answer key is stored for this question — the Question Bank needs one correct option to publish it; set the answer (official key or your confirmation) first");
      // Bulk Import needs one marked option to accept the row: WITHDRAWN / PENDING_KEY use a placeholder that is never an
      // answer (WITHDRAWN is never served; PENDING_KEY is cleared to "no correct option" in reconcileRows).
      // No answer reaches here only through WITHDRAWN / PENDING_KEY or the re-link of an interrupted forced run (the
      // normal path is blocked by importBlocker "no answer"), so the placeholder is used whatever `force` was passed.
      const correct = q.finalAnswer.length ? q.finalAnswer : [WITHDRAWN_PLACEHOLDER_KEY];
      const { rich, type } = c;
      const flags = reviewFlags(q, settings);
      const item = {
        code,
        // The Question Bank holds one number per paper: a section whose numbering restarts (S2, S3 …) keeps its
        // original number in the importer's source reference instead of colliding with section 1 — but a number used only
        // once in the whole paper (a section the reader invented, CMS 2011 P-I Q98–120) is the question's real number.
        ...(e.number !== null && (e.book || !e.section || numberUse.get(e.number) === 1) ? { questionNumber: e.number } : {}), // book: numbered per session batch
        ...(job.year ? { year: job.year } : {}),
        // Book: the printed session ("INI-CET Nov 2024") keeps May and Nov of one year apart in the Question Bank.
        ...(paperCode || e.book?.session ? { paperCode: paperCode ?? e.book!.session! } : {}),
        subject: names.subjects.get(q.subjectId!)!,
        ...(q.topicId && names.topics.get(q.topicId) ? { topic: names.topics.get(q.topicId) } : {}),
        ...(q.topicId && q.subTopicId && names.subTopics.get(q.subTopicId) ? { subtopic: names.subTopics.get(q.subTopicId) } : {}),
        type,
        contentFormat: rich ? "RICH_V1" : "PLAIN",
        question: stemImages.length ? { text: c.text, images: stemImages } : c.text,
        options,
        correct,
        difficulty: e.hints?.difficulty && ["EASY", "MEDIUM", "HARD"].includes(e.hints.difficulty.toUpperCase()) ? e.hints.difficulty.toUpperCase() : "MEDIUM",
        ...(job.previousYearPaperId ? { source: "PYQ" } : {}),
        ...(c.explanation ? { explanation: c.explanation } : {}),
        ...(force ? { review: { required: true, reason: `${force === "PUBLISH" ? "FORCE TO PUBLISH" : force === "PENDING_KEY" ? "ANSWER KEY PENDING (no answer recorded)" : "WITHDRAWN"} by Master Admin — content as stored, to be corrected later${flags.length ? `: ${flags.join(", ")}` : ""}`.slice(0, 480) } } : flags.length ? { review: { required: true, reason: `AI importer: ${flags.join(", ")}`.slice(0, 480) } } : {}),
        ...(c.matchLists ? { matchLists: c.matchLists } : {}),
      };
      const problems = questionProblems(item, "RICH");
      if (problems.length) {
        refused.push({ id: q.id, reason: `Bulk Import would refuse it: ${problems.slice(0, 3).map((m) => m.replace(/^Question 1 › /, "")).join(" · ")}`.slice(0, 600) });
        continue;
      }
      questions.push(item);
      for (const [n, b] of qfiles) files.set(n, b);
      codes.set(code, q.id);
      expectedImages.set(code, { question: stemImages.length, options: optionCounts });
      // The Bulk Import package carries the English version; the Hindi version is written onto the same Question after it
      // is created (importBatch), escaped exactly like the English text when the question becomes RICH_V1.
      if (e.hi?.stem.trim()) {
        hindi.set(code, { stem: c.fix(e.hi.stem), options: Object.fromEntries(e.hi.options.slice(0, 4).map((o) => [o.label, c.imageOnly.has(o.label) && structureOnlyText(o.text) ? "" : c.fix(o.text)])) });
      }
    } catch (err) {
      refused.push({ id: q.id, reason: `Could not be packaged: ${err instanceof Error ? err.message : "unexpected error"}`.slice(0, 600) });
    }
  }
  const manifest = Buffer.from(JSON.stringify({ schema: JSON_IMPORT_SCHEMA, questions }, null, 1), "utf8");
  const entries: ZipWriteEntry[] = [{ name: JSON_PACKAGE_MANIFEST, data: manifest }, ...[...files].map(([name, data]) => ({ name, data, store: true }))];
  return { zip: buildZip(entries), codes, expectedImages, hindi, refused };
}

/** Plain text gaining images must become RICH_V1; a literal "$" must then stay literal. */
export function escapeForRich(s: string): string {
  return s.replace(/(?<!\\)\$/g, "\\$");
}

async function uploadBundle(zip: Buffer, actorId: string, filename: string): Promise<string> {
  const bundle = await createBundle({ actorId, filename, declaredBytes: zip.length });
  for (let i = 0, idx = 0; i < zip.length; i += BUNDLE_CHUNK, idx++) await putChunk({ bundleId: bundle.id, actorId, index: idx, bytes: zip.subarray(i, i + BUNDLE_CHUNK) });
  const done = await completeBundle({ bundleId: bundle.id, actorId });
  if (done.status === "FAILED") throw new Error(`The generated package was refused by the Bulk Import ZIP check: ${done.errorMessage}`);
  return bundle.id;
}

type Row = AiImportQuestion & { figures: AiImportFigure[] };

/** One line of the itemized import result (job page "Last import"). */
export type ImportItem = {
  id: string;
  label: string;
  outcome: "imported" | "skipped" | "failed" | "awaiting";
  reason: string;
};

const itemLabel = (q: Pick<AiImportQuestion, "sourceNumber" | "orderIndex">) => (q.sourceNumber != null ? `Q${q.sourceNumber}` : `#${q.orderIndex + 1}`);
const ITEMS_MAX = 500;

/** The package of `rows` (names resolved), plus the job with its paper's year. */
async function packageFor(job: AiImportJob, rows: Row[], settings: ImporterSettings, force?: ForceKind): Promise<{ job: AiImportJob; pkg: BuiltPackage }> {
  const subjectIds = [...new Set(rows.map((r) => r.subjectId!))];
  const topicIds = [...new Set(rows.map((r) => r.topicId).filter((x): x is string => !!x))];
  const subTopicIds = [...new Set(rows.map((r) => r.subTopicId).filter((x): x is string => !!x))];
  const [subjects, topics, subTopics, paper] = await Promise.all([
    prisma.subject.findMany({ where: { id: { in: subjectIds } }, select: { id: true, name: true } }),
    prisma.topic.findMany({ where: { id: { in: topicIds } }, select: { id: true, name: true } }),
    prisma.subTopic.findMany({ where: { id: { in: subTopicIds } }, select: { id: true, name: true } }),
    job.previousYearPaperId ? prisma.previousYearPaper.findUnique({ where: { id: job.previousYearPaperId }, select: { paperCode: true, year: true } }) : null,
  ]);
  if (job.previousYearPaperId && !paper) throw new Error("The import's Previous Year Paper no longer exists. Select an existing paper for this import (Change paper), then add the questions again.");
  // A linked paper is the only source of the year (jobs created before this rule may lack it).
  if (paper) job = { ...job, year: paper.year };
  const names = { subjects: new Map(subjects.map((s) => [s.id, s.name])), topics: new Map(topics.map((t) => [t.id, t.name])), subTopics: new Map(subTopics.map((t) => [t.id, t.name])) };
  return { job, pkg: await buildPackage(job, rows, names, settings, paper?.paperCode ?? null, force) };
}

type BulkRow = { id: string; status: BulkImportRowStatus; questionId: string | null; errors: Prisma.JsonValue; errorMessage: string | null; rawData: Prisma.JsonValue };

/** Stored with no correct option (ANSWER KEY PENDING): no answer and not withdrawn by the official key. */
export const answerKeyPending = (q: Pick<AiImportQuestion, "finalAnswer" | "answerStatus">) => !q.finalAnswer.length && q.answerStatus !== AiImportAnswerStatus.WITHDRAWN;

/** Writes the Bulk Import outcome of each row back to its importer question. */
async function reconcileRows(rows: Row[], pkg: BuiltPackage, bulkRows: BulkRow[]): Promise<ImportItem[]> {
  const items: ImportItem[] = [];
  const storage = mediaStorage();
  for (const br of bulkRows) {
    const code = (br.rawData as { questionCode?: string }).questionCode ?? "";
    const qid = pkg.codes.get(code);
    if (!qid) continue;
    const q = rows.find((r) => r.id === qid)!;
    if (br.status === BulkImportRowStatus.SUCCESS && br.questionId) {
      // Round trip: the saved question must hold every expected image, each file present.
      const assets = await prisma.questionAsset.findMany({ where: { questionId: br.questionId }, select: { role: true, optionLabel: true, storageKey: true } });
      const exp = pkg.expectedImages.get(code)!;
      const stemOk = assets.filter((a) => a.role === "QUESTION").length === exp.question;
      const optOk = Object.entries(exp.options).every(([l, n]) => assets.filter((a) => a.role === "OPTION" && a.optionLabel === l).length === n);
      const filesOk = (await Promise.all(assets.map((a) => storage.exists(a.storageKey)))).every(Boolean);
      const roundTripOk = stemOk && optOk && filesOk;
      const hi = pkg.hindi.get(code);
      // ANSWER KEY PENDING is decided from the stored row, not from how this run was started: a re-link after a crash
      // (reconcileInterrupted, no force) must clear the placeholder too (review B1). WITHDRAWN is cleared by force-publish.ts.
      const pending = answerKeyPending(q);
      const pendingReason = "ANSWER_UNVERIFIED — ANSWER KEY PENDING: no answer recorded (no official key entry and no usable answer); set it from the official key.";
      await prisma.$transaction([
        prisma.question.update({
          where: { id: br.questionId },
          data: {
            answerVerification: pending ? "UNVERIFIED" : answerVerification(q),
            ...(pending ? { status: "DRAFT", reviewRequired: true, reviewReason: pendingReason } : {}),
            ...(hi ? { textHi: hi.stem } : {}),
            // Kept out of automatically generated practice when the administrator marked it so in the import (2026-11-11).
            ...(q.excludeFromPractice ? { excludeFromPractice: true, excludeFromPracticeReason: q.excludeFromPracticeReason } : {}),
            // The pending-key note is kept in front when an image also failed (review S1).
            ...(roundTripOk ? {} : { reviewRequired: true, reviewReason: `${pending ? `${pendingReason} ` : ""}AI importer: an image did not survive the import — check the question's images`, editorialStage: EditorialStage.NEEDS_REVIEW }),
          },
        }),
        // PENDING_KEY: the Bulk Import placeholder is not an answer — no option is marked correct.
        ...(pending ? [prisma.questionOption.updateMany({ where: { questionId: br.questionId! }, data: { isCorrect: false } })] : []),
        // One option row per label serves both languages: same id, same isCorrect, so a student's answer never depends on the language.
        ...(hi ? Object.entries(hi.options).map(([label, text]) => prisma.questionOption.updateMany({ where: { questionId: br.questionId!, label }, data: { textHi: text } })) : []),
        prisma.aiImportQuestion.update({
          where: { id: q.id },
          data: {
            status: AiImportQuestionStatus.IMPORTED,
            questionId: br.questionId,
            bulkImportRowId: br.id,
            importedAt: new Date(),
            ...(roundTripOk ? {} : { issueCodes: [...new Set([...q.issueCodes, "IMAGE_MISSING"])] }),
          },
        }),
      ]);
      // Source evidence (original question / answer-key crops + provenance) kept with the Question; never blocks the import.
      await captureQuestionSource(q.id).catch((err) => console.error("[ai-import] source evidence not captured", q.id, (err as Error).message));
      // A table the reader flattened to "a | b" text is shown as the original crop under the stem (or flagged).
      await attachTableCrop(br.questionId, null).catch((err) => console.error("[ai-import] table crop not attached", q.id, (err as Error).message));
      items.push({ id: q.id, label: itemLabel(q), outcome: "imported", reason: roundTripOk ? "stored as draft" : "stored as draft — an image did not survive, marked for review" });
    } else if (br.status === BulkImportRowStatus.SKIPPED) {
      await prisma.aiImportQuestion.update({ where: { id: q.id }, data: { status: AiImportQuestionStatus.DUPLICATE, bulkImportRowId: br.id, duplicateOfQuestionId: br.questionId, duplicateKind: q.duplicateKind ?? "EXACT", issueCodes: [...new Set([...q.issueCodes, "DUPLICATE_EXISTING"])] } });
      items.push({ id: q.id, label: itemLabel(q), outcome: "skipped", reason: "already in the Question Bank (duplicate, not imported again)" });
    } else {
      const errs = (Array.isArray(br.errors) ? (br.errors as string[]) : []).concat(br.errorMessage ? [br.errorMessage] : []);
      const reason = errs.slice(0, 3).join(" · ").slice(0, 600) || "The Bulk Import did not accept this row.";
      await prisma.aiImportQuestion.update({ where: { id: q.id }, data: { status: AiImportQuestionStatus.IMPORT_FAILED, bulkImportRowId: br.id, issues: { ...((q.issues as object) ?? {}), IMPORT: reason } as Prisma.InputJsonValue } });
      items.push({ id: q.id, label: itemLabel(q), outcome: "failed", reason });
    }
  }
  return items;
}

/** Runs one import batch through the existing pipeline and reconciles every row back. */
async function importBatch(job: AiImportJob, rows: Row[], plan: ImportPlan, batchNo: number, settings: ImporterSettings, force?: ForceKind): Promise<ImportItem[]> {
  const built = await packageFor(job, rows, settings, force);
  job = built.job;
  const pkg = built.pkg;
  // A question the package left out is recorded like a row the Bulk Import refused; its content and approval are not touched.
  const items: ImportItem[] = [];
  for (const r of pkg.refused) {
    const q = rows.find((x) => x.id === r.id)!;
    await prisma.aiImportQuestion.update({ where: { id: q.id }, data: { status: AiImportQuestionStatus.IMPORT_FAILED, issues: { ...((q.issues as object) ?? {}), IMPORT: r.reason } as Prisma.InputJsonValue } });
    items.push({ id: q.id, label: itemLabel(q), outcome: "failed", reason: r.reason });
  }
  const included = rows.filter((r) => [...pkg.codes.values()].includes(r.id));
  if (!included.length) {
    await logEvent(job.id, "IMPORT_DONE", `Batch ${batchNo}: 0 imported — ${pkg.refused.length} question(s) could not be packaged (reasons on the job page)`, { refused: pkg.refused.length }, plan.requestedById);
    return items;
  }
  // The package bytes are part of the key: a question edited after an interrupted or refused attempt gets a new run, so the
  // Question Bank never receives the text from before the edit (Agent 7 D1/D2, 2026-11-12). Same content → same run (retry-safe).
  const zipHash = crypto.createHash("sha256").update(pkg.zip).digest("hex");
  const idKey = `aiimp-${crypto.createHash("sha256").update(`${job.id}|${batchNo}|${included.map((r) => r.id).sort().join(",")}|${zipHash}${force ? `|force:${force}` : ""}`).digest("hex").slice(0, 40)}`;

  // Retry-safe: the idempotency key returns the run created by an interrupted earlier attempt.
  let runId: string;
  const previous = await prisma.bulkImportRun.findUnique({ where: { idempotencyKey: idKey }, select: { id: true } });
  if (previous) runId = previous.id;
  else {
    const bundleId = await uploadBundle(pkg.zip, plan.requestedById, `ai-import-${job.id.slice(-8)}-${batchNo}.zip`);
    try {
      const staged = await stageImportRun({
        actorId: plan.requestedById,
        file: null,
        label: `AI Importer — ${job.title}${force ? ` (${force === "PUBLISH" ? "Force to Publish" : force === "PENDING_KEY" ? "Answer key pending" : "Withdrawn"} Q${rows[0]?.sourceLabel ?? ""})` : batchNo > 1 ? ` (part ${batchNo})` : ""}`.slice(0, 190),
        examId: job.examId,
        examYear: job.year,
        previousYearPaperId: job.previousYearPaperId,
        mockTestId: null,
        importSource: "QUESTION_BANK",
        // Forced: the administrator chose to store this question for its paper even if the same text exists elsewhere
        // (a PYQ repeated across years, FSO 2022 Q92 = 2019 Q43): a new row, never a replacement of the other one.
        duplicateStrategy: force ? BulkImportDuplicateStrategy.ADD_AS_NEW : BulkImportDuplicateStrategy.SKIP,
        importMode: BulkImportMode.RICH,
        bundleId,
        jsonPackage: true,
        idempotencyKey: idKey,
      });
      runId = staged.runId;
    } catch (e) {
      if (e instanceof StageImportError) throw new Error(`Bulk Import refused the package: ${e.body.error}`);
      throw e;
    }
  }
  await prisma.aiImportQuestion.updateMany({ where: { id: { in: included.map((r) => r.id) } }, data: { bulkImportRunId: runId } });
  await logEvent(job.id, "IMPORT_STAGED", `Batch ${batchNo}: ${included.length} question(s) staged as Bulk Import run ${runId}`, { runId, rows: included.length }, plan.requestedById);

  const run = await prisma.bulkImportRun.findUniqueOrThrow({ where: { id: runId } });
  if (run.bundleId) {
    const wanted = await referencedFilenames(runId);
    for (let i = 0; i < 500; i++) {
      const r = await processBundleSlice({ bundleId: run.bundleId, actorId: plan.requestedById, wanted, sliceMs: 15_000 });
      if (r.done) break;
    }
  }
  if (run.status === "UPLOADED" || run.status === "READY" || run.status === "VALIDATING") await validateImportRun(runId);
  // Same scoping as the Bulk Import's own "Import Valid Only": the non-ERROR rows by id, with their
  // warnings acknowledged (the importer already reported them). ERROR rows are left untouched and
  // reported back as "not accepted by the Bulk Import".
  const importable = await prisma.bulkImportRow.findMany({ where: { runId, status: BulkImportRowStatus.PENDING, severity: { not: ImportRowSeverity.ERROR }, removedFromImport: false }, select: { id: true } });
  if (importable.length) await executeBulkImport({ runId, adminUserId: plan.requestedById, rowIds: importable.map((r) => r.id), acknowledgeWarnings: true });

  // Reconcile every row back to its importer question.
  const bulkRows = await prisma.bulkImportRow.findMany({ where: { runId }, select: { id: true, status: true, questionId: true, errors: true, errorMessage: true, rawData: true } });
  items.push(...(await reconcileRows(included, pkg, bulkRows)));
  const n = (o: ImportItem["outcome"]) => items.filter((i) => i.outcome === o).length;
  await logEvent(job.id, "IMPORT_DONE", `Batch ${batchNo}: ${n("imported")} imported as draft, ${n("skipped")} skipped as duplicates, ${n("failed")} not accepted (reasons on the job page)`, { runId, imported: n("imported"), skipped: n("skipped"), failed: n("failed") }, plan.requestedById);
  return items;
}

const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const GENERIC_CODE = /^\s*select the correct answer using the codes? given below\s*[:.]?\s*$/i;
/**
 * The student-visible question text: instructions + passage + stem, without the reader's copies (2026-11-26 CMS audit:
 * the AI reader often repeats the stem as the passage / instructions, and attaches the paper's generic "Select the
 * correct answer using the code given below:" to every question → the question was shown twice, after a misplaced
 * instruction). A prefix equal to (or contained in) the stem is dropped; the generic code instruction is kept only for
 * a numbered-statement question that does not already say it, and then AFTER the statements, where the paper prints it.
 */
export function studentStemText(instructions: string | null | undefined, passage: string | null | undefined, stemText: string): string {
  const st = norm(stemText);
  const statements = (stemText.match(/(?:^|\n)\s*\(?(?:[1-9]|[ivx]+|[IVX]+)[.)]\s/g) ?? []).length >= 2;
  let tail = "";
  const parts = [instructions, passage].filter((x): x is string => !!x && !!x.trim()).filter((x) => {
    const n = norm(x);
    if (!/[\p{L}\p{N}]/u.test(x)) return false; // punctuation only (":" read as an instruction) — never Hindi / symbols with letters
    if (n && (n === st || (n.split(" ").length >= 3 && ` ${st} `.includes(` ${n} `)))) return false; // whole words
    if (GENERIC_CODE.test(x)) {
      if (statements && !/select the correct answer using the codes? given below/i.test(stemText)) tail = x.trim(); // already in the stem → never twice
      return false;
    }
    return true;
  });
  const body = parts.length ? `${parts.join("\n\n")}\n\n${stemText}` : stemText;
  return tail ? `${body}\n\n${tail}` : body;
}

/** Stored-content integrity gate before publishing (2026-11-26): a stem shown twice, or a table left as "a | b" text
 * without its original crop, is never published (kept as a draft for review). */
async function contentBlocker(questionId: string): Promise<string | null> {
  const x = await prisma.question.findUnique({ where: { id: questionId }, select: { text: true, reviewReason: true, assets: { select: { role: true } } } });
  if (!x) return null;
  if (x.reviewReason?.startsWith("IMAGE_REVIEW_REQUIRED")) return "table / image crop awaiting review";
  if (duplicatedStem(x.text)) return "question text repeated";
  if (pipeTableLines(x.text).length >= 2 && !x.assets.some((a) => a.role === "QUESTION")) return "table shown as text without the original crop";
  return null;
}

/** One question imported past the normal gates (force-publish.ts does the authorization, audit and status change). */
export async function importForced(job: AiImportJob, row: Row, settings: ImporterSettings, actorId: string, force: ForceKind): Promise<ImportItem> {
  // An earlier run that stored this question but died before linking it is linked first: never a second copy (ADD_AS_NEW).
  if (row.bulkImportRunId && (await reconcileInterrupted(job, [row], settings, force))) return { id: row.id, label: itemLabel(row), outcome: "imported", reason: "linked to the question an interrupted earlier run had stored" };
  const items = await importBatch(job, [row], { mode: "DRAFT", questionIds: [row.id], requestedById: actorId, requestedAt: new Date().toISOString() }, 0, settings, force);
  return items.find((i) => i.id === row.id) ?? { id: row.id, label: itemLabel(row), outcome: "failed", reason: "The Bulk Import returned no row for this question." };
}

/**
 * A worker that died after the Bulk Import wrote a question but before it was linked back leaves the importer row
 * unlinked. Linking it first means a retry never re-stages it (which would mark it a duplicate of itself).
 */
async function reconcileInterrupted(job: AiImportJob, rows: Row[], settings: ImporterSettings, force?: ForceKind): Promise<number> {
  const pending = rows.filter((q) => q.bulkImportRunId && !q.questionId);
  let linked = 0;
  for (const runId of new Set(pending.map((q) => q.bulkImportRunId!))) {
    const mine = pending.filter((q) => q.bulkImportRunId === runId);
    const done = await prisma.bulkImportRow.findMany({ where: { runId, status: BulkImportRowStatus.SUCCESS, questionId: { not: null }, OR: mine.map((q) => ({ rawData: { path: ["questionCode"], equals: `AIQ-${q.id}` } })) }, select: { id: true, status: true, questionId: true, errors: true, errorMessage: true, rawData: true } });
    if (!done.length) continue;
    const { pkg } = await packageFor(job, mine, settings, force);
    linked += (await reconcileRows(mine, pkg, done)).length;
  }
  return linked;
}

/** Worker step for an IMPORTING job: import, then (optionally) publish eligible questions. */
export async function runImport(job: AiImportJob, plan: ImportPlan, settings: ImporterSettings): Promise<{ imported: number; published: number; skipped: number; failed: number; notImported: number; notPublished: number; items: ImportItem[] }> {
  const scope = plan.questionIds ? { id: { in: plan.questionIds } } : {};
  const load = () => prisma.aiImportQuestion.findMany({ where: { jobId: job.id, ...scope }, include: { figures: true }, orderBy: [{ fileId: "asc" }, { orderIndex: "asc" }] });
  let all = await load();
  if (await reconcileInterrupted(job, all, settings)) all = await load();
  const candidates = all.filter((q) => !importBlocker(q, settings));
  // Every question not imported is listed with its reason, in source order: approved ones wait for a correction;
  // the rest (not approved, rejected, withdrawn) are skipped. Questions already in the Question Bank are not listed.
  const items: ImportItem[] = [];
  for (const q of all) {
    if (q.questionId) continue;
    const why = importBlocker(q, settings);
    if (why) items.push({ id: q.id, label: itemLabel(q), outcome: q.approvedById && q.status !== AiImportQuestionStatus.REJECTED && q.answerStatus !== AiImportAnswerStatus.WITHDRAWN ? "awaiting" : "skipped", reason: why });
  }
  const notImported = items.length;
  const done: ImportItem[] = [];
  // A book job is imported per exam session: each batch carries the exam and year printed above its questions.
  const groups = new Map<string, Row[]>();
  for (const q of candidates) {
    const b = bookOf(q);
    // Per printed session: INI-CET May 2024 and Nov 2024 share exam and year but each numbers its questions from 1.
    const key = b ? `${b.examId}|${b.year ?? ""}|${b.session ?? ""}` : "";
    groups.set(key, [...(groups.get(key) ?? []), q]);
  }
  let batch = 1;
  for (const [key, rows] of groups) {
    const [examId, year] = key.split("|");
    const runJob = key ? { ...job, examId, year: year ? Number(year) : null } : job;
    for (let i = 0; i < rows.length; i += MAX_ROWS_PER_RUN, batch++) done.push(...(await importBatch(runJob, rows.slice(i, i + MAX_ROWS_PER_RUN), plan, batch, settings)));
  }
  items.push(...done);
  const count = (o: ImportItem["outcome"]) => done.filter((i) => i.outcome === o).length;
  const imported = count("imported");
  const skipped = count("skipped");
  const failed = count("failed");
  let published = 0;
  let notPublished = 0;
  if (plan.mode !== "DRAFT") {
    const pool = await prisma.aiImportQuestion.findMany({ where: { jobId: job.id, status: AiImportQuestionStatus.IMPORTED, questionId: { not: null }, ...scope }, include: { figures: true } });
    const eligible: typeof pool = [];
    for (const q of pool) {
      const why = publishBlocker(q, settings) ?? (await contentBlocker(q.questionId!));
      if (why) {
        notPublished++;
        continue;
      }
      const row = q.bulkImportRowId ? await prisma.bulkImportRow.findUnique({ where: { id: q.bulkImportRowId }, select: { warnings: true } }) : null;
      const warnings = Array.isArray(row?.warnings) ? (row!.warnings as string[]) : [];
      if (warnings.some((w) => !BENIGN_ROW_WARNINGS.some((re) => re.test(w)))) {
        notPublished++;
        await prisma.aiImportQuestion.update({ where: { id: q.id }, data: { issues: { ...((q.issues as object) ?? {}), PUBLISH: `Kept as draft — Bulk Import warning: ${warnings.find((w) => !BENIGN_ROW_WARNINGS.some((re) => re.test(w)))}`.slice(0, 600) } as Prisma.InputJsonValue } });
        continue;
      }
      eligible.push(q);
    }
    if (eligible.length) {
      const qids = eligible.map((q) => q.questionId!);
      // Automated review under the configured policy: only questions that passed every
      // importer check and carry no Bulk Import warning except "explanation missing".
      await prisma.question.updateMany({ where: { id: { in: qids }, status: QuestionStatus.DRAFT }, data: { reviewRequired: false, reviewReason: null, editorialStage: EditorialStage.DRAFT } });
      await prisma.auditLog.create({ data: { actorId: plan.requestedById, action: "AI_IMPORT_AUTOCHECK_CLEARED", entityType: "AiImportJob", entityId: job.id, metadata: { questionIds: qids, policy: { allowUnverifiedAnswers: settings.publish.allowUnverifiedAnswers, requireTopic: settings.publish.requireTopic } } } });
      const result = await publishQuestions({ ids: qids, actorId: plan.requestedById, source: "AI_IMPORTER" });
      const actuallyPublished = await prisma.question.findMany({ where: { id: { in: qids }, status: QuestionStatus.PUBLISHED }, select: { id: true } });
      const pubIds = new Set(actuallyPublished.map((x) => x.id));
      for (const q of eligible) {
        if (pubIds.has(q.questionId!)) {
          await prisma.aiImportQuestion.update({ where: { id: q.id }, data: { status: AiImportQuestionStatus.PUBLISHED, publishedAt: new Date() } });
          published++;
        } else {
          notPublished++;
          const b = result.blocked.find((x) => x.id === q.questionId);
          await prisma.aiImportQuestion.update({ where: { id: q.id }, data: { issues: { ...((q.issues as object) ?? {}), PUBLISH: `Not published: ${b?.reasons.map((r) => r.detail).join(" ") ?? "publishing policy"}`.slice(0, 600) } as Prisma.InputJsonValue } });
        }
      }
    }
    await logEvent(job.id, "PUBLISHED", `${published} question(s) published; ${notPublished} kept as draft (exceptions listed in Review Exceptions)`, { published, notPublished }, plan.requestedById);
  }
  const order = new Map(all.map((q, i) => [q.id, i]));
  items.sort((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0));
  return { imported, published, skipped, failed, notImported, notPublished, items: items.slice(0, ITEMS_MAX) };
}
