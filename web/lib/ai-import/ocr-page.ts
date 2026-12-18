/**
 * One OCR-read page → documented outcome + questions (pure; the importer and the regression suite run exactly this).
 *
 * Outcomes (stored on AiImportPage.outcome):
 *   OCR             questions read from the OCR text
 *   BLANK_VERIFIED  no OCR text AND almost no ink on the rendered page
 *   INSTRUCTIONS    cover / instructions / rough-work page: explained, holds no questions by design
 *   NO_QUESTIONS    text was read but no numbered question was found — must be checked (blocks completion)
 *   NEEDS_REVIEW    ink on the page but no readable text (a figure-only or unreadable page) — must be checked
 * A page is never "blank" just because a PDF has no text layer.
 */
import { BLANK_INK_BELOW, layoutOcrPage, nonQuestionPage, OCR_REVIEW_BELOW, type OcrPage, type PageLayoutResult } from "@/lib/ai-import/ocr-layout";
import { parsePdfPageLocal, questionReasons } from "@/lib/ai-import/pdf-local";
import type { NumberingState } from "@/lib/ai-import/local-parse";
import type { ExtractedQuestion, PageExtraction } from "@/lib/ai-import/types";

export type PageOutcome = "TEXT_LAYER" | "OCR" | "AI" | "BLANK_VERIFIED" | "INSTRUCTIONS" | "NO_QUESTIONS" | "NEEDS_REVIEW" | "FAILED";

/** Outcomes that explain a page fully; any other outcome (or none) keeps a paper from completing. */
export const EXPLAINED_OUTCOMES: readonly PageOutcome[] = ["TEXT_LAYER", "OCR", "AI", "BLANK_VERIFIED", "INSTRUCTIONS"];

export interface OcrPageResult {
  outcome: PageOutcome;
  reason: string;
  layout: PageLayoutResult;
  extraction: (PageExtraction & { preamble: string }) | null;
}

export function readOcrPage(page: OcrPage, pageNumber: number, state: NumberingState): OcrPageResult {
  const layout = layoutOcrPage(page);
  const texts = layout.lines.map((l) => l.text);
  const chars = texts.join("").replace(/\s+/g, "").length;
  if (chars < 3) {
    return page.ink < BLANK_INK_BELOW
      ? { outcome: "BLANK_VERIFIED", reason: `blank: ${(page.ink * 100).toFixed(2)}% ink and no text found by OCR`, layout, extraction: null }
      : { outcome: "NEEDS_REVIEW", reason: `${(page.ink * 100).toFixed(1)}% of the page has ink but OCR found no text — a figure-only or unreadable page; check it`, layout, extraction: null };
  }
  const nq = nonQuestionPage(texts);
  if (nq) return { outcome: "INSTRUCTIONS", reason: nq.why, layout, extraction: null };
  const extraction = parsePdfPageLocal({ lines: layout.lines, images: [] }, pageNumber, state, { gutter: layout.gutter, ocr: { engine: page.engine, reviewBelow: OCR_REVIEW_BELOW } });
  if (!extraction.questions.length) {
    return { outcome: "NO_QUESTIONS", reason: extraction.preamble ? "text was read but no numbered question starts on this page (continuation text only?) — check it" : "text was read but no numbered question was found — check it", layout, extraction };
  }
  const nums = extraction.questions.map((q) => q.number).filter((n): n is number => n !== null);
  return { outcome: "OCR", reason: `${extraction.questions.length} question(s)${nums.length ? ` (Q${Math.min(...nums)}–Q${Math.max(...nums)})` : ""}, OCR confidence ${(layout.meanConfidence * 100).toFixed(1)}%${layout.lowLines ? `, ${layout.lowLines} uncertain line(s)` : ""}`, layout, extraction };
}

