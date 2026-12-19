/**
 * Book structure of a PYQ book page run (pure, no I/O — scripts/verify-book-structure.ts tests it).
 * The OCR lines of every page are put in reading order (page → column → top), then walked once:
 *  - a printed session heading ("INICET NOV 2025", "NEET PG 2024", "FMGE JULY 2025") applies to every question after it;
 *  - a question is located by the start of its own text; the next "Answer. X" line belongs to it;
 *  - an UNNUMBERED item located after a question's answer line (inside its solution) is solution text, not a question.
 * Nothing is guessed: a question that cannot be located keeps what the extraction read and is reported.
 */

export interface BookSource {
  vaultDocumentId: string;
  sha256: string;
  subject: string;
  /** Master PDF pages of this subject (1-based, inclusive). Job page n = master page n + pdfStart - 1. */
  pdfStart: number;
  pdfEnd: number;
}

export const bookSourceOf = (config: unknown): BookSource | null => {
  const b = (config as { book?: BookSource } | null)?.book;
  return b && typeof b.vaultDocumentId === "string" && Number.isInteger(b.pdfStart) ? b : null;
};

/**
 * An ink area that is really text or a table (OCR text lines inside it, flat grey tone, no colour) is not a picture.
 * Measured on the Dermatology pilot (docs/AI_IMPORTER/BOOK_PDF_PILOT_LEARNINGS.md): 8/8 table/text areas caught,
 * 0/22 photos or diagrams lost (a labelled colour diagram has text inside but is colourful).
 * shortcut: thresholds come from one subject's scans, re-measure them on the first pages of each new subject.
 */
export function textLikeArea(m: { coverage: number; lines: number; greyStdev: number; colour: number }): boolean {
  return m.coverage >= 0.04 && m.lines >= 3 && m.greyStdev < 65 && m.colour < 40;
}

export interface BookLine {
  page: number;
  text: string;
  box: [number, number, number, number];
}

export interface BookQuestion {
  id: string;
  number: number | null;
  printedNumber: number | null;
  pages: number[];
  stem: string;
  explanation: string | null;
  printedAnswer: string[];
  optionLabels: string[];
}

export interface Session {
  exam: "INI-CET" | "NEET PG" | "FMGE" | "AIIMS";
  month: string | null;
  year: number;
  label: string;
  page: number;
}

export interface BookTag {
  located: boolean;
  session: Session | null;
  answer: string | null;
  answerRaw: string | null;
  fragment: string | null;
  explanationLinked: boolean | null;
  restoreNumber: number | null;
  /** Solution text and a real question read as ONE item (the question exists nowhere else): never hidden; split by hand. */
  mixed: string | null;
  /** Position in source reading order (page → column → top); unlocated items sort at the end of their first page. */
  order: number;
}

