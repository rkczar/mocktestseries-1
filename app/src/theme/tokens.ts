/**
 * MockTestSeries mobile design tokens. Source of truth for docs/MOBILE_DESIGN_SYSTEM.md.
 * Brand primary: #008209 (medical green). All text/background pairs used by components
 * are checked for WCAG AA contrast in __tests__/theme.test.ts.
 */
/** Same three themes as the website (web/app/globals.css :root[data-theme=...]). */
export type ThemeName = 'light' | 'dark' | 'eyesaver';
export type ThemePreference = 'system' | ThemeName;

export interface ColorTokens {
  background: string; // screen
  surface: string; // grouped sections, tab bar
  card: string; // cards, sheets
  elevated: string; // pressed/hover, skeleton base
  text: string;
  textMuted: string;
  textSubtle: string; // placeholders, disabled (decorative only — not for essential text)
  border: string;
  borderStrong: string;
  inputBorder: string; // unfocused input/OTP boundaries + Switch off-track: >= 3:1 on card and background (WCAG 1.4.11)
  primary: string; // brand action
  onPrimary: string;
  primarySoft: string; // tinted backgrounds for selected chips, banners
  onPrimarySoft: string;
  success: string;
  successSoft: string;
  danger: string;
  dangerSoft: string;
  warning: string;
  warningSoft: string;
  info: string;
  infoSoft: string;
  premium: string; // gold accent for premium badges
  premiumSoft: string;
  overlay: string; // modal scrim
  skeleton: string;
}

/** Day = website light: neutral backgrounds/text from globals.css; brand green only as the action accent. */
const light: ColorTokens = {
  background: '#FBFBFC',
  surface: '#FFFFFF',
  card: '#FFFFFF',
  elevated: '#F0F1F3',
  text: '#16171A',
  textMuted: '#61646B',
  textSubtle: '#8A8D93',
  border: '#E6E7EA',
  borderStrong: '#C9CBD0',
  inputBorder: '#868990',
  primary: '#008209',
  onPrimary: '#FFFFFF',
  primarySoft: '#E5F3E6',
  onPrimarySoft: '#005A06',
  success: '#0A7A2F',
  successSoft: '#E3F4E8',
  danger: '#C62828',
  dangerSoft: '#FCE8E8',
  warning: '#9A5B00',
  warningSoft: '#FFF2DC',
  info: '#1F5FBF',
  infoSoft: '#E6EEFB',
  premium: '#8A6100',
  premiumSoft: '#FBF1D9',
  overlay: 'rgba(8,10,12,0.48)',
  skeleton: '#E9EAED',
};

/** Night = website dark: true-black neutral greys (border = rgba(255,255,255,0.12) on #171717); green only as accent. */
const dark: ColorTokens = {
  background: '#000000',
  surface: '#141414',
  card: '#171717',
  elevated: '#262626',
  text: '#F5F5F5',
  textMuted: '#A3A3A3',
  textSubtle: '#737373',
  border: '#333333',
  borderStrong: '#404040',
  inputBorder: '#737373',
  primary: '#3FC24A',
  onPrimary: '#04210A',
  primarySoft: '#123A1A',
  onPrimarySoft: '#9BE5A1',
  success: '#4CC777',
  successSoft: '#123522',
  danger: '#FF7B72',
  dangerSoft: '#3A1715',
  warning: '#F2B544',
  warningSoft: '#3A2A0E',
  info: '#79A8FF',
  infoSoft: '#16233D',
  premium: '#E8C15A',
  premiumSoft: '#352A0F',
  overlay: 'rgba(0,0,0,0.6)',
  skeleton: '#1F1F1F',
};

/** Eye-Saving = website eyesaver: pure black, white ink, greyscale UI; states keep the website's muted tints. */
const eyesaver: ColorTokens = {
  background: '#000000',
  surface: '#050505',
  card: '#0A0A0A',
  elevated: '#1A1A1A',
  text: '#FFFFFF',
  textMuted: '#C4C4C4',
  textSubtle: '#7A7A7A',
  border: '#4A4A4A',
  borderStrong: '#5C5C5C',
  inputBorder: '#6E6E6E',
  primary: '#FFFFFF',
  onPrimary: '#000000',
  primarySoft: '#1F1F1F',
  onPrimarySoft: '#FFFFFF',
  success: '#8CC4A0',
  successSoft: '#142019',
  danger: '#E0A0A0',
  dangerSoft: '#241515',
  warning: '#A3A3A3',
  warningSoft: '#1C1C1C',
  info: '#D4D4D4',
  infoSoft: '#151A24',
  premium: '#E5D3A1',
  premiumSoft: '#211D12',
  overlay: 'rgba(0,0,0,0.7)',
  skeleton: '#161616',
};

