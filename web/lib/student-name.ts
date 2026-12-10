/**
 * The one student full-name rule (website Create Account, app Create Account, app profile edit, Google sign-up):
 * NFC first (one stored form per spelling; Indic ZWJ/ZWNJ and chillu are NFC-stable); lone surrogates and
 * Hangul fillers are refused; control characters become spaces; invisible format characters (zero-width
 * space, RTL overrides …) are deleted, except ZWJ/ZWNJ (U+200C/U+200D) where Indic scripts need them
 * (see stripStrayJoiners); spaces collapsed, 2–80 characters (code points), at least 2 letters.
 * Returns the stored form, or null when invalid.
 */
export function normalizeStudentName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (/\p{Cs}|[\u115f\u1160\u3164\uffa0]/u.test(raw)) return null; // N2: malformed UTF-16 / blank fillers
  const name = stripStrayJoiners(
    raw
      .normalize("NFC")
      .replace(/\p{Cc}/gu, " ")
      .replace(/(?![\u200c\u200d])\p{Cf}/gu, ""),
  )
    .replace(/\s+/g, " ")
    .trim();
  const length = [...name].length;
  if (length < 2 || length > 80) return null;
  return (name.match(/\p{L}/gu)?.length ?? 0) >= 2 ? name : null;
}

// N1: a joiner is kept between two letters/marks, or after a mark (virama) at a word end: Malayalam's
// old-style chillu "ര്\u200d" and Hindi half forms. Deleted elsewhere (leading, after a plain letter at a word
// end, Latin "Ravi\u200d"). One pass is final: a kept joiner's left neighbour is a letter/mark, never deleted,
// so deleting other joiners cannot change its outcome (QA23-F5; verify-student-signin proves it exhaustively).
function stripStrayJoiners(s: string): string {
  return s.replace(/(?<![\p{L}\p{M}])[\u200c\u200d]|(?<=\p{L})[\u200c\u200d](?![\p{L}\p{M}])/gu, "");
}
