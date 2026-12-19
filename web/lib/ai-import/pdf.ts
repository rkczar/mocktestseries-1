import "server-only";
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { runTool, ToolError } from "@/lib/ai-import/tools";
import { parseBandLines } from "@/lib/ai-import/reading-checks";

/**
 * Local PDF reading with poppler (no AI, no network): page count, per-page
 * text lines WITH positions, embedded images WITH positions and their exact
 * pixels, and page renders. All boxes are normalized to 0..1 of the page.
 */

export interface PdfInfo {
  pages: number;
  encrypted: boolean;
  javascript: boolean;
  widthPt: number | null;
  heightPt: number | null;
}

export async function pdfInfo(file: string): Promise<PdfInfo> {
  const out = (await runTool("pdfinfo", [file], { timeoutMs: 30_000, maxOutput: 1024 * 1024 })).toString("utf8");
  const get = (k: string) => new RegExp(`^${k}:\\s*(.*)$`, "m").exec(out)?.[1]?.trim() ?? "";
  const size = /([\d.]+) x ([\d.]+) pts/.exec(get("Page size"));
  return {
    pages: Number.parseInt(get("Pages"), 10) || 0,
    encrypted: /^yes/i.test(get("Encrypted")),
    javascript: /^yes/i.test(get("JavaScript")),
    widthPt: size ? Number(size[1]) : null,
    heightPt: size ? Number(size[2]) : null,
  };
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextLine {
  text: string;
  box: Box;
}

export interface PageImage {
  box: Box;
  bytes: Buffer;
  ext: "png" | "jpg";
}

export interface PageLayout {
  width: number;
  height: number;
  lines: TextLine[];
  images: PageImage[];
}

const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

const attr = (tag: string, name: string) => Number(new RegExp(`\\b${name}="(-?[\\d.]+)"`).exec(tag)?.[1] ?? NaN);

/**
 * Text lines and embedded images of ONE page (pdftohtml -xml). `work` is a
 * private scratch directory; it is emptied afterwards.
 */
export async function pageLayout(file: string, page: number, work: string, opts: { hidden?: boolean } = {}): Promise<PageLayout> {
  const dir = path.join(/* turbopackIgnore: true */ work, `layout-${page}${opts.hidden ? "-h" : ""}`);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true, mode: 0o700 });
  try {
    // `hidden`: also the INVISIBLE text of a searchable scan (an OCR layer drawn with render mode 3 — Adobe "Make
    // searchable", ocrmypdf, scanner apps). pdftohtml leaves it out by default (2026-11-06: a 32-page "OCR Searchable"
    // CMS reference was read as 32 scanned pages). Images are not needed for that read.
    await runTool("pdftohtml", ["-xml", "-q", ...(opts.hidden ? ["-hidden", "-i"] : []), "-f", String(page), "-l", String(page), "-zoom", "1.5", "-fmt", "png", file, path.join(/* turbopackIgnore: true */ dir, "p")], { timeoutMs: 60_000, maxOutput: 1024 * 1024 });
    const xml = await readFile(path.join(/* turbopackIgnore: true */ dir, "p.xml"), "utf8");
    const pageTag = /<page [^>]*>/.exec(xml)?.[0] ?? "";
    const width = attr(pageTag, "width");
    const height = attr(pageTag, "height");
    if (!(width > 0 && height > 0)) throw new ToolError("Could not read the page layout.", "failed");
    const norm = (tag: string): Box => ({ x: attr(tag, "left") / width, y: attr(tag, "top") / height, w: attr(tag, "width") / width, h: attr(tag, "height") / height });
    const lines: TextLine[] = [];
    for (const m of xml.matchAll(/<text ([^>]*)>([\s\S]*?)<\/text>/g)) {
      const text = decode(m[2]).replace(/\s+/g, " ").trim();
      if (text) lines.push({ text, box: norm(m[1]) });
    }
    const images: PageImage[] = [];
    const files = new Set(await readdir(dir));
    for (const m of xml.matchAll(/<image ([^>]*)\/?>/g)) {
      const src = /src="([^"]+)"/.exec(m[1])?.[1];
      const base = src ? path.basename(src) : null;
      if (!base || !files.has(base) || !/^p-\d+_\d+\.(png|jpg)$/.test(base)) continue;
      const box = norm(m[1]);
      if (!(box.w > 0.01 && box.h > 0.01)) continue; // hairlines, rules, invisible masks
      images.push({ box, bytes: await readFile(path.join(/* turbopackIgnore: true */ dir, base)), ext: base.endsWith(".jpg") ? "jpg" : "png" });
    }
    return { width, height, lines, images };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * The OCR text layer of a scanned page (invisible text), as layout lines — only when the page's visible text is too
 * short to read (< 80 characters) and the hidden layer has at least 80. Null otherwise. Never trusted on its own:
 * callers cross-check it against local OCR or mark what they read from it as uncertain.
 */