/**
 * Why a page read by the PRIMARY local engine (Indra OCR Tiny) must be read again by RapidOCR, or null when the reading
 * is complete. Measured 2026-12-18: Indra Tiny is ~10x faster and as accurate on clean pages, but on some pages it drops a
 * printed question number (CMS 2025 P II Q9/26/59/82/85/96, RUHS 2016 Q15). Every such loss shows up here as a gap or an
 * unnumbered block, so the page is re-read rather than trusted. Pure: start = numbering state before the page, end = after.
 */
export function ocrFallbackReason(result: OcrPageResult, start: NumberingState, end: NumberingState): string | null {
  if (result.outcome === "NEEDS_REVIEW" || result.outcome === "NO_QUESTIONS") return `page outcome ${result.outcome}`;
  if (result.outcome !== "OCR") return null;
  const qs = result.extraction?.questions ?? [];
  if (qs.some((q) => q.number === null)) return "a question without a number";
  if (end.sectionIdx !== start.sectionIdx) return null; // a new section may restart numbering: no sequence to check
  const nums = qs.filter((q) => !q.section).map((q) => q.number as number);
  let expect = start.last + 1;
  for (const n of nums) {
    if (n !== expect) return `question number ${n} where ${expect} was expected`;
    expect++;
  }
  const short = qs.find((q) => q.options.length < 4);
  return short ? `Q${short.number} has ${short.options.length} option(s)` : null;
}

/**
 * Question blocks with ≥ 4 options on a page: how two readings of one page are compared. An unnumbered block counts: it
 * is kept and flagged for review, while a question missing from a reading is lost from the paper.
 */
function completeQuestions(r: OcrPageResult): number {
  return (r.extraction?.questions ?? []).filter((q) => q.options.length >= 4).length;
}

/**
 * Which reading of a page to keep once the primary (Indra Tiny) reading failed ocrFallbackReason and RapidOCR read it
 * again: RapidOCR (the established engine) unless its own reading also fails the check AND the primary one holds more
 * complete questions (2026-12-18, CMS 2025 P II page 3: RapidOCR drops Q6 entirely; Indra reads Q6 and leaves Q9's
 * number unread, so Q9 stays as an unnumbered block for review).
 */
export function keepPrimaryReading(primary: { result: OcrPageResult; state: NumberingState }, fallback: { result: OcrPageResult; state: NumberingState }, start: NumberingState): boolean {
  return ocrFallbackReason(fallback.result, start, fallback.state) !== null && completeQuestions(primary.result) > completeQuestions(fallback.result);
}

// ---- MTS Hybrid OCR: question-level reconciliation of two readings of one page (Indra Tiny primary, RapidOCR fallback) ----

const AGREE = 0.9; // stem + options of one question read by both engines: below this character-level match it goes to review
const qText = (q: ExtractedQuestion) => [q.stem, ...q.options.map((o) => `${o.label} ${o.text}`)].join(" ");
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
// Numbers, doses and units are where a one-character misread changes the answer ("0.5 mg" vs "5 mg"): compared exactly.
const numbersOf = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).join(" "); // "1,2" is a list (two numbers); "0.5" is one

/** Character-level similarity 0..1 (Levenshtein on letters and digits only; bounded so a long page stays cheap). */
export function textAgreement(a: string, b: string): number {
  const x = norm(a).slice(0, 1500);
  const y = norm(b).slice(0, 1500);
  if (!x.length && !y.length) return 1;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[y.length] / Math.max(x.length, y.length);
}

export interface Reconciled {
  result: OcrPageResult;
  state: NumberingState;
  /** Question numbers taken from the primary (Indra) reading; the rest come from RapidOCR. */
  fromPrimary: number[];
  /** Question numbers both engines read completely but differently (flagged OCR_UNCERTAIN for review). */
  disagreements: number[];
}

/**
 * Merge two readings of one page question by question, keyed by printed number: a question is taken whole from ONE
 * engine (text of different questions is never mixed; options stay with their own stem). Per number: RapidOCR's block
 * when it holds ≥ 4 options (or at least as many as Indra's), else Indra's. Unnumbered blocks are dropped only when each
 * reading's unnumbered blocks are fully explained by numbers that reading lost and the other engine read. When both
 * engines read a question completely, their texts are compared character by character and number by number; a mismatch
 * is not resolved by length or confidence: the question keeps RapidOCR's text and is flagged for review with Indra's
 * reading attached. Returns null (caller keeps its whole-page choice) unless the merged page passes ocrFallbackReason.
 */
