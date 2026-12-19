/** Unit checks of lib/ai-import/book-structure.ts (pure; no database).  npx tsx scripts/verify-book-structure.ts */
import { bookStructure, embeddedStart, parseHeading, textLikeArea, type BookLine, type BookQuestion } from "@/lib/ai-import/book-structure";

let fails = 0;
const check = (n: string, ok: boolean, info: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${n}${ok ? "" : ` — ${JSON.stringify(info)}`}`);
};

check("heading: INICET NOV 2025", parseHeading("INICET NOV 2025", 1)?.label === "INI-CET Nov 2025");
check("heading: INICET NOV2024 (no space)", parseHeading("INICET NOV2024", 1)?.label === "INI-CET Nov 2024");
check("heading: INICET NOV 25 (2-digit year)", parseHeading("INICET NOV 25", 1)?.year === 2025);
check("heading: NEET PG 2023", parseHeading("NEET PG 2023", 1)?.label === "NEET PG 2023");
check("heading: FMGE JULY 2025", parseHeading("FMGE JULY 2025", 1)?.label === "FMGE July 2025");
check("not a heading: a sentence mentioning NEET PG 2023", parseHeading("This was asked in NEET PG 2023 as well", 1) === null);

// Page 1: left column = heading, Q1, its answer, a note; right column = a second session with Q1 (numbering restart).
const L = (page: number, x: number, y: number, text: string): BookLine => ({ page, text, box: [x, y, x + 400, y + 30] });
const lines = [
  L(1, 100, 100, "INICET NOV 2025"),
  L(1, 100, 150, "Q1. A 24-year-old patient presents with a violaceous patch."),
  L(1, 100, 200, "A. Lichen planus"),
  L(1, 100, 230, "Answer. B. Fixed drug eruption"),
  L(1, 100, 260, "Solution: Fixed drug eruption recurs at the same site."),
  L(1, 100, 300, "• Stratum corneum is the outermost layer of dead cells."),
  L(1, 600, 100, "NEET PG 2024"),
  L(1, 600, 150, "Q1. Which of the following is the drug of choice for scabies?"),
  L(1, 600, 230, "Answer. A. Permethrin"),
  L(1, 600, 260, "Solution: Permethrin is safe above two months of age."),
];
const q = (id: string, number: number | null, printedNumber: number | null, stem: string, explanation: string | null, printedAnswer: string[] = []): BookQuestion => ({ id, number, printedNumber, pages: [1], stem, explanation, printedAnswer, optionLabels: ["A", "B", "C", "D"] });
const qs = [
  q("a", 1, null, "A 24-year-old patient presents with a violaceous patch.", "Fixed drug eruption recurs at the same site."),
  q("frag", null, null, "• Stratum corneum is the outermost layer of dead cells.", null, ["D"]),
  q("b", null, 1, "Which of the following is the drug of choice for scabies?", "Permethrin is safe above two months of age.", ["C"]),
  q("opts", null, null, "A. Permethrin\nB. Ivermectin", null),
];
lines.push(L(1, 600, 300, "• Permethrin blocks sodium channels of the mite and is safe above two months. • Benzyl benzoate is neurotoxic to the mite and irritant. • Crotamiton is a weak scabicide. • Ivermectin is used in severe and crusted cases only, in older patients. Q2. Which form of vitiligo is initially progressive and later stable?"));
qs.push(q("mixed", null, null, "• Permethrin blocks sodium channels of the mite and is safe above two months. • Benzyl benzoate is neurotoxic to the mite and irritant. • Crotamiton is a weak scabicide. • Ivermectin is used in severe and crusted cases only, in older patients. Q2. Which form of vitiligo is initially progressive and later stable?", null));
const r = bookStructure(lines, qs);
const t = (id: string) => r.byId.get(id)!;
check("Q1 tagged INI-CET Nov 2025", t("a").session?.label === "INI-CET Nov 2025");
check("second Q1 (right column) tagged NEET PG 2024", t("b").session?.label === "NEET PG 2024", t("b").session);
check("answer line linked to Q1", t("a").answer === "B");
check("right column answer linked (disagrees with extraction: kept, counted as conflict)", t("b").answer === "A" && r.stats.answerConflicts === 1);
check("note after the answer = solution fragment, no answer", !!t("frag").fragment && t("frag").answer === null);
check("options-only item = fragment", !!t("opts").fragment);
check("restarted number restored (different session)", t("b").restoreNumber === 1);
check("explanations located under their own question", t("a").explanationLinked === true && t("b").explanationLinked === true);
check("solution + the ONLY copy of a question = kept, flagged mixed (not hidden)", !t("mixed").fragment && !!t("mixed").mixed, t("mixed"));
check("a real question is never a fragment", !t("a").fragment && !t("b").fragment);
// Figures: page 1000×1000 px; between Q1's start (y150) and its Answer line (y230) = Q1's picture; after it = explanation.
const fr = bookStructure(lines, qs, undefined, [
  { id: "fq", page: 1, box: { x: 0.1, y: 0.17, w: 0.3, h: 0.04 }, questionId: "b" },
  { id: "fe", page: 1, box: { x: 0.1, y: 0.27, w: 0.3, h: 0.02 }, questionId: "a" },
  { id: "fs", page: 1, box: { x: 0.6, y: 0.18, w: 0.38, h: 0.03 }, questionId: "b" },
], () => ({ w: 1000, h: 1000 }));
check("figure inside Q1's part of the page belongs to Q1 (moved from the wrong question)", fr.figures.get("fq")?.questionId === "a" && fr.figures.get("fq")?.role === "QUESTION", fr.figures.get("fq"));
check("figure after Q1's Answer line = explanation picture", fr.figures.get("fe")?.role === "EXPLANATION" && fr.figures.get("fe")?.questionId === "a", fr.figures.get("fe"));
check("thin wide strip flagged as a text strip", fr.figures.get("fs")?.textStrip === true && fr.figures.get("fs")?.questionId === "b", fr.figures.get("fs"));
check("figures do not change question results", fr.stats.fragments === r.stats.fragments && fr.byId.get("a")!.answer === "B");
// Measured Dermatology crops (coverage, OCR lines, grey stdev, colour): tables/text vs photos/diagrams.
const textAreas = [[0.368, 13, 48, 4], [0.183, 3, 57, 11], [0.382, 29, 43, 6], [0.061, 3, 21, 6], [0.049, 3, 43, 26], [0.307, 4, 60, 24], [0.189, 4, 56, 10], [0.05, 3, 48, 35]];
const pictures = [[0.043, 6, 43, 82], [0.12, 4, 90, 14], [0.129, 10, 104, 10], [0.026, 1, 96, 1], [0.08, 1, 38, 18], [0, 0, 52, 85], [0.015, 1, 86, 21]];
const tl = ([coverage, lines, greyStdev, colour]: number[]) => textLikeArea({ coverage, lines, greyStdev, colour });
check("text/table areas are not cut as pictures (8 measured)", textAreas.every(tl));
check("photos and labelled colour diagrams are kept (7 measured)", !pictures.some(tl));
// Split at the printed number: page header in front; mixed item (solution + question); no marker = nothing.
const hs = embeddedStart("Dermatology PYQ Q4. What is the probable diagnosis for a 38-year-old?", false);
check("header before Q4. is split off", hs?.number === 4 && !!hs?.stem.startsWith("What is"));
check("a marker deep in a normal item is not used (only mixed items)", embeddedStart(`${"x ".repeat(60)}Q4. Which form of vitiligo is initially progressive?`, false) === null && embeddedStart(`${"x ".repeat(60)}Q4. Which form of vitiligo is initially progressive?`, true)?.number === 4);
check("no marker = no split", embeddedStart("wo you witn a skin lesion in the axilla as shown below.", false) === null);
// Orphan answer: an answer line with no open question = a missed question; the picture before it is flagged.
const ol = [L(2, 100, 100, "NEET PG 2022"), L(2, 100, 150, "Q1. Which of the following is the diagnosis of this axillary lesion?"), L(2, 100, 230, "Answer. B. Metabolic syndrome"), L(2, 600, 100, "the face as shown in the image below. Which nerve?"), L(2, 600, 300, "Answer. A. Facial Nerve")];
const orr = bookStructure(ol, [{ ...q("o1", 1, null, "Which of the following is the diagnosis of this axillary lesion?", null), pages: [2] }], undefined, [{ id: "face", page: 2, box: { x: 0.6, y: 0.15, w: 0.3, h: 0.1 }, questionId: "o1" }], () => ({ w: 1000, h: 1000 }));
check("answer line with no question is reported", orr.orphanAnswers.length === 1 && orr.orphanAnswers[0].text.startsWith("Answer. A"), orr.orphanAnswers);
check("picture before an orphan answer is flagged as the missing question's image", orr.figures.get("face")?.missingQuestion === true, orr.figures.get("face"));
// QA 2026-12-19: a single-column page (full-width lines) is read top to bottom, not as two columns.
const sl = [L(3, 100, 50, "NEET PG 2024"), { page: 3, text: "Q1. A child presents with itchy burrows on the fingers and wrists of both hands for two weeks.", box: [100, 100, 950, 130] as [number, number, number, number] }, L(3, 100, 140, "A. Scabies"), L(3, 100, 170, "Answer. A"), { page: 3, text: "Q2. A man presents with a painless ulcer on the genitals and a firm regional lymph node.", box: [100, 220, 950, 250] as [number, number, number, number] }, L(3, 100, 290, "Answer. C")];
const sr = bookStructure(sl, [{ ...q("s1", 1, null, "A child presents with itchy burrows on the fingers and wrists of both hands for two weeks.", null), pages: [3] }, { ...q("s2", 2, null, "A man presents with a painless ulcer on the genitals and a firm regional lymph node.", null), pages: [3] }]);
check("single-column page: each answer goes to its own question", sr.byId.get("s1")!.answer === "A" && sr.byId.get("s2")!.answer === "C" && sr.orphanAnswers.length === 0, { a: sr.byId.get("s1")!.answer, b: sr.byId.get("s2")!.answer, o: sr.orphanAnswers });
// QA P2-1: real unnumbered questions without "?" are not called "not a question".
const ul = [L(4, 100, 50, "FMGE 2024"), L(4, 100, 100, "Q1. Which of the following is the drug of choice for scabies?"), L(4, 100, 150, "Answer. A. Permethrin"), L(4, 100, 200, "Identify the lesion shown in the image below"), L(4, 100, 260, "Diagnosis of the lesion shown in the image is")];
const ur = bookStructure(ul, [{ ...q("u0", 1, null, "Which of the following is the drug of choice for scabies?", null), pages: [4] }, { ...q("u1", null, null, "Identify the lesion shown in the image below", null), pages: [4] }, { ...q("u2", null, null, "Diagnosis of the lesion shown in the image is", null), pages: [4] }]);
check("unnumbered 'Identify… shown in the image' is kept as a question", !ur.byId.get("u1")!.fragment && !ur.byId.get("u2")!.fragment, [ur.byId.get("u1")!.fragment, ur.byId.get("u2")!.fragment]);
// QA re-check: solution statements using the same phrases stay "not a question".
const stm = ["Treatment of choice for scabies is permethrin 5% cream", "Most common site of lichen planus is the flexor wrist", "Diagnosis is based on Tzanck smear showing acantholytic cells", "As shown in the table, pemphigus has suprabasal split", "Next step is a skin biopsy from the edge", "Drug of choice for leprosy reactions is prednisolone"];
const sl2 = [L(5, 100, 50, "FMGE 2024"), L(5, 100, 100, "Q1. Which of the following is the drug of choice for scabies?"), L(5, 100, 150, "Answer. A. Permethrin"), ...stm.map((t, i) => L(5, 100, 200 + 40 * i, t))];
const sr2 = bookStructure(sl2, [{ ...q("v0", 1, null, "Which of the following is the drug of choice for scabies?", null), pages: [5] }, ...stm.map((t, i) => ({ ...q(`v${i + 1}`, null, null, t, null), pages: [5] }))]);
check("solution statements are flagged not-a-question", stm.every((_, i) => !!sr2.byId.get(`v${i + 1}`)!.fragment), stm.map((_, i) => !!sr2.byId.get(`v${i + 1}`)!.fragment));
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
process.exit(fails ? 1 : 0);
