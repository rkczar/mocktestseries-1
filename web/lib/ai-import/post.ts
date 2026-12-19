import "server-only";
import { applyKeyToImported } from "@/lib/question-source/late-key";
import { bilingualFindings } from "@/lib/ai-import/bilingual";
import { atomCountDiff, structureOnlyText } from "@/lib/ai-import/script-text";
import { AiImportAnswerStatus, AiImportFileRole, AiImportPaperType, AiImportQuestionStatus, type AiImportQuestion, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getExamTaxonomy } from "@/lib/exam-taxonomy";
import { taxonomyNameKey } from "@/lib/exam-taxonomy";
import { lintRichSource, looksRich } from "@/lib/rich-import/manifest";
import { ISSUE_DEFS, KEY_MIN_COVERAGE, OPINION_FAIL_STOP, OPINION_TOKENS, OPINION_TOKENS_REASONING } from "@/lib/ai-import/config";
import { importerAiCall, importerAiCallChecked, parseModelJson, ImporterAiFailure, ImporterAiUnavailable, storedAiResults } from "@/lib/ai-import/ai";
import { failureCheckStatus, failureMessage } from "@/lib/ai-import/failure";
import { CHECK_STATUS_LABELS, checksAllowReady, questionChecks, reviewClearsFlag, utc } from "@/lib/ai-import/checks";
import { keyPaperChecks } from "@/lib/ai-import/key-check";
import { logEvent } from "@/lib/ai-import/jobs";
import { CLASSIFY_SYSTEM, SOLVE_SYSTEM, CLASSIFY_BATCH, classifyAnswerOf, labelFromPrinted, solveSchema, solveUserText } from "@/lib/ai-import/prompts";
import { SUBJECT_MIN_CONFIDENCE, SUBJECT_MISMATCH_CONFIDENCE, classifyUserText, decideClassification, taxonomyCodes, type ClassifyDecision } from "@/lib/ai-import/taxonomy-check";
import { LOCAL_SUBJECT_MIN, classifyPaper, type LocalClassification } from "@/lib/ai-import/taxonomy-classify";
import { classifierContext, headingResolver, jobPaperMemory } from "@/lib/ai-import/taxonomy-memory";
import { confirmedRulesFor, confirmedSubjectScope, memoryBrief, memoryFindings } from "@/lib/ai-import/paper-memory";
import type { ClassificationRecord, ExtractedQuestion } from "@/lib/ai-import/types";
import { controlCharFindings, unbalancedChemistry } from "@/lib/ai-import/formula-check";
import { STRONG_FOOTER } from "@/lib/ai-import/ocr-layout";
import { PRINTED_DROPPED, candidateInstruction, formatStem, mergedAnswerIn, mergedStatements, notationRisk, numberSequenceProblems, statementCodeQuestion, statementsOf } from "@/lib/ai-import/local-parse";

const ROMAN_INDEX: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };
import { lostSuperscript, numbersMissingFromSource, optionProblems, parseKeyAnswer, placeholderStem, sourceDiffSummary } from "@/lib/ai-import/fidelity";
import type { StepContext } from "@/lib/ai-import/process";
import { contentPartOf, fingerprintsOf, taxonomyCurrent, verifyState } from "@/lib/ai-import/verify-core";

/**
 * After extraction: answer keys → answer status, optional independent AI
 * opinion, taxonomy mapping (existing ids only), duplicate detection, and the
 * four verification stages, persisted per question (AiImportCheck). Then each
 * question gets its status: READY / NEEDS_CORRECTION / NOT_IMPORTABLE /
 * DUPLICATE. Re-running is safe: imported, published, rejected or
 * admin-handled answers are never overwritten.
 */

/** Verify 1 findings about the subject / topic (they lapse when the subject / topic changes). */
const TAXONOMY_FINDINGS = ["SUBJECT_UNKNOWN", "CLASSIFICATION_FAILED", "SUBJECT_MISMATCH", "TOPIC_UNCERTAIN", "TAXONOMY_DISAGREES"];

/** An administrator's "Confirm text-only, no image needed" on exactly this content (kept on the extraction). */
export function textOnlyConfirmed(q: Pick<AiImportQuestion, "data">, e: ExtractedQuestion): boolean {
  const d = (q.data as unknown as ExtractedQuestion).imageDecision;
  return !!d?.textOnly && d.content === contentPartOf(e);
}

const OPEN: AiImportQuestionStatus[] = [AiImportQuestionStatus.EXTRACTED, AiImportQuestionStatus.READY, AiImportQuestionStatus.NEEDS_CORRECTION, AiImportQuestionStatus.NOT_IMPORTABLE, AiImportQuestionStatus.DUPLICATE, AiImportQuestionStatus.IMPORT_FAILED];

export function effective(q: Pick<AiImportQuestion, "data" | "editedData">): ExtractedQuestion {
  return ((q.editedData ?? q.data) as unknown) as ExtractedQuestion;
}

export const IMPORTABLE = new Set(["SINGLE_CORRECT", "MULTIPLE_CORRECT", "MATCH_THE_FOLLOWING", "ASSERTION_REASON"]);

const WITHDRAWN = /^(bonus|dropped|deleted|withdrawn|\*|x|×)$/i;

/**
 * Does the matched official key entry decide this question's answer by itself? One distinct value, from a key printed for
 * this paper, not dropped, that names an option of the question. Then no AI answer opinion is requested (Sprint A item 5).
 */
export function keyDecidesAnswer(rows: { rawValue: string; wrongPaper: boolean }[], optionLabels: string[]): boolean {
  if (!rows.length || rows.some((r) => r.wrongPaper)) return false;
  const values = [...new Set(rows.map((r) => r.rawValue.toUpperCase().replace(/[()\s]/g, "")))];
  return values.length === 1 && !WITHDRAWN.test(values[0]) && !!parseKeyAnswer(rows[0].rawValue, optionLabels).labels?.length;
}
/** Words for a visual a question can point at (a bare mention is not a pointer: "seen on chest X-ray" is text). */
const VISUAL = String.raw`(?:figure|fig\.?|diagram|graph|image|picture|photo(?:graph|micrograph)?|radiograph|x-ray|xray|ecg|ekg|chart|illustration|circuit|structure|specimen)`;
/**
 * A question that points at a visual that should be on the page: "in the figure", "the X-ray shown", "the following
 * diagram", "Figure 2", "study the graph". A bare figure word is NOT a pointer (2026-10-25: "Unusual bulge on chest
 * X-ray", a text-only statement, was blocked as "Essential image missing"), nor is "given below" alone (which usually
 * introduces a list or code table, seen 2026-10-20).
 */
export const MENTIONS_FIGURE = new RegExp(
  [
    String.raw`\b(?:in|see|study|observe|examine|refer to|look at|based on|shown in|given in|marked in|labell?ed in)\s+(?:the|this|these)\s+(?:(?:given|following|above|below|adjacent|accompanying)\s+)?${VISUAL}\b`,
    String.raw`\b(?:the|this|following|given|above|below|accompanying|adjacent)\s+${VISUAL}\s+(?:shown|given|below|above|depicted|illustrated|displayed|provided|here)\b`,
    String.raw`\b(?:following|given|above|below|accompanying|adjacent)\s+${VISUAL}\b`,
    String.raw`\b${VISUAL}\s+(?:shown|depicted|illustrated|displayed)\b`,
    String.raw`\b(?:fig\.?|figure)\s*(?:no\.?\s*)?\d`,
  ].join("|"),
  "i"
);

/**
 * Whether the question's source could hold an image the extraction did not capture (null facts → assume yes, the safe
 * side): a Word / spreadsheet file only when it embeds images; a PDF when one of the question's pages has an image or is
 * scanned; a photo / scan always.
 */
export function sourceMayHoldImage(detected: unknown, pages: number[]): boolean {
  const f = (detected as { facts?: { kind?: string; embeddedImages?: number; pagesDetail?: { page: number; images: number; kind: string }[] } } | null)?.facts;
  if (!f || !f.kind) return true;
  const kind = f.kind.toUpperCase();
  if (kind === "DOCX" || kind === "XLSX" || kind === "CSV") return (f.embeddedImages ?? 0) > 0;
  if (kind === "PDF") {
    const detail = (f.pagesDetail ?? []).filter((p) => !pages.length || pages.includes(p.page));
    return !detail.length || detail.some((p) => p.images > 0 || p.kind === "SCANNED");
  }
  return true;
}

/**
 * Flags an admin's review clears. Structural problems (options, type, images, answer) must be fixed, not
 * approved — and an uncertain image placement is cleared only by confirming each figure's placement.
 */
/** An administrator's audited resolution of one Verify 2 disagreement (kept on the extraction, never removed). */
export interface V2Resolution { by: string; at: string; reason: string; v2At: string; v2Status: string; v2Model: string | null; v2Detail: string }
export const v2Resolutions = (data: unknown): V2Resolution[] => ((data as { v2Resolutions?: V2Resolution[] } | null)?.v2Resolutions ?? []).filter((r) => r && typeof r.v2At === "string");

export const REVIEWABLE = ["DUPLICATE_IMAGE_DIFFERS", "DUPLICATE_OTHER_EXAM", "OCR_UNCERTAIN", "SOURCE_TEXT_MISMATCH", "EXTRACTION_UNCERTAIN", "UNREADABLE_TEXT", "FORMULA_ISSUE", "FORMULA_NEEDS_MANUAL_VERIFICATION", "DUPLICATE_NEAR", "NUMBERING_GAP", "AI_OPINION_DIFFERS", "TOPIC_UNCERTAIN", "VERIFY_DISAGREES", "REFERENCE_CONFLICT", "SUBJECT_MISMATCH", "FORMAT_DEVIATION", "TAXONOMY_DISAGREES", "IMAGE_REFERENCE_UNCERTAIN", "OPTION_FORMULA_IMAGE_DIFFERS"];

interface Check {
  stage: number;
  name: string;
  passed: boolean;
  severity: "INFO" | "WARNING" | "ERROR";
  method: string;
  model?: string | null;
  detail: string;
}

// ---- Text similarity (duplicates) -------------------------------------------------------------------