const MONTHS: Record<string, string> = { JAN: "Jan", FEB: "Feb", MAR: "Mar", APR: "Apr", MAY: "May", JUN: "June", JUL: "July", AUG: "Aug", SEP: "Sept", OCT: "Oct", NOV: "Nov", DEC: "Dec" };
const HEADING = /^(INI[\s-]*CET|NEET[\s-]*PG|FMGE|AIIMS)\s*[-–(]?\s*([A-Z]{3,9})?\.?\s*'?\s*(\d{4}|\d{2})\)?$/i;
const ANSWER = /^\s*Answer\s*[.:\-–]?\s*\(?([A-Ha-h])\)?(?=[\s.,):]|$)/;
const Q_MARKER = /(^|\s)Q\s?\d{1,3}\s*[.:]/;
/** Wording a real question opens with (checked on its first 220 characters). */
const QUESTION_LIKE = /\?|which of the following|most (likely|appropriate)|all (of the following )?except|true about|false about|^\s*(identify|what|which|name)\b|(shown|given|depicted) (in the (image|picture|figure) )?below|(image|picture|figure) (below|shown below)/i;
// Phrases a solution also uses ("Drug of choice for scabies is permethrin"): a question only as an unfinished stem
// ending in is / are / of ("Diagnosis of the lesion shown in the image is"). QA 2026-12-19.
const STEM_PHRASE = /diagnosis|next (best )?step|(drug|treatment|investigation) of choice|most (common|probable)/i;
const UNFINISHED = /\b(is|are|of|by|with)\s*[:.…_-]*\s*$/i;
const questionLike = (t: string) => QUESTION_LIKE.test(t) || (STEM_PHRASE.test(t) && UNFINISHED.test(t.split(/\n|(?<=\.)\s+(?=[A-D][.)]\s)/)[0].trim()));
const OPTIONS_ONLY = /^\s*\(?A[.)]\s[\s\S]{0,200}\n\s*\(?B[.)]\s/;
const SOLUTION_FRAGMENT = `Unnumbered text located inside the solution of the question before it (after its "Answer." line) — solution / table text, not a question.`;
const notQuestionLike = (q: BookQuestion) => !Q_MARKER.test(q.stem.slice(0, 40)) && !questionLike(q.stem.slice(0, 220));

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function parseHeading(text: string, page: number): Session | null {
  const t = text.trim();
  if (t.length > 32) return null;
  const m = HEADING.exec(t);
  if (!m) return null;
  const exam = /^INI/i.test(m[1]) ? "INI-CET" : /^NEET/i.test(m[1]) ? "NEET PG" : /^FMGE/i.test(m[1]) ? "FMGE" : "AIIMS";
  const month = m[2] ? MONTHS[m[2].slice(0, 3).toUpperCase()] ?? null : null;
  if (m[2] && !month) return null;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  if (year < 1990 || year > 2100) return null;
  return { exam, month, year, label: `${exam}${month ? ` ${month}` : ""} ${year}`, page };
}

/**
 * Reading order: page, then column (left of the page's text midline first), then top. A page is two-column only when
 * text lines sit clearly on both sides of the midline and few lines cross it; otherwise (single-column or full-width
 * pages) it is read top to bottom (QA 2026-12-19: a one-column page read as two columns lost its answer links).
 */
export function readingOrder(lines: BookLine[]): BookLine[] {
  const layout = new Map<number, { gutter: number; twoColumns: boolean }>();
  for (const p of new Set(lines.map((l) => l.page))) {
    const on = lines.filter((l) => l.page === p);
    const text = on.filter((l) => !l.text.startsWith("\u0000"));
    const ref = text.length ? text : on;
    const x0 = Math.min(...ref.map((l) => l.box[0]));
    const x1 = Math.max(...ref.map((l) => l.box[2]));
    // The gutter: the x in the middle band (35–65 % of the text width) covered by the fewest text lines.
    let gutter = (x0 + x1) / 2;
    let fewest = Infinity;
    for (let i = 0; i <= 30; i++) {
      const x = x0 + (x1 - x0) * (0.35 + 0.01 * i);
      const n = text.filter((l) => l.box[0] < x && l.box[2] > x).length;
      if (n < fewest) [fewest, gutter] = [n, x];
    }
    const left = text.filter((l) => l.box[2] <= gutter).length;
    const right = text.filter((l) => l.box[0] >= gutter).length;
    layout.set(p, { gutter, twoColumns: text.length > 0 && fewest <= text.length * 0.1 && left >= text.length * 0.2 && right >= text.length * 0.2 });
  }
  const col = (l: BookLine) => { const g = layout.get(l.page)!; return g.twoColumns && (l.box[0] + l.box[2]) / 2 >= g.gutter ? 1 : 0; };
  return [...lines].sort((a, b) => a.page - b.page || col(a) - col(b) || a.box[1] - b.box[1] || a.box[0] - b.box[0]);
}

