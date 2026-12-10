import { forwardRef, useState } from 'react';
import { TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { useTheme } from '@/theme';

import { AppText } from './text';

export const TextField = forwardRef<TextInputInstance, TextInputProps & { label: string; error?: string | null; prefix?: string }>(function TextField({ label, error, prefix, style, onFocus, onBlur, ...rest }, ref) {
  const t = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: t.spacing.xs }}>
      <AppText variant="footnote" color="textMuted" weight="500">
        {label}
      </AppText>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: t.layout.controlHeight, borderRadius: t.radius.md, borderWidth: focused || error ? 2 : 1, borderColor: error ? t.colors.danger : focused ? t.colors.primary : t.colors.borderStrong, backgroundColor: t.colors.card, paddingHorizontal: t.spacing.md - (focused || error ? 1 : 0), gap: t.spacing.sm }}>
        {prefix ? <AppText variant="body" color="textMuted">{prefix}</AppText> : null}
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={t.colors.textSubtle}
          maxFontSizeMultiplier={1.6}
          style={[t.typography.body, { flex: 1, color: t.colors.text, paddingVertical: t.spacing.sm }, style]}
          {...rest}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
        />
      </View>
      {error ? (
        <AppText variant="footnote" color="danger" accessibilityLiveRegion="polite" accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
    </View>
  );
});
