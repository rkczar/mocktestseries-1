import { View } from 'react-native';

import { useTheme } from '@/theme';

import { AppText } from './text';

export type Tone = 'neutral' | 'primary' | 'success' | 'danger' | 'warning' | 'info' | 'premium';

export function toneColors(tone: Tone) {
  const map = {
    neutral: ['elevated', 'textMuted'],
    primary: ['primarySoft', 'onPrimarySoft'],
    success: ['successSoft', 'success'],
    danger: ['dangerSoft', 'danger'],
    warning: ['warningSoft', 'warning'],
    info: ['infoSoft', 'info'],
    premium: ['premiumSoft', 'premium'],
  } as const;
  return map[tone];
}

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const t = useTheme();
  const [bg, fg] = toneColors(tone);
  return (
    <View style={{ backgroundColor: t.colors[bg], borderRadius: t.radius.pill, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.xs, alignSelf: 'flex-start' }}>
      <AppText variant="caption" color={fg} weight="600">
        {label}
      </AppText>
    </View>
  );
}
