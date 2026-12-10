import type { TestCard as TestCardT } from '@mts/api-contracts';
import { router } from 'expo-router';
import { View } from 'react-native';

import { AppText, Badge, Button, Card, Icon } from '@/components/ui';
import { fmtDateTime } from '@/lib/format';
import { useTheme } from '@/theme';

import { testState } from './test-state';

export function TestCard({ test }: { test: TestCardT }) {
  const t = useTheme();
  const state = testState(test);
  const open = () => router.push(`/test/${test.kind}/${test.id}`);
  // Spoken meta stays verbose; the visual line is the compact Stitch form.
  const meta = [`${test.questionCount} Qs`, test.durationMinutes ? `${test.durationMinutes} min` : 'Untimed', test.negativeMarking ? `−${test.negativeMarking} per wrong` : 'No negative'].join(' · ');
  const shortMeta = [`${test.questionCount} Q`, test.durationMinutes ? `${test.durationMinutes} min` : 'Untimed', test.negativeMarking ? `−${test.negativeMarking}` : null].filter(Boolean).join(' · ');
  const badge =
    state === 'IN_PROGRESS' ? <Badge label="In progress" tone="warning" />
    : state === 'LOCKED' ? <Badge label="Premium" tone="premium" />
    : state === 'UPCOMING' ? <Badge label="Upcoming" tone="info" />
    : state === 'CLOSED' ? <Badge label="Closed" />
    : test.access === 'FREE' ? <Badge label="Free" tone="success" />
    : test.lastAttemptId ? <Badge label="Attempted" tone="primary" />
    : null;
  // Resume goes straight back into the running attempt; every other action opens the test details screen.
  const action =
    state === 'IN_PROGRESS' ? <Button label="Resume" onPress={() => router.push(`/attempt/${test.inProgressAttemptId}` as never)} />
    : state === 'LOCKED' ? <Button label="Unlock" variant="secondary" icon="lock-closed-outline" onPress={open} />
    : state === 'AVAILABLE' ? <Button label="Start" onPress={open} />
    : state === 'UPCOMING' ? (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs, maxWidth: 140 }}>
        <Icon name="time-outline" size={16} color="textMuted" />
        <AppText variant="footnote" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
          Opens {fmtDateTime(test.availableFrom)}
        </AppText>
      </View>
    )
    : <Icon name="chevron-forward" size={22} color="textSubtle" />;
  return (
    <Card
      onPress={open}
      accessibilityLabel={`${test.title}. ${meta}. ${state === 'LOCKED' ? 'Premium required' : state === 'UPCOMING' ? `Opens ${fmtDateTime(test.availableFrom)}` : state.toLowerCase().replace('_', ' ')}`}
      accessibilityHint="Opens test details"
      style={{ opacity: state === 'CLOSED' ? 0.7 : 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
        <View style={{ flex: 1, gap: t.spacing.xs }}>
          {badge}
          <AppText variant="headline" numberOfLines={2}>
            {test.title}
          </AppText>
          <AppText variant="footnote" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
            {shortMeta}
          </AppText>
        </View>
        {action}
      </View>
    </Card>
  );
}
