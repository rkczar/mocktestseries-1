import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { PixelRatio, View, type StyleProp, type TextStyle } from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';

import { AppText } from '@/components/ui';
import { API_ORIGIN } from '@/lib/env';
import { useTheme } from '@/theme';

import { KATEX_BASE_CSS, KATEX_FONT_CLASSES, KATEX_FONT_FACES } from './katex-css';
import { sanitizeRichHtml } from './sanitize';
import { richHtmlToText } from './to-text';

/** No valid height from the WebView within this time = plain-text fallback. */
export const RICH_TIMEOUT_MS = 6000;
const MAX_HEIGHT = 20000;

// The only script that runs: report the content height (numbers only) after layout, fonts and resizes.
// body.fit (option rows, where touches belong to the native button): content wider than the row is scaled down to fit.
export const HEIGHT_SCRIPT =
  "(function(){var c=document.getElementById('c'),f=document.body.className==='fit';function p(){if(f){c.style.transform='';" +
  "var W=document.documentElement.clientWidth,w=c.scrollWidth;if(w>W)c.style.transform='scale('+(W/w)+')'}" +
  "window.ReactNativeWebView.postMessage(String(Math.ceil(c.getBoundingClientRect().height)))}" +
  "p();window.addEventListener('load',p);if(document.fonts&&document.fonts.ready)document.fonts.ready.then(p);if(window.ResizeObserver)new ResizeObserver(p).observe(c);})();true;";

