# MockTestSeries Mobile Design System

Source of truth: `app/src/theme/tokens.ts` (tokens) and `app/src/components/ui/*` (components).
Hand-built from the web tokens (`web/docs/DESIGN-SYSTEM.md`, `web/app/globals.css`), then reconciled with the Google Stitch project "MockTestSeries Mobile App" on 2026-12-09 (see **Stitch adoption** below; Stitch files in `docs/stitch/`).

## Direction
Premium medical, not generic edu: calm clinical surfaces, one confident brand green (#008209), dense-but-breathable data (scores, ranks, countdowns), system fonts so Dynamic Type / Android font scale work. No gradients, no illustrations-as-filler, no emoji.

## Themes
User-selectable in Profile → Appearance (stored in MMKV `pref.theme`). Default = **System** (follows OS light/dark).

| Theme | Intent |
|---|---|
| Light | Default day theme, off-white canvas `#F6F7F6`, brand green actions |
| Dark | Green-tinted charcoal `#0B0F0D`, lifted green `#3FC24A` for AA contrast on dark |
| Midnight Monochrome | OLED true black, white actions, greyscale UI; semantic colours desaturated but kept for meaning |
| Clean Monochrome | Paper white, ink-black actions, no brand colour |

## Colour tokens

| Token | Light | Dark | Midnight | Mono | Use |
|---|---|---|---|---|---|
| background | #F6F7F6 | #0B0F0D | #000000 | #FFFFFF | Screen |
| surface | #FFFFFF | #121815 | #0A0A0A | #FAFAFA | Tab bar, headers |
| card | #FFFFFF | #151C18 | #101010 | #FFFFFF | Cards, sheets, list groups |
| elevated | #EEF0EE | #1D2621 | #1A1A1A | #F0F0F0 | Pressed state, segmented track |
| text | #101412 | #ECF1EE | #FFFFFF | #0A0A0A | Primary text |
| textMuted | #555C58 | #A5AEA9 | #B8B8B8 | #525252 | Secondary text (AA on bg + card) |
| textSubtle | #8A918D | #6F7873 | #7A7A7A | #8F8F8F | Placeholders, chevrons only — never essential text |
| border / borderStrong | #E2E5E3 / #C9CECB | #24302A / #34423A | #262626 / #3D3D3D | #E5E5E5 / #C7C7C7 | Hairlines / inputs |
| primary / onPrimary | #008209 / #FFFFFF | #3FC24A / #04210A | #FFFFFF / #000000 | #111111 / #FFFFFF | Main actions |
| primarySoft / onPrimarySoft | #E5F3E6 / #005A06 | #123A1A / #9BE5A1 | #1F1F1F / #FFFFFF | #EFEFEF / #111111 | Selected chips, exam selector, secondary buttons |
| success(/Soft) | #0A7A2F / #E3F4E8 | #4CC777 / #123522 | #9ED3AE / #142019 | #1E6B3A / #EEF5F0 | Correct answers |
| danger(/Soft) | #C62828 / #FCE8E8 | #FF7B72 / #3A1715 | #F0A8A8 / #241515 | #A32222 / #F8ECEC | Wrong answers, destructive |
| warning(/Soft) | #9A5B00 / #FFF2DC | #F2B544 / #3A2A0E | #E3C98F / #231D10 | #7A5300 / #F7F1E4 | In-progress, offline banner |
| info(/Soft) | #1F5FBF / #E6EEFB | #79A8FF / #16233D | #B5C8EA / #151A24 | #2B4C80 / #EDF1F7 | Explanations, upcoming |
| premium(/Soft) | #8A6100 / #FBF1D9 | #E8C15A / #352A0F | #E5D3A1 / #211D12 | #6E5200 / #F6F1E3 | Premium badges/cards |

Contrast is enforced by `app/src/__tests__/theme.test.ts`: every fg/bg pair above that carries text is ≥ 4.5:1 (WCAG AA) in all four themes.

## Typography (system font: SF Pro / Roboto)
| Variant | Size/Line | Weight | Use |
|---|---|---|---|
| display | 32/38 | 700 | Countdown number, hero greeting |
| title1 | 28/36 | 700 | Screen titles (Stitch headline-lg) |
| title2 | 22/28 | 600 | Section/stat values (Stitch headline-md) |
| headline | 17/22 | 600 | Card titles |
| body | 16/24 | 400 | Body, inputs |
| question | 16/26 | 400 | Question / option / explanation text (CBT + review) |
| callout | 15/21 | 500 | Buttons, chips |
| subhead | 14/20 | 400 | Secondary copy |
| footnote | 13/18 | 400 | Meta, errors |
| caption | 12/16 | 500 | Labels, badges (uppercase) |
Font scaling stays on; `AppText` caps at 1.6× (`maxFontSizeMultiplier`), numbers in tiles at 1.2–1.3× with `adjustsFontSizeToFit`. Numbers use `tabular-nums`.

## Spacing, radius, elevation, layout
- Spacing (4-pt): xxs 2 · xs 4 · sm 8 · md 12 · lg 16 · xl 24 · xxl 32 · xxxl 48. Screen gutter = lg (16) on phones, xl (24) on tablets (`Screen`).
- Radius: sm 8 · md 12 (buttons, inputs, option rows) · lg 16 (cards, list groups, modals) · xl 24 (sheets) · pill (chips, badges, palette pills).
- Elevation (Stitch, via `boxShadow`): level 1 cards `0 2px 8px rgba(16,20,18,.04), 0 1px 2px rgba(16,20,18,.03)`; level 2 sticky exam bar / floating controls `0 4px 16px rgba(16,20,18,.08)`. Dark themes: no shadow, hairline borders only.
- Layout: content max width 720dp centred; ≥ 768dp (tablet) `Grid` switches to 2 columns. Touch targets ≥ 44pt (`layout.controlHeight` 48 for buttons md + inputs, lg buttons 52, option rows `layout.optionMinHeight` 52, list rows 52, chips 36 visual + hitSlop to 44).

## Icons
- In-app: **Ionicons** (`@expo/vector-icons`) only, outline style by default, filled for selected/positive states. Via `<Icon name color />`, decorative (hidden from screen readers; the parent carries the label).
- Tab bar: native tabs with SF Symbols on iOS and Material Symbols on Android (platform-native).

## Components (`app/src/components/ui`)
| Component | Notes |
|---|---|
| AppText | Variant + colour token; caps font scale at 1.6× |
| Button | primary / secondary (soft) / ghost (outline) / danger; md 48, lg 52; loading → busy state; press = 0.98 scale + 0.85 opacity |
| Card | Optional `onPress` (becomes a button with label/hint) |
| StatTile | Icon + value + label, one accessible element |
| ProgressRing / ProgressBar | SVG ring and bar, `accessibilityRole="progressbar"` with value |
| Chip | Selectable, pill, 36 visual / 44 hit (hitSlop) |
| Segmented | Tab strip (role tablist/tab), scrolls if it overflows |
| ListItem / ListGroup | Inset-grouped settings rows with icon, subtitle, right slot, chevron |
| Skeleton / SkeletonList | Reanimated pulse on UI thread, respects Reduce Motion |
| EmptyState / ErrorState | Icon disc + title + message + action; ErrorState detects offline |
| Sheet | Bottom sheet on RN Modal (Android back closes, `accessibilityViewIsModal`) |
| Badge | Pill; tones: neutral, primary, success, danger, warning, info, premium |
| TextField | 48 high, label, prefix (+91), 2px primary border on focus, 2px danger on error, error live region |
| Screen / Grid / SectionHeader | Themed scroll page with max width + pull-to-refresh; tablet grid |

## Stitch adoption (2026-12-09)
Stitch project `projects/1586733590028302565`; DESIGN.md at `docs/stitch/DESIGN.md`, 7 screens (dashboard, login, tests, cbt, palette, result, premium) as HTML + PNG in `docs/stitch/<screen>/`. The Stitch system was seeded from these tokens, so colours/radii/spacing already matched; differences were resolved as follows.

**Adopted** (tokens/shared components, done)
- Typography: title1 28/36, title2 22/28 (Stitch headline-lg / headline-md). Other variants kept (they match Stitch within 1pt and follow iOS/Android defaults).
- Elevation: Stitch two-layer ambient card shadow and sticky-bar shadow (`boxShadow`, light themes only).
- Sizes: buttons md and inputs 48; option rows min 52; chips 36 visual with 44pt hit area; tablet gutter 24.
- Inputs: 2px brand border on focus.
- Badges, chips, palette pills: pill shape.
- Status semantics: correct = `success`, wrong = `danger`, marked = `warning`, premium = `premium`, answered (palette) = `primary`; applied in CBT code via `docs/stitch/SCREEN-CHANGES.md`.

**Rejected**
- Inter font — would need a new dependency and would break Dynamic Type; system font kept.
- Stitch's generated M3 palette (`#006605` primary, `#F4FBF5` canvas, `#BA1A1A` error): replaces the website brand `#008209` and was not checked against the 4-theme AA tests. The DESIGN.md prose colours (`#008209`, `#F6F7F6`, `#0A7A2F`, `#C62828`, `#9A5B00`, `#8A6100`) are already our light tokens.
- Selected chip text in `#008209` on `#E5F3E6`: below 4.5:1; kept `onPrimarySoft` `#005A06`.
- Borderless cards: the hairline border stays so white cards stay visible on `#F6F7F6` and in dark themes.
- Ghost buttons with no outline: outline kept for affordance.
- Top app bar with logo + bell on every screen; native headers stay.
- Any Stitch sample content (names, ranks, scores, AI doubt solver, weak-topic lists): never shipped as data.

Screen-level changes (CBT palette/options/header, Home, Tests, Result, Auth, Premium) are listed for the lead in `docs/stitch/SCREEN-CHANGES.md`.

## Motion
Subtle only: press feedback, skeleton pulse, native stack/sheet transitions. No decorative motion. Reanimated only where it runs every frame (skeleton). Respect OS Reduce Motion.

## Do / Don't
- Do use `useTheme()` tokens; never hard-code colours in screens.
- Do put the accessible label on the pressable container, not on icons.
- Do keep one primary button per screen.
- Don't put essential text in `textSubtle`.
- Don't use brand green for large backgrounds except the app icon/splash; use `primarySoft`.
- Don't use shadows on dark themes; use borders.
- Don't show prices/web checkout links in the app (store policies) — see Premium screen.
