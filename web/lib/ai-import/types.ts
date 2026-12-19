/** Shared shapes of extracted content (client-safe, no server imports). */

export interface NBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ExtractedType = "SINGLE_CORRECT" | "MULTIPLE_CORRECT" | "MATCH_THE_FOLLOWING" | "ASSERTION_REASON" | "NUMERICAL" | "SUBJECTIVE" | "FIVE_OPTIONS" | "OTHER";

export interface ExtractedOption {
  /** Canonical label A–D (E for a fifth option, which makes the question not importable). */
  label: string;
  /** The label as printed ("(1)", "a)", "C."). */
  printed: string;
  text: string;
}

export interface ExtractedFigure {
  owner: "STEM" | "OPTION" | "SHARED" | "UNASSIGNED";
  optionLabel?: string | null;
  /** Page box (0..1) for crops; null when the bytes come from the document itself. */
  box?: NBox | null;
  /** Index into the page's embedded images (PDF) — exact original bytes are used. */
  embeddedIndex?: number | null;
  /** DOCX media part name (exact bytes). */
  mediaPart?: string | null;
  description?: string | null;
  confidence: number;
  /** Questions sharing this figure carry the same group key. */
  sharedGroup?: string | null;
  /** Caption / reference printed with the figure ("Fig. 3"), as printed. */
  caption?: string | null;
  /** Why the figure is (or is not) trusted to belong to this question — deterministic, shown to the admin. */
  mappingReason?: string | null;
}

export interface HindiVersion {
  stem: string;
  options: { label: string; printed: string; text: string }[];
  /** 0..1 — the reader's certainty that the Hindi text is complete and exact. */
  confidence: number;
  unreadable: string[];
  /** The reader's statement that Hindi option k is the same option as English option k (null = not said). */
  sameOptionOrder: boolean | null;
  /** The reader saw a figure in only one language version. */
  figuresDiffer: boolean | null;
  /** Similarity (0..1) of the independent second read's Hindi text; null when there was no second read. */
  secondReadAgreement?: number | null;
  /** Set when an administrator saved / confirmed the Hindi version (it is then the reviewed text). */
  confirmedById?: string | null;
}

export interface MatchEntry {
  key: string;
  text: string;
}

