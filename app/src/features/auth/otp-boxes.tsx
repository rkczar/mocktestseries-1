import { forwardRef } from 'react';
import { StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';

import { AppText } from '@/components/ui';
import { useTheme } from '@/theme';

export const OTP_LEN = 6;

/** Six fixed-size digit boxes with the real (invisible) input stretched over them, so a tap focuses it and SMS autofill works. */
export const OtpBoxes = forwardRef<TextInputInstance, { value: string; onChange: (digits: string) => void; error?: boolean }>(function OtpBoxes({ value, onChange, error }, ref) {
  const t = useTheme();
  return (
    <View style={{ alignSelf: 'center', marginVertical: t.spacing.lg }}>
      <View style={{ flexDirection: 'row', gap: t.spacing.sm }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {Array.from({ length: OTP_LEN }, (_, i) => {
          const active = i === value.length;
          return (
            <View
              key={i}
              testID={`otp-box-${i}`}
              style={{ width: 46, height: 52, borderRadius: t.radius.md, borderWidth: active ? 2 : 1, borderColor: error ? t.colors.danger : active ? t.colors.primary : t.colors.inputBorder, backgroundColor: t.colors.card, alignItems: 'center', justifyContent: 'center' }}>
              <AppText variant="title2" style={{ fontVariant: ['tabular-nums'] }}>
                {value[i] ?? ''}
              </AppText>
            </View>
          );
        })}
      </View>
      <TextInput
        ref={ref}
        testID="otp-input"
        value={value}
        onChangeText={(v) => onChange(v.replace(/\D/g, '').slice(0, OTP_LEN))}
        autoFocus
        caretHidden
        selectionColor="transparent"
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={OTP_LEN}
        accessibilityLabel={`Verification code, ${value.length} of ${OTP_LEN} digits entered`}
        style={[StyleSheet.absoluteFill, { opacity: 0.011, color: 'transparent' }]}
      />
    </View>
  );
});
