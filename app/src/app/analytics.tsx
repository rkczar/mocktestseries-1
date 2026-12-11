import { Stack, router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { AppText, Card, EmptyState, ErrorState, Icon, ProgressBar, Screen, SectionHeader, SkeletonList, StatTile } from '@/components/ui';
import { useActiveExamId, useConfig } from '@/features/data/hooks';
import { useAnalytics } from '@/features/study/hooks';
import { fmtDate, fmtPercent } from '@/lib/format';
import { useTheme } from '@/theme';

const avg = (n: number | null) => (n == null ? '—' : n.toFixed(1));

/** Website /student/analytics: Ranking & Progress (active exam) + performance across every test. */
export default function Analytics() {
  return <AnalyticsView />;
}

/** Also the bottom-bar "Performance" tab (asTab: no stack header, so it draws its own title under the safe area). */
export function AnalyticsView({ asTab = false }: { asTab?: boolean }) {
  const t = useTheme();
  const q = useAnalytics(useActiveExamId());
  const savedOn = useConfig().data?.features?.savedQuestions !== false; // website setting via /config; missing = on

  if (q.isPending)
    return (
      <Screen edges={asTab ? ['top'] : []}>
        <SkeletonList rows={4} height={120} />
      </Screen>
    );
  if (q.isError) return asTab ? <Screen edges={['top']}><ErrorState error={q.error} onRetry={() => q.refetch()} /></Screen> : <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const a = q.data;
  const r = a.ranking;
  const recent = a.performanceOverTime.slice(-10).reverse();

  return (
    <>
      {asTab ? null : <Stack.Screen options={{ title: 'Analytics' }} />}
      <Screen edges={asTab ? ['top'] : []} onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
        {asTab ? (
          <AppText variant="title1" accessibilityRole="header">
            Performance
          </AppText>
        ) : null}
        <AppText variant="subhead" color="textMuted">
          Your performance across every test you&apos;ve taken.
        </AppText>

        {r?.overallRank ? (
          <>
            <SectionHeader title={`Ranking & Progress · ${r.examName}`} />
            <Card style={{ gap: t.spacing.xs }} accessibilityLabel="Overall rank">
              <AppText variant="caption" color="textMuted">
                Overall Rank
              </AppText>
              <AppText variant="title2" style={{ fontVariant: ['tabular-nums'] }}>
                {r.overallRank.rank != null ? `#${r.overallRank.rank} of ${r.overallRank.total}` : 'Not ranked yet'}
              </AppText>
              <AppText variant="footnote" color="textMuted">
                {r.overallRank.rank != null && r.overallRank.topPercent != null
                  ? `Top ${r.overallRank.topPercent}% · ${r.overallRank.rankedTests} ranked tests`
                  : `${r.overallRank.rankedTests} of ${r.overallRank.required} ranked Mock Tests needed for an Overall Rank`}
              </AppText>
            </Card>
          </>
        ) : null}
        {r && r.rankedTests.length > 0 ? (
          <Card style={{ gap: t.spacing.md }}>
            <AppText variant="headline">Ranked tests</AppText>
            {r.rankedTests.map((x) => (
              <Pressable key={x.attemptId} style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, minHeight: t.layout.minTouch }} accessibilityRole="button" accessibilityHint="Opens the result" onPress={() => router.push(`/results/${x.attemptId}`)}>
                <View style={{ flex: 1 }}>
                  <AppText variant="subhead" numberOfLines={2}>
                    {x.title}
                  </AppText>
                  <AppText variant="caption" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
                    {x.score}
                    {x.maxScore != null ? `/${x.maxScore}` : ''} · {fmtPercent(x.accuracyPercent)} · {fmtDate(x.submittedAt)}
                  </AppText>
                </View>
                <AppText variant="callout" weight="700" style={{ fontVariant: ['tabular-nums'] }}>
                  #{x.rank}/{x.total}
                </AppText>
              </Pressable>
            ))}
          </Card>
        ) : null}

        <SectionHeader title="Overview" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.md }}>
          {(
            [
              ['locate-outline', 'info', 'Accuracy', fmtPercent(a.accuracyPercent)],
              ['list-outline', 'primary', 'Attempted', String(a.attempted)],
              ['checkmark-circle-outline', 'success', 'Correct', String(a.correct)],
              ['close-circle-outline', 'danger', 'Incorrect', String(a.incorrect)],
            ] as const
          ).map(([icon, tone, label, value]) => (
            <View key={label} style={{ flexBasis: '45%', flexGrow: 1, flexDirection: 'row' }}>
              <StatTile icon={icon} tone={tone} label={label} value={value} />
            </View>
          ))}
        </View>
        {savedOn ? <Card onPress={() => router.push('/saved' as never)} accessibilityLabel={`Saved questions, ${a.savedQuestionsCount}`} style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
          <Icon name="bookmark-outline" size={22} color="primary" />
          <AppText variant="callout" style={{ flex: 1 }}>
            Saved questions · {a.savedQuestionsCount}
          </AppText>
          <Icon name="chevron-forward" size={18} color="textSubtle" />
        </Card> : null}

        {a.attempted + a.unattempted === 0 && a.performanceOverTime.length === 0 ? (
          <EmptyState icon="analytics-outline" title="No analytics yet" message="Take a test to see your accuracy, subjects and progress here." />
        ) : null}

        {a.examPerformance.length > 0 ? (
          <>
            <SectionHeader title="Exam performance" />
            <Card style={{ gap: t.spacing.sm }}>
              {a.examPerformance.map((e) => (
                <View key={e.examId} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing.sm }}>
                  <AppText variant="subhead" style={{ flex: 1 }}>
                    {e.name}
                  </AppText>
                  <AppText variant="subhead" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
                    {e.attempts} tests · avg {avg(e.averageScore)}
                  </AppText>
                </View>
              ))}
            </Card>
          </>
        ) : null}

        {a.subjectPerformance.length > 0 ? (
          <>
            <SectionHeader title="Subject performance" />
            <Card style={{ gap: t.spacing.sm }}>
              {a.subjectPerformance.map((s) => (
                <View key={s.subjectId} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing.sm }}>
                  <AppText variant="subhead" style={{ flex: 1 }}>
                    {s.name}
                  </AppText>
                  <AppText variant="subhead" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
                    {s.attempts} tests · avg {avg(s.averageScore)}
                  </AppText>
                </View>
              ))}
            </Card>
          </>
        ) : null}

        {a.weakTopics.length > 0 ? (
          <>
            <SectionHeader title="Weak topics" />
            <Card style={{ gap: t.spacing.sm }}>
              {a.weakTopics.map((w) => (
                <View key={w.topicId} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.spacing.sm }}>
                  <AppText variant="subhead" style={{ flex: 1 }}>
                    {w.name}
                  </AppText>
                  <AppText variant="subhead" color="danger" style={{ fontVariant: ['tabular-nums'] }}>
                    {w.incorrectCount} wrong
                  </AppText>
                </View>
              ))}
            </Card>
          </>
        ) : null}

        {recent.length > 0 ? (
          <>
            <SectionHeader title="Recent progress" />
            <Card style={{ gap: t.spacing.md }}>
              {recent.map((p, i) => (
                <View key={`${p.date}-${i}`} style={{ gap: t.spacing.xs }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <AppText variant="caption" color="textMuted">
                      {fmtDate(p.date)}
                    </AppText>
                    <AppText variant="caption" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
                      {p.score ?? '—'}
                      {p.maxScore != null ? `/${p.maxScore}` : ''} · {fmtPercent(p.percentage)}
                    </AppText>
                  </View>
                  <ProgressBar percent={Math.max(0, p.percentage ?? 0)} label={`Test on ${fmtDate(p.date)}: ${fmtPercent(p.percentage)}`} />
                </View>
              ))}
            </Card>
          </>
        ) : null}
      </Screen>
    </>
  );
}
