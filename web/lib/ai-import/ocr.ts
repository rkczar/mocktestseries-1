import "server-only";
import { runTool, toolAvailable, ToolError } from "@/lib/ai-import/tools";
import type { OcrPage } from "@/lib/ai-import/ocr-layout";
import { keepPrimaryReading, ocrFallbackReason, readOcrPage, reconcileReadings, type OcrPageResult } from "@/lib/ai-import/ocr-page";
import type { NumberingState } from "@/lib/ai-import/local-parse";

/**
 * Local OCR of one page (ops/ocr/rapidocr_page.py, RapidOCR on ONNX Runtime) — no AI, no network, no cost.
 * The original file is only read. Turned off with AI_IMPORT_OCR=off, or when the OCR environment is not installed.
 */

/** Render resolution for OCR; low-confidence lines are read again at 400 dpi by the script. */
export const OCR_DPI = 200;

export function ocrAvailable(): boolean {
  return process.env.AI_IMPORT_OCR !== "off" && (toolAvailable("ocr") || toolAvailable("indra"));
}

/**
 * Engine routing: Indra OCR Tiny (ops/ocr/indra_page.py) reads first when installed; RapidOCR reads the page instead when
 * Indra fails, returns an unreadable result, or its page fails ocrFallbackReason (gap, unnumbered block, < 4 options,
 * NO_QUESTIONS / NEEDS_REVIEW). AI_IMPORT_OCR_ENGINE=rapidocr restores RapidOCR-only reading (no redeploy of code needed).
 */
export function primaryOcrEngine(): "indra" | "rapidocr" {
  return process.env.AI_IMPORT_OCR_ENGINE === "rapidocr" || !toolAvailable("indra") ? "rapidocr" : "indra";
}

export interface RoutedOcr {
  raw: OcrPage;
  result: OcrPageResult;
  /** Numbering state after the page (the caller's start state is never changed). */
  state: NumberingState;
}

async function routed(args: string[], pageNumber: number, start: NumberingState): Promise<RoutedOcr> {
  let why = "";
  let primary: RoutedOcr | null = null;
  if (primaryOcrEngine() === "indra") {
    try {
      const raw = parse(await runTool("indra", args, INDRA_LIMITS));
      const state = { ...start };
      primary = { raw, result: readOcrPage(raw, pageNumber, state), state };
      const reason = ocrFallbackReason(primary.result, start, state);
      if (!reason || !toolAvailable("ocr")) return primary;
      why = reason;
    } catch (e) {
      if (!toolAvailable("ocr")) throw e;
      why = e instanceof Error ? e.message : "Indra OCR failed";
    }
  }
  let raw: OcrPage;
  try {
    raw = parse(await runTool("ocr", args, LIMITS));
  } catch (e) {
    if (primary) return primary; // RapidOCR failed too: the primary reading still goes through the page checks and review flags
    throw e;
  }
  const state = { ...start };
  const fallback = { raw, result: readOcrPage(raw, pageNumber, state), state };
  // MTS Hybrid OCR: both engines read this page, so merge them question by question before choosing a whole page.
  const merged = primary ? reconcileReadings(primary, fallback, start) : null;
  if (merged) {
    raw.engine = `mts-hybrid (${primary!.raw.engine} + ${raw.engine}: ${merged.fromPrimary.length ? `Q${merged.fromPrimary.join(",")} from indra` : "all from rapidocr"}${merged.disagreements.length ? `; disagree Q${merged.disagreements.join(",")}` : ""}; after: ${why.slice(0, 120)})`;
    raw.seconds = (raw.seconds ?? 0) + (primary!.raw.seconds ?? 0);
    return { raw, result: merged.result, state: merged.state };
  }
  if (primary && keepPrimaryReading(primary, fallback, start)) {
    primary.raw.engine = `${primary.raw.engine} (kept over rapidocr: ${why.slice(0, 160)})`;
    return primary;
  }
  if (why) raw.engine = `${raw.engine} (fallback after indra-ocr tiny: ${why.slice(0, 160)})`;
  return fallback;
}

export function readPdfPageOcr(file: string, page: number, start: NumberingState): Promise<RoutedOcr> {
  return routed(["--pdf", file, "--page", String(page), "--dpi", String(OCR_DPI)], page, start);
}

export function readImageOcr(file: string, start: NumberingState): Promise<RoutedOcr> {
  return routed(["--image", file], 1, start);
}

function parse(out: Buffer): OcrPage {
  let v: unknown;
  try {
    v = JSON.parse(out.toString("utf8"));
  } catch {
    throw new ToolError("The OCR result could not be read.", "failed");
  }
  const o = v as Partial<OcrPage> & { error?: string };
  if (o.error) throw new ToolError(`OCR failed: ${String(o.error).slice(0, 200)}`, "failed");
  if (!o || typeof o.width !== "number" || typeof o.height !== "number" || !Array.isArray(o.lines)) throw new ToolError("The OCR result is incomplete.", "failed");
  const lines = o.lines.filter((l) => l && typeof l.text === "string" && typeof l.score === "number" && Array.isArray(l.box) && l.box.length === 4);
  return { engine: String(o.engine ?? "rapidocr"), width: o.width, height: o.height, dpi: o.dpi ?? null, ink: typeof o.ink === "number" ? o.ink : 0, rereads: o.rereads ?? 0, seconds: o.seconds ?? 0, lines };
}

const LIMITS = { timeoutMs: 240_000, memoryMb: 2048, maxOutput: 16 * 1024 * 1024 };
// Indra Tiny: ~1 s and ~190 MB per page measured; the address-space cap leaves room for ONNX Runtime's virtual reservations.
const INDRA_LIMITS = { timeoutMs: 60_000, memoryMb: 2048, maxOutput: 16 * 1024 * 1024 };

export async function ocrPdfPage(file: string, page: number): Promise<OcrPage> {
  return parse(await runTool("ocr", ["--pdf", file, "--page", String(page), "--dpi", String(OCR_DPI)], LIMITS));
}

export async function ocrImageFile(file: string): Promise<OcrPage> {
  return parse(await runTool("ocr", ["--image", file], LIMITS));
}
