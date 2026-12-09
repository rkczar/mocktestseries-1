import type { TestCard as TestCardT } from '@mts/api-contracts';
import { router } from 'expo-router';
import { View } from 'react-native';

import { AppText, Badge, Card, Icon } from '@/components/ui';
import { fmtDateTime } from '@/lib/format';
import { useTheme } from '@/theme';

import { testState } from './test-state';

export function TestCard({ test }: { test: TestCardT }) {
  const t = useTheme();
  const state = testState(test);
  const meta = [`${test.questionCount} Qs`, test.durationMinutes ? `${test.durationMinutes} min` : 'Untimed', test.negativeMarking ? `−${test.negativeMarking} per wrong` : 'No negative'].join(' · ');
  const badge =
    state === 'IN_PROGRESS' ? <Badge label="IN PROGRESS" tone="warning" />
    : state === 'LOCKED' ? <Badge label="PREMIUM" tone="premium" />
    : state === 'UPCOMING' ? <Badge label={`OPENS ${fmtDateTime(test.availableFrom).toUpperCase()}`} tone="info" />
    : state === 'CLOSED' ? <Badge label="CLOSED" />
    : test.access === 'FREE' ? <Badge label="FREE" tone="success" />
    : test.lastAttemptId ? <Badge label="ATTEMPTED" tone="primary" />
    : null;
  return (
    <Card
      onPress={() => router.push(`/test/${test.kind}/${test.id}`)}
      accessibilityLabel={`${test.title}. ${meta}. ${state === 'LOCKED' ? 'Premium required' : state.toLowerCase().replace('_', ' ')}`}
      accessibilityHint="Opens test details"
      style={{ gap: t.spacing.sm, opacity: state === 'CLOSED' ? 0.7 : 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.spacing.md }}>
        <View style={{ flex: 1, gap: t.spacing.xs }}>
          {badge}
          <AppText variant="headline" numberOfLines={2}>
            {test.title}
          </AppText>
        </View>
        <Icon name={state === 'LOCKED' ? 'lock-closed' : state === 'IN_PROGRESS' ? 'play-circle' : 'chevron-forward'} size={22} color={state === 'LOCKED' ? 'premium' : state === 'IN_PROGRESS' ? 'warning' : 'textSubtle'} />
      </View>
      <AppText variant="footnote" color="textMuted">
        {meta}
      </AppText>
    </Card>
  );
}
