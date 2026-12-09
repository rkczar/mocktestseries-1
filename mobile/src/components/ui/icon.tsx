import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

import { useTheme, type ColorTokens } from '@/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

/** Single icon family (Ionicons) for in-app glyphs; tab bar uses SF Symbols / Material via NativeTabs. Decorative by default. */
export function Icon({ name, size = 20, color = 'text' }: { name: IconName; size?: number; color?: keyof ColorTokens }) {
  const t = useTheme();
  return <Ionicons name={name} size={size} color={t.colors[color]} accessibilityElementsHidden importantForAccessibility="no" />;
}
