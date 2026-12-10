import type { AttemptListItem } from '@mts/api-contracts';
import { router } from 'expo-router';

import { Badge, ListItem } from '@/components/ui';
import { KIND_LABEL, fmtDate, fmtScore } from '@/lib/format';

/** No cutoff in AttemptListItem, so 70% of max marks the "good score" pill (SCREEN-CHANGES item 4). */
function scoreTone(a: AttemptListItem) {
  return a.score != null && a.maxScore ? (a.score / a.maxScore >= 0.7 ? 'success' : 'neutral') : 'neutral';
}

export function AttemptRow({ a }: { a: AttemptListItem }) {
  const inProgress = a.status === 'IN_PROGRESS';
  return (
    <ListItem
      icon={inProgress ? 'play-circle-outline' : 'checkmark-done-circle-outline'}
      iconColor={inProgress ? 'warning' : 'primary'}
      title={a.title}
      subtitle={`${KIND_LABEL[a.kind]} · ${inProgress ? 'In progress' : fmtDate(a.submittedAt)}`}
      right={inProgress ? <Badge label="Resume" tone="warning" /> : <Badge label={fmtScore(a.score, a.maxScore)} tone={scoreTone(a)} />}
      onPress={() => (inProgress ? router.push(`/attempt/${a.attemptId}` as never) : router.push(`/results/${a.attemptId}`))}
      accessibilityHint={inProgress ? 'Resumes the test' : 'Opens the result'}
    />
  );
}