export interface ExtractedQuestion {
  section: string;
  number: number | null;
  label: string;
  pages: number[];
  type: ExtractedType;
  instructions?: string | null;
  passage?: string | null;
  stem: string;
  options: ExtractedOption[];
  listI?: MatchEntry[] | null;
  listII?: MatchEntry[] | null;
  /**
   * Hindi version of the same question (bilingual papers: Hindi and English columns, one number). Transcribed from the
   * paper, never translated. Options are in the English option order (same canonical labels). See lib/ai-import/bilingual.ts.
   */
  hi?: HindiVersion | null;
  /** Answer printed in the question paper itself ("Ans: B"), canonical labels. */
  printedAnswer: string[];
  /** The printed answer exactly as it appeared ("Correct answer is (b)"), when it was found in the question's own text. */
  printedAnswerRaw?: string | null;
  contentFormat: "PLAIN" | "RICH_V1";
  /** 0..1 — how sure the extractor is that stem + options are complete and exact. */
  confidence: number;
  unreadable: string[];
  figures: ExtractedFigure[];
  /** LOCAL_PDF | DOCX | SHEET | AI_VISION | AI_VISION_TEXT | ADMIN */
  method: string;
  model?: string | null;
  /** Taxonomy names given by the source itself (spreadsheet columns, section headings). */
  hints?: { subject?: string | null; topic?: string | null; difficulty?: string | null; explanation?: string | null };
  continuesOnNextPage?: boolean;
  continuedFromPreviousPage?: boolean;
  /** Page box (0..1) of the whole question (number, stem, options, figures) as the reader located it. */
  region?: NBox | null;
  /**
   * Local OCR evidence (method LOCAL_OCR): the question's ORIGINAL OCR text exactly as read, before any cleaning or
   * correction, with line confidences. Corrected text lives in stem/options (or the admin's edit); this never changes.
   */
  /** The question's exact source text (Markdown block) — shown beside the extracted fields; never imported. */
  sourceText?: string | null;
  ocr?: { engine: string; text: string; minConfidence: number; meanConfidence: number; lowLines: { text: string; confidence: number; firstText?: string }[] } | null;
  /** AI-read text compared with the page's own reading of the question (lib/ai-import/fidelity.ts sourceTextDiff). */
  sourceCheck?: { source: "OCR" | "TEXT_LAYER" | "OCR_PAGE"; added: string[]; dropped: string[]; numbers: string[]; negations: string[] } | null;
  /** Options found repeated inside the question text that could not be removed exactly (post.ts STEM_HAS_OPTIONS). */
  stemHasOptions?: boolean;
  /** Printed number kept when the number itself had to be cleared (the same number already exists on another page). */
  printedNumber?: number | null;
  /** Book jobs (Bulk PDF Sorter): exam session read from the printed heading, master-file pages, answer link, fragment flag. */
  book?: { session: string | null; exam: string | null; examId: string | null; year: number | null; headingPage: number | null; masterPages: number[]; located: boolean; answerFrom: string | null; answerConflict: boolean; fragment: string | null; mixed?: string | null; explanationLinked: boolean | null; restoredNumber: number | null; original?: Record<string, unknown>; originalOrder?: number; internalId?: string; split?: { number: number | null; removedText: string }; startMissing?: boolean };
  notes?: string[];
  /**
   * Formatting applied to the question text (lib/ai-import/local-parse.ts formatStem): the text exactly as read before it,
   * and the rules that changed it (FIELD_LABEL removed a leading "Question:" label, STATEMENT_BREAKS added line breaks).
   * The wording itself is never changed by a formatting rule.
   */
  formatting?: { original: string; rules: string[]; by: "EXTRACTION" | "VERIFY1"; at: string } | null;
  /** Machine-readable result of every check the Ready status depends on, rewritten by each post-processing run. */
  checks?: QuestionChecks | null;
  /** Independent verification (Agent B): a different model read the same source page without seeing this result. */
  verification?: QuestionVerification | null;
  /** Full-paper verification (Review Exceptions → Verify 1 / Verify 2). Kept on the extraction; stale once the content changes. */
  paperVerify?: PaperVerification | null;
  /**
   * "Confirm text-only, no image needed" — an administrator's decision, kept on the extraction. It answers the
   * figure-pointer flags only while the question's content is the one decided on (`content` = its content fingerprint).
   */
  imageDecision?: { textOnly: true; byId: string; at: string; content: string } | null;
  /** How the subject / topic / subtopic was chosen (or why not), written by every check run. Kept on the extraction. */
  classification?: ClassificationRecord | null;
}

/**
 * The subject / topic decision of one imported question. `kind` keeps the causes apart:
 * ok (assigned with enough confidence) · uncertain (genuinely unclear — not forced) · missing_taxonomy (the exam lacks
 * the subject / topic configuration) · engine_failure (the AI classifier failed or gave no answer — never a judgement)
 * · text_incomplete (the question text is not complete enough to classify — an extraction problem) · admin (chosen
 * by an administrator).
 */
