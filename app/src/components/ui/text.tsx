import { Text, type TextProps } from 'react-native';

import { useTheme, type ColorTokens, type TypographyVariant } from '@/theme';

export type AppTextProps = TextProps & {
  variant?: TypographyVariant;
  color?: keyof ColorTokens;
  weight?: '400' | '500' | '600' | '700';
  align?: 'left' | 'center' | 'right';
};

/** Themed text. Font scaling stays on (Dynamic Type); capped at 1.6x so layouts hold. */
export function AppText({ variant = 'body', color = 'text', weight, align, style, ...rest }: AppTextProps) {
  const t = useTheme();
  return (
    <Text
      maxFontSizeMultiplier={1.6}
      {...rest}
      style={[t.typography[variant], { color: t.colors[color] }, weight && { fontWeight: weight }, align && { textAlign: align }, style]}
    />
  );
}
