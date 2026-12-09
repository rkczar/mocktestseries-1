import { router } from 'expo-router';
import { View } from 'react-native';

import { AppText, Badge, Button, ErrorState, Icon, ListGroup, ListItem, Screen, SkeletonList, errorMessage } from '@/components/ui';
import { useActiveExamId, useExams, useSetActiveExam } from '@/features/data/hooks';
import { fmtDate } from '@/lib/format';
import { useTheme } from '@/theme';

export default function Exams() {
  const t = useTheme();
  const exams = useExams();
  const activeId = useActiveExamId();
  const setActive = useSetActiveExam();

  if (exams.isPending) return <Screen><SkeletonList rows={4} height={56} /></Screen>;
  if (exams.isError) return <ErrorState error={exams.error} onRetry={() => exams.refetch()} />;

  const enrolled = exams.data.exams.filter((e) => e.enrolled);
  const others = exams.data.exams.filter((e) => !e.enrolled);
  const choose = (examId: string, enroll: boolean) => setActive.mutate({ examId, enroll }, { onSuccess: () => router.back() });

  return (
    <Screen>
      {enrolled.length > 0 && (
        <ListGroup title="Your exams">
          {enrolled.map((e) => (
            <ListItem
              key={e.id}
              title={e.name}
              subtitle={e.examDate ? `Exam: ${fmtDate(e.examDate)}` : e.examDateNote}
              onPress={() => choose(e.id, false)}
              chevron={false}
              right={e.id === activeId ? <Icon name="checkmark-circle" size={22} color="primary" /> : null}
              accessibilityHint="Makes this your active exam"
            />
          ))}
        </ListGroup>
      )}
      {others.length > 0 && (
        <ListGroup title="Add an exam">
          {others.map((e) => (
            <ListItem key={e.id} title={e.name} subtitle={e.examDateNote} chevron={false} right={<Badge label="ENROLL" tone="primary" />} onPress={() => choose(e.id, true)} accessibilityHint="Enrolls and switches to this exam" />
          ))}
        </ListGroup>
      )}
      {setActive.isError && (
        <AppText variant="footnote" color="danger" accessibilityRole="alert">
          {errorMessage(setActive.error)}
        </AppText>
      )}
      <View style={{ gap: t.spacing.sm }}>
        {setActive.isPending && <Button label="Switching…" loading fullWidth variant="secondary" />}
      </View>
    </Screen>
  );
}
