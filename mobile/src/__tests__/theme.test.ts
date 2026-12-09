import { contrastRatio } from '@/theme/contrast';
import { palettes, type ThemeName } from '@/theme/tokens';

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