/** @font-face rules only for the KaTeX faces this html uses (all 20 inlined would be ~350 KB per WebView). */
export function fontCss(body: string): string {
  const classes = new Set(Array.from(body.matchAll(/class="([^"]*)"/g), (m) => m[1].split(/\s+/)).flat());
  if (!classes.has('katex')) return '';
  const faces = new Set(['KaTeX_Main:400:normal']); // .katex{font:… KaTeX_Main}
  for (const [need, face] of KATEX_FONT_CLASSES) if (need.every((c) => classes.has(c))) faces.add(face);
  return Array.from(faces, (f) => KATEX_FONT_FACES[f] ?? '').join('');
}

/** Same layout rules as web/components/content/rich-text.tsx RICH_TEXT_CSS, coloured by the app theme via CSS variables. */
export function buildRichDocument(
  body: string,
  v: { text: string; muted: string; border: string; soft: string; danger: string; fontSize: number; lineHeight: number },
  fit = false,
): string {
  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">' +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src ${API_ORIGIN}; script-src 'none'; form-action 'none'; base-uri 'none'">` +
    `<style>${fontCss(body)}${KATEX_BASE_CSS}</style><style>` +
    `:root{--fg:${v.text};--muted:${v.muted};--border:${v.border};--soft:${v.soft};--err:${v.danger};--size:${v.fontSize}px;--line:${v.lineHeight}px}` +
    'html,body{margin:0;padding:0;background:transparent;color:var(--fg);-webkit-text-size-adjust:100%;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}' +
    'body{font-size:var(--size);line-height:var(--line);font-family:-apple-system,system-ui,Roboto,"Noto Sans Devanagari","Noto Sans",sans-serif}' +
    '#c{white-space:pre-wrap;overflow-wrap:anywhere}' +
    '.rich-math{display:inline-block;max-width:100%;overflow-x:auto;overflow-y:hidden;vertical-align:middle;padding:0.1em 0}' +
    '.rich-math-display{display:block;max-width:100%;overflow-x:auto;overflow-y:hidden;padding:0.25em 0}' +
    '.rich-math-display .katex-display{margin:0.4em 0}.katex{font-size:1.08em}' +
    '.rich-table-wrap{display:block;max-width:100%;overflow-x:auto;margin:0.4em 0;white-space:normal}' +
    '.rich-table{border-collapse:collapse;font-size:0.95em}' +
    '.rich-table th,.rich-table td{border:1px solid var(--border);padding:0.25em 0.5em;text-align:left;vertical-align:top}' +
    '.rich-table th{font-weight:600;background:var(--soft)}' +
    '.katex-error,.rich-math-error{color:var(--err);white-space:pre-wrap;font-family:monospace;font-size:0.9em}' +
    'img{max-width:100%;height:auto}' +
    '.fit #c{transform-origin:0 0}.fit .rich-math,.fit .rich-math-display,.fit .rich-table-wrap{overflow:visible;max-width:none}' +
    `</style></head><body${fit ? ' class="fit"' : ''}><div id="c">${body}</div></body></html>`
  );
}

/** Accept only a plain integer height in range: anything else from the page is ignored. */
export function parseHeight(data: unknown): number | null {
  if (typeof data !== 'string' || !/^\d{1,5}$/.test(data)) return null;
  const n = Number(data);
  return n >= 1 && n <= MAX_HEIGHT ? n : null;
}

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i);
  return (h >>> 0).toString(36);
};

interface Props {
  /** Server RICH_V1 html. Absent/empty = plain text path (no WebView). */
  html?: string | null;
  /** Plain text for PLAIN content. */
  text?: string;
  /** false = show the plain-text fallback only (lazy lists mount WebViews for visible items only). */
  active?: boolean;
  /** Scale wide content down to the available width instead of side-scrolling (for rows whose taps stay native). */
  fit?: boolean;
  /** Prefix read before the content (e.g. "Option A: "). */
  accessibilityPrefix?: string;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
}

/**
 * Server KaTeX html in a locked-down, display-only WebView; plain native Text for PLAIN content, while loading,
 * when inactive, on any WebView error or after RICH_TIMEOUT_MS. Never a blank question.
 */
export const RichHtml = memo(function RichHtml({ html, text = '', active = true, fit = false, accessibilityPrefix = '', textStyle, testID }: Props) {
  const t = useTheme();
  const safe = useMemo(() => (html ? sanitizeRichHtml(html) : ''), [html]);
  const fallback = safe ? richHtmlToText(safe) : text;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const scale = PixelRatio.getFontScale();
  const doc = useMemo(
    () =>
      safe
        ? buildRichDocument(safe, {
            text: t.colors.text,
            muted: t.colors.textMuted,
            border: t.colors.border,
            soft: t.colors.elevated,
            danger: t.colors.danger,
            fontSize: Math.round(t.typography.question.fontSize * scale),
            lineHeight: Math.round(t.typography.question.lineHeight * scale),
          }, fit)
        : '',
    [safe, t, scale, fit],
  );
  const key = doc ? `${hash(safe)}.${doc.length}.${t.colors.text}.${scale}` : '';

  const plain = (
    <AppText variant="question" style={textStyle} accessibilityLabel={accessibilityPrefix ? accessibilityPrefix + fallback : undefined} testID={testID ? `${testID}-text` : undefined}>
      {fallback}
    </AppText>
  );
  if (!doc || !active || failedKey === key) return plain;
  return <Frame key={key} doc={doc} label={accessibilityPrefix + fallback} plain={plain} failKey={key} onFail={setFailedKey} testID={testID} />;
});

function Frame({ doc, label, plain, failKey, onFail, testID }: { doc: string; label: string; plain: ReactElement; failKey: string; onFail: (key: string) => void; testID?: string }) {
  const [height, setHeight] = useState<number | null>(null);
  const loaded = useRef(false);
  const fail = useCallback(() => onFail(failKey), [onFail, failKey]);

  useEffect(() => {
    if (height != null) return;
    const id = setTimeout(fail, RICH_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [height, fail]);

  const onMessage = (e: WebViewMessageEvent) => {
    const h = parseHeight(e.nativeEvent.data);
    if (h != null) setHeight(h);
  };
  // Only the initial in-memory document may load; every later navigation (links, redirects, frames) is refused.
  const onShouldStart = (r: WebViewNavigation) => !loaded.current && r.url === 'about:blank';

  return (
    <View testID={testID}>
      {height == null ? plain : null}
      <WebView
        testID={testID ? `${testID}-webview` : undefined}
        source={{ html: doc }}
        // '*' routes every request to onShouldStartLoadWithRequest; a narrower list would hand the
        // non-matching URLs to Linking.openURL (react-native-webview behaviour), i.e. open them externally.
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={onShouldStart}
        onLoadEnd={() => {
          loaded.current = true;
        }}
        onMessage={onMessage}
        injectedJavaScript={HEIGHT_SCRIPT}
        javaScriptEnabled
        javaScriptCanOpenWindowsAutomatically={false}
        setSupportMultipleWindows={false}
        onOpenWindow={() => {}}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        geolocationEnabled={false}
        mediaCapturePermissionGrantType="deny"
        mediaPlaybackRequiresUserAction
        allowsInlineMediaPlayback={false}
        allowsProtectedMedia={false}
        domStorageEnabled={false}
        thirdPartyCookiesEnabled={false}
        sharedCookiesEnabled={false}
        saveFormDataDisabled
        cacheEnabled={false}
        mixedContentMode="never"
        allowsLinkPreview={false}
        allowsBackForwardNavigationGestures={false}
        dataDetectorTypes="none"
        setBuiltInZoomControls={false}
        textZoom={100}
        scrollEnabled={false}
        showsVerticalScrollIndicator={false}
        webviewDebuggingEnabled={__DEV__}
        onError={fail}
        onHttpError={fail}
        onRenderProcessGone={fail}
        onContentProcessDidTerminate={fail}
        accessibilityLabel={label}
        style={{ backgroundColor: 'transparent', height: height ?? 1, opacity: height == null ? 0 : 1 }}
      />
    </View>
  );
}
