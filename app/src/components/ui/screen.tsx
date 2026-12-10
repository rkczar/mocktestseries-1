import { RefreshControl, ScrollView, View, useWindowDimensions, type ScrollViewProps } from 'react-native';
import { useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';
import type { ReactNode } from 'react';

import { useTheme } from '@/theme';

import { AppText } from './text';

/** Scrollable page: themed background, max content width on tablets, optional pull-to-refresh. */
export function Screen({ children, onRefresh, refreshing = false, edges = [], scroll = true, ...rest }: ScrollViewProps & {
  children: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  edges?: Edge[];
  scroll?: boolean;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const tablet = useIsTablet();
  const pad = {
    paddingTop: (edges.includes('top') ? insets.top : 0) + t.spacing.lg,
    paddingBottom: (edges.includes('bottom') ? insets.bottom : 0) + t.spacing.xxl,
    paddingHorizontal: tablet ? t.spacing.xl : t.spacing.lg, // Stitch: 16 phone / 24 tablet gutter
  };
  const inner = <View style={{ width: '100%', maxWidth: t.layout.maxContentWidth, alignSelf: 'center', gap: t.spacing.lg }}>{children}</View>;
  if (!scroll) return <View style={[{ flex: 1, backgroundColor: t.colors.background }, pad]}>{inner}</View>;
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: t.colors.background }}
      contentContainerStyle={pad}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.colors.primary} colors={[t.colors.primary]} /> : undefined}
      {...rest}>
      {inner}
    </ScrollView>
  );
}

export function useIsTablet() {
  const { width } = useWindowDimensions();
  const t = useTheme();
  return width >= t.layout.tabletBreakpoint;
}

/** 1 column on phones, 2 on tablets (>=768dp). */
export function Grid({ children }: { children: ReactNode[] }) {
  const tablet = useIsTablet();
  const t = useTheme();
  if (!tablet) return <View style={{ gap: t.spacing.md }}>{children}</View>;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.md }}>
      {children.map((c, i) => (
        <View key={i} style={{ width: '48.9%' }}>
          {c}
        </View>
      ))}
    </View>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: t.spacing.sm }}>
      <AppText variant="headline" accessibilityRole="header">
        {title}
      </AppText>
      {action}
    </View>
  );
}
