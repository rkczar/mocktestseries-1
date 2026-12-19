/**
 * Importer P1 (2026-11-11) — formula parsing, re-scan pass accounting, academic-review hold. Synthetic / copied test
 * text, disposable scratch DB, scratch storage, mock OpenRouter on loopback: never real AI, never production.
 *
 *   npx tsx scripts/importer-recovery-fixtures.ts /tmp/p1
 *   node scripts/mock-openrouter-vision.mjs 3551 /tmp/p1/mock-vision.json &
 *   AI_IMPORT_DISABLE_KICK=1 AI_IMPORT_OCR=off OPENROUTER_TEST_BASE_URL=http://127.0.0.1:3551 FX_TEST_BASE_URL=http://127.0.0.1:3551 \
 *   STORAGE_DIR=<scratch> IMPORT_STAGING_DIR=<scratch> AI_IMPORT_VAULT_DIR=<scratch> DATABASE_URL=<scratch mts_*> \
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-importer-p1.ts /tmp/p1
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import path from "node:path";
import { AiImportPaperType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { CHUNK_BYTES, ISSUE_DEFS, normalizeImporterSettings, type ImporterSettings } from "@/lib/ai-import/config";
import { controlCharFindings } from "@/lib/ai-import/formula-check";
import { saveImporterSettings, getImporterSettings } from "@/lib/ai-import/settings";
import { importBlocker } from "@/lib/ai-import/adapter";
import { addFile, completeFile, confirmJob, createJob, putChunk, requestAnalysis, resumeJob, setExpectedQuestions } from "@/lib/ai-import/jobs";
import { runWorker } from "@/lib/ai-import/worker";
import { academicNoteOk, approveQuestions, clearAcademicReview, editQuestion, holdNoteNames, reclassifyQuestions, rescanQuestions, revalidateQuestions, setAcademicReview, setAnswer, setTaxonomy } from "@/lib/ai-import/review";
import { effective } from "@/lib/ai-import/post";
import { escapeLatexCommands, parseModelJson } from "@/lib/ai-import/ai";
import { passCount, withPass } from "@/lib/ai-import/verify-core";
import type { ExtractedQuestion } from "@/lib/ai-import/types";
import { saveOpenRouterKey, setOpenRouterEnabled } from "@/lib/ai-engine/settings";
import { syncCatalog } from "@/lib/ai-engine/catalog";
import { testOpenRouterConnection } from "@/lib/ai-engine/manage";
import { istDayMonth } from "@/lib/ai-engine/budget";
import { createFixtureSubTopic, createFixtureSubject, createFixtureTopic } from "./fixture-taxonomy";

const CONFIRM_ANY = 1_000_000;
if (/mocktestseries(\?|$)/.test(process.env.DATABASE_URL ?? "") || !/\/mts_[a-z0-9_]+(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing: DATABASE_URL must be a scratch mts_* database.");
  process.exit(2);
}
if (!process.env.AI_IMPORT_VAULT_DIR || !process.env.STORAGE_DIR || !process.env.IMPORT_STAGING_DIR) {
  console.error("Set AI_IMPORT_VAULT_DIR, STORAGE_DIR and IMPORT_STAGING_DIR to scratch directories.");
  process.exit(2);
}
const FX = process.argv[2];
const MOCK = process.env.OPENROUTER_TEST_BASE_URL!;

// Network guard: only the loopback mock may be contacted.
const blockedHosts = new Set<string>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const host = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).host;
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
    blockedHosts.add(host);
    throw new Error(`test network guard: request to ${host} refused`);
  }
  return realFetch(input, init);
}) as typeof fetch;

let pass = 0;
let fail = 0;
const section = (s: string) => console.log(`\n=== ${s}`);
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 600)}` : ""}`);
}
async function expectError(name: string, fn: () => Promise<unknown>, re: RegExp) {
  try {
    await fn();
    check(name, false, "no error");
  } catch (e) {
    check(name, re.test(e instanceof Error ? e.message : String(e)), e instanceof Error ? e.message : e);
  }
}
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0008\u000c\u000d]|\u0009[A-Za-z]/;
const field = (raw: string) => (parseModelJson(`{"s":"${raw}"}`) as { s: string }).s;

/** 1. Formula parsing: model JSON exactly as a model writes it (single backslashes), parsed by the production function. */
function parserChecks() {
  section("1. Formula parsing — unescaped LaTeX never becomes a control character");
  // Copies of the three corrupted FSO 2019 readings, as the model wrote them (test strings only; production untouched).
  const fso: [string, string][] = [
    ["Q63 stem", String.raw`grows between $16 - 26\text{ }^\text{o}\text{C}$ and in soil pH $6 - 7$ ?`],
    ["Q136 option", String.raw`$13^{\text{th}}$ February, 1986`],
    ["Q139 option", String.raw`$22^{\text{nd}}$ July, 2019 from Satish Dhawan Space Centre`],
  ];
  for (const [name, raw] of fso) {
    const v = field(raw);
    check(`FSO copy ${name}: kept exactly, no TAB`, v === raw && !CONTROL.test(v), JSON.stringify(v));
  }
  const cmds = [String.raw`\text{th}`, String.raw`\textbf{x}`, String.raw`\frac{a}{b}`, String.raw`\beta`, String.raw`\bar{X}`, String.raw`\nu`, String.raw`\neq`, String.raw`\nabla`, String.raw`\rho`, String.raw`\right)`, String.raw`\rightarrow`, String.raw`\times`, String.raw`\theta`, String.raw`\tau`, String.raw`\tfrac{1}{2}`, String.raw`\forall`, String.raw`\bigcirc`, String.raw`\begin{matrix}`, String.raw`\notin`, String.raw`\therefore`];
  for (const c of cmds) {
    const v = field(`$${c}$`);
    check(`${c} survives as LaTeX`, v === `$${c}$` && !CONTROL.test(v), JSON.stringify(v));
  }
  // σ = √(Σ(x − x̄)²/N) — the 2019 Q37 option (2), written with single backslashes.
  const sd = String.raw`$\sigma = \sqrt{\frac{\sum (x - \bar{x})^2}{N}}$`;
  check("standard-deviation formula (Q37-style) survives intact", field(sd) === sd, field(sd));
  // Already-correct JSON is untouched (existing formats preserved).
  const ok = JSON.stringify({ s: String.raw`$13^{\text{th}}$ \ce{C6H6Cl6} $$\frac{a}{b}$$ \beta` });
  check("properly escaped JSON is not changed by the repair", escapeLatexCommands(ok) === ok && (JSON.parse(ok) as { s: string }).s === (parseModelJson(ok) as { s: string }).s);
  check("\\ce{} chemistry kept", field(String.raw`\ce{R - CH2 - OH}`) === String.raw`\ce{R - CH2 - OH}`);
  check("$$ display maths kept", field(String.raw`$$\text{H}_3\text{C}$$`) === String.raw`$$\text{H}_3\text{C}$$`);
  // Real JSON escapes stay real.
  check("a real line break before a word stays a line break (\\nThe)", field(String.raw`Line one\nThe second`) === "Line one\nThe second");
  check("a line break before 'i)' stays a line break (\\ni) is not \\ni)", field(String.raw`Statements:\ni) one\nii) two`) === "Statements:\ni) one\nii) two");
  check("a line break before 'e' stays (\\ne is not treated as LaTeX)", field(String.raw`a\ne b`) === "a\ne b");
  check("a TAB before an ordinary word stays a TAB", field(String.raw`Name\tAge`) === "Name\tAge");
  check("\\\" and \\\\ escapes kept", field(String.raw`say \"hi\" \\ done`) === String.raw`say "hi" \ done`);
  check("Devanagari \\u escapes kept", field(String.raw`कर`) === "कर");
  check("mixed: an invalid escape (\\alpha, repair path) AND \\text in one string both survive", field(String.raw`$\alpha + 1^{\text{st}}$`) === String.raw`$\alpha + 1^{\text{st}}$`);
  check("an escaped backslash followed by text (\\\\\\\\text) is not doubled again", escapeLatexCommands(String.raw`"\\text"`) === String.raw`"\\text"`);
  check("a ```json fence still parses", (parseModelJson("```json\n{\"s\":\"$\\text{a}$\"}\n```") as { s: string }).s === String.raw`$\text{a}$`);
  let threw = false;
  try {
    parseModelJson(`{"s":"cut off`);
  } catch {
    threw = true;
  }
  check("a cut-off answer is still an error (nothing invented)", threw);
}

