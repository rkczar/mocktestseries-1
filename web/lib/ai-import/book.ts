import "server-only";
import { readFile, rm, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AiImportFileRole, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { CHUNK_BYTES } from "@/lib/ai-import/config";
import { addFile, completeFile, createJob, logEvent, putChunk, requestAnalysis } from "@/lib/ai-import/jobs";
import { runTool } from "@/lib/ai-import/tools";
import { resolveVaultDocument } from "@/lib/ai-import/vault-documents";
import type { ExtractedQuestion } from "@/lib/ai-import/types";
import { bookSourceOf, bookStructure, embeddedStart, textLikeArea, type BookFigure, type BookLine, type BookQuestion, type BookSource } from "@/lib/ai-import/book-structure";
import { OCR_DPI } from "@/lib/ai-import/ocr";
import sharp from "sharp";
import { imageRegions } from "@/lib/ai-import/ocr-layout";
import { pageLayout, renderPage } from "@/lib/ai-import/pdf";
import { ensureRender } from "@/lib/ai-import/process";
import { cropFromRender, cropFromScan, iou, storeOriginalFigure, MIN_CROP_SIDE } from "@/lib/ai-import/figures";
import { vaultPath, workDir } from "@/lib/ai-import/vault";
import { getImporterSettings } from "@/lib/ai-import/settings";
export { bookSourceOf, type BookSource };

/**
 * Bulk PDF Sorter (Phase 3): a PYQ book held in the Original Paper Vault is imported ONE SUBJECT AT A TIME from its
 * verified manifest (subject → master PDF page range). Each subject becomes an ordinary importer job (same OCR, AI,
 * review and Question Bank path); the job's config.book keeps the master-file reference so every question maps back
 * to the original page. After the pages are read, runBookPass tags each question with the exam session printed
 * above it, links the printed "Answer. X" and flags solution text read as a question (bookStructure).
 */



/** Creates (and starts the free analysis of) one subject's import from a vault book. Never imports anything. */
export async function createBookSubjectImport(input: { actorId: string; vaultDocumentId: string; subject: string; pdfStart: number; pdfEnd: number; examId: string; subjectId: string }) {
  const doc = await resolveVaultDocument(input.vaultDocumentId);
  if (!doc || doc.ext !== "pdf") throw new Error("The vault file is not an uploaded PDF.");
  if (!(input.pdfStart >= 1 && input.pdfEnd >= input.pdfStart && (doc.pageCount === null || input.pdfEnd <= doc.pageCount))) throw new Error("The page range is outside the book.");
  const dir = await mkdtemp(path.join(os.tmpdir(), "mts-book-"));
  try {
    // The master file is only read; the subject's pages are copied into a new PDF (no re-encoding of the scans).
    await runTool("pdfseparate", ["-f", String(input.pdfStart), "-l", String(input.pdfEnd), doc.path, path.join(dir, "p%d.pdf")], { timeoutMs: 300_000 });
    const parts = Array.from({ length: input.pdfEnd - input.pdfStart + 1 }, (_, i) => path.join(dir, `p${input.pdfStart + i}.pdf`));
    const out = path.join(dir, "subject.pdf");
    await runTool("pdfunite", [...parts, out], { timeoutMs: 300_000, memoryMb: 2048 });
    const bytes = await readFile(out);
    const book: BookSource = { vaultDocumentId: doc.id, sha256: doc.sha256, subject: input.subject, pdfStart: input.pdfStart, pdfEnd: input.pdfEnd };
    const jobId = await createJob({ actorId: input.actorId, title: `${input.subject} — ${doc.displayName} (book pages ${input.pdfStart}–${input.pdfEnd})`.slice(0, 190), examId: input.examId, paperType: "SINGLE_SUBJECT", subjectId: input.subjectId, year: null, paperCode: null, previousYearPaperId: null });
    await prisma.aiImportJob.update({ where: { id: jobId }, data: { config: { ...(((await prisma.aiImportJob.findUniqueOrThrow({ where: { id: jobId }, select: { config: true } })).config as object | null) ?? {}), book } as unknown as Prisma.InputJsonValue } });
    const name = `${input.subject.replace(/[^A-Za-z0-9 &-]+/g, "").trim() || "subject"} p${input.pdfStart}-${input.pdfEnd}.pdf`;
    const f = await addFile({ jobId, actorId: input.actorId, name, size: bytes.length, role: AiImportFileRole.PAPER, paperFileId: null });
    for (let i = 0; i < f.chunks; i++) await putChunk({ fileId: f.fileId, actorId: input.actorId, index: i, bytes: bytes.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES) });
    const done = await completeFile({ fileId: f.fileId, actorId: input.actorId });
    if (!done.ok) throw new Error(`The subject PDF was refused: ${done.reason}`);
    await requestAnalysis(jobId, input.actorId);
    return { jobId, pages: input.pdfEnd - input.pdfStart + 1 };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * The AI page reader returns no figure boxes for scanned book pages (seen on every AI-read Dermatology page), so their
 * photos were never cropped. Every page's pictures are found by ink with no OCR text (ocr-layout.ts imageRegions, as the
 * local reader does) and cut from the original scan like an administrator's crop (review.ts cropFigureFromPage). An area an
 * existing figure already covers is skipped, so nothing is duplicated or replaced. New figures start UNCERTAIN on the
 * page's first question; the layout placement then moves them to their question.
 */
async function findPagePictures(jobId: string, pages: { pageNumber: number; ocrLines: unknown }[], sizes: Map<number, { w: number; h: number }>): Promise<number> {
  const file = await prisma.aiImportFile.findFirst({ where: { jobId, role: AiImportFileRole.PAPER, status: { not: "PURGED" } } });
  if (!file?.storageKey) return 0;
  const full = vaultPath(file.storageKey);
  const settings = await getImporterSettings();
  let made = 0;
  const skipped: object[] = [];
  for (const p of pages) {
    const size = sizes.get(p.pageNumber);
    const ocr = Array.isArray(p.ocrLines) ? (p.ocrLines as { box?: number[] }[]).filter((l) => Array.isArray(l.box) && l.box.length === 4) : [];
    if (!size || !ocr.length) continue;
    const text = ocr.map((l) => ({ x: l.box![0] / size.w, y: l.box![1] / size.h, w: (l.box![2] - l.box![0]) / size.w, h: (l.box![3] - l.box![1]) / size.h }));
    const { data, info } = await sharp(await renderPage(full, p.pageNumber, 72)).greyscale().removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const regions = imageRegions({ data, width: info.width, height: info.height }, text).filter((r) => !r.sparse);
    if (!regions.length) continue;
    const existing = await prisma.aiImportFigure.findMany({ where: { jobId, pageNumber: p.pageNumber, source: { in: ["CROP", "EMBEDDED"] } }, select: { box: true } });
    const boxes = existing.map((f) => f.box as { x: number; y: number; w: number; h: number } | null).filter((b): b is { x: number; y: number; w: number; h: number } => !!b && typeof b.x === "number");
    const fresh = regions.filter((r) => !boxes.some((b) => iou(b, r) >= 0.3));
    if (!fresh.length) continue;
    const host = await prisma.aiImportQuestion.findFirst({ where: { jobId, pages: { has: p.pageNumber } }, orderBy: { orderIndex: "asc" }, select: { id: true } });
    if (!host) continue;
    const render = await ensureRender({ id: jobId }, file, p.pageNumber, settings.limits.renderDpi);
    const layout = await pageLayout(full, p.pageNumber, workDir(jobId)).catch(() => null);
    const scan = layout?.images.find((img) => img.box.w * img.box.h >= 0.85) ?? null;
    const renderWidth = (await sharp(render).metadata()).width ?? 0;
    for (const r of fresh) {
      const box = { x: r.x, y: r.y, w: r.w, h: r.h };
      const crop = (scan && layout ? await cropFromScan(scan, layout, box, renderWidth) : null) ?? (await cropFromRender(render, box));
      if (!crop || Math.min(crop.width, crop.height) < MIN_CROP_SIDE) continue;
      const inside = text.map((t) => Math.max(0, Math.min(r.x + r.w, t.x + t.w) - Math.max(r.x, t.x)) * Math.max(0, Math.min(r.y + r.h, t.y + t.h) - Math.max(r.y, t.y))).filter((a) => a > 0);
      const [colour, grey] = await Promise.all([sharp(crop.bytes).stats(), sharp(crop.bytes).greyscale().stats()]);
      const c = colour.channels;
      const metrics = { coverage: inside.reduce((a, b) => a + b, 0) / (r.w * r.h), lines: inside.length, greyStdev: grey.channels[0].stdev, colour: c.length >= 3 ? Math.abs(c[0].mean - c[2].mean) + Math.abs(c[0].mean - c[1].mean) : 0 };
      if (textLikeArea(metrics)) {
        skipped.push({ page: p.pageNumber, box, ...metrics });
        continue;
      }
      const stored = await storeOriginalFigure(crop.bytes, "png");
      await prisma.aiImportFigure.create({ data: { jobId, fileId: file.id, pageNumber: p.pageNumber, questionId: host.id, owner: "STEM", box: { ...box, crop: { from: scan ? "scan" : "render", width: crop.width, height: crop.height }, reason: "Picture found on the scanned page (an area with no text) by the book pass; the page reader returned no figures." }, source: "CROP", originalKey: stored.key, originalSha256: stored.sha256, originalMime: stored.mime, width: stored.width, height: stored.height, bytes: stored.bytes, description: "Picture found on the scanned page (an area with no text) — check it is this question's image.", confidence: 0.4, mappingStatus: "UNCERTAIN" } });
      made++;
    }
  }
  if (skipped.length) await logEvent(jobId, "BOOK_TEXT_AREAS_SKIPPED", `${skipped.length} ink area(s) that are text or tables (OCR text inside, flat tone, no colour) were not cut as pictures — listed here with their boxes; the original pages are unchanged.`, { areas: skipped });
  return made;
}

/** The book's own promotional tag printed on its solution lines ("Solution: #ZVrecommended"); owner asked 2026-12-19 to drop it. */
const BOOK_TAG = /[ \t]*#\s*Z\s*V\s*recommended\b[ \t]*/gi;

/** Removes the book tag from question, options and explanation; returns the text before the change (kept as the original). */
export function stripBookTags(d: ExtractedQuestion): { next: ExtractedQuestion; original: Record<string, unknown> | null; removed: number } {
  let removed = 0;
  const clean = (s: string | null | undefined) => {
    if (!s) return s;
    const n = s.match(BOOK_TAG)?.length ?? 0;
    removed += n;
    return n ? s.replace(BOOK_TAG, " ").replace(/[ \t]{2,}/g, " ").replace(/[ \t]+\n/g, "\n").trim() : s;
  };
  const stem = clean(d.stem) ?? "";
  const options = d.options?.map((o) => ({ ...o, text: clean(o.text) ?? "" }));
  const explanation = clean(d.hints?.explanation);
  if (!removed) return { next: d, original: null, removed };
  const original: Record<string, unknown> = {};
  if (stem !== d.stem) original.stem = d.stem;
  if (explanation !== d.hints?.explanation) original.explanation = d.hints?.explanation;
  if (options?.some((o, i) => o.text !== d.options[i].text)) original.options = d.options;
  return { next: { ...d, stem, options: options ?? d.options, ...(d.hints ? { hints: { ...d.hints, explanation: explanation ?? null } } : {}) }, original, removed };
}

/** Book jobs only: session / answer / fragment pass over the read pages (runs before VALIDATE). */
export async function runBookPass(job: { id: string; config: unknown }): Promise<void> {
  const book = bookSourceOf(job.config);
  if (!book) return;
  const pages = await prisma.aiImportPage.findMany({ where: { jobId: job.id }, select: { pageNumber: true, ocrLines: true }, orderBy: { pageNumber: "asc" } });
  const lines: BookLine[] = pages.flatMap((p) => (Array.isArray(p.ocrLines) ? (p.ocrLines as { text?: string; box?: number[] }[]) : []).filter((l) => typeof l?.text === "string" && Array.isArray(l.box) && l.box.length === 4).map((l) => ({ page: p.pageNumber, text: l.text!, box: l.box as [number, number, number, number] })));
  const rows = await prisma.aiImportQuestion.findMany({ where: { jobId: job.id }, select: { id: true, data: true, pages: true, orderIndex: true } });
  const qs: BookQuestion[] = rows.map((r) => {
    const d = r.data as unknown as ExtractedQuestion;
    return { id: r.id, number: d.number, printedNumber: d.printedNumber ?? null, pages: d.pages?.length ? d.pages : r.pages, stem: d.stem ?? "", explanation: d.hints?.explanation ?? null, printedAnswer: d.printedAnswer ?? [], optionLabels: (d.options ?? []).map((o) => o.label) };
  });
  const exams = await prisma.exam.findMany({ where: { name: { in: ["INI-CET", "NEET PG", "FMGE"] } }, select: { id: true, name: true } });
  // Page size in OCR pixels (OCR renders at OCR_DPI), to place the figures (normalized boxes) among the OCR lines.
  const doc = await resolveVaultDocument(book.vaultDocumentId).catch(() => null);
  const sizes = new Map<number, { w: number; h: number }>();
  if (doc) for (const m of (await runTool("pdfinfo", ["-f", String(book.pdfStart), "-l", String(book.pdfEnd), doc.path]).catch(() => Buffer.from(""))).toString().matchAll(/Page\s+(\d+) size:\s+([\d.]+) x ([\d.]+) pts/g)) sizes.set(Number(m[1]) - book.pdfStart + 1, { w: (Number(m[2]) * OCR_DPI) / 72, h: (Number(m[3]) * OCR_DPI) / 72 });
  // A failed picture search (e.g. a render error) never stops the job: the pass goes on with the figures it has.
  const found = sizes.size
    ? await findPagePictures(job.id, pages, sizes).catch(async (e: unknown) => {
        await logEvent(job.id, "BOOK_PICTURE_SEARCH_FAILED", `Picture search on the book pages failed and was skipped: ${e instanceof Error ? e.message.slice(0, 200) : "unknown error"}`);
        return 0;
      })
    : 0;
  const figRows = sizes.size ? await prisma.aiImportFigure.findMany({ where: { jobId: job.id, questionId: { not: null }, source: { in: ["CROP", "EMBEDDED"] }, confirmedById: null, mappingStatus: { in: ["OK", "UNCERTAIN"] } }, select: { id: true, pageNumber: true, box: true, questionId: true, owner: true, optionLabel: true, mappingStatus: true, description: true } }) : [];
  const figs: BookFigure[] = figRows.flatMap((f) => { const b = f.box as { x?: number; y?: number; w?: number; h?: number } | null; return b && [b.x, b.y, b.w, b.h].every((v) => typeof v === "number") && sizes.has(f.pageNumber) ? [{ id: f.id, page: f.pageNumber, box: { x: b.x!, y: b.y!, w: b.w!, h: b.h! }, questionId: f.questionId }] : []; });
  const result = bookStructure(lines, qs, undefined, figs, (p) => sizes.get(p)!);
  let tagsRemoved = 0;
  // List order = source order (page → column → top), so sessions are never interleaved; the extraction's order is kept in book.originalOrder.
  const sourceOrder = new Map([...rows].sort((a, b) => (result.byId.get(a.id)?.order ?? Infinity) - (result.byId.get(b.id)?.order ?? Infinity) || a.orderIndex - b.orderIndex).map((r, i) => [r.id, i]));
  for (const r of rows) {
    const t = result.byId.get(r.id);
    if (!t) continue;
    const raw = r.data as unknown as ExtractedQuestion;
    const stripped = stripBookTags(raw);
    tagsRemoved += stripped.removed;
    const d0 = stripped.next;
    // Split at the printed "Qn." marker: a mixed item (solution + the only copy of a question) or a page header read in
    // front of the question. The text before the marker is kept in book.original; a number already used in the same
    // session is not taken (the flag stays for a person).
    const split = !t.fragment && d0.number == null ? embeddedStart(d0.stem, !!t.mixed) : null;
    const clash = !!split && rows.some((o) => o.id !== r.id && (o.data as unknown as ExtractedQuestion).number === split.number && result.byId.get(o.id)?.session?.label === t.session?.label);
    const d: ExtractedQuestion = split ? { ...d0, stem: split.stem, ...(clash ? {} : { number: split.number, label: String(split.number) }) } : d0;
    const startMissing = !t.fragment && !split && d0.number == null && /^[a-z]/.test(d0.stem.trim());
    const pages = d.pages?.length ? d.pages : r.pages;
    const next: ExtractedQuestion = {
      ...d,
      // The extraction is kept as read; only an EMPTY printed answer is filled, from the book's own "Answer." line.
      ...(t.answer && !d.printedAnswer?.length ? { printedAnswer: [t.answer], printedAnswerRaw: t.answerRaw ?? undefined } : {}),
      ...(t.restoreNumber ? { number: t.restoreNumber } : {}),
      book: {
        session: t.session?.label ?? null,
        exam: t.session?.exam ?? null,
        examId: exams.find((e) => e.name === t.session?.exam)?.id ?? null,
        year: t.session?.year ?? null,
        headingPage: t.session ? t.session.page + book.pdfStart - 1 : null,
        masterPages: pages.map((p) => p + book.pdfStart - 1),
        located: t.located,
        answerFrom: t.answer ? (d.printedAnswer?.length ? (d.printedAnswer.join() === t.answer ? "extraction (book line agrees)" : `extraction (book line says ${t.answer})`) : "book answer line") : null,
        answerConflict: !!t.answer && !!d.printedAnswer?.length && d.printedAnswer.join() !== t.answer,
        fragment: t.fragment,
        mixed: t.mixed ?? raw.book?.mixed ?? null,
        explanationLinked: t.explanationLinked,
        restoredNumber: t.restoreNumber ?? null,
        // A re-run keeps the original text saved by the first run.
        ...(raw.book?.original || stripped.original || split ? { original: { ...(split ? { stem: d0.stem } : {}), ...(stripped.original ?? {}), ...(raw.book?.original ?? {}) } } : {}),
        ...(split || raw.book?.split ? { split: raw.book?.split ?? { number: clash ? null : split!.number, removedText: split!.dropped.slice(0, 300) } } : {}),
        ...(startMissing || raw.book?.startMissing ? { startMissing: true } : {}),
        originalOrder: (raw.book as { originalOrder?: number } | undefined)?.originalOrder ?? r.orderIndex,
        internalId: `${d.section ?? ""}#${d.label ?? ""}`,
      },
    };
    await prisma.aiImportQuestion.update({ where: { id: r.id }, data: { data: next as unknown as Prisma.InputJsonValue, orderIndex: sourceOrder.get(r.id) ?? r.orderIndex } });
  }
  // Figures: a picture belongs to the question whose part of the page holds it; a picture after that question's
  // "Answer." line is an explanation picture (kept, never shown with the question). Admin-confirmed figures are not touched;
  // the state before the move is kept on the figure (box.book.before) so every move can be undone.
  let moved = 0, explanation = 0, strips = 0, confirmed = 0;
  for (const f of figRows) {
    const v = result.figures.get(f.id);
    if (!v?.questionId || !v.role) continue;
    const target = result.byId.get(v.questionId);
    if (target?.fragment) continue;
    const box = { ...((f.box as object | null) ?? {}), book: { before: { questionId: f.questionId, owner: f.owner, optionLabel: f.optionLabel, mappingStatus: f.mappingStatus }, reason: v.reason } };
    const keepOption = f.owner === "OPTION" && v.questionId === f.questionId && v.role === "QUESTION";
    const owner = v.role === "EXPLANATION" ? "EXPLANATION" : keepOption ? "OPTION" : "STEM";
    const status = v.textStrip || v.missingQuestion ? "UNCERTAIN" : "OK";
    if (v.questionId === f.questionId && owner === f.owner && status === f.mappingStatus) continue;
    if (v.questionId !== f.questionId) moved++;
    if (owner === "EXPLANATION") explanation++;
    if (v.textStrip) strips++;
    else if (f.mappingStatus === "UNCERTAIN") confirmed++;
    await prisma.aiImportFigure.update({ where: { id: f.id }, data: { questionId: v.questionId, owner, optionLabel: owner === "OPTION" ? f.optionLabel : null, mappingStatus: status, box: box as Prisma.InputJsonValue, description: v.textStrip || v.missingQuestion ? `${v.reason} ${f.description ?? ""}`.trim().slice(0, 500) : f.description } });
  }
  const logged = new Set((await prisma.aiImportEvent.findMany({ where: { jobId: job.id, type: "BOOK_MISSING_QUESTION" }, select: { message: true } })).map((e) => e.message));
  for (const o of result.orphanAnswers) if (![...logged].some((m) => m.startsWith(`Master PDF page ${o.page + book.pdfStart - 1}:`) && m.includes(`"${o.text}"`))) await logEvent(job.id, "BOOK_MISSING_QUESTION", `Master PDF page ${o.page + book.pdfStart - 1}: the book's answer line "${o.text}" has no question above it in this import — a question was probably not extracted (for example its start is cut off in the scan). Check the page and add the question by hand.`, { page: o.page, masterPage: o.page + book.pdfStart - 1, line: o.text });
  await logEvent(job.id, "BOOK_PASS", `Book structure: ${result.stats.sessions} session heading(s); ${result.stats.tagged}/${rows.length} question(s) tagged with a session; ${result.stats.answersFilled} answer(s) linked from the book's "Answer." lines (${result.stats.answerConflicts} disagree with the extraction — kept and flagged); ${result.stats.fragments} solution fragment(s) flagged; ${result.stats.mixed} mixed item(s) (solution + the only copy of a question) flagged to split; ${result.stats.unlocated} question(s) not located on the page; ${result.orphanAnswers.length} answer line(s) with no question (possible missing question on master page ${[...new Set(result.orphanAnswers.map((o) => o.page + book.pdfStart - 1))].join(", ") || "—"}); ${tagsRemoved} "#ZVrecommended" tag(s) removed (original text kept on each question). Figures by page layout: ${found} picture(s) found on pages the reading returned none for; ${moved} moved to the question whose part of the page holds them, ${explanation} marked explanation pictures (kept, not shown with the question), ${confirmed} uncertain placement(s) settled, ${strips} text strip(s) flagged.`, { ...result.stats, tagsRemoved, figures: { found, moved, explanation, confirmed, strips } });
}