export interface ClassificationRecord {
  at: string;
  kind: "ok" | "uncertain" | "missing_taxonomy" | "engine_failure" | "text_incomplete" | "admin";
  subjectId: string | null;
  topicId: string | null;
  subTopicId: string | null;
  confidence: number | null;
  /** selected subject · source column · local classifier · confirmed example · AI (model) · admin. */
  source: string | null;
  reason: string;
  /** The free local classifier's own result (shown next to the stored choice). */
  local: { status: string; subjectId: string | null; topicId: string | null; subTopicId: string | null; subjectConfidence: number; topicConfidence: number; method: string; reason: string; candidates: { subjectId: string; topicId: string | null; score: number }[]; evidenceQuestions: number } | null;
  /** The AI classifier's part: USED / REJECTED (its answer failed the guards) / FAILED / NO_RESULT. */
  ai: { model: string | null; status: "USED" | "REJECTED" | "FAILED" | "NO_RESULT"; detail: string; /** The classifier's own choice (exam ids; never applied over an existing one). */ subjectId?: string | null; topicId?: string | null; subTopicId?: string | null; confidence?: number | null } | null;
  /**
   * Other valid classifications of this exam's syllabus that the evidence supports (the local classifier's runners-up,
   * a Verify 2 / AI choice that differs), each with where it came from and why — shown for review, never applied.
   */
  alternatives?: { subjectId: string; topicId: string | null; source: string; reason: string }[];
}

/**
 * Machine-readable status of one check (2026-11-05 owner decision 7). A model failure is never a disagreement:
 * MODEL_ERROR (provider error, invalid / unusable output), TIMEOUT and OUTPUT_TRUNCATED say the check produced no answer;
 * DISAGREEMENT says it produced a different answer; NEEDS_REVIEW says a person must decide; NOT_RUN says it did not run.
 */
/** STALE = a Verify 2 result exists but the question changed after it ran ("Re-verification needed"; never "not required"). */
export type CheckStatus = "NOT_RUN" | "PASSED" | "FAILED" | "DISAGREEMENT" | "MODEL_ERROR" | "TIMEOUT" | "OUTPUT_TRUNCATED" | "NEEDS_REVIEW" | "STALE";
export const CHECK_STATUSES: CheckStatus[] = ["NOT_RUN", "PASSED", "FAILED", "DISAGREEMENT", "MODEL_ERROR", "TIMEOUT", "OUTPUT_TRUNCATED", "NEEDS_REVIEW", "STALE"];

export interface CheckResult {
  status: CheckStatus;
  /** Whether Ready depends on this check (a required check must be PASSED). */
  required: boolean;
  /** Plain explanation for the administrator (never a stack trace, key or prompt). */
  detail: string;
  model?: string | null;
}

/**
 * The separate checks a question's Ready status depends on (owner decision 7, 2026-11-05):
 * content = V1 scope (wording, structure, options, source fidelity — deterministic); answer = official key / admin
 * confirmation (an AI opinion never passes it); taxonomy = subject / topic incl. every classifier and Verify 2 result;
 * independent = Verify 2's second reading (NOT_RUN until requested; a same-text re-read of a Word file never passes it).
 */
export interface QuestionChecks {
  at: string;
  content: CheckResult;
  answer: CheckResult;
  taxonomy: CheckResult;
  independent: CheckResult;
}

/**
 * Verify 1 / Verify 2 classification check. AGREED: the check supports the stored subject / topic · DISAGREEMENT: it
 * points elsewhere · NEEDS_REVIEW: nothing reliable is stored, or the evidence is too weak to confirm it ·
 * VERIFICATION_FAILED: the check itself failed (model error, timeout, truncated or missing answer) — never agreement
 * · NOT_VERIFIED: not checked (no taxonomy, text incomplete, not part of the run).
 */
export interface TaxonomyVerification {
  status: "AGREED" | "DISAGREEMENT" | "NEEDS_REVIEW" | "VERIFICATION_FAILED" | "NOT_VERIFIED";
  /** The stored ids that were checked. */
  stored: { subjectId: string | null; topicId: string | null; subTopicId: string | null };
  /** The check's own independent choice (never applied). */
  found: { subjectId: string | null; topicId: string | null; subTopicId: string | null } | null;
  confidence: number | null;
  /** local / the Verify 2 model. */
  method: string;
  findings: string[];
  /** VERIFICATION_FAILED only: what kind of failure (never a disagreement). */
  failure?: "MODEL_ERROR" | "TIMEOUT" | "OUTPUT_TRUNCATED" | null;
}

