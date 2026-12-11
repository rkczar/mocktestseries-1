import { contrastRatio } from '@/theme/contrast';
import { palettes, readPreference, themeLabels, type ThemeName } from '@/theme/tokens';

const names = Object.keys(palettes) as ThemeName[];

describe.each(names)('%s theme contrast (WCAG AA)', (name) => {
  const c = palettes[name];
  it.each([
    ['text', 'background'],
    ['text', 'card'],
    ['textMuted', 'background'],
    ['textMuted', 'card'],
    ['onPrimary', 'primary'],
    ['onPrimarySoft', 'primarySoft'],
    ['success', 'successSoft'],
    ['danger', 'dangerSoft'],
    ['warning', 'warningSoft'],
    ['info', 'infoSoft'],
    ['premium', 'premiumSoft'],
    ['danger', 'card'],
    ['primary', 'card'],
  ] as const)('%s on %s >= 4.5', (fg, bg) => {
    expect(contrastRatio(c[fg], c[bg])).toBeGreaterThanOrEqual(4.5);
  });
});

it('brand primary is #008209 in the light theme', () => {
  expect(palettes.light.primary).toBe('#008209');
});

// STITCH-CONTRAST-1: input, OTP-box and Switch off-track boundaries (WCAG 1.4.11 non-text >= 3:1).
describe.each(names)('%s theme input boundary', (name) => {
  const c = palettes[name];
  it.each(['card', 'background', 'surface'] as const)('inputBorder on %s >= 3', (bg) => {
    expect(contrastRatio(c.inputBorder, c[bg])).toBeGreaterThanOrEqual(3);
  });
});

it('app themes match the website: System, Day, Night, Eye-Saving', () => {
  expect(themeLabels).toEqual({ system: 'System', light: 'Day', dark: 'Night', eyesaver: 'Eye-Saving' });
  expect(palettes.dark.background).toBe('#000000');
  expect(palettes.eyesaver.text).toBe('#FFFFFF');
});

it('migrates removed stored themes to Night and rejects unknown values', () => {
  expect(readPreference('midnight')).toBe('dark');
  expect(readPreference('mono')).toBe('dark');
  expect(readPreference('eyesaver')).toBe('eyesaver');
  expect(readPreference('bogus')).toBe('system');
  expect(readPreference(undefined)).toBe('system');
});
