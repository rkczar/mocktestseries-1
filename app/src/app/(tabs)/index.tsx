import type { Countdown, DashboardResponseV2, TestKind } from '@mts/api-contracts';
import { router } from 'expo-router';
import * as Linking from 'expo-linking';
import { Pressable, View } from 'react-native';

import { AppText, Badge, Button, Card, ErrorState, Icon, ListGroup, Screen, SectionHeader, Skeleton, StatTile, type IconName } from '@/components/ui';
import { useAuth } from '@/features/auth/auth-context';
import { useActiveExamId, useConfig, useDashboard, useExams } from '@/features/data/hooks';
import { AttemptRow } from '@/features/home/attempt-row';
import { HeaderControls } from '@/features/home/header-controls';
import { resolveBlocks, type RenderableBlock } from '@/features/home/blocks';
import { PremiumCard } from '@/features/home/premium-card';
import { WeakTopics } from '@/features/home/weak-topics';
import { KIND_LABEL } from '@/lib/format';
import { useTheme } from '@/theme';

const SERIES: { block: string; kind: TestKind; label: string; icon: IconName; hint: string }[] = [
  { block: 'mock-tests', kind: 'MOCK', label: 'Full Mocks', icon: 'document-text-outline', hint: 'Exam-pattern papers' },
  { block: 'subject-test', kind: 'SUBJECT', label: 'Subject Tests', icon: 'flask-outline', hint: 'Topic-wise practice' },
  { block: 'previous-year-papers', kind: 'PYQ', label: 'Previous Years', icon: 'time-outline', hint: 'Real past papers' },
  { block: 'live-cbt-promotion', kind: 'LIVE', label: 'Live CBT', icon: 'radio-outline', hint: 'Scheduled all-India tests' },
];

/** Web dashboard style: one decimal, dash when there is no data yet. */
const fmtFixed = (n: number | null | undefined, unit = '') => (n == null ? '—' : `${n.toFixed(1)}${unit}`);

const COUNTDOWN_CAPTION: Record<Countdown['status'], string> = { UPCOMING: 'Days left', TODAY: 'Today', PAST: 'Exam over', TBA: 'Date TBA', POSTPONED: 'Postponed' };

type AttemptItem = DashboardResponseV2['recent'][number];