/** One finding of a full-paper verification, with the issue code it raises on the question. */
export interface VerifyProblem {
  code: string;
  detail: string;
}

/** A correction applied by Verify 1, with the evidence that supports it (the previous version is kept in the history). */
export interface VerifyFix {
  field: string;
  before: string;
  after: string;
  evidence: string;
}

/** Separate fingerprints of what a verification checked (lib/ai-import/verify-core.ts fingerprintParts). */
export interface FingerprintParts {
  content: string;
  answer: string;
  taxonomy: string;
  figures: string;
}

/** The fields Verify 1 / Verify 2 check one by one (field-level result, lib/ai-import/field-checks.ts). */
export type VerifyFieldName = "number" | "text" | "option A" | "option B" | "option C" | "option D" | "options" | "answer" | "type" | "subject" | "topic" | "source";
export const VERIFY_FIELDS: VerifyFieldName[] = ["number", "text", "option A", "option B", "option C", "option D", "options", "answer", "type", "subject", "topic", "source"];

/**
 * One field's result: OK, a PROBLEM (the exact problem, and a suggestion only when a source / second read / key actually
 * shows another value — never invented), or NOT_CHECKED (with why). A suggestion is never applied automatically.
 */
export interface FieldCheck {
  field: VerifyFieldName;
  status: "OK" | "PROBLEM" | "NOT_CHECKED";
  problem?: string | null;
  suggestion?: string | null;
  evidence?: string | null;
  /** Which check produced it: Verify 1, Verify 2, or a confirmed paper-memory rule. */
  by: "V1" | "V2" | "MEMORY";
}

/**
 * Which question version a Verify 1 / Verify 2 result checked (importer master 2026-11-12): the latest content version
 * row (AiImportQuestionVersion EXTRACTION / ADMIN_EDIT, "original" when none) when the result was saved, and the flags
 * open on the question at that moment (Verify 1's "not passed" can come from them).
 */
export interface VerifyRunStamp {
  versionId?: string | null;
  versionAt?: string | null;
  flagsAtRun?: string[];
}

/** An earlier Verify 1 / Verify 2 result replaced by a newer run: kept for the record, never counted (historical). */
export interface VerifyHistoryEntry {
  kind: "v1" | "v2";
  at: string;
  model: string | null;
  versionId: string | null;
  parts: FingerprintParts | null;
  /** v1: PASSED / PROBLEMS · v2: its status. */
  outcome: string;
  summary: string;
  flagsAtRun: string[];
  /** When a newer result replaced it. */
  supersededAt: string;
}

