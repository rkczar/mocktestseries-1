import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { AppText, Button, EmptyState, ErrorState, Screen, SkeletonList, errorMessage } from '@/components/ui';
import { useActiveExamId, useExams, useSetActiveExam } from '@/features/data/hooks';
import { ExamCard } from '@/features/profile/exam-card';
import { useTheme } from '@/theme';

function Section({ title, children }: { title: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.spacing.md }}>
      <AppText variant="caption" color="textMuted" style={{ paddingHorizontal: t.spacing.xs, textTransform: 'uppercase' }} accessibilityRole="header">
        {title}
      </AppText>
      {children}
    </View>
  );
}

export default function Exams() {
  const exams = useExams();
  const activeId = useActiveExamId();
  const setActive = useSetActiveExam();

  if (exams.isPending) return <Screen><SkeletonList rows={4} height={72} /></Screen>;
  if (exams.isError) return <ErrorState error={exams.error} onRetry={() => exams.refetch()} />;

  const enrolled = exams.data.exams.filter((e) => e.enrolled);
  const others = exams.data.exams.filter((e) => !e.enrolled);
  const choose = (examId: string, enroll: boolean) => setActive.mutate({ examId, enroll }, { onSuccess: () => router.back() });

  return (
    <Screen onRefresh={() => exams.refetch()} refreshing={exams.isRefetching}>
      <AppText variant="subhead" color="textMuted">
        Your active exam sets your dashboard, tests and countdown.
      </AppText>
      {exams.data.exams.length === 0 && <EmptyState icon="school-outline" title="No exams available yet" message="Pull to refresh or check again later." />}
      {enrolled.length > 0 && (
        <Section title="Your exams">
          {enrolled.map((e) => (
            <ExamCard key={e.id} exam={e} state={e.id === activeId ? 'active' : 'enrolled'} disabled={setActive.isPending} onPress={() => choose(e.id, false)} />
          ))}
        </Section>
      )}
      {others.length > 0 && (
        <Section title="Add an exam">
          {others.map((e) => (
            <ExamCard key={e.id} exam={e} state="available" disabled={setActive.isPending} onPress={() => choose(e.id, true)} />
          ))}
        </Section>
      )}
      {setActive.isError && (
        <AppText variant="footnote" color="danger" accessibilityRole="alert">
          {errorMessage(setActive.error)}
        </AppText>
      )}
      {setActive.isPending && <Button label="Switching…" loading fullWidth variant="secondary" />}
    </Screen>
  );
}
