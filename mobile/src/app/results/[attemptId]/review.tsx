import type { ReviewQuestion } from '@mts/api-contracts';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';

import { EmptyState, ErrorState, Segmented, SkeletonList } from '@/components/ui';
import { useConfig, useResult, useReview } from '@/features/data/hooks';
import { ReviewQuestionCard } from '@/features/results/review-question';
import { useTheme } from '@/theme';

type Filter = 'ALL' | ReviewQuestion['status'];

export default function Review() {
  const t = useTheme();
  const { attemptId } = useLocalSearchParams<{ attemptId: string }>();
  const result = useResult(attemptId);
  const unlocked = result.data ? !result.data.locked : false;
  const q = useReview(attemptId, unlocked);
  const askAi = useConfig().data?.features.askAi ?? false;
  const [filter, setFilter] = useState<Filter>('ALL');
  const items = useMemo(() => (q.data?.questions ?? []).filter((x) => filter === 'ALL' || x.status === filter), [q.data, filter]);
  const pad = { paddingHorizontal: t.spacing.lg, width: '100%' as const, maxWidth: t.layout.maxContentWidth, alignSelf: 'center' as const };

  if (result.data?.locked) return <EmptyState icon="lock-closed-outline" title="Review not available yet" message="Answers and explanations unlock with the result." />;
  if (result.isError) return <ErrorState error={result.error} onRetry={() => result.refetch()} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: t.colors.background }}
      contentContainerStyle={{ paddingVertical: t.spacing.lg, gap: t.spacing.md }}
      data={items}
      keyExtractor={(x) => x.questionId}
      initialNumToRender={4}
      windowSize={7}
      ListHeaderComponent={
        <View style={pad}>
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'ALL', label: 'All' },
              { value: 'INCORRECT', label: 'Incorrect' },
              { value: 'UNATTEMPTED', label: 'Skipped' },
              { value: 'CORRECT', label: 'Correct' },
            ]}
          />
        </View>
      }
      renderItem={({ item }) => (
        <View style={pad}>
          <ReviewQuestionCard q={item} attemptId={attemptId} askAi={askAi} />
        </View>
      )}
      ListEmptyComponent={<View style={pad}>{q.isPending || result.isPending ? <SkeletonList rows={3} height={260} /> : <EmptyState icon="funnel-outline" title="Nothing in this filter" />}</View>}
    />
  );
}