export async function ocrTextLayer(file: string, page: number, work: string, visibleChars: number): Promise<PageLayout | null> {
  if (visibleChars >= 80) return null;
  const hidden = await pageLayout(file, page, work, { hidden: true }).catch(() => null);
  if (!hidden) return null;
  const chars = hidden.lines.reduce((a, l) => a + l.text.replace(/\s+/g, "").length, 0);
  return chars >= 80 ? hidden : null;
}

/** Plain text of one page in reading layout (pdftotext -layout). */
export async function pageText(file: string, page: number): Promise<string> {
  return (await runTool("pdftotext", ["-layout", "-enc", "UTF-8", "-f", String(page), "-l", String(page), file, "-"], { timeoutMs: 60_000, maxOutput: 4 * 1024 * 1024 })).toString("utf8");
}

/** Number of embedded raster images per page (pdfimages -list), for the analysis report. */
export async function imagesPerPage(file: string, maxPages: number): Promise<Map<number, number>> {
  const out = (await runTool("pdfimages", ["-list", "-l", String(maxPages), file], { timeoutMs: 60_000, maxOutput: 8 * 1024 * 1024 })).toString("utf8");
  const counts = new Map<number, number>();
  for (const line of out.split("\n").slice(2)) {
    const m = /^\s*(\d+)\s+\d+\s+(image|mask|smask|stencil)\s+(\d+)\s+(\d+)/.exec(line);
    if (!m || m[2] !== "image") continue;
    if (Number(m[3]) < 16 || Number(m[4]) < 16) continue;
    counts.set(Number(m[1]), (counts.get(Number(m[1])) ?? 0) + 1);
  }
  return counts;
}

/** Native resolution of a scanned page: ppi of its largest raster image in `pdfimages -list` output (null when none). */
export function scanPpiFromList(list: string, page: number): number | null {
  let best: { area: number; ppi: number } | null = null;
  for (const line of list.split("\n")) {
    const m = /^\s*(\d+)\s+\d+\s+image\s+(\d+)\s+(\d+)\s+\S+\s+\d+\s+\d+\s+\S+\s+\S+\s+\d+\s+\d+\s+(\d+)\s+(\d+)\s/.exec(line);
    if (!m || Number(m[1]) !== page) continue;
    const area = Number(m[2]) * Number(m[3]);
    if (!best || area > best.area) best = { area, ppi: Math.min(Number(m[4]), Number(m[5])) };
  }
  return best?.ppi ?? null;
}

export async function scanPpi(file: string, page: number): Promise<number | null> {
  const out = (await runTool("pdfimages", ["-list", "-f", String(page), "-l", String(page), file], { timeoutMs: 60_000, maxOutput: 1024 * 1024 })).toString("utf8");
  return scanPpiFromList(out, page);
}

/**
 * Renders one page to PNG. The long side is fixed from `dpi` for an A4/Letter
 * page (150 dpi ≈ 1750 px) so an oversized page can never exhaust memory.
 */
export async function renderPage(file: string, page: number, dpi: number): Promise<Buffer> {
  const longSide = Math.min(2600, Math.max(1200, Math.round(dpi * 11.7)));
  return runTool("pdftoppm", ["-png", "-scale-to", String(longSide), "-f", String(page), "-l", String(page), "-singlefile", file], {
    timeoutMs: 90_000,
    maxOutput: 64 * 1024 * 1024,
    memoryMb: 1536,
  });
}

/**
 * Text-layer lines in the top / bottom band of every page (pdftotext -bbox-layout, ONE run for the whole file):
 * where running headers and footers are printed. `band` = share of the page height at each edge.
 */
export async function bandLines(file: string, band = 0.1): Promise<string[][]> {
  const xml = (await runTool("pdftotext", ["-bbox-layout", "-enc", "UTF-8", file, "-"], { timeoutMs: 180_000, maxOutput: 96 * 1024 * 1024 })).toString("utf8");
  return parseBandLines(xml, band);
}
