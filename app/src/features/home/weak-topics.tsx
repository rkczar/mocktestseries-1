import type { DashboardResponse } from '@mts/api-contracts';
import { router } from 'expo-router';

import { AppText, Card, ListGroup, ListItem, SectionHeader } from '@/components/ui';

type WeakTopic = NonNullable<DashboardResponse['weakTopics']>[number];

/** Web dashboard "Weak Topics" block: most-missed topics in the active exam; each opens that topic's Subject Test. */
export function WeakTopics({ topics }: { topics: WeakTopic[] }) {
  return (
    <>
      <SectionHeader title="Weak topics" />
      {topics.length === 0 ? (
        <Card>
          <AppText variant="subhead" color="textMuted">
            Not enough data yet — keep practising.
          </AppText>
        </Card>
      ) : (
        <ListGroup>
          {topics.map(({ subjectId, ...w }) => (
            <ListItem
              key={w.topicId}
              icon="trending-up-outline"
              iconColor="warning"
              title={w.name}
              subtitle={`${w.incorrectCount} wrong`}
              accessibilityHint={subjectId ? 'Opens a subject test on this topic' : undefined}
              onPress={subjectId ? () => router.push({ pathname: '/test/[kind]/[id]', params: { kind: 'SUBJECT', id: subjectId, topicId: w.topicId } }) : undefined}
            />
          ))}
        </ListGroup>
      )}
    </>
  );
}
