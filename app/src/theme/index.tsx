import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { storage } from '@/lib/storage';

import { elevation, isDarkTheme, layout, palettes, radius, scaleTypography, spacing, TEXT_SIZE_SCALE, TEXT_SIZES, type TextSize, type ThemeName, type ThemePreference } from './tokens';

export * from './tokens';

const PREF_KEY = 'pref.theme';
const TEXT_KEY = 'pref.textSize';

function buildTheme(name: ThemeName, textSize: TextSize = 'md') {
  const dark = isDarkTheme[name];
  return {
    name,
    mode: dark ? ('dark' as const) : ('light' as const),
    colors: palettes[name],
    spacing,
    radius,
    typography: scaleTypography(TEXT_SIZE_SCALE[textSize]),
    textSize,
    layout,
    elevation: (level: 0 | 1 | 2) => elevation(level, dark),
  };
}
export type Theme = ReturnType<typeof buildTheme>;

type Ctx = { theme: Theme; preference: ThemePreference; setPreference: (p: ThemePreference) => void; textSize: TextSize; setTextSize: (s: TextSize) => void };
const ThemeContext = createContext<Ctx | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme();
  const [preference, setPref] = useState<ThemePreference>(() => (storage.getString(PREF_KEY) as ThemePreference) || 'system');
  const [textSize, setSize] = useState<TextSize>(() => {
    const v = storage.getString(TEXT_KEY);
    return (TEXT_SIZES as readonly string[]).includes(v ?? '') ? (v as TextSize) : 'md';
  });
  const name: ThemeName = preference === 'system' ? (scheme === 'dark' ? 'dark' : 'light') : preference;
  const value = useMemo<Ctx>(
    () => ({
      theme: buildTheme(name, textSize),
      preference,
      setPreference: (p) => {
        storage.set(PREF_KEY, p);
        setPref(p);
      },
      textSize,
      setTextSize: (v) => {
        storage.set(TEXT_KEY, v);
        setSize(v);
      },
    }),
    [name, preference, textSize],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** {colors, spacing, radius, typography, mode, layout, elevation, name}. Falls back to system light/dark outside the provider. */
export function useTheme(): Theme {
  const ctx = useContext(ThemeContext);
  const scheme = useColorScheme();
  return ctx?.theme ?? buildTheme(scheme === 'dark' ? 'dark' : 'light');
}

export function useThemePreference() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useThemePreference must be used inside ThemeProvider');
  return { preference: ctx.preference, setPreference: ctx.setPreference, textSize: ctx.textSize, setTextSize: ctx.setTextSize };
}
