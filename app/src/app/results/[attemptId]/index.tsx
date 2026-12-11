import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { AppText, Button, Card, EmptyState, ErrorState, Grid, Icon, ProgressBar, ProgressRing, Screen, SectionHeader, Skeleton, StatTile } from '@/components/ui';
import { useConfig, useResult } from '@/features/data/hooks';
import { fmtDateTime, fmtDuration, fmtPercent, fmtScore } from '@/lib/format';
import { useTheme } from '@/theme';

export default function Result() {
  const t = useTheme();
  // testKind/testId are optional: passed by screens that know the test, enabling the leaderboard link.
  const { attemptId, testKind, testId } = useLocalSearchParams<{ attemptId: string; testKind?: string; testId?: string }>();
  const q = useResult(attemptId);
  const showLeaderboard = useConfig().data?.features?.leaderboard !== false;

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

      <Card style={{ gap: t.spacing.lg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xl }}>
          <ProgressRing percent={pct} size={120} stroke={12} label={`Score ${fmtScore(r.score, r.maxScore)}`}>
            <AppText variant="title1" maxFontSizeMultiplier={1.2} style={{ fontVariant: ['tabular-nums'] }}>
              {r.score ?? '—'}
            </AppText>
            <AppText variant="caption" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
              of {r.maxScore ?? '—'}
            </AppText>
          </ProgressRing>
          <View style={{ flex: 1, gap: t.spacing.xs }}>
            <AppText variant="headline">{fmtPercent(r.accuracyPercent)} accuracy</AppText>
            <AppText variant="subhead" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
              Time taken: {fmtDuration(r.timeTakenSeconds)}
            </AppText>
            {r.rank ? null : (
              <AppText variant="footnote" color="textMuted">
                Rank appears once enough students attempt this test.
              </AppText>
            )}
          </View>
        </View>
        {r.rank ? (
          <View
            accessible
            accessibilityLabel={`All-India rank ${r.rank.rank} of ${r.rank.total}, ${Math.round(r.rank.percentile)} percentile`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, padding: t.spacing.md, borderRadius: t.radius.md, backgroundColor: t.colors.primarySoft }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.card }}>
              <Icon name="trophy-outline" size={20} color="primary" />
            </View>
            <View style={{ flex: 1 }}>
              <AppText variant="caption" color="onPrimarySoft">
                All-India rank
              </AppText>
              <AppText variant="headline" color="onPrimarySoft" style={{ fontVariant: ['tabular-nums'] }}>
                #{r.rank.rank} / {r.rank.total} · {Math.round(r.rank.percentile)} percentile
              </AppText>
            </View>
          </View>
        ) : null}
      </Card>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.md }}>
        {(
          [
            ['checkmark-circle-outline', 'success', 'Correct', String(r.correct ?? '—'), 'success'],
            ['close-circle-outline', 'danger', 'Incorrect', String(r.incorrect ?? '—'), 'danger'],
            ['remove-circle-outline', 'textMuted', 'Skipped', String(r.unattempted ?? '—'), 'text'],
            ['locate-outline', 'info', 'Accuracy', fmtPercent(r.accuracyPercent), 'text'],
          ] as const
        ).map(([icon, tone, label, value, valueColor]) => (
          <View key={label} style={{ flexBasis: '45%', flexGrow: 1, flexDirection: 'row' }}>
            <StatTile icon={icon} tone={tone} label={label} value={value} valueColor={valueColor} />
          </View>
        ))}
      </View>

      <View style={{ gap: t.spacing.sm }}>
        {/* Same as the web result page (getAttemptReviewAccess + held key): paywall, held, or open. */}
        {r.review.reason === 'PREMIUM_REQUIRED' ? (
          <>
            <Button label="Unlock Answer Review" size="lg" fullWidth icon="lock-open-outline" onPress={() => router.push('/premium')} />
            <AppText variant="footnote" color="textMuted" style={{ textAlign: 'center' }}>
              Answer review for this test needs Premium access. Your score and result summary stay available.
            </AppText>
          </>
        ) : (
          <>
            <Button label="Review answers" size="lg" fullWidth icon="document-text-outline" disabled={!r.review.available} onPress={() => router.push(`/results/${attemptId}/review`)} />
            {r.review.available ? null : (
              <AppText variant="footnote" color="textMuted" style={{ textAlign: 'center' }}>
                Answer review will be available once results are published.
              </AppText>
            )}
          </>
        )}
        {testKind && testId ? (
          <>
            <Button label="Practice again" icon="refresh-outline" variant="secondary" fullWidth onPress={() => router.push({ pathname: '/test/[kind]/[id]', params: { kind: testKind, id: testId } })} />
            {showLeaderboard && <Button label="Leaderboard" icon="trophy-outline" variant="secondary" fullWidth onPress={() => router.push({ pathname: '/leaderboard', params: { testKind, testId } })} />}
          </>
        ) : null}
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
                  <AppText variant="subhead" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
                    {s.correct} / {s.correct + s.incorrect + s.unattempted} · {fmtPercent(s.accuracyPercent)}
                  </AppText>
                </View>
                <ProgressBar percent={s.accuracyPercent ?? 0} color={(s.accuracyPercent ?? 0) >= 60 ? 'primary' : 'warning'} label={`${s.name} accuracy ${fmtPercent(s.accuracyPercent)}`} />
                <AppText variant="caption" color="textMuted">
                  {s.correct} correct · {s.incorrect} wrong · {s.unattempted} skipped
                </AppText>
              </View>
            ))}
          </Card>
        </>
      )}

      {r.strongTopics && r.strongTopics.length > 0 && (
        <>
          <SectionHeader title="Strong topics" />
          <Card style={{ gap: t.spacing.sm }}>
            {r.strongTopics.map((s) => (
              <View key={s.name} style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm }}>
                <Icon name="checkmark-circle-outline" size={18} color="success" />
                <AppText variant="subhead" style={{ flex: 1 }}>
                  {s.name}
                </AppText>
                <AppText variant="subhead" color="success" style={{ fontVariant: ['tabular-nums'] }}>
                  {fmtPercent(s.accuracyPercent)}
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
