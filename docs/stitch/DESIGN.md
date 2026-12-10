---
name: MockTestSeries
colors:
  surface: '#f4fbf5'
  surface-dim: '#d5dcd6'
  surface-bright: '#f4fbf5'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#eef5f0'
  surface-container: '#e9f0ea'
  surface-container-high: '#e3eae4'
  surface-container-highest: '#dde4df'
  on-surface: '#161d1a'
  on-surface-variant: '#3f4a3a'
  inverse-surface: '#2b322e'
  inverse-on-surface: '#ecf2ed'
  outline: '#6f7a69'
  outline-variant: '#becab6'
  surface-tint: '#006e06'
  primary: '#006605'
  on-primary: '#ffffff'
  primary-container: '#008209'
  on-primary-container: '#d8ffca'
  inverse-primary: '#71de61'
  secondary: '#556158'
  on-secondary: '#ffffff'
  secondary-container: '#d8e6d9'
  on-secondary-container: '#5b685d'
  tertiary: '#745100'
  on-tertiary: '#ffffff'
  tertiary-container: '#92680a'
  on-tertiary-container: '#fff2e4'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#8cfb7a'
  primary-fixed-dim: '#71de61'
  on-primary-fixed: '#002201'
  on-primary-fixed-variant: '#005303'
  secondary-fixed: '#d8e6d9'
  secondary-fixed-dim: '#bccabe'
  on-secondary-fixed: '#121e16'
  on-secondary-fixed-variant: '#3d4a40'
  tertiary-fixed: '#ffdea9'
  tertiary-fixed-dim: '#f3be5e'
  on-tertiary-fixed: '#271900'
  on-tertiary-fixed-variant: '#5f4100'
  background: '#f4fbf5'
  on-background: '#161d1a'
  surface-variant: '#dde4df'
typography:
  headline-lg:
    fontFamily: Inter
    fontSize: 28px
    fontWeight: '700'
    lineHeight: 36px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Inter
    fontSize: 22px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
  title-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 22px
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
  label-lg:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '600'
    lineHeight: 20px
    letterSpacing: 0.01em
  label-md:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.02em
  label-sm:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: '500'
    lineHeight: 14px
    letterSpacing: 0.02em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1rem
  margin: 1rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2rem
---

## Brand & Style

MockTestSeries is a premium medical-exam preparation platform for doctors preparing for RUHS Medical Officer and UPSC CMS. The interface must feel calm, clinical, and trustworthy—reducing cognitive load during long study sessions and high-stakes timed mock exams.

The design style blends **Corporate / Modern** precision with **Minimalism**: generous breathing room, crisp white cards over a soft cool-gray canvas, restrained use of a single clinical green accent, and clear typographic hierarchy. Every visual decision prioritizes legibility, rapid scanning of clinical vignettes, and effortless touch interaction on mobile devices.

## Colors

The palette is anchored in a calm light-mode clinical aesthetic:

- **Canvas & Surfaces**: Use `#F6F7F6` for the main app canvas and `#FFFFFF` for elevated surface cards, bottom sheets, and modals.
- **Primary Brand Green (`#008209`)**: Reserved for primary call-to-action buttons (with `#FFFFFF` text), active progress indicators, and key interactive highlights.
- **Soft Green (`#E5F3E6`)**: Used for selected filter chips, active tab/option backgrounds, and subtle positive highlights.
- **Text Hierarchy**: Primary text uses `#101412` for maximum legibility; secondary text, metadata, and helper labels use `#555C58`.
- **Semantic Status Colors**:
  - **Correct**: `#0A7A2F` (text/icon) paired with a soft green tint for answer feedback.
  - **Wrong**: `#C62828` (text/icon) paired with a soft red tint for incorrect answers.
  - **Marked / In-Progress**: `#9A5B00` (amber) for flagged questions and active exam states.
  - **Premium Gold**: `#8A6100` for pro-tier badges, UPSC CMS/RUHS premium packs, and achievement highlights.

## Typography

