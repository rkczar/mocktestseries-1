import { Pressable } from 'react-native';

import { useTheme } from '@/theme';

import { AppText } from './text';

export function Chip({ label, selected, onPress, disabled, testID }: { label: string; selected?: boolean; onPress?: () => void; disabled?: boolean; testID?: string }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      accessibilityLabel={label}
      hitSlop={(t.layout.minTouch - t.layout.chipHeight) / 2}
      style={({ pressed }) => ({
        minHeight: t.layout.chipHeight, // Stitch: 36 visual, hitSlop keeps the 44pt target
        justifyContent: 'center',
        paddingHorizontal: t.spacing.lg,
        borderRadius: t.radius.pill,
        borderWidth: 1,
        borderColor: selected ? t.colors.primary : t.colors.border,
        backgroundColor: selected ? t.colors.primarySoft : pressed ? t.colors.elevated : t.colors.card,
        opacity: disabled ? 0.6 : 1,
      })}>
      <AppText variant="callout" color={selected ? 'onPrimarySoft' : 'text'}>
        {label}
      </AppText>
    </Pressable>
  );
}