function holdUnitChecks() {
  check("F2 pure: \".\" and \" , \" and 4 chars are not reasons", !academicNoteOk(".") && !academicNoteOk(" , ") && !academicNoteOk("a b c d"));
  check("F2 pure: 5 non-space characters is a reason", academicNoteOk("a b c d e") && academicNoteOk("Organic"));
  const tax = [{ name: "Biology", topics: [{ name: "Cell" }, { name: "Genetics" }] }, { name: "Chemistry", topics: [{ name: "Organic" }] }];
  check("F4 pure: codes resolve to names in order", holdNoteNames("Primary S01-T02 vs alternative: S02-T01", tax) === "Primary Biology › Genetics (S01-T02) vs alternative: Chemistry › Organic (S02-T01)", holdNoteNames("Primary S01-T02 vs alternative: S02-T01", tax));
  check("F4 pure: unresolvable codes are kept and marked unknown", holdNoteNames("S03-T01, S01-T09", tax) === "S03-T01 (unknown), S01-T09 (unknown)", holdNoteNames("S03-T01, S01-T09", tax));
  check("F4 pure: text without codes is unchanged", holdNoteNames("no codes here", tax) === "no codes here");
}

function passUnitChecks() {
  section("2a. Pass log (pure)");
  const a = withPass(null, "rescan", "m1", "2026-01-01T00:00:00Z", "req-1");
  const b = withPass({ passes: a } as never, "rescan", "m1", "2026-01-01T00:01:00Z", "req-1");
  const c = withPass({ passes: b } as never, "rescan", "m2", "2026-01-01T00:02:00Z", "req-2");
  check("same request reference counted once", a.length === 1 && b.length === 1 && c.length === 2 && c[1].model === "m2", c);
  check("passes without a reference still add (Verify 2 unchanged)", withPass({ passes: a } as never, "v2", "m").length === 2);
}

async function upload(actor: string, jobId: string, file: string) {
  const bytes = readFileSync(path.join(FX, file));
  const { fileId, chunks } = await addFile({ jobId, actorId: actor, name: file, size: bytes.length, role: "PAPER" as never, paperFileId: null });
  for (let i = 0; i < chunks; i++) await putChunk({ fileId, actorId: actor, index: i, bytes: bytes.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES) });
  return { fileId, ...(await completeFile({ fileId, actorId: actor })) };
}
async function setSettings(patch: (s: ImporterSettings) => ImporterSettings, actor: string) {
  await saveImporterSettings(patch(normalizeImporterSettings(await getImporterSettings())), actor);
}
const mockCalls = async () => (await (await realFetch(`${MOCK}/__mock/stats`)).json()) as { byModel: Record<string, number> };
const totalCalls = async () => Object.values((await mockCalls()).byModel).reduce((a, b) => a + b, 0);

