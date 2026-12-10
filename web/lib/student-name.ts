/**
 * The one student full-name rule (website Create Account, app Create Account, app profile edit):
 * control characters become spaces; invisible format characters (zero-width space, RTL overrides …) are
 * deleted, except ZWJ/ZWNJ (U+200C/U+200D), which Indic scripts need inside words; spaces collapsed,
 * 2–80 characters, at least 2 letters. Returns the stored form, or null when invalid.
 */
export function normalizeStudentName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw
    .replace(/\p{Cc}/gu, " ")
    .replace(/(?![\u200c\u200d])\p{Cf}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (name.length < 2 || name.length > 80) return null;
  return (name.match(/\p{L}/gu)?.length ?? 0) >= 2 ? name : null;
}
