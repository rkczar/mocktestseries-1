/**
 * Running page header + English copy in "hi" — pure, synthetic, no DB / AI / network.
 * Fixture: the real header lines of the 2026-12-19 NEET PG 2025 recall PDF (job cmxtrhy0m005znxkzgm2z7keo) in a
 * synthetic `pdftotext -bbox-layout` page set; question text synthetic. QA findings 1, 2 and 6 (2026-12-19) covered.
 *   npx tsx scripts/verify-ai-import-running-header.ts
 */
import { cachedHeaders, dropRunningHeader, parseBandLines, runningHeaderLines } from "@/lib/ai-import/reading-checks";
import { toExtracted, type PageOutput } from "@/lib/ai-import/prompts";
import type { ExtractedQuestion } from "@/lib/ai-import/types";

let pass = 0;
let fail = 0;
function ok(name: string, cond: unknown, info?: unknown) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`FAIL ${name}`, info ?? "");
  }
}
const opt = (label: string, text: string) => ({ label, printed: `${label})`, text });
const Q = (p: Partial<ExtractedQuestion>): ExtractedQuestion => ({ section: "", number: 1, label: "1", pages: [2], type: "SINGLE_CORRECT", stem: "", options: [], listI: null, listII: null, printedAnswer: [], contentFormat: "PLAIN", confidence: 0.95, unreadable: [], figures: [], method: "AI_VISION", notes: [], ...p });

// ---- bbox fixture: page height 842; top band < 84.2, bottom band > 757.8 -----------------------------------------
const line = (y: number, text: string) => `<line xMin="40" yMin="${y}" xMax="400" yMax="${y + 12}">${text.split(" ").map((w) => `<word xMin="0" yMin="0" xMax="1" yMax="1">${w.replace(/&/g, "&amp;")}</word>`).join("")}</line>`;
const page = (n: number, body: string[]) =>
  `<page width="595" height="842"><flow><block>${[
    line(30, "Recall Questions-AUG 2025"),
    line(50, "NEET PG / NEXT"),
    // UPSC CMS style instruction with a FULL STOP, printed in the top band of every page: never a header.
    line(66, "Select the correct answer using the code given below."),
    ...body.map((t, i) => line(200 + i * 20, t)),
    // Body instruction printed on every page (not in a band): never a header either.
    line(500, "Consider the following statements"),
    line(800, String(n).padStart(2, "0")),
  ].join("")}</block></flow></page>`;
const xml = `<html><body><doc>${[1, 2, 3, 4].map((n) => page(n, [`${n}. A patient presents with fever & rash.`, "A) One", "B) Two"])).join("")}</doc></body></html>`;
const bands = parseBandLines(xml);
ok("bbox parsed: 4 pages, band lines only", bands.length === 4 && bands[0].includes("Recall Questions-AUG 2025") && bands[0].includes("01") && !bands[0].some((l) => /patient|statements/.test(l)), bands[0]);
ok("entities decoded in band text", parseBandLines(`<page width="10" height="100"><line xMin="0" yMin="1" xMax="1" yMax="2"><word xMin="0" yMin="1" xMax="1" yMax="2">A&amp;B</word></line></page>`)[0][0] === "A&B");
const headers = runningHeaderLines(bands);
ok("headers found (top band, ≥ half of pages)", headers.has("recall questions aug 2025") && headers.has("neet pg next"), [...headers]);
ok("CMS instruction ending '.' in the band is never a header (QA finding 2)", ![...headers].some((h) => h.startsWith("select the correct answer")), [...headers]);
ok("body lines never headers, even on every page", ![...headers].some((h) => /statements|patient/.test(h)));
ok("page numbers differ per page → not headers", !headers.has("01") && !headers.has("02"));
ok("too few pages → no headers", runningHeaderLines(bands.slice(0, 2)).size === 0);

