import { View } from 'react-native';

import { useTheme, type ColorTokens } from '@/theme';

import { Icon, type IconName } from './icon';
import { AppText } from './text';

export function StatTile({ label, value, icon, tone = 'primary', hint, valueColor = 'text' }: { label: string; value: string; icon?: IconName; tone?: keyof ColorTokens; hint?: string; valueColor?: keyof ColorTokens }) {
  const t = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}${hint ? `, ${hint}` : ''}`}
      style={{ flex: 1, minWidth: 96, backgroundColor: t.colors.card, borderRadius: t.radius.lg, borderWidth: 1, borderColor: t.colors.border, padding: t.spacing.md, gap: t.spacing.xs }}>
      {icon && <Icon name={icon} size={18} color={tone} />}
      <AppText variant="title2" color={valueColor} style={{ fontVariant: ['tabular-nums'] }} maxFontSizeMultiplier={1.3} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </AppText>
      <AppText variant="caption" color="textMuted" numberOfLines={2}>
        {label}
      </AppText>
    </View>
  );
}