export interface PaperVerification {
  /** Earlier results (newest last, capped — lib/ai-import/checks.ts VERIFY_HISTORY_MAX), each marked historical. */
  history?: VerifyHistoryEntry[];
  /**
   * Verification passes this question has had (at most MAX_VERIFY_PASSES, lib/ai-import/verify-core.ts): 1 = Verify 1
   * (free, recorded once), then each paid targeted pass — a Verify 2 read that was sent, or a re-scan.
   */
  /** `ref` = the re-scan request (its requestedAt) this pass belongs to: one request is never counted twice. */
  passes?: { kind: "v1" | "v2" | "rescan"; at: string; model?: string | null; ref?: string }[];
  /** Verify 1 — deterministic full-paper verification (no AI). */
  v1?: VerifyRunStamp & {
    fingerprint: string;
    /** importer-reliability-2: content / answer / taxonomy / figure fingerprints (absent on older results). */
    parts?: FingerprintParts | null;
    at: string;
    passed: boolean;
    problems: VerifyProblem[];
    fixes: VerifyFix[];
    /** The reference paper's matching question (number) and the conflicts with it. */
    reference?: { refId: string; name: string; matched: string | null; conflicts: string[] } | null;
    /**
     * Every reference paper, each identifiable: whether it could be compared at all (a scanned reference that was
     * only stored is `compared: false` — never reported as compared), the matching question, how similar its wording
     * is (0–1) and the differences found.
     */
    references?: { refId: string; name: string; compared: boolean; matched: string | null; similarity: number | null; conflicts: string[]; note?: string | null }[];
    /** A reusable paper-format profile applied to this paper and what it found here (lib/ai-import/format-profile.ts). */
    profile?: { id: string; version: number; findings: string[] } | null;
    /** Subject / topic / subtopic check (free local classifier + exam-taxonomy validity). */
    classification?: TaxonomyVerification | null;
    /** Field-by-field result (absent on results of earlier releases). */
    fieldChecks?: FieldCheck[];
    /** Confirmed paper-memory rules that applied to this question (ids), for the record. */
    memoryRules?: string[];
  };
  /** Verify 2 — independent second read by a separately selected model. */
  v2?: VerifyRunStamp & {
    fingerprint: string;
    parts?: FingerprintParts | null;
    /** An older result (single fingerprint) whose content was proven unchanged and given its parts (see paper-verify.ts rebuildLegacy). */
    rebuilt?: { at: string; proof: string } | null;
    /** A disagreement settled again from the recorded second read under a deterministic rule (never a new AI read). */
    reassessed?: { at: string; rule: string; before: string } | null;
    at: string;
    model: string;
    /**
     * VERIFIED: every compared field agrees (or the source settles it) · DISAGREE / NOT_FOUND: manual decision needed ·
     * FAILED: the request was sent but gave no usable answer (timeout, refusal, empty, cut off, malformed) ·
     * UNAVAILABLE: nothing usable could be sent (model / route unavailable, paid AI off, budget stop). Neither of the
     * last two is ever counted as agreement.
     */
    status: "VERIFIED" | "DISAGREE" | "NOT_FOUND" | "FAILED" | "UNAVAILABLE";
    /** Why there is no result (FAILED / UNAVAILABLE): the failure kind and the provider's / importer's own message. */
    error?: { kind: string; message: string; model: string | null } | null;
    /** The source part that was read ("cms 2025.docx part 3 of 12", "page 4"). */
    part?: string | null;
    fields: string[];
    detail: string;
    /** How a disagreement was settled from the source (text layer / document text), if it was. */
    resolvedBySource?: string | null;
    /** What the second read gave for the fields that differ (shown to the administrator, never applied). */
    second?: { stem?: string; options?: string[]; printedAnswer?: string[]; topic?: string | null; subject?: string | null; subTopic?: string | null; statements?: number } | null;
    /** Field-by-field result of the second read (absent on results of earlier releases). */
    fieldChecks?: FieldCheck[];
    /** Whether confirmed paper memory was given to the Verify 2 model with this read. */
    memoryUsed?: boolean;
    /**
     * What the second read was read FROM: SOURCE = the original page images / an independent source; SAME_TEXT = the same
     * Word / sheet text the question was extracted from (it can confirm the transcription only — never an independent
     * verification of the wording or structure).
     */
    independence?: "SOURCE" | "SAME_TEXT";
    /** Independent subject / topic / subtopic classification by the Verify 2 model, compared with the stored one and Verify 1's. */
    classification?: TaxonomyVerification & { comparedWithV1: "AGREES" | "DIFFERS" | "NO_V1" } | null;
  };
}

export interface QuestionVerification {
  model: string;
  /** True only when the independent read found this question and every compared field matched. */
  agree: boolean;
  /** Fields that differ ("question text", "option B", "options count", "printed answer", "figures", "not found"). */
  fields: string[];
  detail: string;
  at: string;
}

export interface PageExtraction {
  questions: ExtractedQuestion[];
  /** True when the local result is trustworthy enough to skip AI. */
  reliable: boolean;
  reasons: string[];
  answerKey?: { number: number; section: string; raw: string }[];
}

export function sourceKeyOf(q: Pick<ExtractedQuestion, "section" | "number" | "label">): string {
  return `${q.section || ""}#${q.number ?? q.label}`;
}