const stem = "A patient presents with fever. What is the next step?";
const options = [opt("A", "One"), opt("B", "Two"), opt("C", "Three"), opt("D", "Four")];
const q1 = Q({ stem, options, instructions: "Recall Questions-AUG 2025", passage: "NEET PG / NEXT" });
ok("header-only instructions / passage cleared", dropRunningHeader(q1, headers).length === 2 && q1.instructions === null && q1.passage === null, q1);
ok("stem + options untouched", q1.stem === stem && q1.options.map((o) => o.text).join() === "One,Two,Three,Four");
ok("reviewer note added", q1.notes?.some((n) => n.includes("Page header text removed")));
const cms = Q({ stem, options, instructions: "Select the correct answer using the code given below." });
dropRunningHeader(cms, headers);
ok("CMS instruction kept in instructions (QA finding 2)", cms.instructions === "Select the correct answer using the code given below.");
const q2 = Q({ stem, options, instructions: "Read the following case and answer.", passage: "Recall Questions-AUG 2025\nA 40-year-old man with chest pain." });
dropRunningHeader(q2, headers);
ok("real instructions kept", q2.instructions === "Read the following case and answer.");
ok("clinical passage with a header line kept whole (never partial cut)", q2.passage === "Recall Questions-AUG 2025\nA 40-year-old man with chest pain." && !q2.notes?.length);
const q3 = Q({ stem: "Which enzyme activity is equal in both groups?", options });
dropRunningHeader(q3, headers);
ok("stem never touched", q3.stem === "Which enzyme activity is equal in both groups?");
ok("no headers known (scanned PDF / no positions) → unchanged", dropRunningHeader(Q({ stem, options, instructions: "Recall Questions-AUG 2025" }), new Set()).length === 0);

// ---- "hi" copies (QA finding 1): dropped on English-only jobs only ------------------------------------------------
const pageOut = (enStem: string, hiStem: string): PageOutput => ({ questions: [{ number: 97, section: null, type: "SINGLE_CORRECT", instructions: null, passage: null, stem: enStem, rich: false, options: [{ label: "A)", text: "Type A" }, { label: "B)", text: "Type B" }], list_i: [], list_ii: [], figures: [], printed_answer: [], confidence: 0.9, unreadable: [], continues_on_next_page: false, continued_from_previous_page: false, hi: { stem: hiStem, options: [{ label: "A)", text: "Type A" }], unreadable: [] } }] }) as unknown as PageOutput;
const en = "Identify the type of bile duct injury";
ok("English-only job: English copy in hi dropped", !toExtracted(pageOut(en, "Identify the  type of bile duct injury"), 23, "m", { englishOnly: true })[0].hi);
ok("English-only job: different text in hi kept (reviewed)", !!toExtracted(pageOut(en, "Pitt nali ki chot"), 23, "m", { englishOnly: true })[0].hi);
const formula = "If x = 2, then x^2 + 1 = ?";
ok("bilingual job: identical formula stem keeps its Hindi version", toExtracted(pageOut(formula, formula), 5, "m", { englishOnly: false })[0].hi?.stem === formula);
ok("default (no job flag): hi kept", !!toExtracted(pageOut(en, en), 5, "m")[0].hi);
ok("bilingual job: real Hindi kept", toExtracted(pageOut(en, "पित्त नली की चोट का प्रकार पहचानें"), 23, "m", { englishOnly: false })[0].hi?.stem.startsWith("पित्त"));

// ---- N4: failed / incomplete header analysis is never cached; success is cached once ----------------------------
async function cacheChecks() {
  const cache = new Map<string, Promise<Set<string>>>();
  let calls = 0;
  const failing = () => { calls++; return Promise.reject(new Error("pdftotext timed out")); };
  ok("N4 failed run → no headers (nothing removed)", (await cachedHeaders(cache, "k1", 4, failing)).size === 0);
  ok("N4 failed run not cached", !cache.has("k1"));
  const good = () => { calls++; return Promise.resolve(bands); };
  ok("N4 next attempt retries and succeeds", (await cachedHeaders(cache, "k1", 4, good)).has("recall questions aug 2025") && calls === 2, calls);
  await cachedHeaders(cache, "k1", 4, good);
  ok("N4 success cached (loader not called again)", calls === 2, calls);
  const partial = () => { calls++; return Promise.resolve(bands.slice(0, 3)); };
  ok("N4 incomplete run (3 of 4 pages) → no headers", (await cachedHeaders(cache, "k2", 4, partial)).size === 0);
  ok("N4 incomplete run not cached", !cache.has("k2"));
  // Two pages asking at once share ONE run; a failure of that run does not delete a newer entry.
  let release: (v: string[][]) => void = () => {};
  const slow = () => { calls++; return new Promise<string[][]>((_, rej) => { release = () => rej(new Error("x")); }); };
  const c0 = calls;
  const p1 = cachedHeaders(cache, "k3", 4, slow);
  const p2 = cachedHeaders(cache, "k3", 4, slow);
  ok("N4 concurrent callers share one run", calls === c0 + 1 && p1 === p2);
  release([]);
  await p1;
  const p3 = cachedHeaders(cache, "k3", 4, good);
  await p2;
  ok("N4 old failure never removes the newer entry", cache.get("k3") === p3 && (await p3).size === 2);
}

cacheChecks().then(() => {
  console.log(`running-header (incl. cache): ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
});
