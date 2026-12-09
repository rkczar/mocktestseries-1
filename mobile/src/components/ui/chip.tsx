import { Pressable } from 'react-native';

import { useTheme } from '@/theme';

import { AppText } from './text';

export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress?: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={label}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: t.spacing.lg,
        borderRadius: t.radius.pill,
        borderWidth: 1,
        borderColor: selected ? t.colors.primary : t.colors.border,
        backgroundColor: selected ? t.colors.primarySoft : pressed ? t.colors.elevated : t.colors.card,
      })}>
      <AppText variant="callout" color={selected ? 'onPrimarySoft' : 'text'}>
        {label}
      </AppText>
    </Pressable>
  );
}
