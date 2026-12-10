# Formula rendering in the mobile app: comparison and recommendation (DEV-2)

Status: **approved, implemented** (option B) on `feature/mobile-app-development`: `react-native-webview` 14.0.1, `app/src/components/rich-html/`. Pending: QA on real Android/iOS phones.

## Current state
- **Server:** it already renders formulas with KaTeX (`web/lib/rich-content.ts`, `output: "htmlAndMathml"`). The mobile API sends the same HTML the website shows (`RenderedText` `RICH_V1`, `RichQuestion`, `MatchLists`, `explanationRich`).
- **App, exam screen:** shows only the plain `text` field (`question-view.tsx`), so formula questions lose their maths.
- **App, review screen:** `features/results/rich-text.ts` turns the HTML into text, so formulas appear as TeX source (`\frac{a}{b}`).

## Options
| | A. Native math libraries (react-native-math-view, react-native-mathjax-svg, MathJax → react-native-svg) | B. `react-native-webview` showing the server's KaTeX HTML |
|---|---|---|
| Same output as the website | No. The TeX source has to be rendered again with a different engine (MathJax), so output can differ and some macros may be unsupported | **Yes.** It shows the exact HTML the website shows, with nothing re-rendered |
| Complex medical and scientific formulas (chemistry `\ce`, matrices, units) | Varies; depends on library coverage | Whatever the website renders today renders identically |
| Offline | Yes | Yes: KaTeX 0.16.47 CSS (~19 KB) and its 20 woff2 font faces (~296 KB, ~350 KB as base64) are bundled in the app. Each WebView embeds only the faces its formulas use (typically ~30–80 KB). No CDN |
| Performance and memory | Native SVG is light per formula, but long questions with many formulas are slow to lay out | One WebView costs ~5–15 MB. Fine for one question on screen; a long review list must create WebViews lazily (only for visible items and only for `RICH_V1` content) |
| Accessibility | Usually poor (formulas read as images/SVG) | Good: KaTeX `htmlAndMathml` carries MathML, which VoiceOver/TalkBack read inside the WebView |
| Security | No web surface | Server HTML only, local `baseUrl`, navigation and links blocked (`onShouldStartLoadWithRequest` → false), no file access, JavaScript limited to one injected height-measuring script, no `postMessage` beyond height |
| Android + iOS | Library maintenance is the risk: the main candidates are lightly maintained, and New Architecture support is uncertain | Official Expo-supported module (`npx expo install react-native-webview`), works on both platforms and the New Architecture |
| CBT question + options | Options stay native | Question stem in a WebView. Options stay native buttons; an option with `RICH_V1` content shows a small WebView inside the native button (tap handled natively) |
| Review screen | Same as CBT | Same components, rendered lazily |
| Hindi and mixed text | Needs Devanagari fonts handled per library | The HTML already contains the Hindi; the system Devanagari font renders it, same as the mobile browser |

## Recommendation: **B (react-native-webview + bundled KaTeX assets)**
It is the only option that guarantees students see exactly what the website shows, and it keeps formulas accessible. Its risks are known and controllable: memory (render lazily) and web security (locked-down WebView).

Safety rules for the exam:
- Plain-text questions keep the current native path, so there is no change for non-formula papers.
- Answer selection, saving, the timer and submit stay native. The WebView is display-only.
- If a WebView fails to load, show the plain `text` fallback; never show a blank question.

## Implementation plan (after approval)
1. `npx expo install react-native-webview`. This is a native dependency, so it needs a store build, not an OTA update; it is safe to add now, before the first build.
2. A `RichHtml` component: KaTeX CSS + fonts bundled as assets, theme colours (4 themes) injected as CSS variables, height measured automatically, locked-down settings as above, plain-text fallback.
3. Use it in `question-view.tsx` (stem, `RICH_V1` options, Match lists) and in the review screen (replacing the TeX-as-text output of `rich-text.ts`).
4. Tests: jest for the fallback and the lockdown props; an independent QA review; a check on a real phone (memory over a 100-question review).
5. Estimate: about 1 day plus QA.