export function reconcileReadings(primary: { result: OcrPageResult; state: NumberingState }, fallback: { result: OcrPageResult; state: NumberingState }, start: NumberingState): Reconciled | null {
  const p = primary.result.extraction;
  const f = fallback.result.extraction;
  if (!p?.questions.length || !f?.questions.length) return null;
  // A section change may restart numbering: numbers would no longer identify one question across the two readings.
  if (primary.state.sectionIdx !== start.sectionIdx || fallback.state.sectionIdx !== start.sectionIdx) return null;
  const key = (q: ExtractedQuestion) => `${q.section}\u0000${q.number}`;
  const slots = new Map<string, { p?: ExtractedQuestion; f?: ExtractedQuestion }>();
  for (const [side, qs] of [["p", p.questions], ["f", f.questions]] as const) {
    for (const q of qs) {
      if (q.number === null) continue;
      const s = slots.get(key(q)) ?? {};
      if (s[side]) return null; // one reading holds a number twice: not matchable by number
      s[side] = q;
      slots.set(key(q), s);
    }
  }
  const lostBy = (side: "p" | "f") => [...slots.values()].filter((s) => !s[side]).length;
  const unnumbered = (qs: ExtractedQuestion[]) => qs.filter((q) => q.number === null).length;
  if (unnumbered(p.questions) > lostBy("p") || unnumbered(f.questions) > lostBy("f")) return null;

  const fromPrimary: number[] = [];
  const disagreements: number[] = [];
  const merged: ExtractedQuestion[] = [];
  for (const { p: a, f: b } of slots.values()) {
    let pick = (b && a ? (b.options.length >= 4 || b.options.length >= a.options.length ? b : a) : (a ?? b))!;
    if (a && b && a.options.length >= 4 && b.options.length >= 4) {
      const ta = qText(a);
      const tb = qText(b);
      const agree = textAgreement(ta, tb);
      const numbersDiffer = numbersOf(ta) !== numbersOf(tb);
      if (agree < AGREE || numbersDiffer) {
        disagreements.push(b.number!);
        const why = `OCR engines disagree (${Math.round(agree * 100)}% match${numbersDiffer ? `; numbers ${numbersOf(tb) || "none"} vs ${numbersOf(ta) || "none"}` : ""})`;
        const ocr = b.ocr ?? { engine: "rapidocr", text: tb, minConfidence: b.confidence, meanConfidence: b.confidence, lowLines: [] };
        pick = { ...b, ocr: { ...ocr, lowLines: [...ocr.lowLines, { text: why, confidence: agree, firstText: ta.slice(0, 300) }] } };
      }
    }
    if (pick === a) fromPrimary.push(a.number!);
    merged.push(pick);
  }
  // One section on this page (checked above): printed order is number order.
  merged.sort((x, y) => (x.number as number) - (y.number as number));
  const reasons = merged.flatMap(questionReasons);
  const extraction = { ...f, questions: merged, reliable: reasons.length === 0, reasons, preamble: f.preamble || p.preamble };
  const nums = merged.map((q) => q.number as number);
  const state = { last: Math.max(start.last, ...nums), sectionIdx: start.sectionIdx };
  const layout = fallback.result.layout;
  const result: OcrPageResult = {
    outcome: "OCR",
    reason: `${merged.length} question(s) (Q${Math.min(...nums)}–Q${Math.max(...nums)}), MTS hybrid OCR: ${fromPrimary.length} from Indra Tiny, ${merged.length - fromPrimary.length} from RapidOCR${disagreements.length ? `, ${disagreements.length} engine disagreement(s) for review` : ""}`,
    layout,
    extraction,
  };
  if (ocrFallbackReason(result, start, state) !== null) return null;
  return { result, state, fromPrimary, disagreements };
}
