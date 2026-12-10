import { API_ORIGIN } from '@/lib/env';

import { decodeEntities } from './to-text';

/**
 * Second line of defence for server RICH_V1 html (web/lib/rich-content renderRichHtml: escaped text + KaTeX
 * htmlAndMathml + pipe tables). The server is already the security boundary; this re-serialises the html through
 * an allowlist so nothing executable or navigable can reach the WebView even if that boundary ever slips.
 */

// Removed together with everything inside them.
const DROP_WITH_CONTENT = /<(script|style|iframe|object|embed|applet|form|noscript|template|textarea|select|button|title|xmp|noembed|noframes|frameset|frame|foreignobject|video|audio|canvas)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;

const TAGS = new Set(
  (
    'span div p br b i em strong u s sub sup small table thead tbody tfoot tr th td caption img svg path line rect g ' +
    'math semantics annotation mrow mi mn mo ms mtext mspace mfrac msqrt mroot msub msup msubsup munder mover ' +
    'munderover mtable mtr mtd mlabeledtr menclose mpadded mphantom mstyle merror'
  ).split(' '),
);

const ATTRS = new Set(
  (
    'class style aria-hidden aria-label role xmlns encoding width height viewbox preserveaspectratio d x y x1 x2 y1 y2 ' +
    'stroke-width fill mathvariant stretchy fence separator lspace rspace columnalign rowalign rowspacing ' +
    'columnspacing columnlines rowlines frame displaystyle scriptlevel linethickness accent accentunder minsize ' +
    'maxsize movablelimits symmetric depth voffset notation mathcolor mathbackground colspan rowspan alt src dir lang'
  ).split(' '),
);

const UNSAFE_STYLE = /url\s*\(|expression\s*\(|javascript:|@import|behaviou?r\s*:|-moz-binding|\\/i;

const TOKEN = /<!--[\s\S]*?(?:-->|$)|<[!?][^>]*>?|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|</g;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** Only the API's own uploaded media (site-relative /media/… or the absolute API origin). Returns the absolute URL. */
export function apiAssetUrl(src: string): string | null {
  const s = decodeEntities(src).trim();
  const abs = s.startsWith('/') && !s.startsWith('//') ? API_ORIGIN + s : s;
  return abs.startsWith(`${API_ORIGIN}/media/`) && !/[\s"'<>\\]|\.\.|%2e|%2f|%5c/i.test(abs) ? abs : null; // %2e%2e etc.: no encoded traversal
}

export function sanitizeRichHtml(html: string): string {
  let out = '';
  for (const m of html.replace(DROP_WITH_CONTENT, '').matchAll(TOKEN)) {
    const [whole, close, rawTag, rawAttrs, text] = m;
    if (text !== undefined) {
      out += text;
      continue;
    }
    if (rawTag === undefined) {
      // Comments, doctype, processing instructions are dropped; a lone '<' stays visible as text.
      if (whole === '<') out += '&lt;';
      continue;
    }
    const tag = rawTag.toLowerCase();
    if (!TAGS.has(tag)) continue;
    if (close) {
      out += `</${tag}>`;
      continue;
    }
    let attrs = '';
    let imgSrc: string | null = null;
    for (const a of rawAttrs.matchAll(ATTR)) {
      const name = a[1].toLowerCase();
      // Checked and re-emitted decoded, so what is checked is exactly what the WebView sees (no &#…; tricks).
      const value = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
      if (!ATTRS.has(name)) continue; // drops on*, href, xlink:href, srcset, action, formaction, …
      if (name === 'style' && UNSAFE_STYLE.test(value)) continue;
      if (name === 'src') {
        if (tag === 'img') imgSrc = apiAssetUrl(value);
        continue;
      }
      if (/javascript:|data:|vbscript:/i.test(value.replace(/[\s\0-\x1f]/g, ''))) continue;
      attrs += ` ${name}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"`;
    }
    if (tag === 'img') {
      if (!imgSrc) continue;
      attrs += ` src="${imgSrc.replace(/&/g, '&amp;')}"`;
    }
    out += `<${tag}${attrs}${rawAttrs.trimEnd().endsWith('/') ? ' /' : ''}>`;
  }
  return out;
}
