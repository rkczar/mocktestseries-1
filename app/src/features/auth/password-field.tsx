import { forwardRef, useState } from 'react';
import { Pressable, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { AppText, TextField } from '@/components/ui';
import { useTheme } from '@/theme';

/** Password input with a Show/Hide toggle. */
export const PasswordField = forwardRef<TextInputInstance, TextInputProps & { label: string; error?: string | null }>(function PasswordField(props, ref) {
  const t = useTheme();
  const [shown, setShown] = useState(false);
  return (
    <View style={{ gap: t.spacing.xs }}>
      <TextField ref={ref} autoCapitalize="none" autoCorrect={false} {...props} secureTextEntry={!shown} />
      <Pressable onPress={() => setShown((s) => !s)} accessibilityRole="button" accessibilityLabel={shown ? `Hide ${props.label}` : `Show ${props.label}`} hitSlop={8} style={{ alignSelf: 'flex-end', minHeight: 32, justifyContent: 'center' }}>
        <AppText variant="footnote" color="primary" weight="600">
          {shown ? 'Hide' : 'Show'}
        </AppText>
      </Pressable>
    </View>
  );
});
