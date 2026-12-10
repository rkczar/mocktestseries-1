import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme';

import { Icon, type IconName } from './icon';
import { AppText } from './text';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

export type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: Variant;
  size?: 'md' | 'lg';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export function Button({ label, onPress, variant = 'primary', size = 'md', icon, loading, disabled, fullWidth, accessibilityHint, style, testID }: ButtonProps) {
  const t = useTheme();
  const c = t.colors;
  const bg = { primary: c.primary, secondary: c.primarySoft, ghost: 'transparent', danger: c.danger }[variant];
  const fg = ({ primary: 'onPrimary', secondary: 'onPrimarySoft', ghost: 'primary', danger: 'onPrimary' } as const)[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      hitSlop={4}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: bg,
          borderRadius: t.radius.md,
          minHeight: size === 'lg' ? 52 : t.layout.controlHeight,
          paddingHorizontal: size === 'lg' ? t.spacing.xl : t.spacing.lg,
          opacity: inactive ? 0.5 : pressed ? 0.85 : 1,
          transform: [{ scale: pressed && !inactive ? 0.98 : 1 }],
        },
        variant === 'ghost' && { borderWidth: StyleSheet.hairlineWidth, borderColor: c.borderStrong },
        fullWidth && { alignSelf: 'stretch' },
        style,
      ]}>
      <View style={styles.row}>
        {loading ? <ActivityIndicator color={c[fg]} /> : icon ? <Icon name={icon} size={18} color={fg} /> : null}
        <AppText variant={size === 'lg' ? 'headline' : 'callout'} color={fg} weight="600">
          {label}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
