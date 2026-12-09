import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { AppText, Button, Card, EmptyState, ErrorState, Grid, Icon, ProgressBar, ProgressRing, Screen, SectionHeader, Skeleton, StatTile } from '@/components/ui';
import { useResult } from '@/features/data/hooks';
import { fmtDateTime, fmtDuration, fmtPercent, fmtScore } from '@/lib/format';
import { useTheme } from '@/theme';

export default function Result() {
  const t = useTheme();
  // testKind/testId are optional: passed by screens that know the test, enabling the leaderboard link.
  const { attemptId, testKind, testId } = useLocalSearchParams<{ attemptId: string; testKind?: string; testId?: string }>();
  const q = useResult(attemptId);

  if (q.isPending)
    return (
      <Screen>
        <Skeleton height={180} radius={t.radius.lg} />
        <Skeleton height={92} radius={t.radius.lg} />
        <Skeleton height={220} radius={t.radius.lg} />
      </Screen>
    );
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data;

  if (r.locked)
    return (
      <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
        <AppText variant="title2" accessibilityRole="header">
          {r.title}
        </AppText>
        <EmptyState
          icon="lock-closed-outline"
          title="Result not released yet"
          message={r.lockedUntil ? `Your answers are submitted safely. Results and answer key unlock on ${fmtDateTime(r.lockedUntil)}.` : 'Your answers are submitted safely. Results unlock once the answer key is published.'}
          actionLabel="Check again"
          onAction={() => q.refetch()}
        />
      </Screen>
    );

  const pct = r.score != null && r.maxScore ? (Math.max(0, r.score) / r.maxScore) * 100 : (r.accuracyPercent ?? 0);

  return (
    <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      <AppText variant="title2" accessibilityRole="header">
        {r.title}
      </AppText>

      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xl }}>
        <ProgressRing percent={pct} size={120} stroke={12} label={`Score ${fmtScore(r.score, r.maxScore)}`}>
          <AppText variant="title1" maxFontSizeMultiplier={1.2}>
            {r.score ?? '—'}
          </AppText>
          <AppText variant="caption" color="textMuted">
            of {r.maxScore ?? '—'}
          </AppText>
        </ProgressRing>
        <View style={{ flex: 1, gap: t.spacing.sm }}>
          {r.rank ? (
            <View accessible accessibilityLabel={`Rank ${r.rank.rank} of ${r.rank.total}, ${Math.round(r.rank.percentile)} percentile`}>
              <AppText variant="caption" color="textMuted">
                ALL-INDIA RANK
              </AppText>
              <AppText variant="title1" color="primary">
                #{r.rank.rank}
                <AppText variant="subhead" color="textMuted">
                  {' '}
                  / {r.rank.total}
                </AppText>
              </AppText>
              <AppText variant="footnote" color="textMuted">
                {Math.round(r.rank.percentile)} percentile
              </AppText>
            </View>
          ) : (
            <AppText variant="footnote" color="textMuted">
              Rank appears once enough students attempt this test.
            </AppText>
          )}
          <AppText variant="footnote" color="textMuted">
            Time taken: {fmtDuration(r.timeTakenSeconds)}
          </AppText>
        </View>
      </Card>

      <View style={{ flexDirection: 'row', gap: t.spacing.md }}>
        <StatTile icon="checkmark-circle-outline" tone="success" label="Correct" value={String(r.correct ?? '—')} />
        <StatTile icon="close-circle-outline" tone="danger" label="Incorrect" value={String(r.incorrect ?? '—')} />
        <StatTile icon="remove-circle-outline" tone="textMuted" label="Skipped" value={String(r.unattempted ?? '—')} />
        <StatTile icon="locate-outline" tone="info" label="Accuracy" value={fmtPercent(r.accuracyPercent)} />
      </View>

      <View style={{ flexDirection: 'row', gap: t.spacing.md }}>
        <Button label="Review answers" icon="reader-outline" style={{ flex: 1 }} onPress={() => router.push(`/results/${attemptId}/review`)} />
        {testKind && testId ? <Button label="Leaderboard" icon="trophy-outline" variant="secondary" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/leaderboard', params: { testKind, testId } })} /> : null}
      </View>

      {r.subjects.length > 0 && (
        <>
          <SectionHeader title="Subject-wise" />
          <Card style={{ gap: t.spacing.lg }}>
            {r.subjects.map((s) => (
              <View key={s.name} style={{ gap: t.spacing.xs }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing.sm }}>
                  <AppText variant="subhead" weight="600" style={{ flex: 1 }} numberOfLines={1}>
                    {s.name}
                  </AppText>
                  <AppText variant="subhead" color="textMuted">
                    {fmtPercent(s.accuracyPercent)}
                  </AppText>
                </View>
                <ProgressBar percent={s.accuracyPercent ?? 0} color={(s.accuracyPercent ?? 0) >= 70 ? 'success' : (s.accuracyPercent ?? 0) >= 40 ? 'warning' : 'danger'} label={`${s.name} accuracy ${fmtPercent(s.accuracyPercent)}`} />
                <AppText variant="caption" color="textMuted">
                  {s.correct} correct · {s.incorrect} wrong · {s.unattempted} skipped
                </AppText>
              </View>
            ))}
          </Card>
        </>
      )}

      {r.weakTopics.length > 0 && (
        <>
          <SectionHeader title="Focus next" />
          <Grid>
            {r.weakTopics.map((w) => (
              <Card key={w.name} onPress={() => router.push({ pathname: '/tests', params: { kind: 'SUBJECT' } })} accessibilityLabel={`${w.name}, ${fmtPercent(w.accuracyPercent)} accuracy. Practise subject tests`} style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
                <Icon name="trending-up-outline" size={22} color="warning" />
                <View style={{ flex: 1 }}>
                  <AppText variant="callout">{w.name}</AppText>
                  <AppText variant="footnote" color="textMuted">
                    {fmtPercent(w.accuracyPercent)} accuracy · Practise subject tests
                  </AppText>
                </View>
                <Icon name="chevron-forward" size={18} color="textSubtle" />
              </Card>
            ))}
          </Grid>
        </>
      )}
    </Screen>
  );
}