The system uses native system sans-serif typography (`SF Pro` on iOS, `Roboto` on Android, with `Inter` as the web/design-system fallback) to ensure zero-latency rendering and familiar clinical clarity.

- **Tabular Numbers**: Enable `font-variant-numeric: tabular-nums` on all exam timers, question counters, percentile scores, and performance statistics so digits align cleanly without horizontal jitter during live countdowns.
- **Clinical Vignettes**: Use `body-lg` (`16px` / `24px` line-height) for long-form medical question stems to prevent eye fatigue.

## Layout & Spacing

The layout is built on a **4pt spacing grid** with a **fluid single-column mobile grid** that expands to a centered, max-width (`720px`–`960px`) reading/exam container on tablets and desktops.

- **Gutters & Margins**: Maintain `16px` (`1rem`) horizontal outer margins and column gutters on mobile, scaling to `24px` (`1.5rem`) on tablet and desktop viewports.
- **Touch Targets**: Every interactive element—including answer option rows, filter chips, question-palette pills, and navigation icons—must have a minimum hit area of `44pt × 44pt`.
- **Card Rhythm**: Separate stacked surface cards by `12px`–`16px` (`space-md`) and use `16px` (`space-md`) internal card padding.

## Elevation & Depth

Visual hierarchy relies on **tonal contrast** between the `#F6F7F6` canvas and `#FFFFFF` surface cards, reinforced by **soft, ambient shadows** rather than heavy borders:

- **Standard Cards**: `0 2px 8px rgba(16, 20, 18, 0.04), 0 1px 2px rgba(16, 20, 18, 0.03)`.
- **Floating Action / Sticky Exam Bar**: `0 4px 16px rgba(16, 20, 18, 0.08)` to clearly separate persistent controls (e.g., "Submit Test", "Next Question") from scrolling question content.
- **Outlines**: Use subtle `1px solid rgba(16, 20, 18, 0.08)` borders only for unselected answer options, input fields, and hairline dividers.

## Shapes

The shape language is **Rounded** (`roundedness: 2`), balancing clinical precision with approachable comfort:

- **Surface Cards & Modals**: `16px` (`1rem`) border radius.
- **Primary Buttons & Input Fields**: `12px` (`0.75rem`) border radius.
- **Answer Option Rows**: `12px` (`0.75rem`) border radius.
- **Filter Chips, Status Badges & Question Palette Pills**: Full pill (`9999px`) or `8px` (`0.5rem`) depending on density.

## Components

All icons use a **clean outlined style** (`1.5px`–`2px` stroke weight) to maintain visual lightness.

- **Buttons**:
  - *Primary*: Solid `#008209` fill, `#FFFFFF` label (`label-lg`), `48px` height (`44pt+` touch target), `12px` radius.
  - *Secondary / Ghost*: Transparent or `#E5F3E6` fill with `#008209` text.
- **Cards**: Crisp `#FFFFFF` background, `16px` border radius, `16px` internal padding, and soft ambient shadow.
- **Chips**: Pill-shaped (`9999px` radius), `36px` visual height with `44pt` touch-target padding. Unselected chips use `#FFFFFF` with a subtle `1px` border; selected chips use `#E5F3E6` fill with `#008209` text and border.
- **Answer Option Rows (Radio / Checkbox)**: Full-width tappable cards (`min-height: 52px`, `12px` radius) with `1px` subtle border. Selected state uses `#E5F3E6` background and `#008209` border; post-exam review states use `#0A7A2F` (correct) and `#C62828` (wrong).
- **Lists**: Clean vertical stacks with `12px`–`16px` spacing, leading outlined icons, and tabular-numeral trailing metadata (e.g., question count, duration, accuracy %).
- **Input Fields**: `48px` height, `12px` radius, `#FFFFFF` fill, `1px` subtle border, focusing to `2px solid #008209`.
- **Exam Timer & Question Palette**: Sticky top bar with tabular-numeral countdown, paired with a bottom-sheet question palette using semantic color-coded pills (answered `#008209`, marked `#9A5B00`, unvisited `#F6F7F6`).