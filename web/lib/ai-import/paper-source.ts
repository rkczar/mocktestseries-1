/** Optional "Paper source" of an import job; stored in AiImportJob.config.sourceType (no schema change). */
export const PAPER_SOURCES = ["OFFICIAL", "MEMORY_BASED", "STUDENT_COMPILED", "MIXED", "OTHER", "UNKNOWN"] as const;
export type PaperSource = (typeof PAPER_SOURCES)[number];

export const PAPER_SOURCE_LABEL: Record<PaperSource, string> = {
  OFFICIAL: "Official",
  MEMORY_BASED: "Memory-based",
  STUDENT_COMPILED: "Student-compiled",
  MIXED: "Mixed",
  OTHER: "Other",
  UNKNOWN: "Unknown",
};

/** Validates any value; anything outside the 6 allowed values is null (not set). */
export function parsePaperSource(v: unknown): PaperSource | null {
  return typeof v === "string" && (PAPER_SOURCES as readonly string[]).includes(v) ? (v as PaperSource) : null;
}

/** Defensive reader: old jobs have no key and config may be null / not an object. */
export function paperSourceOf(config: unknown): PaperSource | null {
  return config && typeof config === "object" && !Array.isArray(config) ? parsePaperSource((config as { sourceType?: unknown }).sourceType) : null;
}
