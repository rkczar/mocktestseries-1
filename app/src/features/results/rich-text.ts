import type { RenderedText } from '@mts/api-contracts';

import { API_ORIGIN } from '@/lib/env';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) =>
  s.replace(/&#x([0-9a-f]+);|&#(\d+);|&(\w+);/gi, (m, hex?: string, dec?: string, name?: string) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : (ENTITIES[name!] ?? m),
  );

/**
 * Server RICH_V1 html (web/lib/rich-content renderRichHtml: text + KaTeX htmlAndMathml + pipe tables) as readable text.
 * Each formula becomes its TeX source (the MathML <annotation>); the visual katex-html copy is dropped.
 * shortcut: TeX is shown as source, not typeset — upgrade to a WebView/KaTeX renderer shared with the CBT player.
 */
export function richHtmlToText(html: string): string {
  let out = '';
  let skip = 0; // >0 while inside <span class="katex-html"> (nested span depth)
  let inMath = false;
  let inTex = false;
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g)) {
    const [, close, rawTag, attrs, text] = m;
    if (text !== undefined) {
      if (!skip && (!inMath || inTex)) out += decode(text);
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

export function renderedText(t: RenderedText | null | undefined): string {
  if (!t) return '';
  return t.format === 'PLAIN' ? t.text : richHtmlToText(t.html);
}

/** Media paths from the server are site-relative (/media/…). */
export const mediaUri = (url: string) => (url.startsWith('/') ? API_ORIGIN + url : url);
