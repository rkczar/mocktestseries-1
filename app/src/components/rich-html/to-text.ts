const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
// Out-of-range code points (e.g. &#9999999;) stay literal instead of throwing during render.
const cp = (n: number, raw: string) => (n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : raw);
export const decodeEntities = (s: string) =>
  s.replace(/&#x([0-9a-f]+);|&#(\d+);|&(\w+);/gi, (m, hex?: string, dec?: string, name?: string) =>
    hex ? cp(parseInt(hex, 16), m) : dec ? cp(Number(dec), m) : (ENTITIES[name!] ?? m),
  );

/**
 * Server RICH_V1 html (web/lib/rich-content renderRichHtml: text + KaTeX htmlAndMathml + pipe tables) as readable text.
 * Each formula becomes its TeX source (the MathML <annotation>); the visual katex-html copy is dropped.
 * Used as the plain-text fallback and accessibility label of RichHtml.
 */
export function richHtmlToText(html: string): string {
  let out = '';
  let skip = 0; // >0 while inside <span class="katex-html"> (nested span depth)
  let inMath = false;
  let inTex = false;
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g)) {
    const [, close, rawTag, attrs, text] = m;
    if (text !== undefined) {
      if (!skip && (!inMath || inTex)) out += decodeEntities(text);
      continue;
    }
    const tag = rawTag.toLowerCase();
    if (skip) {
      if (tag === 'span') skip += close ? -1 : 1;
      continue;
    }
    if (tag === 'span' && !close && /class="[^"]*\bkatex-html\b/.test(attrs)) skip = 1;
    else if (tag === 'math') inMath = !close;
    else if (tag === 'annotation') inTex = !close;
    else if (tag === 'br') out += '\n';
    else if (close && tag === 'tr') out += '\n';
    else if (close && (tag === 'td' || tag === 'th')) out += ' | ';
  }
  return out.replace(/ \| \n/g, '\n').replace(/ \| $/, '');
}