export const palettes: Record<ThemeName, ColorTokens> = { light, dark, eyesaver };
export const isDarkTheme: Record<ThemeName, boolean> = { light: false, dark: true, eyesaver: true };
export const themeLabels: Record<ThemePreference, string> = {
  system: 'System',
  light: 'Day',
  dark: 'Night',
  eyesaver: 'Eye-Saving',
};

/** Old app themes 'midnight'/'mono' were removed (website has light/dark/eyesaver only) → Night. */
export function readPreference(v: string | undefined): ThemePreference {
  if (v === 'midnight' || v === 'mono') return 'dark';
  return v === 'light' || v === 'dark' || v === 'eyesaver' ? v : 'system';
}

/** 4-pt grid. */
export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 24, pill: 999 } as const;

/** System font (SF Pro / Roboto) so Dynamic Type and Android font scale work natively. */
export const typography = {
  display: { fontSize: 32, lineHeight: 38, fontWeight: '700' as const, letterSpacing: -0.5 },
  // title1/title2 = Stitch headline-lg / headline-md (docs/stitch/DESIGN.md).
  title1: { fontSize: 28, lineHeight: 36, fontWeight: '700' as const, letterSpacing: -0.5 },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: '600' as const, letterSpacing: -0.2 },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: '600' as const },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' as const },
  question: { fontSize: 16, lineHeight: 26, fontWeight: '400' as const },
  callout: { fontSize: 15, lineHeight: 21, fontWeight: '500' as const },
  subhead: { fontSize: 14, lineHeight: 20, fontWeight: '400' as const },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: '400' as const },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '500' as const, letterSpacing: 0.2 },
  mono: { fontSize: 15, lineHeight: 20, fontWeight: '600' as const, fontVariant: ['tabular-nums' as const] },
};
export type TypographyVariant = keyof typeof typography;

/** Website text sizes (web/lib/text-size.ts + globals.css --text-scale): same ids, labels and scale. */
export const TEXT_SIZES = ['xs', 'sm', 'md', 'lg', 'xl'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const TEXT_SIZE_LABELS: Record<TextSize, string> = { xs: 'Very Small', sm: 'Small', md: 'Default', lg: 'Large', xl: 'Extra Large' };
export const TEXT_SIZE_SCALE: Record<TextSize, number> = { xs: 0.85, sm: 0.9, md: 1, lg: 1.125, xl: 1.25 };

export function scaleTypography(scale: number): typeof typography {
  if (scale === 1) return typography;
  return Object.fromEntries(
    Object.entries(typography).map(([k, v]) => [k, { ...v, fontSize: Math.round(v.fontSize * scale), lineHeight: Math.round(v.lineHeight * scale) }]),
  ) as typeof typography;
}

/**
 * Elevation (Stitch): level 1 = cards, level 2 = sticky exam bar / floating controls.
 * Light themes: soft two-layer ambient shadow; dark themes: none (shadows vanish on black — use borders).
 */
export function elevation(level: 0 | 1 | 2, dark: boolean) {
  if (level === 0 || dark) return {};
  // boxShadow renders on iOS + Android (New Architecture); no Android `elevation` so the shadow is not doubled.
  return level === 1
    ? { boxShadow: '0 2px 8px rgba(16, 20, 18, 0.04), 0 1px 2px rgba(16, 20, 18, 0.03)' }
    : { boxShadow: '0 4px 16px rgba(16, 20, 18, 0.08)' };
}

/** Stitch: 16 gutter on phones, 24 on tablets; buttons/inputs 48, option rows 52, chips 36 visual inside a 44 hit area. */
export const layout = { maxContentWidth: 720, tabletBreakpoint: 768, minTouch: 44, controlHeight: 48, optionMinHeight: 52, chipHeight: 36 } as const;
