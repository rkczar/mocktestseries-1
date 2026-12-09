import type { AttemptListItem } from '@mts/api-contracts';
import { router } from 'expo-router';

import { Badge, ListItem } from '@/components/ui';
import { KIND_LABEL, fmtDate, fmtScore } from '@/lib/format';

export function AttemptRow({ a }: { a: AttemptListItem }) {
  const inProgress = a.status === 'IN_PROGRESS';
  return (
    <ListItem
      icon={inProgress ? 'play-circle-outline' : 'checkmark-done-circle-outline'}
      iconColor={inProgress ? 'warning' : 'primary'}
      title={a.title}
      subtitle={`${KIND_LABEL[a.kind]} · ${inProgress ? 'In progress' : fmtDate(a.submittedAt)}`}
      right={inProgress ? <Badge label="Resume" tone="warning" /> : <Badge label={fmtScore(a.score, a.maxScore)} tone="primary" />}
      onPress={() => (inProgress ? router.push(`/attempt/${a.attemptId}` as never) : router.push(`/results/${a.attemptId}`))}
      accessibilityHint={inProgress ? 'Resumes the test' : 'Opens the result'}
    />
  );
}
