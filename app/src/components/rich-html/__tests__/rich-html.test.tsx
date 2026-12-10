import type { CbtQuestion, ReviewQuestion } from '@mts/api-contracts';
import { act, fireEvent, screen } from '@testing-library/react-native';

import { renderWithProviders } from '@/__tests__/test-utils';
import { QuestionView } from '@/features/cbt/components/question-view';
import { ReviewQuestionCard } from '@/features/results/review-question';
import { API_ORIGIN } from '@/lib/env';

import { KATEX_BASE_CSS, KATEX_FONT_FACES, KATEX_VERSION } from '../katex-css';
import { HEIGHT_SCRIPT, RICH_TIMEOUT_MS, RichHtml, fontCss, parseHeight } from '../rich-html';
import { apiAssetUrl, sanitizeRichHtml } from '../sanitize';
import { richHtmlToText } from '../to-text';
import F from './fixtures.json';

const FIX = F as Record<string, string>;

describe('KaTeX assets', () => {
  it('same KaTeX version as the website, fonts inlined (no CDN / file / remote url)', () => {
    expect(KATEX_VERSION).toBe(require('../../../../../web/node_modules/katex/package.json').version);
    expect(require('../../../../../web/package.json').dependencies.katex).toContain(KATEX_VERSION);
    const all = KATEX_BASE_CSS + Object.values(KATEX_FONT_FACES).join('');
    expect(Object.keys(KATEX_FONT_FACES)).toHaveLength(20);
    expect(all).toContain('data:font/woff2;base64,');
    expect(all).not.toMatch(/url\((?!data:)/);
    expect(KATEX_BASE_CSS).not.toContain('@font-face');
  });
  it('embeds only the font families the formulas use', () => {
    const fam = (html: string) => Array.from(fontCss(sanitizeRichHtml(html)).matchAll(/font-family:"?(KaTeX_\w+)/g), (m) => m[1]);
    expect(fam(FIX.fraction).sort()).toEqual(['KaTeX_Main', 'KaTeX_Math']);
    expect(fam(FIX.matrix)).toContain('KaTeX_Size3');
    expect(fam('plain <b>text</b>')).toEqual([]);
    const all = Object.values(KATEX_FONT_FACES).join('').length;
    expect(fontCss(sanitizeRichHtml(FIX.fraction)).length).toBeLessThan(all / 5);
  });
});

describe('sanitizeRichHtml', () => {
  it.each(Object.keys(FIX))('keeps real KaTeX output intact: %s', (k) => {
    const out = sanitizeRichHtml(FIX[k]);
    expect(out).toContain('class="katex"');
    expect(out).toContain('<annotation encoding="application/x-tex">');
    expect(richHtmlToText(out)).toBe(richHtmlToText(FIX[k]));
  });
  it('keeps the svg KaTeX draws for roots and chemistry arrows', () => {
    expect(sanitizeRichHtml(FIX.fraction)).toMatch(/<svg[^>]*><path d="/);
    expect(sanitizeRichHtml(FIX.chemistry)).toContain('<svg');
  });

  const BAD = [
    '<script>alert(1)</script>',
    '<SCRIPT SRC=//evil.example/x.js></SCRIPT>',
    '<scr<script>ipt>alert(1)</script>',
    '<script>alert(1)',
    '<img src=x onerror=alert(1)>',
    '<IMG SRC="javascript:alert(1)">',
    '<img src="https://evil.example/p.png">',
    '<img src="//evil.example/p.png">',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="https://evil.example">x</a>',
    '<iframe src="https://evil.example"></iframe>',
    '<object data="https://evil.example/x.swf"></object><embed src="https://evil.example">',
    '<form action="https://evil.example"><input name=p></form>',
    '<svg onload=alert(1)><path d="M0 0"/></svg>',
    '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
    '<span style="background:url(https://evil.example/t)">x</span>',
    '<span style="width:expression(alert(1))">x</span>',
    '<span class="a" onclick="alert(1)" ONMOUSEOVER=alert(1)>x</span>',
    `<span title='"><script>alert(1)</script>'>x</span>`,
    '<base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example"><link rel=stylesheet href=https://evil.example/c.css>',
    '<style>@import "https://evil.example/c.css";</style>',
    '<!--<script>alert(1)</script>--><![CDATA[<script>]]>',
    '<math><annotation-xml><foreignObject><iframe src=https://evil.example></iframe></foreignObject></annotation-xml></math>',
    '<span class="x" data-x="javascript:alert(1)">x</span>',
    // entity-encoded variants: checked after decoding
    '<span style="background:&#117;&#114;&#108;(https://evil.example/t)">x</span>',
    '<span style="background:u&#x72;l(https://evil.example/t)">x</span>',
    '<span style="width:&#101;xpression(alert(1))">x</span>',
    '<img src="&#x2F;&#x2F;evil.example/p.png">',
    '<img src="&#47;media&#47;..&#47;..&#47;evil.example">',
    '<img src="https:&#x2F;&#x2F;evil.example&#x2F;media/p.png">',
    '<span class="x" lang="java&#x09;script&#58;alert(1)">x</span>',
  ];
  it.each(BAD)('neutralises %s', (bad) => {
    const out = sanitizeRichHtml(`ok ${bad} end`);
    expect(out).not.toMatch(/<script|<iframe|<object|<embed|<form|<input|<base|<meta|<link|<style|<a[\s>]|\son\w+=|javascript:|evil\.example|expression\(/i);
    expect(out.startsWith('ok ')).toBe(true);
  });
  it('allows images only from the API media path, made absolute', () => {
    expect(sanitizeRichHtml('<img src="/media/q/1.png" alt="fig" onerror="x">')).toBe(`<img alt="fig" src="${API_ORIGIN}/media/q/1.png">`);
    expect(apiAssetUrl(`${API_ORIGIN}/media/a.png`)).toBe(`${API_ORIGIN}/media/a.png`);
    expect(apiAssetUrl('/media/../api/x')).toBeNull();
    expect(apiAssetUrl(`${API_ORIGIN}.evil.example/media/a.png`)).toBeNull();
    expect(apiAssetUrl('/other/a.png')).toBeNull();
  });
  it('entity-encoded API media path is accepted (decoded, re-escaped)', () => {
    expect(sanitizeRichHtml('<img src="&#47;media&#47;a.png?x=1&amp;y=2">')).toBe(`<img src="${API_ORIGIN}/media/a.png?x=1&amp;y=2">`);
  });
  it('a stray < stays visible text', () => {
    expect(sanitizeRichHtml('a < b')).toBe('a &lt; b');
    expect(sanitizeRichHtml('a <')).toBe('a &lt;');
  });
});

describe('parseHeight (onMessage accepts only a numeric height)', () => {
  it.each([['120', 120], ['1', 1]])('%s → %s', (d, n) => expect(parseHeight(d)).toBe(n));
  it.each(['', '0', '-5', '12.5', '1e3', '999999', 'alert(1)', '{"h":1}', ' 120', undefined, 5])('rejects %p', (d) => expect(parseHeight(d)).toBeNull());
});

const webview = (id = 'r') => screen.queryByTestId(`${id}-webview`);

describe('RichHtml', () => {
  it('PLAIN content → native text, no WebView', async () => {
    await renderWithProviders(<RichHtml text="Plain question" testID="r" />);
    expect(screen.getByText('Plain question')).toBeTruthy();
    expect(webview()).toBeNull();
  });

  it('RICH_V1 → locked-down WebView; plain fallback until a valid height arrives', async () => {
    await renderWithProviders(<RichHtml html={FIX.fraction} accessibilityPrefix="Question: " testID="r" />);
    const w = webview()!;
    const p = w.props;
    expect(p.originWhitelist).toEqual(['*']);
    expect(p.allowFileAccess).toBe(false);
    expect(p.allowFileAccessFromFileURLs).toBe(false);
    expect(p.allowUniversalAccessFromFileURLs).toBe(false);
    expect(p.geolocationEnabled).toBe(false);
    expect(p.mediaCapturePermissionGrantType).toBe('deny');
    expect(p.javaScriptCanOpenWindowsAutomatically).toBe(false);
    expect(p.setSupportMultipleWindows).toBe(false);
    expect(p.domStorageEnabled).toBe(false);
    expect(p.mixedContentMode).toBe('never');
    expect(p.onFileDownload).toBeUndefined();
    expect(p.incognito).toBeUndefined(); // would clear app-wide cookies on Android
    expect(p.onOpenWindow()).toBeUndefined();
    expect(p.injectedJavaScript).toBe(HEIGHT_SCRIPT);
    expect(p.injectedJavaScriptBeforeContentLoaded).toBeUndefined();
    expect(p.source.uri).toBeUndefined();
    expect(p.source.html).toContain("script-src 'none'");
    expect(p.source.html).toContain('<body><div id="c">');
    expect(p.source.html.length).toBeLessThan(100_000);
    expect(p.source.html).toContain("default-src 'none'");
    expect(p.source.html).toMatch(/--fg:#|--fg:rgb/);
    expect(p.source.html).not.toMatch(/<link|<script|https?:\/\/(?!mocktestseries\.in|www\.w3\.org\/)/);
    // a11y: label is the plain-text version (MathML stays inside for screen readers)
    expect(p.accessibilityLabel).toBe(`Question: Evaluate ${richHtmlToText(FIX.fraction).slice('Evaluate '.length)}`);
    // Navigation: only the initial in-memory document, nothing after load, never external.
    expect(p.onShouldStartLoadWithRequest({ url: 'https://evil.example' })).toBe(false);
    expect(p.onShouldStartLoadWithRequest({ url: 'about:blank' })).toBe(true);
    await act(async () => p.onLoadEnd());
    expect(webview()!.props.onShouldStartLoadWithRequest({ url: 'about:blank' })).toBe(false);

    expect(screen.getByText(richHtmlToText(FIX.fraction))).toBeTruthy();
    await act(async () => webview()!.props.onMessage({ nativeEvent: { data: 'alert(1)' } }));
    expect(screen.getByText(richHtmlToText(FIX.fraction))).toBeTruthy();
    await act(async () => webview()!.props.onMessage({ nativeEvent: { data: '84' } }));
    expect(screen.queryByText(richHtmlToText(FIX.fraction))).toBeNull();
    expect(webview()!.props.style).toMatchObject({ height: 84, opacity: 1 });
  });

  it('WebView error → plain-text fallback, WebView removed', async () => {
    await renderWithProviders(<RichHtml html={FIX.matrix} testID="r" />);
    await act(async () => webview()!.props.onError({ nativeEvent: {} }));
    expect(webview()).toBeNull();
    expect(screen.getByText(richHtmlToText(FIX.matrix))).toBeTruthy();
  });

  it('no height within the timeout → plain-text fallback', async () => {
    jest.useFakeTimers();
    try {
      await renderWithProviders(<RichHtml html={FIX.chemistry} testID="r" />);
      expect(webview()).toBeTruthy();
      await act(async () => jest.advanceTimersByTime(RICH_TIMEOUT_MS + 1));
      expect(webview()).toBeNull();
      expect(screen.getByText(richHtmlToText(FIX.chemistry))).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('inactive (off-screen list item) → text only', async () => {
    await renderWithProviders(<RichHtml html={FIX.units} active={false} testID="r" />);
    expect(webview()).toBeNull();
    expect(screen.getByText(richHtmlToText(FIX.units))).toBeTruthy();
  });

  it('very long question and Hindi mixed text render through the WebView, sanitized', async () => {
    await renderWithProviders(<RichHtml html={`${FIX.long}<script>x</script>`} testID="r" />);
    expect(webview()!.props.source.html).not.toContain('<script>');
    expect(webview()!.props.source.html).toContain('Statement 60');
    await renderWithProviders(<RichHtml html={FIX.hindi} testID="h" />);
    expect(webview('h')!.props.source.html).toContain('ज्ञात कीजिए');
  });
});

const rich = (textHtml: string, a: string) => ({ textHtml, optionHtml: { A: a }, assets: [] });
const cq = (o: Partial<CbtQuestion> = {}): CbtQuestion => ({
  questionId: 'q1', index: 0, section: null, text: 'Plain stem', imageUrl: null,
  options: [{ label: 'A', text: 'optA', imageUrl: null }, { label: 'B', text: 'optB', imageUrl: null }],
  questionType: 'SINGLE_CORRECT', selected: null, marked: false, reveal: null, ...o,
});
const view = (q: CbtQuestion, lang: 'en' | 'hi', onSelect = jest.fn()) => (
  <QuestionView question={q} number={1} total={1} saved={false} answer={undefined} lang={lang} practice={false} committed={false} reveal={null} disabled={false} onSelect={onSelect} onToggleLabel={jest.fn()} />
);

describe('QuestionView: native vs rich', () => {
  it('plain question → no WebView, unchanged text', async () => {
    await renderWithProviders(view(cq(), 'en'));
    expect(screen.getByText('Plain stem')).toBeTruthy();
    expect(screen.queryByTestId('question-stem-webview')).toBeNull();
    expect(screen.queryByTestId('option-A-content-webview')).toBeNull();
  });

  it('rich question → stem + rich option in WebViews; option stays a native touch target', async () => {
    const onSelect = jest.fn();
    await renderWithProviders(view(cq({ rich: rich(FIX.matrix, FIX.units) }), 'en', onSelect));
    expect(screen.getByTestId('question-stem-webview').props.source.html).toContain('pmatrix');
    expect(screen.getByTestId('option-A-content-webview', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('option-B-content-webview', { includeHiddenElements: true })).toBeNull();
    const content = screen.getByTestId('option-A-content-webview', { includeHiddenElements: true });
    expect(content.props.source.html).toContain('<body class="fit">'); // wide formulas scale to the row, no side-scroll
    let node = content.parent;
    while (node && node.props.importantForAccessibility !== 'no-hide-descendants') node = node.parent;
    expect(node?.props.accessibilityElementsHidden).toBe(true); // screen readers get the button's plain-text label instead
    expect(screen.getByTestId('option-A').props.accessibilityLabel).toBe(`Option A: ${richHtmlToText(FIX.units)}`);
    await fireEvent.press(screen.getByTestId('option-A'));
    expect(onSelect).toHaveBeenCalledWith('A');
  });

  it('Hindi toggle → the hi RICH content', async () => {
    const q = cq({ rich: rich(FIX.fraction, FIX.units), hi: { text: 'हिंदी', options: {}, rich: rich(FIX.hindi, FIX.units) } });
    await renderWithProviders(view(q, 'hi'));
    expect(screen.getByTestId('question-stem-webview').props.source.html).toContain('ज्ञात कीजिए');
  });

  it('Match lists: RICH_V1 bodies via WebView, PLAIN natively', async () => {
    const match = { listI: [{ key: 'P', body: { format: 'RICH_V1' as const, html: FIX.chemistry }, assets: [] }], listII: [{ key: '1', body: { format: 'PLAIN' as const, text: 'Pump' }, assets: [] }] };
    await renderWithProviders(view(cq({ questionType: 'MATCH_THE_FOLLOWING', match }), 'en'));
    expect(screen.getByText('List I')).toBeTruthy();
    expect(screen.getByText('Pump')).toBeTruthy();
    expect(screen.getByText(richHtmlToText(FIX.chemistry))).toBeTruthy();
  });
});

const rq = (o: Partial<ReviewQuestion> = {}): ReviewQuestion => ({
  ...cq(), correctLabel: 'A', explanation: null, status: 'CORRECT', selected: 'A', ...o,
} as ReviewQuestion);

describe('ReviewQuestionCard: lazy rich rendering', () => {
  const q = rq({ rich: rich(FIX.fraction, FIX.units), explanationRich: { body: { format: 'RICH_V1', html: FIX.matrix }, assets: [] } });
  it('off-screen → plain text, no WebViews', async () => {
    await renderWithProviders(<ReviewQuestionCard q={q} attemptId="a1" askAi={false} active={false} />);
    expect(screen.queryByTestId('review-q1-stem-webview')).toBeNull();
    expect(screen.getByText(richHtmlToText(FIX.fraction))).toBeTruthy();
    expect(screen.getByText(richHtmlToText(FIX.matrix))).toBeTruthy();
  });
  it('on screen → stem WebView', async () => {
    await renderWithProviders(<ReviewQuestionCard q={q} attemptId="a1" askAi={false} active />);
    expect(screen.getByTestId('review-q1-stem-webview').props.source.html).toContain('class="katex"');
  });
});
