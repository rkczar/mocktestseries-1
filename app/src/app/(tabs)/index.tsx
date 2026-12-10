import type { Countdown, TestKind } from '@mts/api-contracts';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { AppText, Badge, Button, Card, ErrorState, Icon, ListGroup, Screen, SectionHeader, Skeleton, StatTile, type IconName } from '@/components/ui';
import { useAuth } from '@/features/auth/auth-context';
import { useActiveExamId, useDashboard, useExams } from '@/features/data/hooks';
import { AttemptRow } from '@/features/home/attempt-row';
import { PremiumCard } from '@/features/home/premium-card';
import { WeakTopics } from '@/features/home/weak-topics';
import { KIND_LABEL } from '@/lib/format';
import { useTheme } from '@/theme';

const SERIES: { kind: TestKind; label: string; icon: IconName; hint: string }[] = [
  { kind: 'MOCK', label: 'Full Mocks', icon: 'document-text-outline', hint: 'Exam-pattern papers' },
  { kind: 'SUBJECT', label: 'Subject Tests', icon: 'flask-outline', hint: 'Topic-wise practice' },
  { kind: 'PYQ', label: 'Previous Years', icon: 'time-outline', hint: 'Real past papers' },
  { kind: 'LIVE', label: 'Live CBT', icon: 'radio-outline', hint: 'Scheduled all-India tests' },
];

/** Web dashboard style: one decimal, dash when there is no data yet. */
const fmtFixed = (n: number | null | undefined, unit = '') => (n == null ? '—' : `${n.toFixed(1)}${unit}`);

const COUNTDOWN_CAPTION: Record<Countdown['status'], string> = { UPCOMING: 'Days left', TODAY: 'Today', PAST: 'Exam over', TBA: 'Date TBA', POSTPONED: 'Postponed' };

export default function Home() {
  const t = useTheme();
  const { student } = useAuth();
  const exams = useExams();
  const examId = useActiveExamId();
  const dash = useDashboard(examId, !exams.isPending);
  const d = dash.data;
  const exam = d?.exam ?? exams.data?.exams.find((e) => e.id === examId) ?? null;
  const inProgress = d?.recent.find((a) => a.status === 'IN_PROGRESS');

  return (
    <Screen edges={['top']} onRefresh={() => Promise.all([dash.refetch(), exams.refetch()])} refreshing={dash.isRefetching}>
      <View style={{ gap: 2 }}>
        <AppText variant="subhead" color="textMuted">
          Welcome, Doctor
        </AppText>
        <AppText variant="title1" numberOfLines={1} accessibilityRole="header">
          {student?.name || 'Doctor'}
        </AppText>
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

          {/* Same figures and labels as the web Student Dashboard; streak and accuracy span all exams there too. */}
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

          {inProgress ? (
            <Card accessibilityLabel={`In progress: ${inProgress.title}`}>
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
          ) : null}

          <PremiumCard premium={d.premium} />

          {d.weakTopics && <WeakTopics topics={d.weakTopics} />}
        </>
      ) : null}

      <SectionHeader title="My Test Series" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.spacing.md }}>
        {SERIES.map((s) => (
          <Card key={s.kind} onPress={() => router.push({ pathname: '/tests', params: { kind: s.kind } })} accessibilityLabel={`${s.label}, ${s.hint}`} style={{ flexGrow: 1, flexBasis: '45%', gap: t.spacing.sm }}>
            <Icon name={s.icon} size={24} color="primary" />
            <AppText variant="headline">{s.label}</AppText>
            <AppText variant="footnote" color="textMuted">
              {s.hint}
            </AppText>
          </Card>
        ))}
      </View>

      <SectionHeader title="Recent activity" action={d?.recent.length ? <Badge label={`${d.recent.length}`} /> : undefined} />
      {d && d.recent.length === 0 ? (
        <Card>
          <AppText variant="subhead" color="textMuted">
            No attempts yet. Start with a free full mock to get your baseline score.
          </AppText>
        </Card>
      ) : d ? (
        <ListGroup>
          {d.recent.slice(0, 5).map((a) => (
            <AttemptRow key={a.attemptId} a={a} />
          ))}
        </ListGroup>
      ) : null}
    </Screen>
  );
}