export function normalizeForDup(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\$[^$]*\$/g, (m) => m.replace(/\s+/g, ""))
    .replace(/[^\p{L}\p{N}$\\^_{}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Word set + word pairs of a normalized text (pairs keep word order; the set tolerates a dropped word). */
const STOPWORDS = new Set(["the", "a", "an", "of", "and", "is", "are", "to", "in", "for", "which", "what", "following"]);

function shingles(s: string): { words: Set<string>; pairs: Set<string> } {
  const w = s.split(" ").filter((x) => x && !STOPWORDS.has(x));
  const pairs = new Set<string>();
  for (let i = 0; i + 1 < w.length; i++) pairs.add(`${w[i]} ${w[i + 1]}`);
  return { words: new Set(w), pairs };
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Near-duplicate score 0..1: the mean of word-set and word-pair similarity. Only byte-level equality counts as "exact". */
export function similarity(a: { words: Set<string>; pairs: Set<string> }, b: { words: Set<string>; pairs: Set<string> }): number {
  return (jaccard(a.words, b.words) + jaccard(a.pairs, b.pairs)) / 2;
}

type QImages = { shas: Set<string>; any: boolean };
const imagesOf = (x: { imageUrl: string | null; assets: { sha256: string }[] }): QImages => ({ shas: new Set(x.assets.map((a) => a.sha256)), any: !!x.imageUrl || x.assets.length > 0 });
/**
 * Why two questions with the same words may still be different questions: their pictures. Null when neither has one,
 * or they share an identical image file. Only byte-identical images count as the same (a re-crop of one picture is
 * reported as different and left to the administrator, never merged).
 */
export function imageDifference(mine: Set<string>, theirs: QImages): string | null {
  if (!mine.size && !theirs.any) return null;
  if (!mine.size) return "the existing question has an image and this one has none";
  if (!theirs.any) return "this question has an image and the existing one has none";
  if (!theirs.shas.size) return null; // an older question's image has no checksum: unknown, so the normal duplicate rule stands
  if ([...mine].some((h) => theirs.shas.has(h))) return null;
  return "their images are not the same file";
}

function dupText(q: Pick<ExtractedQuestion, "stem" | "options">): string {
  return normalizeForDup(`${q.stem} ${q.options.map((o) => o.text).join(" ")}`);
}

// ---- Answer keys ------------------------------------------------------------------------------------

interface KeyRow {
  id: string;
  sourceNumber: number;
  section: string;
  rawValue: string;
  page: number | null;
  paperFileId: string | null;
  /** The file the entry was read from (a separate key file, or the question paper's own key page). */
  keyFileId?: string;
}

/**
 * Assigns sections to key entries whose numbering restarts (1..n, 1..m) — the same rule as the paper — within ONE key
 * source: a second source starting again at 1 is not a new section (seen 2026-10-31: five entries read from a question
 * page, then the real key's 1–120, became "S2#1…S2#120" and the real key matched nothing).
 */
function sectionKeys(rows: KeyRow[]): KeyRow[] {
  const out: KeyRow[] = [];
  let last = 0;
  let idx = 1;
  let source = rows[0]?.keyFileId;
  for (const r of rows) {
    // Rows come grouped by key file: each source numbers on its own.
    if (r.keyFileId !== source) {
      source = r.keyFileId;
      last = 0;
      idx = 1;
    }
    if (r.section) {
      out.push(r);
      continue;
    }
    if (last >= 5 && r.sourceNumber === 1) idx++;
    last = r.sourceNumber;
    out.push({ ...r, section: idx > 1 ? `S${idx}` : "" });
  }
  return out;
}

/** "Correct Answer: (B) 1, 2 and 4" — a bracketed label followed by option text (not by another label). */
const PRINTED_CODE_ANSWER = /\(\s*([A-Da-d1-4])\s*\)[ \t]+(?!(?:and|or|&|,|\/)?\s*(?:\(|[A-Da-d]\b))\S/i;

/**
 * The printed answer compared with the official key: for "(B) 1, 2 and 4" only the first bracketed label — the statement
 * digits after it are option text, not labels (2026-11-19: stored as {B, A, D}, 43 of 46 KEY_MISMATCH were false).
 */
export function printedAnswerForKey(e: Pick<ExtractedQuestion, "printedAnswer" | "printedAnswerRaw">, printedLabels: string[]): string[] {
  const m = PRINTED_CODE_ANSWER.exec(e.printedAnswerRaw ?? "");
  const label = m ? labelFromPrinted(m[1], printedLabels) : null;
  return label ? [label] : e.printedAnswer;
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && [...a].sort().join() === [...b].sort().join();
}

// ---- Main ---------------------------------------------------------------------------------------------

/** `only`: re-check just these questions (admin edits) — everything else is read, not rewritten. */
export async function runPostProcessing(ctx: StepContext, only?: Set<string>): Promise<void> {
  const job = ctx.job;
  const settings = ctx.settings;
  const questions = await prisma.aiImportQuestion.findMany({ where: { jobId: job.id }, orderBy: [{ fileId: "asc" }, { orderIndex: "asc" }], include: { figures: true } });
  // An official key read after import updates the already-imported questions in place (legacy papers; never a re-import).
  if (!only && questions.some((q) => q.questionId)) await applyKeyToImported(job.id).catch((err) => console.error("[ai-import] late official key not applied", job.id, (err as Error).message));
  const open = questions.filter((q) => OPEN.includes(q.status));
  if (!open.length) return;
  const fileRows = await prisma.aiImportFile.findMany({ where: { jobId: job.id }, select: { id: true, detected: true, sha256: true } });
  const fileFacts = new Map(fileRows.map((f) => [f.id, f.detected]));
  // Confirmed paper memory of this exam / paper (PROPOSED, REJECTED, contradicted and other papers' rules are never used).
  const mem = await jobPaperMemory(job);
  const memRules = confirmedRulesFor(mem.rules, mem.paper);
  // Bilingual exam: every question must carry a matching Hindi version (lib/ai-import/bilingual.ts).
  const bilingual = (await prisma.exam.findUnique({ where: { id: job.examId }, select: { languageMode: true } }))?.languageMode === "BILINGUAL";

  // ---- Answer keys ----
  const keyRowsRaw = await prisma.aiImportKeyEntry.findMany({ where: { jobId: job.id }, orderBy: [{ keyFileId: "asc" }, { createdAt: "asc" }, { id: "asc" }] });
  // An AI-vision reading of a key file (image / scanned) that covers far fewer questions than the paper has is a partial
  // reading (seen 2026-10-31: 15 cells of a 120-cell grid, 9 of them wrong): its values are not used. A local OCR or
  // text-layer reading is used per entry (keys.ts keyMethod; files read before it was recorded keep the old rule).
  const incompleteKeys = new Map<string, string>();
  for (const f of await prisma.aiImportFile.findMany({ where: { jobId: job.id, role: AiImportFileRole.ANSWER_KEY }, select: { id: true, originalName: true, detected: true } })) {
    const d = f.detected as { kind?: string; keyMethod?: string; facts?: { textPages?: number } } | null;
    const visionOnly = d?.keyMethod ? d.keyMethod === "ai" : ["jpeg", "jpg", "png", "webp"].includes(d?.kind ?? "") || d?.facts?.textPages === 0;
    const read = new Set(keyRowsRaw.filter((r) => r.keyFileId === f.id).map((r) => r.sourceNumber)).size;
    if (visionOnly && read && job.expectedQuestions && read < Math.ceil(job.expectedQuestions * KEY_MIN_COVERAGE)) incompleteKeys.set(f.id, `The answer key “${f.originalName}” was read only partly (${read} of ${job.expectedQuestions} entries), so it is not used — read it again (Retry) or enter the answers by hand.`);
  }
  const byPaper = new Map<string, KeyRow[]>();
  const papers = [...new Set(questions.map((q) => q.fileId))];
  for (const r of keyRowsRaw) {
    if (incompleteKeys.has(r.keyFileId)) continue;
    const paper = r.paperFileId ?? (papers.length === 1 ? papers[0] : null);
    if (!paper) continue;
    const list = byPaper.get(paper) ?? [];
    list.push({ id: r.id, sourceNumber: r.sourceNumber, section: r.section, rawValue: r.rawValue, page: r.page, paperFileId: paper, keyFileId: r.keyFileId });
    byPaper.set(paper, list);
  }
  const keyFor = new Map<string, { rows: KeyRow[]; method: string }>();
  /** Single questions whose printed number cannot be trusted for key matching (AI-read page out of sequence, an instruction). */
  const unsafeKeyQuestions = new Map<string, string>();
  /** Key entries found for an unsafe question: shown to the reviewer with the reason, never applied. */
  const keyNotApplied = new Map<string, KeyRow[]>();
  for (const paper of papers) {
    const rows = byPaper.get(paper);
    if (!rows?.length) continue;
    // A rejected question (e.g. a statement line read as a question) never shapes the paper's sections or takes a key entry.
    const qs = questions.filter((q) => q.fileId === paper && q.status !== AiImportQuestionStatus.REJECTED).sort((a, b) => a.orderIndex - b.orderIndex);
    for (const [id, why] of numberSequenceProblems(qs.filter((q) => !candidateInstruction(effective(q))).map((q) => ({ id: q.id, page: effective(q).pages[0] ?? 0, section: effective(q).section, number: effective(q).number, flag: /^AI/.test(effective(q).method ?? "") }))))
      unsafeKeyQuestions.set(id, `${why} The official key is not matched to it by number until the numbers on that page are checked (correct the number, or re-scan the page).`);
    for (const q of qs) if (candidateInstruction(effective(q))) unsafeKeyQuestions.set(q.id, "This looks like an instruction to candidates (instruction wording, no option list), not a question — the official key is not matched to it. Reject it if it is not a question.");
    const matchable = (q: (typeof qs)[number]) => !unsafeKeyQuestions.has(q.id);
    const paperSections = new Set(qs.map((q) => effective(q).section));
    const sectioned = sectionKeys(rows);
    const keyHasSections = new Set(sectioned.map((r) => r.section)).size > 1;
    const direct = new Map<string, KeyRow[]>();
    for (const r of sectioned) direct.set(`${r.section}#${r.sourceNumber}`, [...(direct.get(`${r.section}#${r.sourceNumber}`) ?? []), r]);
    if (paperSections.size > 1 && !keyHasSections) {
      // Paper restarts numbering per section, key numbers continuously (1…N): each section's numbers are
      // offset by the sizes of the sections before it — matched by number, never by position. Used only
      // when the section sizes add up to the key exactly; otherwise only unambiguous numbers are matched (below).
      const order: { section: string; max: number }[] = [];
      for (const q of qs) {
        const e = effective(q);
        if (e.number === null) continue;
        const g = order.find((x) => x.section === e.section);
        if (g) g.max = Math.max(g.max, e.number);
        else order.push({ section: e.section, max: e.number });
      }
      const keyMax = Math.max(...rows.map((r) => r.sourceNumber));
      const total = order.reduce((a, g) => a + g.max, 0);
      const byNumber = new Map<number, KeyRow[]>();
      for (const r of rows) byNumber.set(r.sourceNumber, [...(byNumber.get(r.sourceNumber) ?? []), r]);
      if (total !== keyMax) {
        // The sections do not add up (often one spurious section: 2026-11-19, CMS 2026 P-II — statements read as S2#1–4
        // pulled Q117–120 into S2 and the whole paper went unmatched). A number used by only one section is matched to
        // the key entry with that number only when it also continues past every earlier section (so it cannot be a
        // restarted number of a real section); any other number stays unmatched and is reported on its question.
        const why = `The answer key numbers its entries 1–${keyMax} continuously, but the paper restarts its numbering per section (${order.map((g) => `${g.section || "first"}: 1–${g.max}`).join(", ")} = ${total}). This question's number is repeated in another section or restarts after an earlier one, so the key cannot be matched to it safely — check for missing or spurious questions, or enter the answer by hand.`;
        const count = new Map<number, number>();
        for (const q of qs) if (effective(q).number !== null) count.set(effective(q).number!, (count.get(effective(q).number!) ?? 0) + 1);
        const earlierMax = new Map(order.map((g, i) => [g.section, Math.max(0, ...order.slice(0, i).map((x) => x.max))]));
        for (const q of qs) {
          const n = effective(q).number;
          if (n !== null && !matchable(q) && byNumber.get(n)) keyNotApplied.set(q.id, byNumber.get(n)!);
          if (n === null || !matchable(q)) continue;
          if (count.get(n)! > 1 || n <= (earlierMax.get(effective(q).section) ?? 0)) unsafeKeyQuestions.set(q.id, why);
          else if (byNumber.get(n)) keyFor.set(q.id, { rows: byNumber.get(n)!, method: `by question number (number used once in the paper; the sections do not add up to the key)` });
        }
      } else {
        let offset = 0;
        const offsetOf = new Map<string, number>();
        for (const g of order) {
          offsetOf.set(g.section, offset);
          offset += g.max;
        }
        for (const q of qs) {
          const e = effective(q);
          if (e.number === null || !offsetOf.has(e.section)) continue;
          const hit = byNumber.get(offsetOf.get(e.section)! + e.number);
          if (hit && !matchable(q)) keyNotApplied.set(q.id, hit);
          else if (hit) keyFor.set(q.id, { rows: hit, method: `by number (key entry ${offsetOf.get(e.section)! + e.number} = ${e.section || "first section"} Q${e.number})` });
        }
      }
    } else {
      for (const q of qs) {
        const e = effective(q);
        const hit = direct.get(`${e.section}#${e.number}`);
        if (hit && matchable(q)) keyFor.set(q.id, { rows: hit, method: "by question number" });
        else if (hit) keyNotApplied.set(q.id, hit);
      }
    }
    // Record matches + unmatched / duplicate key rows.
    const matchedIds = new Set([...keyFor.values()].flatMap((v) => v.rows.map((r) => r.id)));
    await prisma.aiImportKeyEntry.updateMany({ where: { id: { in: rows.map((r) => r.id).filter((id) => !matchedIds.has(id)) } }, data: { status: "UNMATCHED" } });
  }
  const anyKey = keyRowsRaw.length > 0;
  // Answer-key files of this job that gave no entries (unreadable, failed, or read nothing): named on every question that
  // therefore has no official answer — never a silent AI substitute (owner decision 2, 2026-11-05).
  const unreadKeys = (await prisma.aiImportFile.findMany({ where: { jobId: job.id, role: "ANSWER_KEY", status: { not: "REJECTED" } }, select: { id: true, originalName: true, errorMessage: true } }))
    .filter((f) => !keyRowsRaw.some((r) => r.keyFileId === f.id));
  const unreadKeyFiles = unreadKeys.map((f) => f.originalName);
  // An uploaded key that gave no usable entries is reported with its real state, never as "no key uploaded".
  const unreadKeyDetail = unreadKeys.length ? unreadKeys.map((f) => `The answer key “${f.originalName}” was uploaded but gave no usable entries${f.errorMessage ? `: ${f.errorMessage}` : " (not read yet)."}`).join(" ") : null;
  // A key printed for another paper / series never supplies official answers to this one.
  // Fail closed (2026-11-20): only a key that MATCHES this paper (or was confirmed by an administrator, audited) supplies
  // official answers; a mismatch, a non-key (question booklet / not option marks) and an unknown identity never do.
  const keyChecks = await keyPaperChecks(job.id);
  const wrongKeyFiles = new Map(keyChecks.filter((c) => c.state !== "MATCH" && c.state !== "CONFIRMED").map((c) => [c.keyFileId, c.detail]));
  // Identity not known (not a different paper): the key is not used until confirmed, but its answers are not "wrong".
  const unconfirmedKeyFiles = new Set(keyChecks.filter((c) => c.state === "UNKNOWN").map((c) => c.keyFileId));
  const keyFileOfRow = new Map(keyRowsRaw.map((r) => [r.id, r.keyFileId]));
  const rescanWaiting = new Set((await prisma.aiImportQuestionVersion.findMany({ where: { jobId: job.id, kind: "RESCAN", status: "PENDING" }, select: { questionId: true } })).map((v) => v.questionId));

  // ---- Taxonomy ----
  const taxonomy = await getExamTaxonomy(prisma, job.examId);
  const subjectById = new Map(taxonomy.map((s) => [s.id, s]));
  const topicById = new Map(taxonomy.flatMap((s) => s.topics.map((t) => [t.id, t] as const)));
  const subTopicById = new Map(taxonomy.flatMap((s) => s.topics.flatMap((t) => t.subTopics.map((u) => [u.id, u] as const))));

  // ---- Existing questions for duplicate detection (this exam only) ----
  const existing = await prisma.question.findMany({ where: { examId: job.examId, status: { not: "ARCHIVED" } }, select: { id: true, code: true, text: true, imageUrl: true, assets: { select: { sha256: true } }, options: { select: { text: true }, orderBy: { order: "asc" } } } });
  const existingNorm = existing.map((x) => ({ id: x.id, code: x.code, norm: normalizeForDup(`${x.text} ${x.options.map((o) => o.text).join(" ")}`), images: imagesOf(x) }));
  const exactIndex = new Map(existingNorm.map((x) => [x.norm, x]));
  const existingShingles = existingNorm.map((x) => ({ ...x, sh: shingles(x.norm) }));
  // ---- Other exams sharing a subject with this one (NEET PG / INI-CET / FMGE / CMS / state MO papers repeat questions):
  // a match there is only a flag for review (DUPLICATE_OTHER_EXAM) — each exam keeps its own question; nothing is rejected.
  // Loaded on the first question that needs it (a re-check where every question already matches this exam loads nothing).
  type OtherQ = { id: string; code: string; norm: string; sh: ReturnType<typeof shingles>; images: QImages };
  let otherExamLoad: Promise<{ rows: OtherQ[]; exact: Map<string, OtherQ> }> | null = null;
  const otherExamQuestions = () => (otherExamLoad ??= loadOtherExam());
  const loadOtherExam = async () => {
  const otherExamIds = (await prisma.examSubject.findMany({ where: { examId: { not: job.examId }, isActive: true, subjectId: { in: (await prisma.examSubject.findMany({ where: { examId: job.examId, isActive: true }, select: { subjectId: true } })).map((x) => x.subjectId) } }, select: { examId: true }, distinct: ["examId"] })).map((x) => x.examId);
  const otherExam = otherExamIds.length
    ? (await prisma.question.findMany({ where: { examId: { in: otherExamIds }, status: { not: "ARCHIVED" } }, select: { id: true, code: true, text: true, imageUrl: true, assets: { select: { sha256: true } }, exam: { select: { name: true } }, options: { select: { text: true }, orderBy: { order: "asc" } } } })).map((x) => {
        const norm = normalizeForDup(`${x.text} ${x.options.map((o) => o.text).join(" ")}`);
        return { id: x.id, code: `${x.code} (${x.exam.name})`, norm, sh: shingles(norm), images: imagesOf(x) };
      })
    : [];
  return { rows: otherExam, exact: new Map(otherExam.map((x) => [x.norm, x])) };
  };
  const seenInBatch = new Map<string, string>();

  // ---- Optional AI: independent answers + classification (only for questions that need them) ----
  // An official key entry that gives this question one usable answer decides it: an AI opinion there can only add noise
  // (2026-11-06: a 4B model disagreed with the official key on 66 of 120 questions). Opinions are asked only where the
  // paper's own (correct-paper) key has no single usable entry.
  const officialDecides = (q: (typeof open)[number]) => {
    const k = keyFor.get(q.id);
    return !!k && keyDecidesAnswer(k.rows.map((r) => ({ rawValue: r.rawValue, wrongPaper: wrongKeyFiles.has(keyFileOfRow.get(r.id) ?? "") })), effective(q).options.map((o) => o.printed || o.label));
  };
  const needsSolve = settings.verification.independentAnswer && settings.aiEnabled && settings.models.verify ? open.filter((q) => !only || only.has(q.id)).filter((q) => !q.aiAnswer.length && IMPORTABLE.has(effective(q).type) && effective(q).options.length === 4 && !officialDecides(q)) : [];
  const opinionSkipped = settings.verification.independentAnswer && settings.aiEnabled && settings.models.verify ? open.filter((q) => (!only || only.has(q.id)) && !q.aiAnswer.length && officialDecides(q)).length : 0;
  if (opinionSkipped) await logEvent(job.id, "AI_OPINION_SKIPPED", `Independent AI answer opinions were not requested for ${opinionSkipped} question(s): the official answer key gives their answer.`, { questions: opinionSkipped });
  // A spending limit stops the optional AI steps of this run only: everything deterministic below still runs (owner
  // decision 1, 2026-11-05: local and deterministic processing keep working while paid AI is blocked).
  let aiStop: string | null = null;
  // 2026-11-15 (CMS 2026 Paper II): a fixed 600-token limit left a reasoning model (qwen3.7-flash) no room to answer —
  // 189 of 216 opinions were cut off and still charged. The limit follows the model's catalog entry (reasoning
  // support, published completion limit), and the run stops after OPINION_FAIL_STOP unusable answers in a row.
  const verifyRow = needsSolve.length ? await prisma.aiModel.findUnique({ where: { id: settings.models.verify! }, select: { maxCompletionTokens: true, supportedParameters: true } }) : null;
  const opinionTokens = Math.min(verifyRow?.supportedParameters.includes("reasoning") ? OPINION_TOKENS_REASONING : OPINION_TOKENS, verifyRow?.maxCompletionTokens || Infinity);
  let unusableInRow = 0;
  // Same content + same model already answered in this exam (re-run, re-upload, Retry): reuse it, never pay again.
  const cachedOpinions = needsSolve.length ? (await storedAiResults(job.examId)).opinions : null;
  for (const q of needsSolve) {
    if (!(await ctx.stillRunning())) return;
    if (aiStop) break;
    const e = effective(q);
    const hit = cachedOpinions?.get(`${contentPartOf(e)}|${settings.models.verify}`);
    if (hit) {
      const labels = hit.answer.filter((a) => e.options.some((o) => o.label === a));
      await prisma.aiImportQuestion.update({ where: { id: q.id }, data: { aiAnswer: labels, aiAnswerModel: settings.models.verify, aiAnswerConfidence: hit.confidence } });
      q.aiAnswer = labels;
      q.aiAnswerModel = settings.models.verify ?? null;
      q.aiAnswerConfidence = hit.confidence;
      continue;
    }
    try {
      const r = await importerAiCall({ jobId: job.id, task: "verify", models: [settings.models.verify!], system: SOLVE_SYSTEM, content: [{ type: "text", text: solveUserText(e) }], maxOutputTokens: opinionTokens, settings, questionId: q.id, needsVision: false, stage: "post-answer-opinion" });
      const parsed = solveSchema.safeParse(parseModelJson(r.text));
      unusableInRow = parsed.success ? 0 : unusableInRow + 1;
      if (parsed.success) {
        const labels = parsed.data.defective ? [] : parsed.data.answer.map((a) => labelFromPrinted(a, e.options.map((o) => o.label))).filter((x): x is string => !!x);
        await prisma.aiImportQuestion.update({ where: { id: q.id }, data: { aiAnswer: [...new Set(labels)], aiAnswerModel: r.model, aiAnswerConfidence: parsed.data.confidence, costInr: { increment: r.costInr ?? 0 } } });
        q.aiAnswer = [...new Set(labels)];
        q.aiAnswerModel = r.model;
        q.aiAnswerConfidence = parsed.data.confidence;
      }
    } catch (err) {
      if (err instanceof Error && err.name === "ImporterBudgetError") {
        aiStop = err.message;
        continue;
      }
      if (err instanceof ImporterAiUnavailable) throw err;
      // A cut-off / malformed answer: the question keeps no AI answer (manual verification); the reason is on its AI call.
      if (err instanceof ImporterAiFailure && err.kind === "model_output") unusableInRow++;
    }
    if (unusableInRow >= OPINION_FAIL_STOP) {
      const left = needsSolve.length - needsSolve.indexOf(q) - 1;
      await logEvent(job.id, "AI_OPINION_STOPPED", `Independent AI answer opinions stopped: ${settings.models.verify} gave ${unusableInRow} unusable answers in a row (cut off at the ${opinionTokens}-token output limit, or not in the expected format). ${left} question(s) were not sent; they keep no AI answer and need manual verification.`, { model: settings.models.verify, limit: opinionTokens, notSent: left });
      break;
    }
  }
  if (aiStop) await logEvent(job.id, "AI_SKIPPED_BUDGET", `Independent AI answer opinions were not requested: ${aiStop.slice(0, 300)} Deterministic checks continue.`, {});

  // The paper's printed section heading names the subject (exam subject names, confirmed heading aliases, one unique
  // subject); never for a subject an administrator chose or a question already approved (those are flagged instead).
  const resolveHeading = await headingResolver(job.examId);
  const sectionSubject = new Map<string, string>();
  if (!(job.paperType === AiImportPaperType.SINGLE_SUBJECT && job.subjectId))
    for (const q of open) {
      const r = resolveHeading(effective(q).hints?.subject);
      if (r) sectionSubject.set(q.id, r.subjectId);
    }
  const settledByAdmin = (q: (typeof open)[number]) => !!q.taxonomySource?.startsWith("admin") || !!q.approvedById;
  const toClassify = open.filter((q) => (!only || only.has(q.id)) && !settledByAdmin(q) && (!q.topicId || (sectionSubject.has(q.id) && sectionSubject.get(q.id) !== q.subjectId)));
  // ---- Free local classification against the selected exam's own taxonomy (no AI, also run by Verify 1) ----
  // The whole paper is classified together (its subject mix is context for each question); a question's subject from
  // the paper itself (selected subject / printed heading) limits it to that subject.
  const local = new Map<string, LocalClassification>();
  let evidenceQuestions = 0;
  if (taxonomy.length && toClassify.length) {
    const cc = await classifierContext(job.examId);
    evidenceQuestions = cc.evidenceQuestions;
    // A confirmed subject scope of this paper limits the free classifier to those subjects (Verify 1's independent check
    // is not limited, so a question outside them is still found and flagged).
    const scopeNames = confirmedSubjectScope(mem.rules, mem.paper);
    const scopeIds = scopeNames ? taxonomy.filter((s) => scopeNames.has(s.name)).map((s) => s.id) : [];
    const allowedOf = (q: (typeof open)[number]): string[] | null => {
      if (job.paperType === AiImportPaperType.SINGLE_SUBJECT && job.subjectId) return [job.subjectId];
      if (sectionSubject.has(q.id) && !settledByAdmin(q)) return [sectionSubject.get(q.id)!];
      if (q.subjectId && !q.taxonomySource?.startsWith("AI") && q.taxonomySource !== "local classifier") return [q.subjectId];
      return scopeIds.length ? scopeIds : null;
    };
    const { results } = classifyPaper(cc.index, open.map((q) => effective(q)), { allowedSubjects: open.map(allowedOf), topicMin: settings.verification.topicMinConfidence });
    open.forEach((q, i) => local.set(q.id, results[i]));
    const mine = toClassify.map((q) => local.get(q.id)!);
    await logEvent(job.id, "LOCAL_CLASSIFY_RESULT", `Free subject / topic classification (this exam's own taxonomy, ${cc.evidenceQuestions} reviewed Question Bank question(s) as topic evidence${cc.memory ? `, ${cc.memory.corrections.length} confirmed example(s), ${cc.memory.synonyms.length} synonym(s)` : ""}) of ${mine.length} question(s): ${mine.filter((r) => r.status === "CLASSIFIED").length} with subject and topic, ${mine.filter((r) => r.status === "SUBJECT_ONLY").length} with the subject only, ${mine.filter((r) => r.status === "UNCERTAIN").length} uncertain, ${mine.filter((r) => r.status === "INSUFFICIENT_TEXT").length} with too little text to classify.${cc.droppedOnRefresh ? ` The exam's taxonomy changed: ${cc.droppedOnRefresh} stored reference entr(ies) no longer valid were dropped.` : ""}`, { questions: mine.length, evidence: cc.evidenceQuestions, statuses: Object.fromEntries(["CLASSIFIED", "SUBJECT_ONLY", "UNCERTAIN", "INSUFFICIENT_TEXT", "NO_TAXONOMY"].map((k) => [k, mine.filter((r) => r.status === k).length])) });
  }
  // The AI classifier only gets what the free one could not settle (never a question with too little text).
  const toAi = toClassify.filter((q) => {
    const l = local.get(q.id);
    return !l || l.status === "UNCERTAIN" || l.status === "SUBJECT_ONLY";
  });
  /** Questions the AI classifier was asked about but gave nothing usable for: a failure, never a judgement. */
  const aiOutcome = new Map<string, { status: "FAILED" | "NO_RESULT"; detail: string; model: string | null }>();
  const classifyResults = new Map<string, ClassifyDecision & { model: string }>();
  if (settings.aiEnabled && settings.models.classify && toAi.length && taxonomy.length && !aiStop) {
    const tally = { batches: 0, failedBatches: 0, results: 0, subjects: 0, topics: 0, invalid: 0, misaligned: 0, format: 0, retried: 0, unsure: 0, missing: 0, errors: [] as string[], models: new Set<string>() };
    // Questions whose subject the paper prints (section heading) are classified only within that subject: the AI picks
    // the topic, never another subject (2026-10-26: "cauda equina" in the Surgery section was filed under Neurology).
    const groups = new Map<string, typeof toAi>();
    for (const q of toAi) {
      const g = job.paperType === AiImportPaperType.SINGLE_SUBJECT && job.subjectId ? job.subjectId : (sectionSubject.get(q.id) ?? "");
      groups.set(g, [...(groups.get(g) ?? []), q]);
    }
    groupLoop: for (const [groupSubject, members] of groups) {
    const subjectsAllowed = groupSubject ? taxonomy.filter((s) => s.id === groupSubject) : taxonomy;
    // Short codes (S3, T41, U7, Q7) instead of database ids: a small model copies "T41" reliably, a 25-character id
    // often not. The codes are mapped back (lib/ai-import/taxonomy-check.ts); a code that is not on the list is
    // counted as invalid, never guessed, and a result whose key words are not in its question is not used.
    const codes = taxonomyCodes(subjectsAllowed);
    // Questions whose answer was unusable for a MODEL reason (no key words, shifted batch, no answer) are sent again ONCE,
    // only those questions, in their own request; a second failure stays a model failure (never a guess, never a judgement).
    const queue: { batch: typeof members; retry: boolean }[] = [];
    for (let i = 0; i < members.length; i += CLASSIFY_BATCH) queue.push({ batch: members.slice(i, i + CLASSIFY_BATCH), retry: false });
    const retryLater: typeof members = [];
    while (queue.length || retryLater.length) {
      if (!queue.length) for (let i = 0; i < retryLater.length; i += CLASSIFY_BATCH) queue.push({ batch: retryLater.splice(0, CLASSIFY_BATCH), retry: true });
      if (!(await ctx.stillRunning())) return;
      const { batch, retry } = queue.shift()!;
      const qCode = new Map(batch.map((q, k) => [`Q${k + 1}`, q]));
      const text = classifyUserText(codes.list, batch.map((q) => effective(q)), memoryBrief(mem.rules, mem.paper, "classify"));
      tally.batches++;
      if (retry) {
        tally.retried += batch.length;
        for (const q of batch) aiOutcome.delete(q.id);
      }
      let raw = "";
      try {
        const { value, result: r } = await importerAiCallChecked({ jobId: job.id, task: "classify", stage: retry ? "post-classify-retry" : "post-classify", models: [settings.models.classify], system: CLASSIFY_SYSTEM, content: [{ type: "text", text }], maxOutputTokens: 2500, settings, needsVision: false, jsonSchema: "classify" }, (out) => {
          // Item by item: a malformed entry only leaves its own question without a result.
          raw = out;
          const parsed = classifyAnswerOf(parseModelJson(out));
          if (!parsed) throw new ImporterAiFailure(failureMessage("model_output", "the classification answer did not match the expected format (no usable result list)"), "model_output");
          return parsed;
        });
        tally.models.add(r.model);
        const failedHere = new Set<string>();
        // 2026-11-15 (CMS 2026 Paper II): ling-3.0-tiny shifted its answers by one question (20 of 86, then 40 of 63 were
        // caught by the key-word check). A code answered twice, or a batch with 2+ shifted answers, is not used at all:
        // its other "matches" may be coincidental. Those questions keep no AI result (manual review).
        const keyOf = (res: { q: string }) => res.q.toUpperCase().replace(/[\s[\]]/g, "");
        const seen = new Map<string, number>();
        for (const res of value.results) seen.set(keyOf(res), (seen.get(keyOf(res)) ?? 0) + 1);
        const decided = value.results.map((res) => {
          const q = seen.get(keyOf(res)) === 1 ? qCode.get(keyOf(res)) : undefined;
          return { res, q, d: q ? decideClassification(res, effective(q), codes, subjectsAllowed, r.model) : null };
        });
        // Only key words of ANOTHER question are a shift; no key words at all is a format failure of that answer alone.
        const shifted = decided.filter((x) => x.d?.failure === "SHIFTED").length;
        const unusable = (q: (typeof batch)[number], detail: string) => {
          if (!retry) retryLater.push(q);
          failedHere.add(q.id);
          aiOutcome.set(q.id, { status: "NO_RESULT", detail: `${detail}${retry ? " (also after one retry)" : ""}`, model: r.model });
        };
        const logRaw = () => logEvent(job.id, "CLASSIFY_MODEL_OUTPUT", `${r.model}: ${failedHere.size} of ${batch.length} answer(s) in this request were unusable (model output, not a classification) — the original answer is kept here${retry ? "" : "; those questions are sent again once"}.`, { model: r.model, retry, questions: batch.map((q) => q.id), failed: [...failedHere], raw: raw.slice(0, 6000) });
        if (shifted >= 2) {
          tally.misaligned += shifted;
          for (const q of batch) unusable(q, `${r.model}'s answers in this request were shifted between questions (${shifted} answer(s) named key words of another question), so none of them was used`);
          await logRaw();
          continue;
        }
        for (const { res, q, d: decision } of decided) {
          if (!q || !decision) {
            tally.invalid++;
            if (q === undefined && (seen.get(keyOf(res)) ?? 0) > 1) for (const b of batch) if (qCode.get(keyOf(res)) === b) aiOutcome.set(b.id, { status: "NO_RESULT", detail: `${r.model} answered this question twice in one request, so neither answer was used`, model: r.model });
            continue;
          }
          const d = decision;
          if (d.failure === "FORMAT" || d.failure === "SHIFTED") {
            if (d.failure === "FORMAT") tally.format++;
            else tally.misaligned++;
            unusable(q, `${r.model}: ${d.rejected}`);
            continue;
          }
          tally.results++;
          if (d.rejected && !d.subject) {
            if (/key words/.test(d.rejected)) tally.misaligned++;
            else if (/not in this exam/.test(d.rejected)) tally.invalid++;
            else tally.unsure++;
          } else if (d.rejected) tally.invalid++;
          if (d.subject) tally.subjects++;
          if (d.topic) tally.topics++;
          classifyResults.set(q.id, { ...d, model: r.model });
        }
        // A question the model did not answer for (shortened / truncated list) has NO result — never "nothing fits".
        for (const q of batch) {
          if (classifyResults.has(q.id) || aiOutcome.has(q.id)) continue;
          tally.missing++;
          unusable(q, `${r.model} returned no answer for this question (${value.results.length} answer(s) for ${batch.length} question(s) in the request)`);
        }
        if (failedHere.size) await logRaw();
      } catch (err) {
        if (err instanceof Error && err.name === "ImporterBudgetError") {
          // Not sent: the questions of this and every later batch have no AI result (never "nothing fits").
          aiStop = err.message;
          for (const q of [...batch, ...queue.flatMap((b) => b.batch), ...retryLater]) aiOutcome.set(q.id, { status: "NO_RESULT", detail: `not sent — ${err.message.slice(0, 200)}`, model: settings.models.classify });
          for (const [g, rest] of groups) if (g !== groupSubject && rest.every((q) => !aiOutcome.has(q.id) && !classifyResults.has(q.id))) for (const q of rest) aiOutcome.set(q.id, { status: "NO_RESULT", detail: `not sent — ${err.message.slice(0, 200)}`, model: settings.models.classify });
          await logEvent(job.id, "AI_SKIPPED_BUDGET", `Subject / topic AI classification stopped: ${err.message.slice(0, 300)} The free local classification is kept; deterministic checks continue.`, {});
          break groupLoop;
        }
        if (err instanceof ImporterAiUnavailable) throw err;
        tally.failedBatches++;
        const message = err instanceof Error ? err.message.slice(0, 200) : "error";
        tally.errors.push(message);
        for (const q of batch) aiOutcome.set(q.id, { status: "FAILED", detail: `the classification request failed: ${message}`, model: settings.models.classify });
      }
    }
    }
    // Never silent: what the classifier returned, and what could be used.
    await logEvent(job.id, "CLASSIFY_RESULT", `Subject / topic classification of ${toAi.length} question(s) in ${tally.batches} request(s)${tally.models.size ? ` (${[...tally.models].join(", ")})` : ""}: ${tally.subjects} subject(s) and ${tally.topics} topic(s) assigned${tally.missing ? `, ${tally.missing} question(s) got no answer from the model (engine failure, flagged as such)` : ""}${tally.format ? `, ${tally.format} answer(s) unusable because the model returned no key words (model output format)` : ""}${tally.misaligned ? `, ${tally.misaligned} answer(s) not used because their key words belong to another question (answers shifted)` : ""}${tally.retried ? `, ${tally.retried} question(s) sent again once after an unusable answer` : ""}${tally.unsure ? `, ${tally.unsure} left unresolved (no subject fits, or confidence below ${Math.round(SUBJECT_MIN_CONFIDENCE * 100)}%)` : ""}${tally.invalid ? `, ${tally.invalid} answer(s) named a question, subject, topic or subtopic code that is not on the list (ignored — only this exam's own records are valid)` : ""}${tally.failedBatches ? `, ${tally.failedBatches} request(s) failed (${tally.errors[0]})` : ""}. Questions without a subject stay in Needs correction.`, { questions: toAi.length, ...tally, models: [...tally.models], errors: tally.errors.slice(0, 5) });
  }

  // Text layers of digital pages the vision model read (layout unclear): its digits are exact, so a number in
  // the extraction that is not on the page was changed or invented.
  const textLayers = new Map((await prisma.aiImportPage.findMany({ where: { jobId: job.id, kind: "TEXT_UNRELIABLE" }, select: { fileId: true, pageNumber: true, textLayer: true } })).map((p) => [`${p.fileId}:${p.pageNumber}`, p.textLayer]));

  // ---- Per question ----
  const numbersByFile = new Map<string, number[]>();
  for (const q of questions) {
    const n = effective(q).number;
    if (n !== null) numbersByFile.set(q.fileId, [...(numbersByFile.get(q.fileId) ?? []), n]);
  }

  for (const q of open) {
    const e = effective(q);
    if (only && !only.has(q.id)) {
      const n = dupText(e);
      if (!seenInBatch.has(n)) seenInBatch.set(n, q.id);
      continue;
    }
    const checks: Check[] = [];
    const issues = new Map<string, string>();
    const add = (code: string, detail: string) => issues.set(code, detail);
    /** Several findings of the same kind are kept together (never the last one only). */
    const addMore = (code: string, detail: string) => issues.set(code, issues.has(code) ? (issues.get(code)!.includes(detail.slice(0, 120)) ? issues.get(code)! : `${issues.get(code)} · ${detail}`.slice(0, 600)) : detail);
    const optionLabels = e.options.map((o) => o.label);
    const printedLabels = e.options.map((o) => o.printed || o.label);

    // Stage 1 — source extraction
    checks.push({ stage: 1, name: "Question number", passed: e.number !== null, severity: e.number !== null ? "INFO" : "WARNING", method: "DETERMINISTIC", detail: e.number !== null ? `Q${e.number}${e.section ? ` (${e.section})` : ""} on page ${e.pages.join(", ")}` : "No question number was recognized." });
    if (!e.stem.trim()) add("OPTIONS_INCOMPLETE", "The question text is empty.");
    const conf = e.confidence ?? 0;
    const lowConf = conf < 0.8 || e.unreadable.length > 0;
    checks.push({ stage: 1, name: "Extraction confidence", passed: !lowConf, severity: lowConf ? "WARNING" : "INFO", method: e.method?.startsWith("AI") ? "AI" : "DETERMINISTIC", model: e.model ?? null, detail: `${Math.round(conf * 100)}% · ${e.method}${e.unreadable.length ? ` · unreadable: ${e.unreadable.join("; ").slice(0, 200)}` : ""}${e.notes?.length ? ` · ${e.notes.join(" ").slice(0, 300)}` : ""}` });
    if (e.unreadable.length) add("UNREADABLE_TEXT", e.unreadable.join("; ").slice(0, 300));
    // Question / option / answer boundaries: an answer line left inside an option or the question text, and numbered
    // statements run together on one line (a reader that lost the line breaks) — never approved, always fixed.
    const contaminated = mergedAnswerIn(e);
    if (contaminated) add("ANSWER_IN_OPTION", `${contaminated.where[0].toUpperCase()}${contaminated.where.slice(1)} contains the printed answer “${contaminated.raw.slice(0, 80)}” — Verify 1 moves it out when the source confirms it; otherwise remove it and set the answer.`);
    const glued = mergedStatements(e.stem);
    if (glued) add("STATEMENTS_MERGED", formatStem(e.stem)?.rules.includes("STATEMENT_BREAKS") ? `The numbered statements ${glued.join(", ")} run together in the question text. Run Verify 1 (free): it puts each statement on its own line (whitespace only — the wording is not changed).` : `The numbered statements ${glued.join(", ")} run together in the question text and cannot be separated automatically (for example a table or a list without a lead-in). Put each statement or row on its own line by hand.`);
    // Page footer / printed annotation left inside the text ("[P.T.O.", "(3-A)", "KCSP-A-GMPK" — 2026-11-19 replay: these
    // passed every check on CMS 2024 scans). A whole line only; flagged, never removed here (the reader decides).
    {
      const where = [["question text", e.stem] as const, ...e.options.map((o) => [`option ${o.label}`, o.text] as const)]
        .flatMap(([at, text]) => (text ?? "").split("\n").filter((l) => STRONG_FOOTER(l.trim())).map((l) => `${at}: "${l.trim()}"`));
      if (where.length) addMore("EXTRACTION_UNCERTAIN", `Page header/footer text was read into the question (${where.slice(0, 3).join("; ")}) — remove it and compare with the original page.`);
    }
    // Statement-code options that cite a statement the text does not have ("1, 2 and 4" with three statements): a statement
    // was lost or merged with another in the source text (2026-11-05: a Word transcription merged statements 1 and 2 of
    // CMS 2024 Q105 and changed the options of Q70). Flagged for comparison with the original paper — never changed.
    {
      const stmts = statementsOf(e.stem);
      const index = (k: string) => (/^\d$/.test(k) ? Number(k) : ROMAN_INDEX[k] ?? 0);
      // Every statement 1..(highest cited) must be in the text — a lost first or middle statement counts too (2026-11-19
      // audit: CMS-GS Q8 lost statement 1 while 2–4 were present; the old "highest cited > highest present" missed it).
      if (statementCodeQuestion(e)) {
        // Letter codes ("B, F, G", "A, D, I" — CMS 2024 P-I Q25 triplets) are not Roman statements: with no statement in
        // the text, Roman citations count only when every capital code in the options is a Roman numeral.
        const letterCodes = e.options.some((o) => (o.text.match(/\b[A-Z]{1,4}\b/g) ?? []).some((t) => !/^[IVX]+$/.test(t)));
        const roman = stmts.length ? stmts.every((x) => /^[IVX]+$/.test(x.key)) : !letterCodes && !e.options.some((o) => /\b[1-9]\b/.test(o.text));
        const cited = Math.max(0, ...e.options.flatMap((o) => (roman ? [...o.text.matchAll(/\b([IVX]{1,4})\b/g)].map((m) => index(m[1])) : [...o.text.matchAll(/\b([1-9])\b/g)].map((m) => Number(m[1])))));
        const present = new Set(stmts.map((x) => index(x.key)));
        if (Array.from({ length: cited }, (_, i) => i + 1).some((n) => !present.has(n))) add("STATEMENT_COUNT_MISMATCH", `The options refer to statement ${roman ? Object.keys(ROMAN_INDEX).find((k) => ROMAN_INDEX[k] === cited) : cited}, but the question text has ${stmts.length} numbered statement(s) — one may be missing or merged with another. Compare the statements and options with the original paper.`);
      }
    }
    if (lowConf) add("EXTRACTION_UNCERTAIN", e.notes?.join(" ").slice(0, 300) || `Extraction confidence ${Math.round(conf * 100)}%.`);
    // Book jobs (Bulk PDF Sorter): findings of the book structure pass (lib/ai-import/book.ts).
    if (e.book) {
      if (e.book.fragment) add("BOOK_NOT_A_QUESTION", e.book.fragment);
      else {
        if (e.book.mixed) add("BOOK_MIXED_ITEM", `${e.book.mixed}${e.book.split ? ` Done automatically: the text before "Q${e.book.split.number ?? "?"}." was removed (kept as the original text) — confirm the split.` : ""}`);
        else if (e.book.split) add("BOOK_TEXT_SPLIT", `Text in front of the printed "Q${e.book.split.number ?? "?"}." was removed ("${e.book.split.removedText.slice(0, 80)}") and kept as the original text — confirm it is not part of the question.`);
        if (e.book.startMissing) add("BOOK_START_MISSING", "The first words and the number of this question are not on the page (the scan is cut off at the top). Type the start from another copy of the paper, or leave it out of the import.");
        if (e.number == null) add("BOOK_UNNUMBERED", `No printed question number was read. It is kept in its place on master PDF page ${e.book.masterPages.join(", ")}${e.book.session ? ` (${e.book.session})` : ""} — check it against the page.`);
        if (!e.book.session) add("BOOK_SESSION_UNKNOWN", "No exam session heading (e.g. “INICET NOV 2025”) was found before this question — set the exam and year by hand.");
        if (e.book.answerConflict) add("BOOK_ANSWER_CONFLICT", `${e.book.answerFrom ?? "The book's answer line differs"} — compare with the original page.`);
        if (e.book.explanationLinked === false) add("BOOK_EXPLANATION_MISPLACED", "The explanation text was found under a different question on the page — check it before use.");
      }
    }
    // Independent verification evidence (Agent B), kept on the original extraction.
    const ver = (q.data as unknown as ExtractedQuestion).verification;
    if (ver) {
      checks.push({ stage: 1, name: "Independent verification", passed: ver.agree, severity: ver.agree ? "INFO" : "WARNING", method: "AI", model: ver.model, detail: ver.agree ? "A different model read the same page independently and every compared field matched." : `A different model read the same page independently: ${ver.detail}.${q.editedData ? " (Compared with the original extraction; your correction is kept.)" : ""}` });
      if (!ver.agree) add("VERIFY_DISAGREES", `Independent read (${ver.model}): ${ver.detail}.`);
    }
    if (rescanWaiting.has(q.id)) add("RESCAN_PENDING", "A re-scan result is waiting: compare it with the current question and choose what to keep.");
    const nums = numbersByFile.get(q.fileId) ?? [];
    if (e.number !== null && e.number > 1 && !nums.includes(e.number - 1) && !(e.section && e.number === 1)) add("NUMBERING_GAP", `Q${e.number - 1} was not found before this question.`);
    // Question / option segmentation: a number read twice, an unjoined continuation, a placeholder text,
    // options that look merged with the next question or missing / repeated.
    if (e.number === null && e.printedNumber !== null && e.printedNumber !== undefined) add("NUMBER_CONFLICT", `Printed as Q${e.printedNumber}, but that number was already read elsewhere in this paper — set the right number (or reject the copy).`);
    if (/^cont/.test(e.label) && !q.editedData) add("QUESTION_TEXT_SUSPECT", "This is text that continues a question from the previous page and could not be joined to it — join it by hand (edit the question it belongs to) and reject this part.");
    const placeholder = placeholderStem(e.stem, e.instructions, q.figures.length > 0);
    if (placeholder && e.stem.trim()) add("QUESTION_TEXT_SUSPECT", placeholder);
    const optProblems = optionProblems(e.options, e.number);
    if (optProblems.length) addMore("EXTRACTION_UNCERTAIN", optProblems.join(" "));
    checks.push({ stage: 1, name: "Question segmentation", passed: !optProblems.length && !placeholder && !issues.has("NUMBER_CONFLICT") && !issues.has("QUESTION_TEXT_SUSPECT"), severity: issues.has("NUMBER_CONFLICT") || issues.has("QUESTION_TEXT_SUSPECT") ? "ERROR" : optProblems.length ? "WARNING" : "INFO", method: "DETERMINISTIC", detail: [issues.get("NUMBER_CONFLICT"), issues.get("QUESTION_TEXT_SUSPECT"), ...optProblems].filter(Boolean).join(" ") || `Question number, text and ${e.options.length} option(s) are consistent.` });
    // Figures
    // An explanation picture (book solution) is not the question's own image.
    const figs = q.figures.filter((f) => f.owner !== "EXPLANATION");
    const missingFig = figs.filter((f) => f.mappingStatus === "MISSING");
    const uncertainFig = figs.filter((f) => f.mappingStatus === "UNCERTAIN" && !f.confirmedById);
    if (missingFig.length) add("IMAGE_MISSING", `${missingFig.length} figure(s) could not be extracted.`);
    if (uncertainFig.length) {
      const reasons = [...new Set(uncertainFig.map((f) => (f.box as { reason?: string } | null)?.reason).filter((r): r is string => !!r))];
      add("IMAGE_MAPPING_UNCERTAIN", `${uncertainFig.length} figure(s) need their question/option confirmed.${reasons.length ? ` ${reasons.join(" ")}` : ""}`.slice(0, 600));
    }
    // Only an explicit pointer to a visual counts; it blocks only when the source could hold an uncaptured image —
    // a source without any embedded image gets a reviewable flag (an administrator decides), never a blocking one.
    // "Confirm text-only, no image needed" (an administrator's decision on this exact content) answers a figure POINTER
    // in the text; it never answers an embedded image that failed to extract (MISSING), which stays blocking.
    const textOnly = textOnlyConfirmed(q, e) && !missingFig.length;
    const pointsAtFigure = MENTIONS_FIGURE.test(e.stem) && figs.length === 0 && !textOnly;
    const mentionsFigure = pointsAtFigure && sourceMayHoldImage(fileFacts.get(q.fileId), q.pages);
    if (mentionsFigure) add("IMAGE_MISSING", "The question refers to a figure, but no figure was found.");
    else if (pointsAtFigure) add("IMAGE_REFERENCE_UNCERTAIN", "The question text points at a figure, but its source file has no embedded image. Check whether an image is really needed: upload it, or confirm the question as text-only.");
    for (const o of e.options) if (!o.text.trim() && !figs.some((f) => f.owner === "OPTION" && f.optionLabel === o.label && f.mappingStatus !== "MISSING")) add("OPTIONS_INCOMPLETE", `Option ${o.label} has neither text nor an image.`);
    checks.push({ stage: 1, name: "Figures", passed: !missingFig.length && !uncertainFig.length && !pointsAtFigure, severity: missingFig.length || mentionsFigure ? "ERROR" : uncertainFig.length || pointsAtFigure ? "WARNING" : "INFO", method: textOnly ? "ADMIN_DECISION" : "DETERMINISTIC", detail: textOnly && !figs.length ? "Text-only: an administrator confirmed that no image is needed." : figs.length ? figs.map((f) => `${f.owner === "OPTION" ? `option ${f.optionLabel}` : f.owner.toLowerCase()} (${f.source.toLowerCase()}, ${f.mappingStatus.toLowerCase()})`).join(", ") : mentionsFigure ? "Refers to a figure; none found." : pointsAtFigure ? "Points at a figure; the source file has no embedded image (reviewable)." : "No figures." });

    // Stage 2 — structure & subject
    let type = e.type;
    if (type === "OTHER" && e.options.length === 4) type = "SINGLE_CORRECT";
    if (!IMPORTABLE.has(type)) {
      if (type === "OTHER") add("OPTIONS_INCOMPLETE", "The question structure was not recognized.");
      else add("UNSUPPORTED_TYPE", type === "FIVE_OPTIONS" ? `${e.options.length} options — the Question Bank holds exactly four (A–D).` : `${type.replace(/_/g, " ").toLowerCase()} questions cannot be stored by the current Question Bank.`);
    } else if (e.options.length !== 4) {
      if (e.options.length < 4 && conf >= 0.85) add("UNSUPPORTED_TYPE", `${e.options.length} options printed — the Question Bank holds exactly four (A–D).`);
      else add("OPTIONS_INCOMPLETE", `${e.options.length} option(s) found; four are needed.`);
    }
    if (type === "MATCH_THE_FOLLOWING" && (!e.listI?.length || !e.listII?.length)) checks.push({ stage: 2, name: "Match lists", passed: false, severity: "WARNING", method: "DETERMINISTIC", detail: "Lists were not separated; they stay in the question text and the question imports as single-correct." });
    // Original page reading vs extracted text (never corrected automatically; a person compares with the page).
    if (!q.editedData) {
      if (e.method === "LOCAL_OCR" && e.ocr?.lowLines.length) add("OCR_UNCERTAIN", `OCR is unsure of ${e.ocr.lowLines.length} line(s): ${e.ocr.lowLines.slice(0, 3).map((x) => `“${x.text.slice(0, 60)}”`).join(", ")} — compare them with the page.`);
      const diff = e.sourceCheck ? sourceDiffSummary(e.sourceCheck) : null;
      if (diff) add("SOURCE_TEXT_MISMATCH", `The extracted text differs from the page's own reading: ${diff}. Compare with the page; nothing was changed automatically.`);
      if (e.stemHasOptions) add("STEM_HAS_OPTIONS", "The question text still contains option lines — remove them from the question text (the options are kept separately).");
    }
    // Hindi + English pair (bilingual exams only): missing, mismatched or uncertain → review, never merged silently.
    // Structure options: students see the cropped image; the AI formula is alt text only and never treated as verified.
    // A formula whose atoms differ from the reader's description of that image is flagged for a person.
    const formulaVsImage = e.options.flatMap((o) => {
      if (!structureOnlyText(o.text)) return [];
      const d = q.figures.filter((f) => f.owner === "OPTION" && f.optionLabel === o.label && f.description).map((f) => atomCountDiff(o.text, f.description!)).find(Boolean);
      return d ? [`option ${o.label} (${d})`] : [];
    });
    if (formulaVsImage.length) add("OPTION_FORMULA_IMAGE_DIFFERS", `The formula text and the image description differ for ${formulaVsImage.join("; ")}. Students see the image; check that each image is the printed structure (the formula text is kept as alt text only).`.slice(0, 600));
    if (bilingual) for (const f of bilingualFindings(e, new Set(q.figures.filter((f) => f.owner === "OPTION" && f.optionLabel && f.mappingStatus !== "MISSING").map((f) => f.optionLabel!)))) add(f.code, f.detail);
    // Formulas (the Hindi version's formulas render the same way, so they are checked too)
    const richText = [e.stem, ...e.options.map((o) => o.text), ...(e.listI ?? []).map((x) => x.text), ...(e.listII ?? []).map((x) => x.text), ...(e.hi ? [e.hi.stem, ...e.hi.options.map((o) => o.text)] : [])];
    const formulaWarnings = e.contentFormat === "RICH_V1" ? richText.flatMap((t, i) => lintRichSource(t, i === 0 ? "Question" : `Part ${i}`).warnings) : richText.some((t) => looksRich(t)) ? ["Formula markup in a plain question would show literally."] : [];
    if (formulaWarnings.length) add("FORMULA_ISSUE", formulaWarnings[0].slice(0, 300));
    // Control characters = a LaTeX command eaten in transport (FSO 2019 Q63/Q136/Q139). Re-checked after admin edits too.
    // Instructions, passage and explanation enter the Question Bank too (prefixed to the stem / stored), so they are scanned as well (Agent 7 D3).
    const damaged = [...richText, e.instructions ?? "", e.passage ?? "", e.hints?.explanation ?? ""].map((t) => controlCharFindings(t)).filter((f) => f.spots.length);
    if (damaged.length) add("FORMULA_TEXT_CORRUPT", `Hidden control characters in the text (a lost LaTeX backslash): ${damaged.flatMap((f) => f.spots).slice(0, 3).map((s) => `“${s}”`).join(", ")}. Correct the text (Edit or a re-scan); it cannot be approved as it is.${damaged[0].suggestion ? ` Suggested: “${damaged[0].suggestion.slice(0, 200)}”.` : ""}`.slice(0, 600));
    // Formula question read without a vision model, or with symbols the reader could not read: a person checks it against the page.
    const formulaHeavy = richText.some((t) => /\$|\\ce\{/.test(t) || notationRisk(t).length > 0);
    const chem = richText.flatMap(unbalancedChemistry);
    const whyManual = e.unreadable.length ? `with unreadable symbols (${e.unreadable.join("; ").slice(0, 160)})` : chem.length ? `with unbalanced brackets in chemistry (${chem.slice(0, 2).join(", ")})` : formulaWarnings.length ? "with a formula that does not render" : e.method === "LOCAL_OCR" ? "read by local OCR" : e.method === "LOCAL_PDF" ? "read by the PDF text layer" : null;
    if (!q.editedData && formulaHeavy && whyManual)
      add("FORMULA_NEEDS_MANUAL_VERIFICATION", `Formula question ${whyManual} — compare every formula with the page, then approve this question on its own page (valid formula markup is not proof).`);
    // Digits, signs and exponents compared with the source (never corrected automatically).
    if (!q.editedData) {
      if (e.contentFormat !== "RICH_V1") {
        const flat = richText.map((t) => lostSuperscript(t)).find(Boolean);
        if (flat) addMore("FORMULA_ISSUE", `"${flat}" looks like a power of ten that lost its superscript — write it as a formula (e.g. $3 \\times 10^{8}$) if that is what is printed.`);
      }
      if (e.method === "AI_VISION") {
        const missingNums = e.pages.flatMap((pg) => numbersMissingFromSource(richText, textLayers.get(`${q.fileId}:${pg}`) ?? null));
        if (missingNums.length && e.pages.every((pg) => textLayers.has(`${q.fileId}:${pg}`))) addMore("FORMULA_ISSUE", `Number(s) ${[...new Set(missingNums)].slice(0, 6).join(", ")} in the extracted text do not appear on the source page — check digits, signs and exponents against the page.`);
      }
      // Only a formula question (rich content with TeX in the text) gets FORMULA_ISSUE for a number / symbol difference; on
      // plain text (e.g. statement numbers "1 2 3" kept by one read only, 86/86 on the CMS scans) it stays VERIFY_DISAGREES.
      if (ver?.fields.some((f) => f.endsWith(" numbers")) && e.contentFormat === "RICH_V1" && richText.some((t) => /[$\\]/.test(t))) addMore("FORMULA_ISSUE", `The independent read has different numbers / symbols (${ver.detail.slice(0, 200)}).`);
    }
    checks.push({ stage: 2, name: "Structure", passed: IMPORTABLE.has(type) && e.options.length === 4 && !formulaWarnings.length, severity: IMPORTABLE.has(type) && e.options.length === 4 ? (formulaWarnings.length ? "WARNING" : "INFO") : "ERROR", method: "DETERMINISTIC", detail: `${type.replace(/_/g, " ").toLowerCase()}, ${e.options.length} options, ${e.contentFormat === "RICH_V1" ? "with formulas" : "plain text"}${formulaWarnings.length ? ` — ${formulaWarnings[0].slice(0, 160)}` : ""}` });

    // Subject / topic (existing ids only)
    const loc = local.get(q.id);
    const aiFail = aiOutcome.get(q.id);
    let subjectId = q.subjectId;
    let topicId = q.topicId;
    let subTopicId = q.subTopicId;
    let taxConf = q.taxonomyConfidence;
    let taxSource = q.taxonomySource;
    if (!q.taxonomySource?.startsWith("admin")) {
      if (job.paperType === AiImportPaperType.SINGLE_SUBJECT && job.subjectId) {
        subjectId = job.subjectId;
        taxSource = "selected subject";
      } else if (sectionSubject.has(q.id) && !q.approvedById) {
        const sec = sectionSubject.get(q.id)!;
        // A topic filed under another subject cannot stay with the printed section's subject.
        if (subjectId !== sec) {
          topicId = null;
          subTopicId = null;
          taxConf = null;
        }
        if (subjectId !== sec || !topicId) taxSource = e.method === "SHEET" ? "source column" : "printed section";
        subjectId = sec;
      }
      if (e.hints?.topic && subjectId) {
        const t = subjectById.get(subjectId)?.topics.find((x) => taxonomyNameKey(x.name) === taxonomyNameKey(e.hints!.topic!));
        if (t) {
          topicId = t.id;
          taxConf = 1;
          taxSource = "source column";
        }
      }
      // The free local classifier (exam taxonomy + reviewed evidence + confirmed examples) fills what is still open.
      if (loc && (loc.status === "CLASSIFIED" || loc.status === "SUBJECT_ONLY") && loc.subjectId) {
        if (!subjectId) {
          subjectId = loc.subjectId;
          taxSource = loc.method === "confirmed example" ? "confirmed example" : "local classifier";
          taxConf = loc.subjectConfidence;
        }
        if (!topicId && loc.topicId && loc.subjectId === subjectId) {
          topicId = loc.topicId;
          taxConf = loc.topicConfidence;
          taxSource = loc.method === "confirmed example" ? "confirmed example" : "local classifier";
          if (!subTopicId && loc.subTopicId) subTopicId = loc.subTopicId;
        }
      }
      if (sectionSubject.has(q.id) && q.approvedById && subjectId && sectionSubject.get(q.id) !== subjectId) add("SECTION_SUBJECT_DIFFERS", `The paper prints this question under “${e.hints?.subject}” (${subjectById.get(sectionSubject.get(q.id)!)?.name ?? "another subject"}), but it was approved with ${subjectById.get(subjectId)?.name ?? "another subject"} — kept as approved; check it.`);
      if (loc) checks.push({ stage: 2, name: "Local classification", passed: loc.status === "CLASSIFIED", severity: loc.status === "CLASSIFIED" ? "INFO" : "WARNING", method: "DETERMINISTIC", detail: loc.reason.slice(0, 600) });
      const ai = classifyResults.get(q.id);
      if (ai) {
        // The paper's own subject (selected subject / printed heading) is kept; a confident classifier that disagrees is reported.
        if (subjectId && ai.subject && ai.subject !== subjectId && ai.confidence >= SUBJECT_MISMATCH_CONFIDENCE && taxSource !== "printed section") {
          add("SUBJECT_MISMATCH", `The classifier (${ai.explanation}) files this question under ${subjectById.get(ai.subject)?.name ?? "another subject"}, not ${subjectById.get(subjectId)?.name ?? "the paper's subject"} — check the subject.`);
          checks.push({ stage: 2, name: "Subject check", passed: false, severity: "WARNING", method: "AI", model: ai.model, detail: `The classifier thinks this question belongs to ${subjectById.get(ai.subject)?.name ?? "another subject"}, not the selected subject.` });
        } else if (subjectId && ai.subject && ai.subject !== subjectId && ai.confidence >= SUBJECT_MISMATCH_CONFIDENCE && taxSource === "printed section" && loc?.subjectId === ai.subject && loc.subjectConfidence >= LOCAL_SUBJECT_MIN) {
          // The printed section's subject is kept, but two INDEPENDENT classifiers agreeing on another subject is reported
          // (audit 2026-11-11: a heading mapped to one subject silenced every disagreement).
          add("SUBJECT_MISMATCH", `Printed under “${e.hints?.subject ?? "a section heading"}” (${subjectById.get(subjectId)?.name ?? "the section's subject"}), but both the AI classifier (${Math.round(ai.confidence * 100)}%) and the local classifier (${Math.round(loc.subjectConfidence * 100)}%) file it under ${subjectById.get(ai.subject)?.name ?? "another subject"} — check the subject.`);
          checks.push({ stage: 2, name: "Subject check", passed: false, severity: "WARNING", method: "AI", model: ai.model, detail: `Section subject ${subjectById.get(subjectId)?.name ?? "?"}; both classifiers: ${subjectById.get(ai.subject)?.name ?? "?"}.` });
        }
        if (!subjectId && ai.subject) {
          subjectId = ai.subject;
          taxSource = `AI (${ai.model})`;
          taxConf = ai.confidence;
        }
        const t = ai.topic ? topicById.get(ai.topic) : undefined;
        if (t && subjectId && t.subjectId === subjectId && !topicId) {
          topicId = t.id;
          taxConf = ai.confidence;
          taxSource = `AI (${ai.model})`;
          const st = ai.subTopic ? t.subTopics.find((x) => x.id === ai.subTopic) : undefined;
          if (st && !subTopicId) subTopicId = st.id;
        }
        checks.push({ stage: 2, name: "Classification evidence", passed: !ai.rejected, severity: ai.subject ? "INFO" : "WARNING", method: "AI", model: ai.model, detail: ai.explanation.slice(0, 600) });
      }
      if (aiFail) checks.push({ stage: 2, name: "Classification evidence", passed: false, severity: "WARNING", method: "AI", model: aiFail.model, detail: `No result: ${aiFail.detail}`.slice(0, 600) });
    }
    if (q.taxonomySource?.startsWith("admin") && sectionSubject.has(q.id) && subjectId && sectionSubject.get(q.id) !== subjectId) add("SECTION_SUBJECT_DIFFERS", `The paper prints this question under “${e.hints?.subject}” (${subjectById.get(sectionSubject.get(q.id)!)?.name ?? "another subject"}); an administrator chose ${subjectById.get(subjectId)?.name ?? "another subject"} — kept as chosen; check it.`);
    // Only records of this exam's own hierarchy are kept (Exam → Subject → Topic → Subtopic): an id that is not
    // (or no longer) part of it, or a topic outside its subject, is cleared and reported — never saved.
    const invalidTax: string[] = [];
    if (subjectId && !subjectById.has(subjectId)) {
      invalidTax.push("the subject is not part of this exam");
      subjectId = null;
    }
    if (topicId && (!topicById.has(topicId) || topicById.get(topicId)!.subjectId !== subjectId)) {
      invalidTax.push(topicById.has(topicId) ? "the topic belongs to another subject" : "the topic is not part of this exam");
      topicId = null;
      taxConf = null;
    }
    if (subTopicId && (!subTopicById.has(subTopicId) || subTopicById.get(subTopicId)!.topicId !== topicId)) {
      invalidTax.push(subTopicById.has(subTopicId) ? "the subtopic belongs to another topic" : "the subtopic is not part of this exam");
      subTopicId = null;
    }
    if (invalidTax.length) {
      checks.push({ stage: 2, name: "Taxonomy validity", passed: false, severity: "WARNING", method: "DETERMINISTIC", detail: `Cleared: ${invalidTax.join("; ")}. Choose the subject / topic again.` });
      await logEvent(job.id, "TAXONOMY_CLEARED", `Q${q.sourceLabel}: ${invalidTax.join("; ")} — cleared (only this exam's own subjects, topics and subtopics are kept).`, { questionId: q.id, cleared: { subjectId: q.subjectId, topicId: q.topicId, subTopicId: q.subTopicId } });
    }
    // Why a subject / topic is missing, kept apart: missing configuration, too little text (an extraction problem),
    // a classifier failure (no answer — never a judgement) or a genuinely uncertain question.
    const aiUsed = classifyResults.get(q.id);
    const localWhy = loc ? loc.reason : null;
    let kind: ClassificationRecord["kind"] = "ok";
    let why = "";
    if (!subjectId) {
      if (!taxonomy.length) {
        kind = "missing_taxonomy";
        why = "This exam has no subjects configured (Admin → Exams → Syllabus) — missing configuration: nothing can be assigned until the exam's own subjects are linked. No other exam's taxonomy is used.";
      } else if (loc?.status === "INSUFFICIENT_TEXT") {
        kind = "text_incomplete";
        why = `Not classified — ${loc.reason.replace(/^not classified: /, "")}. Correct the question text first (an extraction problem, not a taxonomy one).`;
      } else if (aiFail && !aiUsed) {
        kind = "engine_failure";
        why = `The AI classifier gave no usable answer for this question (${aiFail.detail}). The free classifier was not sure either: ${localWhy ?? "not run"}. This is a classification-engine failure, not a judgement — re-classify, or set the subject in Review Exceptions.`;
      } else {
        kind = "uncertain";
        why = `No subject of this exam fits reliably: ${localWhy ?? "the free classifier did not run"}${aiUsed?.rejected ? `; AI classifier (${aiUsed.model}): ${aiUsed.rejected}` : !settings.aiEnabled || !settings.models.classify ? "; AI classification is off" : ""}. Set it in Review Exceptions.`;
      }
      add(kind === "engine_failure" ? "CLASSIFICATION_FAILED" : "SUBJECT_UNKNOWN", why.slice(0, 600));
    }
    const topicSure = !!topicId && (taxConf ?? 0) >= settings.verification.topicMinConfidence;
    // An unknown subject already says it all; the topic flag is about a known subject (an optional subtopic is never flagged).
    if (subjectId && !topicSure) {
      const subj = subjectById.get(subjectId);
      const topicWhy = topicId
        ? `Topic confidence ${Math.round((taxConf ?? 0) * 100)}% (below ${Math.round(settings.verification.topicMinConfidence * 100)}%).`
        : subj && !subj.topics.length
          ? `${subj.name} has no topics configured for this exam — missing configuration (Admin → Exams → Syllabus).`
          : aiFail && !aiUsed
            ? `No topic: the AI classifier gave no usable answer (${aiFail.detail}); the free classifier: ${localWhy ?? "not run"}.`
            : `No topic of ${subj?.name ?? "the subject"} fits reliably: ${localWhy ?? "not classified"}${aiUsed?.rejected ? `; AI classifier: ${aiUsed.rejected}` : ""}.`;
      if (kind === "ok") kind = subj && !subj.topics.length ? "missing_taxonomy" : aiFail && !aiUsed && !topicId ? "engine_failure" : "uncertain";
      why = topicWhy;
      add("TOPIC_UNCERTAIN", topicWhy.slice(0, 600));
    }
    if (q.taxonomySource?.startsWith("admin")) kind = "admin";
    const record: ClassificationRecord = {
      at: new Date().toISOString(),
      kind,
      subjectId,
      topicId,
      subTopicId,
      confidence: taxConf ?? null,
      source: taxSource ?? null,
      reason: (kind === "ok" || kind === "admin" ? (q.taxonomySource?.startsWith("admin") ? "Chosen by an administrator." : taxSource === "selected subject" ? `The paper's selected subject${topicId ? `; topic: ${loc?.topicId === topicId ? loc.reason : aiUsed?.explanation ?? taxSource}` : ""}` : taxSource === "source column" ? "Printed in the source file's subject / topic column." : loc && (taxSource === "local classifier" || taxSource === "confirmed example") ? loc.reason : aiUsed ? aiUsed.explanation : (taxSource ?? "")) : why).slice(0, 700),
      local: loc ? { status: loc.status, subjectId: loc.subjectId, topicId: loc.topicId, subTopicId: loc.subTopicId, subjectConfidence: loc.subjectConfidence, topicConfidence: loc.topicConfidence, method: loc.method, reason: loc.reason.slice(0, 500), candidates: loc.candidates, evidenceQuestions } : (q.data as unknown as ExtractedQuestion).classification?.local ?? null,
      ai: aiUsed ? { model: aiUsed.model, status: aiUsed.rejected && !aiUsed.subject ? "REJECTED" : "USED", detail: aiUsed.explanation.slice(0, 400), subjectId: aiUsed.subject ?? null, topicId: aiUsed.topic ?? null, subTopicId: aiUsed.subTopic ?? null, confidence: aiUsed.confidence } : aiFail ? { model: aiFail.model, status: aiFail.status, detail: aiFail.detail.slice(0, 400) } : null,
    };
    checks.push({ stage: 2, name: "Subject & topic", passed: !!subjectId && topicSure, severity: !subjectId ? "ERROR" : topicSure ? "INFO" : "WARNING", method: taxSource?.startsWith("AI") ? "AI" : taxSource?.startsWith("admin") ? "ADMIN" : "DETERMINISTIC", detail: `${subjectId ? subjectById.get(subjectId)?.name ?? "?" : "no subject"} › ${topicId ? topicById.get(topicId)?.name ?? "?" : "no topic"}${subTopicId ? ` › ${subTopicById.get(subTopicId)?.name ?? "?"}` : ""}${taxSource ? ` (${taxSource})` : ""}` });

    // Stage 3 — answer
    let answerStatus: AiImportAnswerStatus = AiImportAnswerStatus.KEY_MISSING;
    let official: string[] = [];
    let officialRaw: string | null = null;
    let officialPage: number | null = null;
    let finalAnswer: string[] = q.answerConfirmedById ? q.finalAnswer : [];
    const matchedKey = keyFor.get(q.id);
    const wrongKeyFile = matchedKey?.rows.map((r) => keyFileOfRow.get(r.id) ?? "").find((f) => wrongKeyFiles.has(f));
    const unconfirmed = !!wrongKeyFile && unconfirmedKeyFiles.has(wrongKeyFile);
    const wrongKey = wrongKeyFile ? `${unconfirmed ? "Key Not Confirmed — Confirm Key (Answer key panel) if it belongs to this paper. " : ""}${wrongKeyFiles.get(wrongKeyFile)}` : undefined;
    const key = wrongKey ? undefined : matchedKey;
    if (wrongKey) {
      // Kept for reference only: never an official answer of this paper. An unknown identity is UNVERIFIED, not a mismatch.
      answerStatus = unconfirmed ? AiImportAnswerStatus.UNVERIFIED : AiImportAnswerStatus.KEY_MISMATCH;
      officialRaw = matchedKey!.rows.map((r) => r.rawValue).join(" / ");
      officialPage = matchedKey!.rows[0].page;
      add("ANSWER_KEY_PAPER_MISMATCH", wrongKey);
      checks.push({ stage: 3, name: "Official answer key", passed: false, severity: "ERROR", method: "DETERMINISTIC", detail: `${wrongKey} Its value for this number ("${officialRaw}") is not used.` });
    }
    if (key) {
      // Kept as printed; compared without brackets / spaces ("(1)" and "1" are the same answer).
      const distinct = [...new Set(key.rows.map((r) => r.rawValue.toUpperCase().replace(/[()\s]/g, "")))];
      officialRaw = key.rows.map((r) => r.rawValue).join(" / ");
      officialPage = key.rows[0].page;
      await prisma.aiImportKeyEntry.updateMany({ where: { id: { in: key.rows.map((r) => r.id) } }, data: { matchedQuestionId: q.id, status: key.rows.length > 1 ? "DUPLICATE" : "OK" } });
      if (distinct.length > 1) {
        answerStatus = AiImportAnswerStatus.AMBIGUOUS_MAPPING;
        add("ANSWER_AMBIGUOUS", `The key lists this question ${key.rows.length} times with different answers (${officialRaw}).`);
      } else if (WITHDRAWN.test(distinct[0])) {
        answerStatus = AiImportAnswerStatus.WITHDRAWN;
        add("POSSIBLE_WITHDRAWN", `The official key marks this question "${distinct[0]}" (dropped / bonus).`);
        await prisma.aiImportKeyEntry.updateMany({ where: { id: { in: key.rows.map((r) => r.id) } }, data: { status: "WITHDRAWN" } });
      } else {
        const parsedKey = parseKeyAnswer(key.rows[0].rawValue, printedLabels);
        if (!parsedKey.labels || parsedKey.labels.some((l) => !optionLabels.includes(l))) {
          answerStatus = /\bor\b/i.test(key.rows[0].rawValue) ? AiImportAnswerStatus.AMBIGUOUS_MAPPING : AiImportAnswerStatus.KEY_MISMATCH;
          add(answerStatus === AiImportAnswerStatus.AMBIGUOUS_MAPPING ? "ANSWER_AMBIGUOUS" : "ANSWER_MISMATCH", parsedKey.problem ?? `The key value "${distinct[0]}" is not one of this question's options.`);
        } else {
          official = parsedKey.labels;
          answerStatus = AiImportAnswerStatus.OFFICIAL_MATCHED;
          if (official.length > 1 && type !== "MULTIPLE_CORRECT") {
            answerStatus = AiImportAnswerStatus.AMBIGUOUS_MAPPING;
            add("ANSWER_AMBIGUOUS", `The key gives several answers (${official.join(", ")}) for a single-correct question.`);
          } else if (official.length === 1 && type === "MULTIPLE_CORRECT" && statementCodeQuestion(e)) {
            // "Select the answer using the code": one code option is the answer — single-correct, as the key says.
            type = "SINGLE_CORRECT";
            checks.push({ stage: 3, name: "Question type", passed: true, severity: "INFO", method: "DETERMINISTIC", detail: "Statement-code question: the official key gives one code option, so it is single-correct." });
          } else if (official.length === 1 && type === "MULTIPLE_CORRECT") {
            // Never silently stored as a multiple-correct answer, never changed: the type or the key needs a decision.
            answerStatus = AiImportAnswerStatus.AMBIGUOUS_MAPPING;
            add("ANSWER_TYPE_CONFLICT", `The official key gives one answer (${official[0]}) but the question is marked multiple-correct — check the question type, or confirm the answer by hand. The official key is kept as printed.`);
          } else if (e.printedAnswer.length && !sameSet(printedAnswerForKey(e, printedLabels), official)) {
            answerStatus = AiImportAnswerStatus.KEY_MISMATCH;
            add("ANSWER_MISMATCH", `The paper prints ${printedAnswerForKey(e, printedLabels).join(", ")} but the official key says ${official.join(", ")}.`);
          }
        }
      }
      checks.push({ stage: 3, name: "Official answer key", passed: answerStatus === AiImportAnswerStatus.OFFICIAL_MATCHED, severity: answerStatus === AiImportAnswerStatus.OFFICIAL_MATCHED ? "INFO" : "ERROR", method: "DETERMINISTIC", detail: `Key "${officialRaw}"${officialPage ? ` (key page ${officialPage})` : ""}, matched ${key.method}.` });
      if (!q.answerConfirmedById && answerStatus === AiImportAnswerStatus.OFFICIAL_MATCHED) finalAnswer = official;
    } else if (!wrongKey) {
      const notApplied = keyNotApplied.get(q.id);
      const unsafeWhy = anyKey ? unsafeKeyQuestions.get(q.id) : undefined;
      // The key value stays visible to the reviewer (never applied): "Key entry 19 = C found but not applied: <reason>".
      const unsafe = unsafeWhy && notApplied ? `Key entry ${notApplied[0].section ? `${notApplied[0].section}#` : ""}${notApplied[0].sourceNumber} = ${notApplied.map((r) => r.rawValue).join(" / ")} found but not applied: ${unsafeWhy}` : unsafeWhy;
      if (unsafe) {
        answerStatus = AiImportAnswerStatus.AMBIGUOUS_MAPPING;
        add("ANSWER_AMBIGUOUS", unsafe);
      }
      checks.push({ stage: 3, name: "Official answer key", passed: false, severity: "WARNING", method: "DETERMINISTIC", detail: unsafe ?? ([...incompleteKeys.values()][0] ?? unreadKeyDetail ?? (anyKey ? "The answer key has no entry for this question." : "No answer key uploaded for this paper.")) });
      // Owner decision 2, 2026-11-05: only the official key (or an administrator's confirmation) verifies an answer.
      // A printed answer in the paper is kept as a proposal; an AI opinion — or two AI opinions agreeing — never becomes
      // the answer, and an answer key that is missing or could not be read never triggers an AI substitute.
      const printed = e.printedAnswer;
      const keyUnread = unreadKeyFiles.length ? `The answer key ${unreadKeyFiles.map((f) => `“${f}”`).join(", ")} could not be read, so no official answer is available — no answer was substituted.` : null;
      if (printed.length) {
        answerStatus = AiImportAnswerStatus.UNVERIFIED;
        if (!q.answerConfirmedById) finalAnswer = printed;
      } else if (e.printedAnswerRaw && PRINTED_DROPPED.test(e.printedAnswerRaw)) {
        // The paper itself prints the question as dropped ("► Official Answer: Question Dropped (X)"): never answered.
        answerStatus = AiImportAnswerStatus.WITHDRAWN;
        add("POSSIBLE_WITHDRAWN", `The paper prints “${e.printedAnswerRaw.trim().slice(0, 80)}” for this question (dropped / bonus).`);
      } else if (!unsafe) {
        answerStatus = AiImportAnswerStatus.UNVERIFIED;
      }
      if (answerStatus === AiImportAnswerStatus.UNVERIFIED)
        add(
          "ANSWER_UNVERIFIED",
          [
            printed.length ? `Answer ${printed.join(", ")} is printed in the paper but not confirmed by an official key.` : keyUnread ?? (anyKey ? "The answer key has no entry for this question." : "No official answer key for this paper."),
            q.aiAnswer.length ? `An AI opinion (${q.aiAnswer.join(", ")}, ${q.aiAnswerModel ?? "AI"}) is shown for reference only — it is not an answer.` : "",
            "Confirm the answer by hand, or upload the official key.",
          ].filter(Boolean).join(" ")
        );
    }
    // An administrator's answer that contradicts the official key is never settled silently (2026-11-05: Q119 was set to B
    // by hand while the official key says D): the administrator's value is kept, the conflict blocks Ready until resolved.
    const adminVsKey = !!q.answerConfirmedById && official.length > 0 && q.finalAnswer.length > 0 && !sameSet(q.finalAnswer, official);
    if (adminVsKey) add("ANSWER_MISMATCH", `An administrator set the answer to ${q.finalAnswer.join(", ")}, but the official key says ${official.join(", ")}${officialPage ? ` (key page ${officialPage})` : ""}. Check it and set the answer again (the official key is shown; nothing was changed).`);
    // When the official key matched, it decides the answer: a differing AI opinion is shown for reference only and raises
    // no flag (2026-11-06, owner Sprint A item 5). It is still flagged where the key entry could not be applied.
    const keyDecided = answerStatus === AiImportAnswerStatus.OFFICIAL_MATCHED;
    if (q.aiAnswer.length && official.length && !sameSet(q.aiAnswer, official) && !keyDecided) add("AI_OPINION_DIFFERS", `AI opinion ${q.aiAnswer.join(", ")} (${q.aiAnswerModel}) differs from the official key ${official.join(", ")}. The official key is kept.`);
    if (q.aiAnswer.length) checks.push({ stage: 3, name: "Independent AI opinion", passed: keyDecided || !official.length || sameSet(q.aiAnswer, official), severity: official.length && !sameSet(q.aiAnswer, official) && !keyDecided ? "WARNING" : "INFO", method: "AI", model: q.aiAnswerModel, detail: `AI suggests ${q.aiAnswer.join(", ")} (confidence ${Math.round((q.aiAnswerConfidence ?? 0) * 100)}%) — an opinion, never an official answer.${keyDecided && !sameSet(q.aiAnswer, official) ? ` The official key (${official.join(", ")}) decides this question; the opinion is shown for reference only.` : ""}` });
    const typeOk = (labels: string[]) => (type === "MULTIPLE_CORRECT" ? labels.length >= 2 : labels.length === 1);
    if (!finalAnswer.length || !typeOk(finalAnswer)) {
      if (!issues.has("ANSWER_UNVERIFIED") && !issues.has("ANSWER_AMBIGUOUS") && !issues.has("ANSWER_MISMATCH") && !issues.has("POSSIBLE_WITHDRAWN") && !issues.has("ANSWER_KEY_PAPER_MISMATCH") && !issues.has("ANSWER_TYPE_CONFLICT")) add("ANSWER_MISSING", finalAnswer.length ? `The answer (${finalAnswer.join(", ")}) does not fit a ${type.replace(/_/g, " ").toLowerCase()} question.` : "No usable answer (no key entry, nothing printed in the paper).");
      if (finalAnswer.length && !typeOk(finalAnswer)) finalAnswer = [];
    }

    // Paper memory (confirmed rules of this paper / exam, no AI): a question showing a known printed-format fact or a
    // known extraction error of its paper is flagged for review — never changed.
    if (memRules.length) {
      const found = memoryFindings(memRules, mem.paper, e, { aiRead: /^AI/.test(e.method ?? ""), officialAnswer: answerStatus === AiImportAnswerStatus.OFFICIAL_MATCHED, finalAnswer, subjectName: subjectId ? (subjectById.get(subjectId)?.name ?? null) : null, fileSha256: fileRows.find((f) => f.id === q.fileId)?.sha256 ?? null });
      for (const f of found) addMore("FORMAT_DEVIATION", f.detail);
      checks.push({ stage: 1, name: "Paper memory", passed: !found.length, severity: found.length ? "WARNING" : "INFO", method: "DETERMINISTIC", detail: found.length ? found.map((f) => f.detail).join(" · ").slice(0, 900) : `${memRules.length} confirmed rule(s) of ${mem.paper ?? "this exam"} checked — nothing found.` });
    }

    // Stage 4 — final audit: duplicates
    let duplicateOf: string | null = null;
    let dupKind: string | null = null;
    let dupScore: number | null = null;
    const norm = dupText(e);
    const mine = new Set(figs.flatMap((f) => [f.mediaSha256, f.originalSha256].filter((x): x is string => !!x)));
    const exactHit = exactIndex.get(norm);
    const imageNote = exactHit ? imageDifference(mine, exactHit.images) : null;
    // Same words, different picture (two ECG / X-ray questions with one stem): not a duplicate — a review flag.
    const exact = imageNote ? undefined : exactHit;
    if (imageNote) add("DUPLICATE_IMAGE_DIFFERS", `Same text as existing question ${exactHit!.code}, but ${imageNote} — probably a different image question; compare the images before deciding.`);
    if (exact) {
      duplicateOf = exact.id;
      dupKind = "EXACT";
      dupScore = 1;
      add("DUPLICATE_EXISTING", `Same text as existing question ${exact.code}.`);
    } else {
      const sh = shingles(norm);
      let best: { id: string; code: string; s: number } | null = null;
      for (const x of existingShingles) {
        const s = similarity(sh, x.sh);
        if (s >= settings.verification.nearDuplicateAt && (!best || s > best.s)) best = { id: x.id, code: x.code, s };
      }
      if (best && !imageNote) {
        duplicateOf = best.id;
        dupKind = "NEAR";
        dupScore = best.s;
        const differs = imageDifference(mine, existingShingles.find((x) => x.id === best!.id)!.images);
        add("DUPLICATE_NEAR", `${Math.round(best.s * 100)}% similar to existing question ${best.code}${differs ? ` (${differs})` : ""}.`);
      }
    }
    const other$ = !duplicateOf && !imageNote ? await otherExamQuestions() : null;
    const otherExam = other$?.rows ?? [];
    if (otherExam.length) {
      const hit = other$!.exact.get(norm);
      let other: { code: string; s: number; images: QImages } | null = hit ? { code: hit.code, s: 1, images: hit.images } : null;
      if (!other) {
        const sh = shingles(norm);
        for (const x of otherExam) {
          const s2 = similarity(sh, x.sh);
          if (s2 >= settings.verification.nearDuplicateAt && (!other || s2 > other.s)) other = { code: x.code, s: s2, images: x.images };
        }
      }
      if (other) {
        const differs = imageDifference(mine, other.images);
        add("DUPLICATE_OTHER_EXAM", `${other.s === 1 ? "Same text as" : `${Math.round(other.s * 100)}% similar to`} ${other.code}${differs ? `; ${differs}` : ""}. Kept for this exam — check it is the same question.`);
      }
    }
    const batchTwin = seenInBatch.get(norm);
    if (batchTwin && batchTwin !== q.id && norm.length > 10) add("DUPLICATE_IN_BATCH", "The same question appears earlier in this import.");
    if ((e as { duplicateFragmentOf?: string }).duplicateFragmentOf) add("DUPLICATE_IN_BATCH", "This unnumbered fragment is part of an AI-read question on the same page.");
    else seenInBatch.set(norm, q.id);
    // Full-paper verification (Verify 1 / Verify 2), counted only while it still describes this exact content.
    const fingerprint = fingerprintsOf({ e, finalAnswer, subjectId, topicId, subTopicId, figures: figs });
    const vs = verifyState(q.data, fingerprint);
    // A check's subject / topic findings describe the ids it saw: after a re-classification they no longer apply.
    const sameIds = (x: { subjectId: string | null; topicId: string | null; subTopicId: string | null } | null | undefined) => !!x && x.subjectId === subjectId && x.topicId === topicId && x.subTopicId === subTopicId;
    const v1TaxCurrent = vs.pv?.v1 ? (vs.pv.v1.classification ? sameIds(vs.pv.v1.classification.stored) : taxonomyCurrent(vs.pv.v1, fingerprint)) : false;
    // When the verification result that raised a review flag was saved: an approval only clears it if given later.
    const verifyAt = new Map<string, string>();
    const ranOn = (r: { at: string; versionId?: string | null }) => `ran ${utc(r.at)}${r.versionId ? ` on version ${r.versionId === "original" ? "original" : r.versionId.slice(-8)}` : ""}`;
    if (vs.pv?.v1) {
      if (vs.v1 === "stale") checks.push({ stage: 5, name: "Verify 1 — full paper", passed: false, severity: "WARNING", method: "DETERMINISTIC", detail: `Historical — out of date: Verify 1 ${ranOn(vs.pv.v1)}, and the question changed after that (its verdict then: ${vs.pv.v1.passed ? "passed" : `${vs.pv.v1.problems.length} finding(s)`}). Run Verify 1 again.` });
      else {
        for (const p of vs.pv.v1.problems)
          if (v1TaxCurrent || !TAXONOMY_FINDINGS.includes(p.code)) {
            addMore(p.code, p.detail);
            verifyAt.set(p.code, vs.pv.v1.at);
          }
        // "Not passed" with no finding of its own = flags open when it ran (flagsAtRun); the current flags decide now.
        const openThen = vs.pv.v1.flagsAtRun?.length ? `flags open when it ran: ${vs.pv.v1.flagsAtRun.join(", ")}` : "flags open when it ran";
        checks.push({ stage: 5, name: "Verify 1 — full paper", passed: vs.v1 === "passed", severity: vs.v1 === "passed" ? "INFO" : "WARNING", method: "DETERMINISTIC", detail: `${vs.v1 === "passed" ? "Passed" : vs.pv.v1.problems.length ? `${vs.pv.v1.problems.length} finding(s): ${vs.pv.v1.problems.map((p) => p.detail).join(" · ").slice(0, 400)}` : `Not passed only because of the ${openThen} — the current flags below decide`} (${ranOn(vs.pv.v1)})${vs.pv.v1.fixes.length ? ` · corrected: ${vs.pv.v1.fixes.map((f) => `${f.field} (${f.evidence})`).join("; ").slice(0, 300)}` : ""}${vs.pv.v1.reference ? ` · reference “${vs.pv.v1.reference.name}”: ${vs.pv.v1.reference.matched ?? "no matching question"}` : ""}` });
      }
    }
    if (vs.pv?.v2) {
      const v2 = vs.pv.v2;
      if (vs.v2 === "stale") checks.push({ stage: 6, name: "Verify 2 — independent model", passed: false, severity: "WARNING", method: "AI", model: v2.model, detail: `${["VERIFIED", "DISAGREE", "NOT_FOUND"].includes(v2.status) ? "Re-verification needed" : "Historical"} — out of date: Verify 2 ${ranOn(v2)}, and the question changed after that (its result then: ${v2.status.toLowerCase().replace(/_/g, " ")} — ${v2.detail.slice(0, 200)}). Run Verify 2 again.` });
      else {
        if (vs.v2 === "disagree" || vs.v2 === "not_found") {
          // An approval never clears a Verify 2 disagreement (2026-11-20 Q15): only an explicit, audited resolution of THIS
          // result does (review.ts resolveVerify2Disagreement). The disagreement itself stays on record either way.
          const resolved = v2Resolutions(q.data).filter((r) => r.v2At === v2.at).pop();
          if (resolved) checks.push({ stage: 6, name: "Verify 2 — disagreement resolved by an administrator", passed: true, severity: "WARNING", method: "ADMIN", model: v2.model, detail: `Verify 2 disagreed (${v2.detail}) — resolved ${utc(resolved.at)}: ${resolved.reason}`.slice(0, 1000) });
          else {
            add("VERIFY2_DISAGREES", `${v2.model}: ${v2.detail}`.slice(0, 600));
            verifyAt.set("VERIFY2_DISAGREES", v2.at);
          }
        }
        // A subject mismatch is its own finding (not a missing topic): the second model files the question elsewhere.
        if (vs.v2 === "disagree" && v2.fields.includes("subject")) {
          add("SUBJECT_MISMATCH", `Verify 2 (${v2.model}): ${v2.detail}`.slice(0, 600));
          verifyAt.set("SUBJECT_MISMATCH", v2.at);
        }
        // The independent subject / topic check is its own result: a disagreement is a taxonomy finding, a failed check
        // is shown (never agreement), and neither changes the text read's verdict.
        const vc = v2.classification && sameIds(v2.classification.stored) ? v2.classification : null;
        if (vc?.status === "DISAGREEMENT" && !q.taxonomySource?.startsWith("admin")) {
          add("TAXONOMY_DISAGREES", `Verify 2 (${vc.method}): ${vc.findings.join(" · ")}`.slice(0, 600));
          verifyAt.set("TAXONOMY_DISAGREES", v2.at);
          if (vc.found?.subjectId && vc.found.subjectId !== subjectId) {
            add("SUBJECT_MISMATCH", `Verify 2 (${vc.method}): ${vc.findings[0] ?? "another subject"}`.slice(0, 600));
            verifyAt.set("SUBJECT_MISMATCH", v2.at);
          }
        }
        if (vc) checks.push({ stage: 6, name: "Verify 2 — subject / topic", passed: vc.status === "AGREED", severity: vc.status === "AGREED" ? "INFO" : vc.status === "DISAGREEMENT" ? "ERROR" : "WARNING", method: "AI", model: vc.method, detail: `${vc.status.replace(/_/g, " ").toLowerCase()}${vc.comparedWithV1 === "AGREES" ? " · agrees with Verify 1" : vc.comparedWithV1 === "DIFFERS" ? " · differs from Verify 1" : ""}: ${vc.findings.join(" · ")}`.slice(0, 1000) });
        // A check that produced no answer is its own finding: never agreement, never a disagreement, never hidden by the
        // wording result (owner decision 7, 2026-11-05).
        if (vc?.status === "VERIFICATION_FAILED" && !q.taxonomySource?.startsWith("admin")) {
          const kind = vc.failure ?? failureCheckStatus(vc.findings.join(" "));
          add("TAXONOMY_CHECK_FAILED", `Verify 2 subject / topic check gave no answer (${CHECK_STATUS_LABELS[kind].toLowerCase()}, ${vc.method}): ${(vc.findings[0] ?? "").slice(0, 300)} — not verified and not a disagreement. Retry Verify 2, or confirm the subject and topic by hand.`);
        }
        const noResult = vs.v2 === "failed" || vs.v2 === "unavailable";
        if (vs.v2 === "failed") add("VERIFY2_FAILED", `Verify 2 gave no independent result (${CHECK_STATUS_LABELS[failureCheckStatus(v2.error?.message ?? v2.detail)].toLowerCase()}, ${v2.model}): ${(v2.error?.message ?? v2.detail).slice(0, 300)} — not counted as agreement.`);
        checks.push({ stage: 6, name: "Verify 2 — independent model", passed: vs.v2 === "verified", severity: vs.v2 === "verified" ? "INFO" : noResult ? "WARNING" : "ERROR", method: "AI", model: v2.model, detail: `${v2.status === "VERIFIED" ? "Agrees" : v2.status === "FAILED" ? "Failed — no independent result (not counted as agreement)" : v2.status === "UNAVAILABLE" ? "Unavailable — nothing was read independently (not counted as agreement)" : v2.status === "NOT_FOUND" ? "Not found by the second read" : "Disagrees"} (${ranOn(v2)}): ${v2.detail}${v2.resolvedBySource ? ` · settled by the source: ${v2.resolvedBySource}` : ""}`.slice(0, 1000) });
      }
    }

    // Admin decisions persist across re-runs: a reviewed question drops the
    // "needs a human look" flags (never structural ones), an admin-chosen
    // answer settles the answer flags. A flag a Verify 1 / Verify 2 result raised is cleared only by an approval given
    // after that result (an earlier review or an edit never hides a later verification).
    for (const c of REVIEWABLE) if (reviewClearsFlag(q, verifyAt.get(c))) issues.delete(c);
    if (q.answerConfirmedById && finalAnswer.length && typeOk(finalAnswer) && !adminVsKey) for (const c of ["ANSWER_MISMATCH", "ANSWER_AMBIGUOUS", "POSSIBLE_WITHDRAWN", "ANSWER_UNVERIFIED", "ANSWER_MISSING", "ANSWER_KEY_PAPER_MISMATCH", "ANSWER_TYPE_CONFLICT", "AI_OPINION_DIFFERS"]) issues.delete(c);
    if (q.allowDuplicate) {
      issues.delete("DUPLICATE_EXISTING");
      issues.delete("DUPLICATE_NEAR");
      issues.delete("DUPLICATE_IN_BATCH");
      issues.delete("DUPLICATE_IMAGE_DIFFERS");
    }
    checks.push({ stage: 4, name: "Duplicates", passed: !duplicateOf && !batchTwin, severity: dupKind === "EXACT" || batchTwin ? "ERROR" : dupKind ? "WARNING" : "INFO", method: "DETERMINISTIC", detail: dupKind ? `${dupKind === "EXACT" ? "Exact" : "Near"} duplicate (${Math.round((dupScore ?? 0) * 100)}%)${q.allowDuplicate ? " — admin chose to import anyway" : ""}` : batchTwin ? "Duplicate within this import." : "No duplicate found." });

    // Other valid classifications of this exam's syllabus that the evidence supports (owner decision 4, 2026-11-05): the
    // local classifier's runners-up, and a Verify 2 / AI choice that differs. Shown for review, never applied.
    {
      const alts: NonNullable<ClassificationRecord["alternatives"]> = [];
      const push = (sid: string | null | undefined, tid: string | null | undefined, source: string, reason: string) => {
        if (!sid || !subjectById.has(sid) || (tid && topicById.get(tid)?.subjectId !== sid)) return; // only this exam's records, topic within its subject
        if (sid === subjectId && (tid ?? null) === topicId) return;
        if (alts.some((a) => a.subjectId === sid && a.topicId === (tid ?? null))) return;
        alts.push({ subjectId: sid, topicId: tid ?? null, source, reason: reason.slice(0, 300) });
      };
      const v2c = vs.pv?.v2?.classification && sameIds(vs.pv.v2.classification.stored) ? vs.pv.v2.classification : null;
      if (v2c?.found) push(v2c.found.subjectId, v2c.found.topicId, `Verify 2 (${v2c.method})`, v2c.findings[0] ?? "independent classification");
      const v1c = vs.pv?.v1?.classification && sameIds(vs.pv.v1.classification.stored) ? vs.pv.v1.classification : null;
      if (v1c?.found) push(v1c.found.subjectId, v1c.found.topicId, "Verify 1 (local)", v1c.findings[0] ?? "local check");
      const aiPick = classifyResults.get(q.id);
      if (aiPick?.subject) push(aiPick.subject, aiPick.topic, `AI classifier (${aiPick.model})`, aiPick.explanation);
      const top = loc?.candidates?.[0]?.score ?? 0;
      for (const c of (loc ?? record.local)?.candidates ?? []) if (top > 0 && c.score >= top * 0.35) push(c.subjectId, c.topicId, "local classifier", `runner-up (${Math.round((c.score / top) * 100)}% of the best match's score)`);
      record.alternatives = alts.slice(0, 4);
    }

    // The separate checks Ready depends on (owner decision 7, 2026-11-05), stored as machine-readable statuses.
    const qChecks = questionChecks({ codes: [...issues.keys()], answerStatus, answerConfirmed: !!q.answerConfirmedById && finalAnswer.length > 0 && !adminVsKey, subjectId, topicId, adminTaxonomy: !!q.taxonomySource?.startsWith("admin"), v2: vs.v2 === "stale" ? null : vs.pv?.v2 ?? null, v2Stale: vs.v2 === "stale" ? vs.pv?.v2 ?? null : null, approvedAt: q.approvedAt, v2Classification: vs.pv?.v2?.classification && sameIds(vs.pv.v2.classification.stored) ? vs.pv.v2.classification : null, v1Ran: !!vs.pv?.v1 && vs.v1 !== "stale", issues });

    // Status
    const codes = [...issues.keys()];
    const blocking = codes.filter((c) => ISSUE_DEFS[c]?.blocking);
    let status: AiImportQuestionStatus = AiImportQuestionStatus.READY;
    if (codes.includes("UNSUPPORTED_TYPE")) status = AiImportQuestionStatus.NOT_IMPORTABLE;
    else if (!q.allowDuplicate && (codes.includes("DUPLICATE_EXISTING") || codes.includes("DUPLICATE_IN_BATCH"))) status = AiImportQuestionStatus.DUPLICATE;
    else if (blocking.length || codes.some((c) => ISSUE_DEFS[c]?.publishBlocking)) status = AiImportQuestionStatus.NEEDS_CORRECTION;
    // Never Ready while a required check has not passed (also when no issue code describes it).
    else if (!checksAllowReady(qChecks)) status = AiImportQuestionStatus.NEEDS_CORRECTION;
    checks.push({ stage: 4, name: "Import readiness", passed: !blocking.length, severity: blocking.length ? "ERROR" : codes.length ? "WARNING" : "INFO", method: "DETERMINISTIC", detail: blocking.length ? `Blocked: ${blocking.map((c) => ISSUE_DEFS[c].label).join(", ")}` : codes.length ? `Importable with flags: ${codes.map((c) => ISSUE_DEFS[c]?.label ?? c).join(", ")}` : "Ready" });

    await prisma.$transaction([
      prisma.aiImportCheck.deleteMany({ where: { questionId: q.id, method: { not: "ADMIN" } } }),
      prisma.aiImportCheck.createMany({ data: checks.map((c) => ({ questionId: q.id, stage: c.stage, name: c.name, passed: c.passed, severity: c.severity, method: c.method, model: c.model ?? null, detail: c.detail.slice(0, 1000) })) }),
      // The classification record lives on the original extraction (like the full-paper verification), set in place.
      prisma.$executeRaw`UPDATE "AiImportQuestion" SET "data" = jsonb_set(jsonb_set("data", '{classification}', ${JSON.stringify(record)}::jsonb, true), '{checks}', ${JSON.stringify(qChecks)}::jsonb, true) WHERE "id" = ${q.id}`,
      prisma.aiImportQuestion.update({
        where: { id: q.id },
        data: {
          status: q.status === AiImportQuestionStatus.IMPORT_FAILED ? AiImportQuestionStatus.IMPORT_FAILED : status,
          issueCodes: codes,
          issues: Object.fromEntries(issues) as Prisma.InputJsonValue,
          questionType: type,
          optionCount: e.options.length,
          contentFormat: e.contentFormat,
          confidence: conf,
          subjectId,
          topicId,
          subTopicId,
          taxonomyConfidence: taxConf,
          taxonomySource: taxSource,
          answerStatus,
          officialAnswer: official,
          officialAnswerRaw: officialRaw,
          officialKeyPage: officialPage,
          sourceAnswer: e.printedAnswer,
          finalAnswer,
          duplicateOfQuestionId: duplicateOf,
          duplicateKind: dupKind,
          duplicateScore: dupScore,
        },
      }),
    ]);
  }
}
