import type { ReviewQuestion } from '@mts/api-contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';

import { EmptyState, ErrorState, Segmented, SkeletonList } from '@/components/ui';
import { useConfig, useResult, useReview } from '@/features/data/hooks';
import { ReviewQuestionCard, type Lang } from '@/features/results/review-question';
import { useTheme } from '@/theme';

type Filter = 'ALL' | ReviewQuestion['status'];
const VIEWABILITY = { itemVisiblePercentThreshold: 1 };

export default function Review() {
  const t = useTheme();
  const { attemptId } = useLocalSearchParams<{ attemptId: string }>();
  const result = useResult(attemptId);
  // A held result never exposes the key, whatever review says.
  const review = result.data && (result.data.locked ? { available: false, reason: 'LOCKED_RESULT' as const } : result.data.review);
  const q = useReview(attemptId, review?.available ?? false);
  const askAi = useConfig().data?.features.askAi ?? false;
  const [filter, setFilter] = useState<Filter>('ALL');
  const [lang, setLang] = useState<Lang>('en');
  // Formula WebViews mount only for cards on screen; the rest show the plain-text fallback.
  const [visible, setVisible] = useState<ReadonlySet<string>>(new Set());
  const onViewable = useCallback(({ viewableItems }: { viewableItems: { key: string }[] }) => setVisible(new Set(viewableItems.map((v) => v.key))), []);
  const bilingual = useMemo(() => (q.data?.questions ?? []).some((x) => x.hi), [q.data]);
  const items = useMemo(() => (q.data?.questions ?? []).filter((x) => filter === 'ALL' || x.status === filter), [q.data, filter]);
  const pad = { paddingHorizontal: t.spacing.lg, width: '100%' as const, maxWidth: t.layout.maxContentWidth, alignSelf: 'center' as const };

  if (review?.reason === 'PREMIUM_REQUIRED')
    return <EmptyState icon="lock-closed-outline" title="Unlock Answer Review" message="Answer review for this test needs Premium access. Your score and result summary stay available." actionLabel="See Premium" onAction={() => router.push('/premium')} />;
  if (review && !review.available) return <EmptyState icon="lock-closed-outline" title="Review not available yet" message="Answer review will be available once results are published." />;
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
      onViewableItemsChanged={onViewable}
      viewabilityConfig={VIEWABILITY}
      ListHeaderComponent={
        <View style={[pad, { gap: t.spacing.sm }]}>
          {bilingual ? (
            <Segmented
              value={lang}
              onChange={setLang}
              options={[
                { value: 'en', label: 'English' },
                { value: 'hi', label: 'हिंदी' },
              ]}
            />
          ) : null}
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
          <ReviewQuestionCard q={item} attemptId={attemptId} askAi={askAi} lang={lang} active={visible.has(item.questionId)} total={q.data?.questions.length} />
        </View>
      )}
      ListEmptyComponent={<View style={pad}>{q.isPending || result.isPending ? <SkeletonList rows={3} height={260} /> : <EmptyState icon="funnel-outline" title="Nothing in this filter" />}</View>}
    />
  );
}
