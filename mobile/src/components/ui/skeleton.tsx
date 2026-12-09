import { useEffect } from 'react';
import { View, type DimensionValue } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { useTheme } from '@/theme';

/** Pulsing placeholder. Runs on the UI thread; respects the OS reduce-motion setting. */
export function Skeleton({ width = '100%', height = 16, radius }: { width?: DimensionValue; height?: number; radius?: number }) {
  const t = useTheme();
  const o = useSharedValue(1);
  useEffect(() => {
    o.value = withRepeat(withTiming(0.45, { duration: 800, reduceMotion: ReduceMotion.System }), -1, true);
  }, [o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width, height, borderRadius: radius ?? t.radius.sm, backgroundColor: t.colors.skeleton }, style]} />;
}

export function SkeletonList({ rows = 4, height = 72 }: { rows?: number; height?: number }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.spacing.md }} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={height} radius={t.radius.lg} />
      ))}
    </View>
  );
}
