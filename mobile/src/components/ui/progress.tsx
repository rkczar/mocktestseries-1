import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import type { ReactNode } from 'react';

import { useTheme, type ColorTokens } from '@/theme';

const clamp = (n: number) => Math.max(0, Math.min(100, n));

export function ProgressRing({ percent, size = 96, stroke = 10, color = 'primary', children, label }: {
  percent: number;
  size?: number;
  stroke?: number;
  color?: keyof ColorTokens;
  children?: ReactNode;
  label: string;
}) {
  const t = useTheme();
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const p = clamp(percent);
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(p) }} style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={t.colors.elevated} strokeWidth={stroke} fill="none" />
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={t.colors[color]} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={`${circ} ${circ}`} strokeDashoffset={circ * (1 - p / 100)} />
      </Svg>
      {children}
    </View>
  );
}

export function ProgressBar({ percent, color = 'primary', label, height = 8 }: { percent: number; color?: keyof ColorTokens; label: string; height?: number }) {
  const t = useTheme();
  const p = clamp(percent);
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(p) }} style={{ height, borderRadius: height, backgroundColor: t.colors.elevated, overflow: 'hidden' }}>
      <View style={{ width: `${p}%`, height, borderRadius: height, backgroundColor: t.colors[color] }} />
    </View>
  );
}
