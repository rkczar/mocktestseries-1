import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, View } from 'react-native';

import { EmptyState, ErrorState, Segmented, SkeletonList } from '@/components/ui';
import { useConfig, useResult, useReview } from '@/features/data/hooks';
import { ReviewQuestionCard, type Lang } from '@/features/results/review-question';
import { ReviewLegend, ReviewNavBar, ReviewNavigator } from '@/features/results/review-nav';
import { useTheme } from '@/theme';

/** One question per screen like the website review; `?q=n` (1-based) opens question n. */
export default function Review() {
  const t = useTheme();
  const { attemptId, q: startParam } = useLocalSearchParams<{ attemptId: string; q?: string }>();
  const result = useResult(attemptId);
  // A held result never exposes the key, whatever review says.
  const review = result.data && (result.data.locked ? { available: false, reason: 'LOCKED_RESULT' as const } : result.data.review);
  const q = useReview(attemptId, review?.available ?? false);
  const askAi = useConfig().data?.features.askAi ?? false;
  const questions = useMemo(() => q.data?.questions ?? [], [q.data]);
  const total = questions.length;
  const [lang, setLang] = useState<Lang>('en');
  const [index, setIndex] = useState(() => Math.max(0, (Number(startParam) || 1) - 1));
  const [gridOpen, setGridOpen] = useState(false);
  // Cards stay mounted (hidden) once seen, so Ask AI answers survive Prev/Next and grid jumps.
  // shortcut: worst case every visited card stays mounted (inactive, no WebViews); fine for ~200 questions, cap if attempts grow far beyond that.
  const [seen, setSeen] = useState<ReadonlySet<number>>(new Set());
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const current = Math.min(index, Math.max(0, total - 1));
  const bilingual = useMemo(() => questions.some((x) => x.hi), [questions]);
  const pad = { paddingHorizontal: t.spacing.lg, width: '100%' as const, maxWidth: t.layout.maxContentWidth, alignSelf: 'center' as const };

  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [current]);
  const go = (i: number) => {
    setSeen((s) => new Set(s).add(current).add(i));
    setIndex(i);
  };

  if (review?.reason === 'PREMIUM_REQUIRED')
    return <EmptyState icon="lock-closed-outline" title="Unlock Answer Review" message="Answer review for this test needs Premium access. Your score and result summary stay available." actionLabel="See Premium" onAction={() => router.push('/premium')} />;
  if (review && !review.available) return <EmptyState icon="lock-closed-outline" title="Review not available yet" message="Answer review will be available once results are published." />;
  if (result.isError) return <ErrorState error={result.error} onRetry={() => result.refetch()} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!total)
    return (
      <View style={[pad, { flex: 1, paddingTop: t.spacing.lg, backgroundColor: t.colors.background }]}>
        {q.isPending || result.isPending ? <SkeletonList rows={3} height={260} /> : <EmptyState icon="document-outline" title="No questions to review" message="The questions in this test are no longer available for review. Your score remains on the result page." />}
      </View>
    );

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }}>
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={[pad, { paddingVertical: t.spacing.lg, gap: t.spacing.md }]}>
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
        <ReviewLegend questions={questions} />
        {[...new Set(seen).add(current)].map((i) => (
          <View key={questions[i].questionId} style={i === current ? undefined : { display: 'none' }}>
            <ReviewQuestionCard q={questions[i]} attemptId={attemptId} askAi={askAi} lang={lang} active={i === current} total={total} />
          </View>
        ))}
      </ScrollView>
      <ReviewNavBar index={current} total={total} onPrev={() => go(Math.max(0, current - 1))} onNext={() => go(Math.min(total - 1, current + 1))} onOpenGrid={() => setGridOpen(true)} />
      <ReviewNavigator visible={gridOpen} onClose={() => setGridOpen(false)} questions={questions} current={current} onSelect={go} />
    </View>
  );
}