/** A figure on a page: box normalized 0..1 on the page; lines are in OCR pixels, so the page size in the same pixels is given. */
export interface BookFigure {
  id: string;
  page: number;
  box: { x: number; y: number; w: number; h: number };
  questionId: string | null;
}
export interface FigureVerdict {
  /** The question whose part of the page holds the figure (null = before any question on these pages). */
  questionId: string | null;
  /** QUESTION = between the question's start and its "Answer." line; EXPLANATION = after that line (solution picture). */
  role: "QUESTION" | "EXPLANATION" | null;
  /** A wide thin strip is usually a line of text cut by mistake, not a picture. */
  textStrip: boolean;
  /** Followed by an answer line with no question: probably the image of a question the extraction missed. */
  missingQuestion?: boolean;
  reason: string;
}

/**
 * Where the real question starts inside an item that also holds other text: the printed "Qn." marker. For a mixed item
 * (solution text + question) anywhere; otherwise only in the first 60 characters (a running page header such as
 * "Dermatology PYQ" read in front of the question). Returns the printed number and the question text from the marker on.
 */
export function embeddedStart(stem: string, mixed: boolean): { number: number; stem: string; dropped: string } | null {
  const re = /(?:^|\s)Q\s?([0-9Il]{1,3})\s*[.:]\s*/g;
  for (let m = re.exec(stem); m; m = re.exec(stem)) {
    if (!mixed && m.index > 60) return null;
    const rest = stem.slice(m.index + m[0].length).trim();
    if (rest.length < 20) continue;
    return { number: Number(m[1].replace(/[Il]/g, "1")), stem: rest, dropped: stem.slice(0, m.index).trim() };
  }
  return null;
}

