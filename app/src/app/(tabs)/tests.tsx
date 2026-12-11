import type { TestKind, TestTabKey } from '@mts/api-contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { AppText, Button, Card, EmptyState, ErrorState, Grid, Screen, SectionHeader, Segmented, SkeletonList } from '@/components/ui';
import { useNavigationConfig } from '@/features/app/navigation';
import { useActiveExamId, useConfig, useExams, useTests } from '@/features/data/hooks';
import { ResultsList } from '@/features/results/results-list';
import { groupByYear } from '@/features/tests/pyq-years';
import { TestCard } from '@/features/tests/test-card';
import { useTheme } from '@/theme';

const TAB_LABEL: Record<TestTabKey, string> = { MOCK: 'Full Mocks', SUBJECT: 'Subject Tests', PYQ: 'PYQ', LIVE: 'Live CBT', RESULTS: 'Results' };

export default function Tests() {
  const t = useTheme();
  const params = useLocalSearchParams<{ kind?: TestTabKey }>();
  const liveEnabled = useConfig().data?.features.liveCbt ?? true;
  // Admin order + visibility (Navigation Management); Live CBT also follows the website's tests switch.
  const enabled = useNavigationConfig().testTabs.filter((k) => liveEnabled || k !== 'LIVE');
  // Only Live CBT enabled while the website pauses tests: still show something useful.
  const tabs: TestTabKey[] = enabled.length ? enabled : ['RESULTS'];
  // Selected tab lives in the route params so Home's "My Test Series" links can preselect it; a disabled tab falls back to the first one.
  const kind: TestTabKey = params.kind && tabs.includes(params.kind) ? params.kind : tabs[0];
  const setKind = (k: TestTabKey) => router.setParams({ kind: k });
  const isResults = kind === 'RESULTS';
  const exams = useExams();
  const examId = useActiveExamId();
  const exam = exams.data?.exams.find((e) => e.id === examId);
  const tests = useTests(isResults ? null : examId, (isResults ? 'MOCK' : kind) as TestKind);
  const list = tests.data?.tests ?? [];

  const tabRow = <Segmented value={kind} options={tabs.map((k) => ({ value: k, label: TAB_LABEL[k] }))} onChange={setKind} />;
  if (isResults) {
    return (
      <ResultsList
        header={
          <>
            <AppText variant="title1" accessibilityRole="header">
              Tests
            </AppText>
            {tabRow}
          </>
        }
      />
    );
  }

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
      {tabRow}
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