/** One admin-ordered dashboard block. Full-width blocks take a whole row; test-series tiles sit two per row. */
function Block({ id, d, inProgress, telegramUrl }: { id: RenderableBlock; d: DashboardResponseV2; inProgress: AttemptItem | undefined; telegramUrl: string | null }) {
  const t = useTheme();
  const full = { width: '100%' as const, gap: t.spacing.md };
  const tile = SERIES.find((x) => x.block === id);
  const f = useConfig().data?.features; // website settings via /config; missing = on
  if (tile) {
    return (
      <Card onPress={() => router.push({ pathname: '/tests', params: { kind: tile.kind } })} accessibilityLabel={`${tile.label}, ${tile.hint}`} style={{ flexGrow: 1, flexBasis: '45%', gap: t.spacing.sm }}>
        <Icon name={tile.icon} size={24} color="primary" />
        <AppText variant="headline">{tile.label}</AppText>
        <AppText variant="footnote" color="textMuted">
          {tile.hint}
        </AppText>
      </Card>
    );
  }
  switch (id) {
    case 'access-status':
    case 'premium-upgrade':
    case 'subscription-status':
      return <View style={full}><PremiumCard premium={d.premium} /></View>;
    case 'performance-summary':
      // Same figures and labels as the web Student Dashboard; streak and accuracy span all exams there too.
      return (
        <View style={full}>
          <View style={{ flexDirection: 'row', gap: t.spacing.md }}>
            <StatTile icon="flame-outline" tone="warning" label="Study streak (all exams)" value={`${d.stats.streakDays}d`} />
            <StatTile icon="checkmark-done-outline" label="Tests completed" value={String(d.stats.testsCompleted)} />
            <StatTile icon="locate-outline" tone="info" label="Accuracy (all exams)" value={fmtFixed(d.stats.accuracyPercent, '%')} />
          </View>
          {d.stats.mcqSolvedToday !== undefined && (
            <View style={{ flexDirection: 'row', gap: t.spacing.md }}>
              <StatTile icon="checkmark-circle-outline" tone="success" label="MCQs solved today" value={String(d.stats.mcqSolvedToday)} />
              <StatTile icon="list-outline" label="Questions attempted" value={String(d.stats.questionsAttempted ?? 0)} />
              <StatTile icon="bar-chart-outline" tone="info" label="Average score" value={fmtFixed(d.stats.averageScore)} />
            </View>
          )}
        </View>
      );
    case 'continue-attempt':
      return inProgress ? (
        <Card accessibilityLabel={`In progress: ${inProgress.title}`} style={{ width: '100%' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
            <View style={{ flex: 1, gap: t.spacing.xs }}>
              <Badge tone="warning" label="In progress" />
              <AppText variant="headline" numberOfLines={2}>
                {inProgress.title}
              </AppText>
              <AppText variant="footnote" color="textMuted">
                {KIND_LABEL[inProgress.kind]}
              </AppText>
            </View>
            <Button label="Resume" onPress={() => router.push(`/attempt/${inProgress.attemptId}` as never)} accessibilityHint="Resumes the test" />
          </View>
        </Card>
      ) : null;
    case 'overall-rank':
      // Web OverallRankCard: shown once a Mock Test counts toward Overall Ranking; opens Analytics.
      return d.overallRank ? (
        <Card onPress={f?.analytics === false ? undefined : () => router.push('/analytics' as never)} accessibilityLabel={f?.analytics === false ? 'Overall rank' : 'Overall rank, opens Analytics'} style={{ width: '100%', gap: t.spacing.xs }}>
          <AppText variant="caption" color="textMuted">
            Overall Rank · {d.overallRank.examName}
          </AppText>
          <AppText variant="title2" style={{ fontVariant: ['tabular-nums'] }}>
            {d.overallRank.rank != null ? `#${d.overallRank.rank} of ${d.overallRank.total}` : 'Not ranked yet'}
          </AppText>
          <AppText variant="footnote" color="textMuted">
            {d.overallRank.rank != null && d.overallRank.topPercent != null
              ? `Top ${d.overallRank.topPercent}%`
              : `${d.overallRank.rankedTests} of ${d.overallRank.required} ranked Mock Tests done`}
          </AppText>
        </Card>
      ) : null;
    case 'analytics-progress':
      return (
        <View style={{ width: '100%', flexDirection: 'row', gap: t.spacing.md }}>
          {(
            [
              ['/analytics', 'analytics-outline', 'Analytics'],
              ['/saved', 'bookmark-outline', 'Saved questions'],
            ] as const
          ).filter(([href]) => (href === '/analytics' ? f?.analytics : f?.savedQuestions) !== false).map(([href, icon, label]) => (
            <Card key={href} onPress={() => router.push(href as never)} accessibilityLabel={label} style={{ flex: 1, gap: t.spacing.sm }}>
              <Icon name={icon} size={24} color="primary" />
              <AppText variant="headline">{label}</AppText>
            </Card>
          ))}
        </View>
      );
    case 'weak-topics':
      return d.weakTopics ? <View style={full}><WeakTopics topics={d.weakTopics} /></View> : null;
    case 'recent-activity':
      return (
        <View style={full}>
          <SectionHeader title="Recent activity" action={d.recent.length ? <Badge label={`${d.recent.length}`} /> : undefined} />
          {d.recent.length === 0 ? (
            <Card>
              <AppText variant="subhead" color="textMuted">
                No attempts yet. Start with a free full mock to get your baseline score.
              </AppText>
            </Card>
          ) : (
            <ListGroup>
              {d.recent.slice(0, 5).map((a) => (
                <AttemptRow key={a.attemptId} a={a} />
              ))}
            </ListGroup>
          )}
        </View>
      );
    case 'telegram-channel':
      return telegramUrl ? (
        <Card onPress={() => void Linking.openURL(telegramUrl)} accessibilityLabel="Join our Telegram channel" style={{ width: '100%' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
            <Icon name="paper-plane-outline" size={24} color="primary" />
            <AppText variant="headline" style={{ flex: 1 }}>
              Join Our Telegram Channel
            </AppText>
            <Icon name="chevron-forward" size={18} color="textSubtle" />
          </View>
        </Card>
      ) : null;
    default:
      return null;
  }
}

export default function Home() {
  const t = useTheme();
  const { student } = useAuth();
  const exams = useExams();
  const config = useConfig().data;
  const examId = useActiveExamId();
  const dash = useDashboard(examId, !exams.isPending);
  const d = dash.data;
  const exam = d?.exam ?? exams.data?.exams.find((e) => e.id === examId) ?? null;
  const inProgress = d?.recent.find((a) => a.status === 'IN_PROGRESS');

  return (
    <Screen edges={['top']} onRefresh={() => Promise.all([dash.refetch(), exams.refetch()])} refreshing={dash.isRefetching}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
        <View style={{ flex: 1, gap: 2 }}>
          {/* Website wordmark (web/components/brand/BrandLogo.tsx): text only, follows the theme. */}
          <AppText variant="headline" weight="700" accessibilityLabel="MockTestSeries.in" testID="brand-wordmark">
            MockTestSeries.in<AppText variant="caption" weight="600">™</AppText>
          </AppText>
          <AppText variant="subhead" color="textMuted">
            Welcome, Doctor
          </AppText>
          <AppText variant="title1" numberOfLines={1} accessibilityRole="header">
            {student?.name || 'Doctor'}
          </AppText>
        </View>
        <HeaderControls />
      </View>

      <Pressable
        onPress={() => router.push('/exams')}
        accessibilityRole="button"
        accessibilityLabel={`Active exam: ${exam?.name ?? 'none selected'}`}
        accessibilityHint="Switch or add an exam"
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, minHeight: 44, paddingHorizontal: t.spacing.lg, borderRadius: t.radius.pill, borderWidth: 1, borderColor: t.colors.primary, backgroundColor: pressed ? t.colors.elevated : t.colors.primarySoft })}>
        {exam ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.colors.primary }} /> : <Icon name="school-outline" size={20} color="onPrimarySoft" />}
        <AppText variant="callout" color="onPrimarySoft" weight="600" style={{ flex: 1 }} numberOfLines={1}>
          {exam?.shortName || exam?.name || 'Choose your exam'}
        </AppText>
        <Icon name="chevron-down" size={18} color="onPrimarySoft" />
      </Pressable>

      {dash.isPending && !d ? (
        <View style={{ gap: t.spacing.md }}>
          <Skeleton height={96} radius={t.radius.lg} />
          <View style={{ flexDirection: 'row', gap: t.spacing.md }}>
            <Skeleton width="31%" height={92} radius={t.radius.lg} />
            <Skeleton width="31%" height={92} radius={t.radius.lg} />
            <Skeleton width="31%" height={92} radius={t.radius.lg} />
          </View>
        </View>
      ) : dash.isError && !d ? (
        <ErrorState error={dash.error} onRetry={() => dash.refetch()} />
      ) : d ? (
        <>
          {d.countdown && (
            <Card accessibilityLabel={`${exam?.name ?? 'Exam'}: ${d.countdown.label}`}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.lg }}>
                <View style={{ flex: 1, gap: t.spacing.xs }}>
                  <Badge tone="primary" label="Target exam" />
                  <AppText variant="headline">{exam?.name ?? 'Your exam'}</AppText>
                  <AppText variant="footnote" color="textMuted">
                    {d.countdown.label}
                    {exam?.examDateNote ? ` · ${exam.examDateNote}` : ''}
                  </AppText>
                </View>
                <View style={{ minWidth: 72, alignItems: 'center' }}>
                  <AppText variant="display" color="primary" style={{ fontVariant: ['tabular-nums'] }} maxFontSizeMultiplier={1.2}>
                    {d.countdown.status === 'UPCOMING' && d.countdown.days != null ? d.countdown.days : d.countdown.status === 'TODAY' ? '0' : '—'}
                  </AppText>
                  <AppText variant="caption" color="textMuted">
                    {COUNTDOWN_CAPTION[d.countdown.status]}
                  </AppText>
                </View>
              </View>
            </Card>
          )}

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.md }}>
            {resolveBlocks(d.layout).map((id) => (
              <Block key={id} id={id} d={d} inProgress={inProgress} telegramUrl={config?.telegramUrl ?? null} />
            ))}
          </View>
        </>
      ) : null}
    </Screen>
  );
}