async function main() {
  parserChecks();
  passUnitChecks();
  holdUnitChecks();
  if (process.env.P1_PURE_ONLY === "1") return;
  if (!FX) throw new Error("fixture directory missing");
  const suffix = Date.now().toString(36);
  const admin = await prisma.adminUser.findFirstOrThrow({ where: { role: { name: "MASTER_ADMIN" } }, select: { id: true } });
  const actor = admin.id;
  const exam = await prisma.exam.create({ data: { name: `P1 Exam ${suffix}`, code: `P1-${suffix}`, isActive: true, languageMode: "BILINGUAL" } });
  const bio = await createFixtureSubject(prisma, { examId: exam.id, name: `P1 Biology ${suffix}` });
  const cellT = await createFixtureTopic(prisma, { subjectId: bio.id, name: `P1 Cell ${suffix}` });
  const chem = await createFixtureSubject(prisma, { examId: exam.id, name: `P1 Chemistry ${suffix}` });
  const organic = await createFixtureTopic(prisma, { subjectId: chem.id, name: `P1 Organic ${suffix}` });

  section("Setup: bilingual scanned paper, mock vision (₹0)");
  await saveOpenRouterKey(`sk-or-v1-mock${"x".repeat(40)}-valid`, "script");
  check("OpenRouter (mock) connection test", (await testOpenRouterConnection()).ok);
  await setOpenRouterEnabled(true);
  await syncCatalog();
  await prisma.aiBudgetReservation.deleteMany({ where: { feature: { startsWith: "qimport_" } } });
  const mockIds = (await prisma.aiModel.findMany({ where: { id: { startsWith: "mock" }, isImageModel: false }, select: { id: true } })).map((m) => m.id);
  await setSettings((s) => ({ ...s, aiEnabled: true, selection: { mode: "manual" }, importerModels: mockIds, models: { extract: "mockvision/reader", extractFallbacks: [], verify: null, classify: null, key: null }, privacy: { dataCollection: "deny", zdr: false } }), actor);
  await realFetch(`${MOCK}/__mock/reset`, { method: "POST" });
  const jobId = await createJob({ actorId: actor, title: `P1 paper ${suffix}`, examId: exam.id, paperType: AiImportPaperType.FULL_PAPER, subjectId: null, year: 2024, paperCode: null, previousYearPaperId: null, budgetInr: 8 });
  const paper = await upload(actor, jobId, "recovery-paper.pdf");
  await requestAnalysis(jobId, actor);
  await runWorker(120_000);
  await setExpectedQuestions({ jobId, actorId: actor, expected: 11 });
  const j0 = await prisma.aiImportJob.findUniqueOrThrow({ where: { id: jobId } });
  await confirmJob({ jobId, actorId: actor, examId: j0.examId, paperType: j0.paperType, subjectId: j0.subjectId, year: j0.year, paperCode: j0.paperCode, previousYearPaperId: j0.previousYearPaperId, confirmedMaxInr: CONFIRM_ANY });
  await runWorker(300_000);
  check("job processed", (await prisma.aiImportJob.findUniqueOrThrow({ where: { id: jobId } })).status === "NEEDS_REVIEW");
  const all = async () => prisma.aiImportQuestion.findMany({ where: { jobId }, include: { figures: true, versions: true }, orderBy: { orderIndex: "asc" } });
  const byNo = async (n: number) => (await all()).find((x) => effective(x).number === n)!;
  const passesOf = async (n: number) => ((await byNo(n)).data as unknown as ExtractedQuestion).paperVerify?.passes ?? [];
  const page1 = await prisma.aiImportPage.findFirstOrThrow({ where: { fileId: paper.fileId, pageNumber: 1 } });

  section("2. Re-scan pass accounting");
  const q2 = await byNo(2);
  const p0 = (await passesOf(2)).length;
  // (a) Budget preflight: the importer budget is used up → refused before anything is queued.
  const settings = await getImporterSettings();
  const { istDay, istMonth } = istDayMonth();
  const filler = await prisma.aiBudgetReservation.create({ data: { requestKey: `p1-filler-${suffix}`, feature: "qimport_extract", reservedInr: settings.budget.totalInr + 1, settledInr: settings.budget.totalInr + 1, costKnown: true, status: "SETTLED", istDay, istMonth } });
  const calls0 = await totalCalls();
  await expectError("budget used up → Re-scan refused by the preflight, with the budget message", () => rescanQuestions([q2.id], "question", actor), /Re-scan not started: [^]*budget[^]*no verification pass was used/);
  const pg1a = await prisma.aiImportPage.findUniqueOrThrow({ where: { id: page1.id } });
  check("…nothing queued: job status unchanged, page 1 has no stored request", (await prisma.aiImportJob.findUniqueOrThrow({ where: { id: jobId } })).status === "NEEDS_REVIEW" && !(pg1a.rawOutput as { rescan?: unknown }).rescan && pg1a.status === "DONE");
  check("…no pass used by the refused request", (await passesOf(2)).length === p0);
  // (b) A request consumes nothing; (c) a run that reads nothing consumes nothing.
  await prisma.aiBudgetReservation.delete({ where: { id: filler.id } });
  await rescanQuestions([q2.id], "question", actor);
  check("request accepted → no pass used by the request itself", (await passesOf(2)).length === p0);
  // The budget is used up AFTER the request was accepted: the worker refuses at reserve(), nothing is read.
  const filler2 = await prisma.aiBudgetReservation.create({ data: { requestKey: `p1-filler2-${suffix}`, feature: "qimport_extract", reservedInr: settings.budget.totalInr + 1, settledInr: settings.budget.totalInr + 1, costKnown: true, status: "SETTLED", istDay, istMonth } });
  await runWorker(300_000);
  const jb = await prisma.aiImportJob.findUniqueOrThrow({ where: { id: jobId } });
  const skipped = await prisma.aiImportEvent.count({ where: { jobId, type: { in: ["AI_SKIPPED", "PAUSED_BUDGET"] } } });
  check("run stopped by the budget (page skipped / paused), no AI request sent", skipped > 0 && (await totalCalls()) === calls0, { s: jb.status, skipped, calls: await totalCalls(), calls0 });
  check("…zero readings → no pass used, no candidate", (await passesOf(2)).length === p0 && !(await byNo(2)).versions.some((v) => v.kind === "RESCAN"));
  check("…the stored request is kept for later", !!((await prisma.aiImportPage.findUniqueOrThrow({ where: { id: page1.id } })).rawOutput as { rescan?: unknown }).rescan);
  // (d) The reading completes and its candidate is saved → exactly one pass, with the model that read it.
  await prisma.aiBudgetReservation.delete({ where: { id: filler2.id } });
  if (jb.status === "PAUSED_BUDGET") check("resumed by an administrator", (await resumeJob(jobId, actor, CONFIRM_ANY)).started);
  else await rescanQuestions([q2.id], "question", actor); // the page was skipped: the administrator requests it again
  await runWorker(300_000);
  const reqAt = ((await prisma.aiImportPage.findUniqueOrThrow({ where: { id: page1.id } })).rawOutput as { rescanReads?: { at: string }[] }).rescanReads?.length;
  const ps = await passesOf(2);
  const cand = (await byNo(2)).versions.find((v) => v.kind === "RESCAN" && v.status === "PENDING");
  check("reading saved as a candidate → exactly ONE pass", !!cand && ps.length === p0 + 1 && reqAt === 1, { ps, cand: !!cand });
  check("…the pass names the model that actually read it, and the request it belongs to", ps.at(-1)?.kind === "rescan" && ps.at(-1)?.model === "mockvision/reader" && typeof ps.at(-1)?.ref === "string", ps.at(-1));
  // (e) Worker retry of the SAME request (e.g. a crash before the page was marked done): no second pass.
  const ref = ps.at(-1)!.ref!;
  const raw = (await prisma.aiImportPage.findUniqueOrThrow({ where: { id: page1.id } })).rawOutput as Record<string, unknown>;
  await prisma.aiImportPage.update({ where: { id: page1.id }, data: { status: "PENDING", rawOutput: { ...raw, rescan: { keys: [q2.sourceKey], requestedById: actor, requestedAt: ref, view: { kind: "PAGE" } } } as never } });
  await prisma.aiImportJob.update({ where: { id: jobId }, data: { status: "QUEUED" } });
  await runWorker(300_000);
  const ps2 = await passesOf(2);
  check("worker retry of the same request → candidate refreshed, still ONE pass for it", ps2.length === p0 + 1 && ps2.filter((p) => p.ref === ref).length === 1, ps2);
  // (f) NOT_FOUND (the band shows nothing): a reading of nothing for this question → no pass.
  const q3 = await byNo(3);
  const p3 = (await passesOf(3)).length;
  await rescanQuestions([q3.id], "question", actor);
  await runWorker(300_000);
  check("Q3 not found in its band → NOT_FOUND recorded, no pass used", (await byNo(3)).versions.some((v) => v.kind === "RESCAN" && v.status === "NOT_FOUND") && (await passesOf(3)).length === p3);
  // (g) The 3-pass limit is still enforced at request time, now on real readings.
  await rescanQuestions([q2.id], "question", actor);
  await runWorker(300_000);
  await rescanQuestions([q2.id], "question", actor);
  await runWorker(300_000);
  check("three completed readings → three passes", passCount(((await byNo(2)).data as unknown as ExtractedQuestion).paperVerify) === 3, await passesOf(2));
  await expectError("a 4th re-scan is refused (3 verification passes per question)", () => rescanQuestions([q2.id], "question", actor), /already had 3 verification passes/);

  section("3. Academic-review hold");
  const q5 = await byNo(5);
  await setTaxonomy(q5.id, actor, bio.id, cellT.id);
  await setAnswer(q5.id, actor, ["A"]);
  await revalidateQuestions(jobId, [q5.id]);
  const ap0 = await approveQuestions([q5.id], actor);
  check("Q5 approvable before any hold (baseline)", ap0.approved === 1, ap0);
  const firstApproval = await prisma.aiImportEvent.findFirstOrThrow({ where: { jobId, type: "QUESTIONS_APPROVED" }, orderBy: { createdAt: "desc" } });
  await setAcademicReview([q5.id], actor, "AMBIGUOUS_PENDING_ACADEMIC_REVIEW", "Primary S01-T01 vs alternative: S02-T01 (test)");
  let r5 = await byNo(5);
  check("setting a hold withdraws the approval (existing rule) and blocks import", !r5.approvedById && /taxonomy pending academic review/.test(importBlocker(r5, await getImporterSettings()) ?? ""));
  const ap1 = await approveQuestions([q5.id], actor);
  check("…approval refused while held", ap1.approved === 0 && /academic review/.test(ap1.refused[0]?.reason ?? ""), ap1);
  await setTaxonomy(q5.id, actor, chem.id, organic.id);
  r5 = await byNo(5);
  check("manual subject/topic selection does NOT clear the hold", r5.academicReview === "AMBIGUOUS_PENDING_ACADEMIC_REVIEW" && r5.subjectId === chem.id);
  await expectError("clearing without a reason is refused", () => clearAcademicReview(q5.id, actor, "  "), /short reason/);
  await prisma.aiImportQuestion.update({ where: { id: q5.id }, data: { subjectId: null, topicId: null } });
  await expectError("clearing with no subject chosen is refused", () => clearAcademicReview(q5.id, actor, "decided"), /Choose the subject/);
  await setTaxonomy(q5.id, actor, chem.id, organic.id);
  const q4 = await byNo(4);
  await expectError("clearing a question that is not held is refused", () => clearAcademicReview(q4.id, actor, "decided"), /no academic-review hold/);
  await expectError("F2: a reason of \".\" is refused", () => clearAcademicReview(q5.id, actor, "."), /at least 5 letters/);
  await expectError("F2: a reason of 4 non-space characters is refused", () => clearAcademicReview(q5.id, actor, " o k a y "), /at least 5 letters/);
  check("F2: the refused reasons left the hold in place", (await byNo(5)).academicReview === "AMBIGUOUS_PENDING_ACADEMIC_REVIEW");
  // F1: the mapping under the hold came from the local classifier (synthetic), not from an administrator.
  await prisma.aiImportQuestion.update({ where: { id: q5.id }, data: { taxonomySource: "local classifier", taxonomyConfidence: 0.4 } });
  r5 = await byNo(5);
  const reviewedAt = r5.reviewedAt?.toISOString() ?? null;
  await clearAcademicReview(q5.id, actor, "Organic chemistry per syllabus unit I (test decision)");
  r5 = await byNo(5);
  check("explicit decision clears the hold", r5.academicReview === null && r5.academicReviewNote === null);
  check("F1: clearing saves the mapping as the admin's decision (source admin, confidence 1, ids unchanged)", r5.taxonomySource === "admin" && r5.taxonomyConfidence === 1 && r5.subjectId === chem.id && r5.topicId === organic.id, { source: r5.taxonomySource, conf: r5.taxonomyConfidence });
  await expectError("F1: a later re-classify is refused (settled)", () => reclassifyQuestions([q5.id], actor), /Every selected question is settled/);
  r5 = await byNo(5);
  check("F1: …and the mapping is unchanged after it", r5.subjectId === chem.id && r5.topicId === organic.id && r5.taxonomySource === "admin");
  check("…approval fields untouched by the clear (still not approved; reviewedAt unchanged)", !r5.approvedById && (r5.reviewedAt?.toISOString() ?? null) === reviewedAt);
  const ev = await prisma.aiImportEvent.findFirst({ where: { jobId, type: "ACADEMIC_REVIEW_CLEARED" }, orderBy: { createdAt: "desc" } });
  const evData = ev?.data as { previous?: { status?: string; note?: string }; note?: string } | null;
  check("…event records who, the previous status + note, and the decision reason", ev?.actorId === actor && evData?.previous?.status === "AMBIGUOUS_PENDING_ACADEMIC_REVIEW" && /test/.test(evData?.previous?.note ?? "") && /Organic chemistry/.test(evData?.note ?? ""), ev);
  check("…audit log entry written", (await prisma.auditLog.count({ where: { action: "AI_IMPORT_ACADEMIC_REVIEW_CLEARED" } })) >= 1);
  check("…earlier approval history kept (the original approval event is still there, unchanged)", JSON.stringify(await prisma.aiImportEvent.findUnique({ where: { id: firstApproval.id } })) === JSON.stringify(firstApproval));
  const ap2 = await approveQuestions([q5.id], actor);
  check("…and the question is approvable again (approval is a separate, explicit step)", ap2.approved === 1, ap2);

  check("the hold refusal tells the admin how to clear it (Clear hold card), keeping the code", /AMBIGUOUS_PENDING_ACADEMIC_REVIEW\) — choosing a subject\/topic does not clear this hold: .*Clear hold — mapping confirmed/.test(ap1.refused[0]?.reason ?? ""), ap1.refused[0]);

  section("4. Formula damage + manual formula verification (2026-11-11)");
  const fq = await byNo(3);
  const enStem = effective(fq).stem;
  await setTaxonomy(fq.id, actor, bio.id, cellT.id);
  await setAnswer(fq.id, actor, ["A"]);
  // A formula question read by local OCR (synthetic flag on scratch data): checked against the page, one question at a time.
  const fd3 = fq.data as unknown as ExtractedQuestion;
  await prisma.aiImportQuestion.update({ where: { id: fq.id }, data: { data: { ...fd3, method: "LOCAL_OCR" } as never } });
  await revalidateQuestions(jobId, [fq.id]);
  let fr3 = await byNo(3);
  check("formula question read by OCR → FORMULA_NEEDS_MANUAL_VERIFICATION (not blocking)", fr3.issueCodes.includes("FORMULA_NEEDS_MANUAL_VERIFICATION"), fr3.issueCodes);
  const bulk = await approveQuestions([fq.id, q5.id], actor);
  check("…a bulk approval refuses it (decide on its own page)", bulk.refused.some((x) => x.id === fq.id && /decide it on its own/.test(x.reason)), bulk);
  const single = await approveQuestions([fq.id], actor);
  check("…an individual approval (the admin's check) approves it", single.approved === 1, single);
  // The FSO Q136 failure: \text eaten into TAB + "ext" in the stored English stem.
  const damaged = enStem.replace("\\text", "\text");
  await prisma.aiImportQuestion.update({ where: { id: fq.id }, data: { data: { ...fd3, method: "AI_VISION", stem: damaged } as never } });
  await revalidateQuestions(jobId, [fq.id]);
  fr3 = await byNo(3);
  check("TAB-damaged formula → FORMULA_TEXT_CORRUPT (blocking) with a visible spot + suggestion", fr3.issueCodes.includes("FORMULA_TEXT_CORRUPT") && /⟨TAB⟩ext/.test((fr3.issues as Record<string, string>).FORMULA_TEXT_CORRUPT ?? "") && (fr3.issues as Record<string, string>).FORMULA_TEXT_CORRUPT.includes(enStem), fr3.issues);
  check("…import gate blocks it even though it was approved earlier", !!importBlocker({ ...fr3, figures: [] }, await getImporterSettings()));
  const ap3 = await approveQuestions([fq.id], actor);
  check("…approval refused (approval never clears it)", ap3.approved === 0 && /Formula text damaged/.test(ap3.refused[0]?.reason ?? ""), ap3);
  const before = { stem: effective(fr3).stem, data: JSON.stringify(fr3.data) };
  check("…nothing was rewritten automatically", before.stem === damaged);
  const fe3 = effective(fr3);
  await editQuestion(fq.id, actor, { stem: enStem, options: fe3.options.map((o) => ({ label: o.label, text: o.text })), type: fe3.type, contentFormat: fe3.contentFormat });
  fr3 = await byNo(3);
  check("explicit admin correction stores the fixed text (as an audited edit)", effective(fr3).stem === enStem);
  const ap4 = await approveQuestions([fq.id], actor); // approval re-checks first (no AI)
  fr3 = await byNo(3);
  check("…the re-check clears the damage flag and the corrected question is approvable", ap4.approved === 1 && !fr3.issueCodes.includes("FORMULA_TEXT_CORRUPT"), { ap4, codes: fr3.issueCodes });

  section("5. FSO failure patterns (synthetic copies built from the audit descriptions; no production data)");
  // Each pattern is written into a spare fixture row, re-checked by the production post-processing (no AI), then approved.
  const pattern = async (n: number, name: string, patch: Partial<ExtractedQuestion>) => {
    const row = await byNo(n);
    const base = row.data as unknown as ExtractedQuestion;
    const data = { ...base, ...patch } as ExtractedQuestion;
    await prisma.aiImportQuestion.update({ where: { id: row.id }, data: { data: data as never, editedData: Prisma.DbNull, contentFormat: data.contentFormat } });
    await setTaxonomy(row.id, actor, bio.id, cellT.id);
    await setAnswer(row.id, actor, ["A"]);
    await revalidateQuestions(jobId, [row.id]);
    const after = await byNo(n);
    const ap = await approveQuestions([row.id], actor);
    const final = await byNo(n);
    console.log(`    ${name}: codes=${after.issueCodes.join(",")} approve=${ap.approved ? "approved" : `refused (${ap.refused[0]?.reason.slice(0, 90)})`}`);
    // Content only: the checks legitimately record their own results in the stored record.
    const content = (x: ExtractedQuestion) => JSON.stringify([x.stem, x.options.map((o) => o.text), x.hi?.stem ?? null, x.hi?.options.map((o) => o.text) ?? null]);
    return { after, ap, unchanged: content(final.data as unknown as ExtractedQuestion) === content(data) && final.editedData === null };
  };
  const opt = (xs: string[]) => xs.map((t, i) => ({ label: "ABCD"[i], printed: `(${i + 1})`, text: t }));
  const hiOf = (stem: string, xs: string[]) => ({ stem, options: opt(xs), confidence: 0.95, unreadable: [], sameOptionOrder: true, figuresDiffer: false } as unknown as ExtractedQuestion["hi"]);
  // Q37: never read — empty stem, empty options, no Hindi.
  const p37 = await pattern(6, "Q37 empty", { stem: "", options: opt(["", "", "", ""]), hi: null as never, contentFormat: "PLAIN" });
  check("Q37 pattern (empty question): blocked, not approvable", p37.ap.approved === 0 && p37.after.issueCodes.some((c) => ISSUE_DEFS[c]?.blocking), p37.after.issueCodes);
  check("…no false formula-damage flag on an empty row; nothing filled in automatically", !p37.after.issueCodes.includes("FORMULA_TEXT_CORRUPT") && p37.unchanged);
  // Q63: \text eaten into TAB three times in BOTH the English and the Hindi stem.
  const t63 = "$16 - 26\text{ }^\text{o}\text{C}$";
  const p63 = await pattern(7, "Q63 TAB en+hi", { stem: `The crop grows between ${t63} and in soil pH $6 - 7$?`, options: opt(["Wheat", "Rice", "Maize", "Barley"]), hi: hiOf(`फसल ${t63} तथा मृदा pH $6 - 7$ में उगती है?`, ["गेहूँ", "धान", "मक्का", "जौ"]), contentFormat: "RICH_V1" });
  check("Q63 pattern: FORMULA_TEXT_CORRUPT, refused, text not repaired automatically", p63.after.issueCodes.includes("FORMULA_TEXT_CORRUPT") && p63.ap.approved === 0 && /Formula text damaged/.test(p63.ap.refused[0]?.reason ?? "") && p63.unchanged, p63.after.issueCodes);
  check("…the Hindi stem's damage is detected on its own too", controlCharFindings(`फसल ${t63}`).spots.length === 3);
  // Q44: ordinals 1st–4th stored as plain 1–4 (no markup, no control characters).
  const p44 = await pattern(9, "Q44 plain ordinals", { stem: "Which stage comes first?", options: opt(["1", "2", "3", "4"]), hi: hiOf("कौन सा चरण पहले आता है?", ["1", "2", "3", "4"]), contentFormat: "PLAIN" });
  check("Q44 pattern: no false formula flag on plain numbers (lost ordinals need the page — reported as a limit)", !p44.after.issueCodes.some((c) => c.startsWith("FORMULA_")) && p44.unchanged, p44.after.issueCodes);
  // FSO 2022 Q35: wrong / broken chemistry (unbalanced bracket) that mhchem renders without an error.
  const ce = ["\\ce{Na2[Fe(CN)5NO}", "\\ce{K4[Fe(CN)6]}", "\\ce{Fe(SCN)3}", "\\ce{FeSO4}"];
  const p35 = await pattern(11, "2022 Q35 chemistry", { stem: "Which reagent gives a violet colour with sulphide ions?", options: opt(ce), hi: hiOf("सल्फाइड आयनों के साथ बैंगनी रंग कौन देता है?", ce), contentFormat: "RICH_V1" });
  check("2022 Q35 pattern: FORMULA_NEEDS_MANUAL_VERIFICATION names the unbalanced chemistry", p35.after.issueCodes.includes("FORMULA_NEEDS_MANUAL_VERIFICATION") && /unbalanced brackets in chemistry/.test((p35.after.issues as Record<string, string>).FORMULA_NEEDS_MANUAL_VERIFICATION ?? ""), p35.after.issues);
  check("…a single approval on its own page is the admin's check (bulk is refused — section 4); text not changed", p35.unchanged);

  section("6. Taxonomy relationships (exam → subject → topic → sub-topic)");
  const other = await prisma.exam.create({ data: { name: `P1 Other ${suffix}`, code: `P1O-${suffix}`, isActive: true } });
  const foreign = await createFixtureSubject(prisma, { examId: other.id, name: `P1 Foreign ${suffix}` });
  const sub = await createFixtureSubTopic(prisma, { topicId: cellT.id, name: `P1 Mitochondria ${suffix}` });
  const sub2 = await createFixtureSubTopic(prisma, { topicId: organic.id, name: `P1 Alcohols ${suffix}` });
  const t5 = await byNo(5);
  const keep = { s: t5.subjectId, t: t5.topicId, st: t5.subTopicId, ap: t5.approvedById };
  await expectError("subject of another exam refused", () => setTaxonomy(t5.id, actor, foreign.id, null), /not configured for this exam/);
  await expectError("topic under another subject refused", () => setTaxonomy(t5.id, actor, bio.id, organic.id), /does not belong to the subject/);
  await expectError("sub-topic under another topic refused", () => setTaxonomy(t5.id, actor, bio.id, cellT.id, sub2.id), /sub-topic does not belong to the topic/);
  await expectError("unknown (stale) subject id refused", () => setTaxonomy(t5.id, actor, "cl_stale_subject_id_000000", null), /not configured for this exam/);
  const t5b = await byNo(5);
  check("…every refusal left the question exactly as it was (mapping + approval)", t5b.subjectId === keep.s && t5b.topicId === keep.t && t5b.subTopicId === keep.st && t5b.approvedById === keep.ap);
  await setTaxonomy(t5.id, actor, bio.id, cellT.id, sub.id);
  const t5c = await byNo(5);
  check("valid exam→subject→topic→sub-topic accepted; the change withdraws approval (no automatic approval)", t5c.subjectId === bio.id && t5c.topicId === cellT.id && t5c.subTopicId === sub.id && !t5c.approvedById);
  const ap6 = await approveQuestions([t5.id], actor);
  check("…approves only on an explicit Approve", ap6.approved === 1 && !(await byNo(5)).questionId, ap6);
  await prisma.aiImportQuestion.update({ where: { id: t5.id }, data: { subjectId: null, topicId: null, subTopicId: null } });
  const ap7 = await approveQuestions([t5.id], actor);
  check("missing subject → refused with a reason", ap7.approved === 0 && /subject/i.test(ap7.refused[0]?.reason ?? ""), ap7);
  // FSO 2022 Q109 pattern: a match question whose List I items have no key. Bulk Import refuses the WHOLE package for it.
  await setTaxonomy(t5.id, actor, bio.id, cellT.id);
  const m5 = (await byNo(5)).data as unknown as ExtractedQuestion;
  check("Q5 is a match question with keyed lists (baseline)", (m5.listI?.length ?? 0) > 0 && m5.listI!.every((x) => x.key));
  await prisma.aiImportQuestion.update({ where: { id: t5.id }, data: { data: { ...m5, listI: m5.listI!.map((x) => ({ ...x, key: "" })) } as never } });
  const ap8 = await approveQuestions([t5.id], actor);
  check("keyless List I (FSO 2022 Q109 pattern) → refused at Approve with an actionable reason", ap8.approved === 0 && /List I item .* needs a key such as A, I or 1/.test(ap8.refused[0]?.reason ?? ""), ap8);
  check("…and excluded by the import gate even if approved earlier (so it cannot stop the other questions' import)", !!importBlocker({ ...(await byNo(5)), approvedById: actor, figures: [] }, await getImporterSettings()));
  await prisma.aiImportQuestion.update({ where: { id: t5.id }, data: { data: m5 as never } });
  const ap9 = await approveQuestions([t5.id], actor);
  check("…with keys restored it approves again", ap9.approved === 1, ap9);
  check("no Question Bank row written by any approval in this suite", (await prisma.aiImportQuestion.count({ where: { jobId, questionId: { not: null } } })) === 0);

  section("2b. Re-scan entire source page with Indra OCR + Hybrid OCR (QA 2026-12-19)");
  const strip = (d: unknown) => { const e = d as Record<string, unknown>; return JSON.stringify(["number", "stem", "options", "instructions", "passage", "hi", "listI", "listII", "figures"].map((k) => e[k] ?? null)); }; // content only — passes / checks / classification are bookkeeping
  const notesOf = (v: { data: unknown } | undefined) => ((v?.data as ExtractedQuestion | undefined)?.notes ?? []).join(" | ");
  const qo = await byNo(4);
  // Bilingual paper: Hindi OCR is on hold → refused before anything is queued (QA finding 4).
  await expectError("bilingual paper → OCR re-scan refused (Hindi OCR on hold), nothing queued", () => rescanQuestions([qo.id], "ocr", actor), /bilingual[^]*Hindi OCR is on hold/);
  check("…no request stored", !((await prisma.aiImportPage.findFirstOrThrow({ where: { fileId: paper.fileId, pageNumber: qo.pages[0] } })).rawOutput as { rescan?: unknown }).rescan);
  // N1: a Hindi-only exam is refused too (the local OCR reads English only).
  await prisma.exam.update({ where: { id: exam.id }, data: { languageMode: "HINDI" } });
  await expectError("Hindi-only exam → OCR re-scan refused, nothing queued (N1)", () => rescanQuestions([qo.id], "ocr", actor), /not English-only \(Hindi\)[^]*Hindi OCR is on hold/);
  check("…no request stored (Hindi-only)", !((await prisma.aiImportPage.findFirstOrThrow({ where: { fileId: paper.fileId, pageNumber: qo.pages[0] } })).rawOutput as { rescan?: unknown }).rescan);
  // The same scanned paper as an English-only exam from here on (scratch fixture).
  await prisma.exam.update({ where: { id: exam.id }, data: { languageMode: "ENGLISH" } });
  const qoBefore = JSON.stringify((await byNo(4)).data);
  const q2PassesBefore = (await passesOf(2)).length;
  check("Q2 (same page) is already at the 3-pass limit", q2PassesBefore === 3, q2PassesBefore);
  const q2PendingBefore = (await byNo(2)).versions.filter((v) => v.kind === "RESCAN" && v.status === "PENDING").map((v) => v.id).join();
  await rescanQuestions([qo.id], "ocr", actor);
  const reqO = ((await prisma.aiImportPage.findFirstOrThrow({ where: { fileId: paper.fileId, pageNumber: qo.pages[0] } })).rawOutput as { rescan?: { ocr?: boolean; keys: unknown; view?: { kind: string } } }).rescan;
  check("OCR re-scan request: whole page, ocr flag set", reqO?.ocr === true && reqO.keys === null && reqO.view?.kind === "PAGE", reqO);
  await runWorker(300_000);
  const ocrEv = await prisma.aiImportEvent.findMany({ where: { jobId, type: { in: ["RESCAN_OCR", "RESCAN_OCR_FAILED"] } }, select: { type: true, message: true, data: true } });
  check("scanned PDF: OCR re-scan logged with the engine (Indra → RapidOCR fallback)", ocrEv.some((e) => e.type === "RESCAN_OCR" && /indra|rapidocr/i.test(String((e.data as { engine?: string }).engine))), ocrEv);
  const cO = (await byNo(4)).versions.find((v) => v.kind === "RESCAN" && v.status === "PENDING");
  check("scanned PDF: candidate read by AI + OCR engine, OCR read the page first", !!cO && /\+ (indra|rapidocr)/i.test(cO.model ?? "") && /read the page first/.test(notesOf(cO)), { model: cO?.model, notes: notesOf(cO) });
  const qoAfter = (await byNo(4)).data;
  check("…the question itself is NOT changed (admin must accept)", strip(qoAfter) === strip(JSON.parse(qoBefore)), [strip(qoAfter), strip(JSON.parse(qoBefore))]);
  // QA finding 3: a non-selected question already at the limit gets no candidate and no pass; logged.
  check("pass limit: Q2 still has 3 passes after the whole-page OCR re-scan", (await passesOf(2)).length === 3, await passesOf(2));
  check("…no new candidate for Q2", (await byNo(2)).versions.filter((v) => v.kind === "RESCAN" && v.status === "PENDING").map((v) => v.id).join() === q2PendingBefore);
  const limitEv = await prisma.aiImportEvent.findMany({ where: { jobId, type: "RESCAN_PASS_LIMIT" }, select: { message: true } });
  check("…RESCAN_PASS_LIMIT logged for Q2", limitEv.some((e) => /^Q2: already had 3 verification passes/.test(e.message)), limitEv);
  check("…RESCAN_DONE names the skipped question", (await prisma.aiImportEvent.findFirst({ where: { jobId, type: "RESCAN_DONE" }, orderBy: { createdAt: "desc" }, select: { message: true } }))?.message.includes("skipped at the 3-pass limit") === true);
  const qp = await byNo(6);
  await rescanQuestions([qp.id], "page", actor);
  const reqp = ((await prisma.aiImportPage.findFirstOrThrow({ where: { fileId: paper.fileId, pageNumber: qp.pages[0] } })).rawOutput as { rescan?: { ocr?: boolean; keys: unknown } }).rescan;
  check("plain page re-scan unchanged: no ocr flag", !!reqp && reqp.keys === null && !reqp.ocr, reqp);
  await runWorker(300_000);

  // Digital PDF + PNG upload (English-only exam).
  const processed = async (title: string, file: string) => {
    const id = await createJob({ actorId: actor, title: `${title} ${suffix}`, examId: exam.id, paperType: AiImportPaperType.FULL_PAPER, subjectId: null, year: 2024, paperCode: null, previousYearPaperId: null, budgetInr: 8 });
    const f = await upload(actor, id, file);
    await requestAnalysis(id, actor);
    await runWorker(120_000);
    const j = await prisma.aiImportJob.findUniqueOrThrow({ where: { id } });
    await confirmJob({ jobId: id, actorId: actor, examId: j.examId, paperType: j.paperType, subjectId: j.subjectId, year: j.year, paperCode: j.paperCode, previousYearPaperId: j.previousYearPaperId, confirmedMaxInr: CONFIRM_ANY });
    await runWorker(300_000);
    return { id, fileId: f.fileId };
  };
  const ocrRescanOf = async (job: { id: string; fileId: string }) => {
    const first = await prisma.aiImportQuestion.findFirstOrThrow({ where: { jobId: job.id, status: { not: "REJECTED" } }, orderBy: { orderIndex: "asc" } });
    const before = strip(first.data);
    await rescanQuestions([first.id], "ocr", actor);
    await runWorker(300_000);
    const after = await prisma.aiImportQuestion.findUniqueOrThrow({ where: { id: first.id }, include: { versions: true } });
    const ev = await prisma.aiImportEvent.findMany({ where: { jobId: job.id, type: { in: ["RESCAN_OCR", "RESCAN_OCR_FAILED"] } }, select: { type: true, message: true, data: true } });
    const page = await prisma.aiImportPage.findFirstOrThrow({ where: { fileId: job.fileId, pageNumber: first.pages[0] } });
    return { cand: after.versions.find((v) => v.kind === "RESCAN" && v.status === "PENDING"), unchanged: strip(after.data) === before, ev, kind: page.kind };
  };
  const dig = await ocrRescanOf(await processed("P1 digital", "digital-paper.pdf"));
  check("digital PDF: page has a text layer", dig.kind === "TEXT" || dig.kind === "TEXT_UNRELIABLE", dig.kind);
  check("digital PDF: OCR ran (engine logged)", dig.ev.some((e) => e.type === "RESCAN_OCR"), dig.ev);
  check("digital PDF: native text stays primary, OCR is the cross-check (QA finding 4)", !!dig.cand && /PDF's own text was the primary source/.test(notesOf(dig.cand)) && !/read the page first/.test(notesOf(dig.cand)), notesOf(dig.cand));
  check("digital PDF: question unchanged until accepted", dig.unchanged);
  const img = await ocrRescanOf(await processed("P1 image", "paper-page1.png"));
  check("PNG upload: read by the IMAGE OCR reader, not the PDF reader (QA finding 5)", img.ev.some((e) => e.type === "RESCAN_OCR") && !img.ev.some((e) => e.type === "RESCAN_OCR_FAILED"), img.ev);
  check("PNG upload: candidate saved, OCR read the page first", !!img.cand && /read the page first/.test(notesOf(img.cand)), notesOf(img.cand));
  check("PNG upload: question unchanged until accepted", img.unchanged);
  // OCR switched off: refused at request time; switched off after the request → failure logged WITH the engine (QA finding 8).
  const imgQ = await prisma.aiImportQuestion.findFirstOrThrow({ where: { jobId: (await prisma.aiImportQuestion.findFirstOrThrow({ where: { id: { not: "" }, job: { title: { startsWith: "P1 image" } } }, select: { jobId: true } })).jobId, status: { not: "REJECTED" } }, orderBy: { orderIndex: "asc" } });
  await prisma.aiImportQuestionVersion.updateMany({ where: { questionId: imgQ.id, kind: "RESCAN", status: "PENDING" }, data: { status: "DISCARDED" } });
  process.env.AI_IMPORT_OCR = "off";
  await expectError("OCR not installed → OCR re-scan refused up front", () => rescanQuestions([imgQ.id], "ocr", actor), /not installed on this server/);
  delete process.env.AI_IMPORT_OCR;
  await rescanQuestions([imgQ.id], "ocr", actor);
  process.env.AI_IMPORT_OCR = "off";
  await runWorker(300_000);
  delete process.env.AI_IMPORT_OCR;
  const failEv = await prisma.aiImportEvent.findFirst({ where: { jobId: imgQ.jobId, type: "RESCAN_OCR_FAILED" }, select: { message: true, data: true } });
  check("OCR gone before the worker: RESCAN_OCR_FAILED names the engine", !!failEv && /\((Indra OCR Tiny → RapidOCR fallback|RapidOCR)\)/.test(failEv.message), failEv);
  check("…an AI-only candidate is still saved for the admin", (await prisma.aiImportQuestionVersion.count({ where: { questionId: imgQ.id, kind: "RESCAN", status: "PENDING" } })) === 1);
  const failCand = await prisma.aiImportQuestionVersion.findFirst({ where: { questionId: imgQ.id, kind: "RESCAN", status: "PENDING" } });
  check("…the candidate itself says OCR FAILED, with the engine and the reason (N3)", /Indra OCR \+ Hybrid OCR FAILED \((Indra OCR Tiny → RapidOCR fallback|RapidOCR)\): local OCR is not installed on this server\. This candidate is an AI-only reading/.test(notesOf(failCand ?? undefined)), notesOf(failCand ?? undefined));
  // N1 at the worker: the exam became Hindi-only after the request → OCR skipped, nothing English-only feeds the reading.
  const imgJob = await prisma.aiImportJob.findUniqueOrThrow({ where: { id: imgQ.jobId }, select: { examId: true } });
  await prisma.aiImportQuestionVersion.updateMany({ where: { questionId: imgQ.id, kind: "RESCAN", status: "PENDING" }, data: { status: "DISCARDED" } });
  const okEvBefore = await prisma.aiImportEvent.count({ where: { jobId: imgQ.jobId, type: "RESCAN_OCR" } });
  await rescanQuestions([imgQ.id], "ocr", actor);
  await prisma.exam.update({ where: { id: imgJob.examId }, data: { languageMode: "HINDI" } });
  await runWorker(300_000);
  await prisma.exam.update({ where: { id: imgJob.examId }, data: { languageMode: "ENGLISH" } });
  const hiCand = await prisma.aiImportQuestionVersion.findFirst({ where: { questionId: imgQ.id, kind: "RESCAN", status: "PENDING" } });
  check("exam turned Hindi-only before the worker: OCR not run, no OCR text used (N1)", (await prisma.aiImportEvent.count({ where: { jobId: imgQ.jobId, type: "RESCAN_OCR" } })) === okEvBefore && /OCR FAILED [^]*not English-only/.test(notesOf(hiCand ?? undefined)) && !/read the page first|cross-check/.test(notesOf(hiCand ?? undefined)), notesOf(hiCand ?? undefined));

  check("no real network host was contacted", blockedHosts.size === 0, [...blockedHosts]);
}

main()
  .then(async () => {
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  })
  .catch(async (e) => {
    console.error(e);
    console.log(`\n${pass} passed, ${fail + 1} failed`);
    await prisma.$disconnect();
    process.exit(1);
  });
