import type { TestKind } from '@mts/api-contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { AppText, Button, Card, EmptyState, ErrorState, Grid, Screen, SectionHeader, Segmented, SkeletonList } from '@/components/ui';
import { useActiveExamId, useConfig, useExams, useTests } from '@/features/data/hooks';
import { groupByYear } from '@/features/tests/pyq-years';
import { TestCard } from '@/features/tests/test-card';
import { useTheme } from '@/theme';

const KINDS: { value: TestKind; label: string }[] = [
  { value: 'MOCK', label: 'Full Mocks' },
  { value: 'SUBJECT', label: 'Subject Tests' },
  { value: 'PYQ', label: 'PYQ' },
  { value: 'LIVE', label: 'Live CBT' },
];

export default function Tests() {
  const t = useTheme();
  const params = useLocalSearchParams<{ kind?: TestKind }>();
  // Selected kind lives in the route params so Home's "My Test Series" links can preselect it.
  const kind: TestKind = params.kind ?? 'MOCK';
  const setKind = (k: TestKind) => router.setParams({ kind: k });
  const liveEnabled = useConfig().data?.features.liveCbt ?? true;
  const exams = useExams();
  const examId = useActiveExamId();
  const exam = exams.data?.exams.find((e) => e.id === examId);
  const tests = useTests(examId, kind);
  const list = tests.data?.tests ?? [];

  return (
    <Screen edges={['top']} onRefresh={() => tests.refetch()} refreshing={tests.isRefetching}>
      <AppText variant="title1" accessibilityRole="header">
        Tests
      </AppText>
      {exam ? (
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="caption" color="textMuted">
              Active exam track
            </AppText>
            <AppText variant="headline" numberOfLines={2}>
              {exam.name}
            </AppText>
          </View>
          <Button label="Switch" variant="ghost" onPress={() => router.push('/exams')} accessibilityHint="Switch or add an exam" />
        </Card>
      ) : null}
      <Segmented value={kind} options={KINDS.filter((k) => liveEnabled || k.value !== 'LIVE')} onChange={setKind} />
      {!examId && !exams.isPending ? (
        <EmptyState icon="school-outline" title="Choose your exam" message="Pick the exam you're preparing for to see its test series." actionLabel="Choose exam" onAction={() => router.push('/exams')} />
      ) : tests.isPending && !tests.data ? (
        <SkeletonList rows={5} height={96} />
      ) : tests.isError && !tests.data ? (
        <ErrorState error={tests.error} onRetry={() => tests.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon="document-text-outline" title="No tests here yet" message={kind === 'LIVE' ? 'Live CBTs will appear here when scheduled.' : 'New tests are added regularly. Pull to refresh.'} />
      ) : kind === 'PYQ' ? (
        // Year-wise, newest first (server order = web: year desc, then paper order).
        groupByYear(list).map(([year, papers]) => (
          <View key={year} style={{ gap: t.spacing.sm }}>
            <SectionHeader title={year} />
            <Grid>
              {papers.map((x) => (
                <TestCard key={`${x.kind}-${x.id}`} test={x} />
              ))}
            </Grid>
          </View>
        ))
      ) : (
        <Grid>
          {list.map((x) => (
            <TestCard key={`${x.kind}-${x.id}`} test={x} />
          ))}
        </Grid>
      )}
    </Screen>
  );
}
