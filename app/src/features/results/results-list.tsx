import type { ReactNode } from 'react';
import { router } from 'expo-router';
import { FlatList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, EmptyState, ErrorState, SkeletonList } from '@/components/ui';
import { useActiveExamId, useAttempts } from '@/features/data/hooks';
import { AttemptRow } from '@/features/home/attempt-row';
import { useTheme } from '@/theme';

/** Student attempt history (same /attempts data as the website) — the Tests screen "Results" tab. header = the Tests title + tab row. */
export function ResultsList({ header }: { header: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const examId = useActiveExamId();
  const q = useAttempts(examId);
  const items = q.data?.pages.flatMap((p) => p.attempts) ?? [];
  const pad = { paddingHorizontal: t.spacing.lg, width: '100%' as const, maxWidth: t.layout.maxContentWidth, alignSelf: 'center' as const };

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: t.colors.background }}
      contentContainerStyle={{ paddingTop: insets.top + t.spacing.lg, paddingBottom: t.spacing.xxl, gap: 0 }}
      data={items}
      keyExtractor={(a) => a.attemptId}
      ListHeaderComponent={
        <View style={[pad, { marginBottom: t.spacing.lg, gap: t.spacing.md }]}>{header}</View>
      }
      renderItem={({ item, index }) => (
        <View style={pad}>
          <View
            style={{
              backgroundColor: t.colors.card,
              borderColor: t.colors.border,
              borderLeftWidth: 1,
              borderRightWidth: 1,
              borderTopWidth: index === 0 ? 1 : 0,
              borderBottomWidth: 1,
              borderTopLeftRadius: index === 0 ? t.radius.lg : 0,
              borderTopRightRadius: index === 0 ? t.radius.lg : 0,
              borderBottomLeftRadius: index === items.length - 1 ? t.radius.lg : 0,
              borderBottomRightRadius: index === items.length - 1 ? t.radius.lg : 0,
              overflow: 'hidden',
            }}>
            <AttemptRow a={item} />
          </View>
        </View>
      )}
      ListEmptyComponent={
        <View style={pad}>
          {q.isPending ? (
            <SkeletonList rows={6} height={60} />
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          ) : (
            <EmptyState icon="bar-chart-outline" title="No results yet" message="Your scores, ranks and analysis appear here after each test." actionLabel="Browse tests" onAction={() => router.push('/tests')} />
          )}
        </View>
      }
      ListFooterComponent={
        q.hasNextPage ? (
          <View style={[pad, { marginTop: t.spacing.md }]}>
            <Button label="Load more" variant="ghost" loading={q.isFetchingNextPage} onPress={() => q.fetchNextPage()} fullWidth />
          </View>
        ) : undefined
      }
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
      onEndReachedThreshold={0.4}
      refreshing={q.isRefetching}
      onRefresh={() => q.refetch()}
    />
  );
}