export function bookStructure(rawLines: BookLine[], qs: BookQuestion[], trace?: string[], figures: BookFigure[] = [], pagePx?: (page: number) => { w: number; h: number }) {
  // Figures take part in the reading order as pseudo lines (text "\u0000fig:<id>"), so a picture belongs to the question
  // whose part of the page it is in, exactly like a text line.
  const FIG = "\u0000fig:";
  const figLines: BookLine[] = pagePx ? figures.map((f) => { const s = pagePx(f.page); return { page: f.page, text: FIG + f.id, box: [f.box.x * s.w, f.box.y * s.h, (f.box.x + f.box.w) * s.w, (f.box.y + f.box.h) * s.h] as [number, number, number, number] }; }) : [];
  const lines = readingOrder([...rawLines, ...figLines]);
  // One normalized stream per page with the line index of every character (to find a text that spans lines).
  const streams = new Map<number, { text: string; at: number[] }>();
  lines.forEach((l, i) => {
    if (l.text.startsWith(FIG)) return;
    const s = streams.get(l.page) ?? { text: "", at: [] };
    const n = norm(l.text);
    s.text += n;
    for (let k = 0; k < n.length; k++) s.at.push(i);
    streams.set(l.page, s);
  });
  const taken = new Set<number>();
  const locate = (text: string, pages: number[], after = -1): number | null => {
    const n = norm(text.replace(/^\s*(Solution|Explanation)\s*[:.]/i, ""));
    for (const len of [40, 30, 22]) {
      if (n.length < Math.min(len, 12)) continue;
      const probe = n.slice(0, len);
      for (const p of pages) {
        const s = streams.get(p);
        if (!s) continue;
        for (let from = 0; ; ) {
          const k = s.text.indexOf(probe, from);
          if (k < 0) break;
          const line = s.at[k];
          if (line > after && !taken.has(line)) return line;
          from = k + 1;
        }
      }
    }
    return null;
  };

  const pos = new Map<string, number>();
  for (const q of qs) {
    const pages = [...new Set([...q.pages, ...q.pages.map((p) => p + 1)])];
    const at = locate(q.stem, pages);
    if (at !== null) {
      pos.set(q.id, at);
      taken.add(at);
    }
  }
  const lastLineOf = (page: number) => lines.reduce((m, l, i) => (l.page <= page ? i : m), -1);
  const byLine = new Map<number, BookQuestion>();
  for (const q of qs) if (pos.has(q.id)) byLine.set(pos.get(q.id)!, q);

  // A "fragment" that carries an embedded printed question ("… solution … Q4. Which form of vitiligo …") is only text to
  // drop when that question exists as its own numbered item; otherwise it is the ONLY copy of a real question and stays.
  const EMBEDDED = /(?:^|\s)Q\s?([0-9Il]{1,3})\s*[.:]\s*(\S[\s\S]{20,})/;
  const embedded = (q: BookQuestion): { fragment?: string; mixed?: string } | null => {
    const m = EMBEDDED.exec(q.stem);
    if (!m) return null;
    const probe = norm(m[2]).slice(0, 24);
    const n = m[1].replace(/[Il]/g, "1");
    const twin = qs.some((o) => o.id !== q.id && (o.number !== null || o.printedNumber !== null) && norm(o.stem).includes(probe));
    return twin
      ? { fragment: `Solution text of the question before it, plus a copy of Q${n} that is already its own item — not a separate question.` }
      : { mixed: `Solution text of the question before it and the real Q${n} were read as one item. Keep the question from "Q${n}." onwards (check its options and answer on the page); this is the only copy of Q${n}.` };
  };

  const tags = new Map<string, BookTag>(qs.map((q) => [q.id, { located: pos.has(q.id), session: null, answer: null, answerRaw: null, fragment: null, explanationLinked: null, restoreNumber: null, mixed: null, order: pos.get(q.id) ?? lastLineOf(q.pages[0]) + 0.5 }]));
  let session: Session | null = null;
  let current: BookQuestion | null = null;
  let answered = false;
  const headings: Session[] = [];
  const figureVerdicts = new Map<string, FigureVerdict>();
  const orphanAnswers: { page: number; text: string }[] = [];
  let sinceAnswer: string[] = [];
  lines.forEach((l, i) => {
    if (l.text.startsWith(FIG)) {
      const f = figures.find((x) => x.id === l.text.slice(FIG.length))!;
      const strip = f.box.w / Math.max(f.box.h, 1e-6) > 5 && f.box.h < 0.06;
      const where = current ? `${answered ? "after the \"Answer.\" line of" : "inside the question part of"} the question it now belongs to` : "before the first question on these pages";
      sinceAnswer.push(f.id);
      figureVerdicts.set(f.id, { questionId: current?.id ?? null, role: current ? (answered ? "EXPLANATION" : "QUESTION") : null, textStrip: strip, reason: `Book layout (page → column → top): the picture is ${where}.${strip ? " It is a thin wide strip — probably a line of text cut by mistake, not a picture." : ""}` });
      return;
    }
    const h = parseHeading(l.text, l.page);
    if (h) {
      session = h;
      headings.push(h);
      return;
    }
    const q = byLine.get(i);
    trace?.push(`${l.page} ${q ? `Q:${q.id}` : ANSWER.test(l.text) ? "ANS" : "-"} cur=${current?.id ?? "·"} answered=${answered} ${l.text.slice(0, 30)}`);
    if (q) {
      const tag = tags.get(q.id)!;
      tag.session = session;
      const unnumbered = q.number === null && q.printedNumber === null;
      if (unnumbered && current && answered && notQuestionLike(q)) {
        const v = embedded(q);
        // A mixed item holds a real question: it starts a question part of the page like any other.
        if (v?.mixed) tag.mixed = v.mixed;
        else {
          tag.fragment = v?.fragment ?? SOLUTION_FRAGMENT;
          return;
        }
      }
      current = q;
      answered = false;
      sinceAnswer = [];
      return;
    }
    const a = ANSWER.exec(l.text);
    // An "Answer." line with no open question above it: a question the extraction did not return (e.g. its start is
    // cut off in the scan). Reported, never guessed.
    if (a && (!current || answered)) {
      orphanAnswers.push({ page: l.page, text: l.text.trim().slice(0, 80) });
      for (const id of sinceAnswer) {
        const v = figureVerdicts.get(id)!;
        figureVerdicts.set(id, { ...v, missingQuestion: true, reason: `${v.reason} An answer line with no question follows it ("${l.text.trim().slice(0, 40)}"), so it is probably the image of a question the extraction missed — kept, not shown with any question.` });
      }
    }
    if (a) sinceAnswer = [];
    if (a && current && !answered) {
      const label = a[1].toUpperCase();
      if (!current.optionLabels.length || current.optionLabels.includes(label)) {
        const tag = tags.get(current.id)!;
        tag.answer = label;
        tag.answerRaw = l.text.trim().slice(0, 80);
      }
      answered = true;
    }
  });

  // Items that are not questions wherever they were found: options split from their question, and unnumbered text
  // that could not be located on the page and does not read like a question (a table / note read as a question).
  for (const q of qs) {
    const t = tags.get(q.id)!;
    if (t.fragment || q.number !== null || q.printedNumber !== null) continue;
    if (OPTIONS_ONLY.test(q.stem)) t.fragment = "Only answer options, with no question text — split from the question before it.";
    else if (!t.located && notQuestionLike(q)) t.fragment = "Unnumbered text that could not be located on the page and does not read like a question (table / note) — check it against the page.";
  }

  for (const q of qs) {
    const t = tags.get(q.id)!;
    const v = t.fragment ? embedded(q) : null;
    if (v?.mixed) [t.fragment, t.mixed] = [null, v.mixed];
    else if (v?.fragment) t.fragment = v.fragment;
  }
  for (const t of tags.values()) if (t.fragment) t.answer = t.answerRaw = null;

  // Explanation: its first words must lie after the question's own start and before the next question.
  const ordered = qs.filter((q) => pos.has(q.id) && !tags.get(q.id)!.fragment).sort((a, b) => pos.get(a.id)! - pos.get(b.id)!);
  ordered.forEach((q, k) => {
    if (!q.explanation?.trim()) return;
    const start = pos.get(q.id)!;
    const end = k + 1 < ordered.length ? pos.get(ordered[k + 1].id)! : Infinity;
    const at = locate(q.explanation, [...new Set([...q.pages, ...q.pages.map((p) => p + 1)])], start);
    if (at !== null) tags.get(q.id)!.explanationLinked = at > start && at < end;
  });

  // A number set aside as "read twice" is restored when the other copy belongs to a different session (numbering restarts).
  for (const q of qs) {
    const t = tags.get(q.id)!;
    if (q.number !== null || q.printedNumber === null || !t.session || t.fragment) continue;
    const clash = qs.some((o) => o.id !== q.id && o.number === q.printedNumber && tags.get(o.id)!.session?.label === t.session!.label);
    if (!clash) t.restoreNumber = q.printedNumber;
  }

  const all = [...tags.values()];
  return {
    byId: tags,
    figures: figureVerdicts,
    orphanAnswers,
    stats: {
      sessions: new Set(headings.map((h) => h.label)).size,
      sessionLabels: [...new Set(headings.map((h) => h.label))],
      tagged: all.filter((t) => t.session).length,
      answersFilled: qs.filter((q) => tags.get(q.id)!.answer && !q.printedAnswer.length).length,
      answerConflicts: qs.filter((q) => tags.get(q.id)!.answer && q.printedAnswer.length && q.printedAnswer.join() !== tags.get(q.id)!.answer).length,
      fragments: all.filter((t) => t.fragment).length,
      mixed: all.filter((t) => t.mixed).length,
      unlocated: all.filter((t) => !t.located).length,
      explanationsLinked: all.filter((t) => t.explanationLinked === true).length,
      explanationsMisplaced: all.filter((t) => t.explanationLinked === false).length,
      numbersRestored: all.filter((t) => t.restoreNumber).length,
      orphanAnswers: orphanAnswers.length,
    },
  };
}
