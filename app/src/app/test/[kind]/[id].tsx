import type { StartAttemptResponse, TestKind } from '@mts/api-contracts';
import { useQueryClient } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Badge, Button, Card, ErrorState, Icon, Screen, Skeleton, errorMessage } from '@/components/ui';
import { useTestDetail } from '@/features/data/hooks';
import { testState } from '@/features/tests/test-state';
import { ApiRequestError, apiFetch } from '@/lib/api';
import { KIND_LABEL, fmtDateTime } from '@/lib/format';
import { useTheme } from '@/theme';

export default function TestDetail() {
  const t = useTheme();
  const qc = useQueryClient();
  const { kind, id } = useLocalSearchParams<{ kind: TestKind; id: string }>();
  const q = useTestDetail(kind, id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (q.isPending) {
    return (
      <Screen>
        <Skeleton height={28} width="70%" />
        <Skeleton height={120} radius={t.radius.lg} />
        <Skeleton height={200} radius={t.radius.lg} />
      </Screen>
    );
  }
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const { test, instructions, sections } = q.data;
  const state = testState(test);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<StartAttemptResponse>('/attempts', { method: 'POST', body: { kind: test.kind, testId: test.id } });
      void qc.invalidateQueries({ queryKey: ['tests'] });
      router.push(`/attempt/${r.attemptId}` as never);
    } catch (e) {
      if (e instanceof ApiRequestError && (e.code === 'PREMIUM_REQUIRED' || e.code === 'NO_ACCESS')) return router.push('/premium');
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const cta =
    state === 'LOCKED' ? <Button label="Unlock with Premium" icon="diamond-outline" size="lg" fullWidth onPress={() => router.push('/premium')} />
    : state === 'UPCOMING' ? <Button label={`Opens ${fmtDateTime(test.availableFrom)}`} size="lg" fullWidth disabled />
    : state === 'CLOSED' ? <Button label="This test window has closed" size="lg" fullWidth disabled />
    : <Button label={state === 'IN_PROGRESS' ? 'Resume test' : test.lastAttemptId ? 'Reattempt' : 'Start test'} icon="play" size="lg" fullWidth loading={busy} onPress={start} testID="start-test" />;

  return (
    <>
      <Stack.Screen options={{ title: KIND_LABEL[test.kind] }} />
      <Screen>
        <View style={{ gap: t.spacing.sm }}>
          <View style={{ flexDirection: 'row', gap: t.spacing.sm }}>
            <Badge label={KIND_LABEL[test.kind].toUpperCase()} tone="primary" />
            {test.access === 'FREE' && <Badge label="FREE" tone="success" />}
            {test.access === 'LOCKED' && <Badge label="Premium" tone="premium" />}
          </View>
          <AppText variant="title1" accessibilityRole="header">
            {test.title}
          </AppText>
        </View>

        <Card>
          <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
            {[
              { icon: 'help-circle-outline' as const, v: String(test.questionCount), l: 'Questions' },
              { icon: 'time-outline' as const, v: test.durationMinutes ? `${test.durationMinutes}` : '∞', l: 'Minutes' },
              { icon: 'remove-circle-outline' as const, v: test.negativeMarking ? `−${test.negativeMarking}` : '0', l: 'Negative' },
            ].map((x) => (
              <View key={x.l} style={{ alignItems: 'center', gap: 4 }} accessible accessibilityLabel={`${x.l}: ${x.v}`}>
                <Icon name={x.icon} size={20} color="primary" />
                <AppText variant="title2">{x.v}</AppText>
                <AppText variant="caption" color="textMuted">
                  {x.l}
                </AppText>
              </View>
            ))}
          </View>
        </Card>

        {sections.length > 0 && (
          <Card style={{ gap: t.spacing.sm }}>
            <AppText variant="headline" accessibilityRole="header">
              Sections
            </AppText>
            {sections.map((s) => (
              <View key={s.name} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <AppText variant="subhead">{s.name}</AppText>
                <AppText variant="subhead" color="textMuted">
                  {s.questionCount} Qs
                </AppText>
              </View>
            ))}
          </Card>
        )}

        <Card style={{ gap: t.spacing.sm }}>
          <AppText variant="headline" accessibilityRole="header">
            Instructions
          </AppText>
          {(instructions.length ? instructions : ['The timer is controlled by the server and keeps running if you leave the app.', 'Answers save automatically, even on a weak connection.']).map((line, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: t.spacing.sm }}>
              <AppText variant="subhead" color="primary">
                {i + 1}.
              </AppText>
              <AppText variant="subhead" style={{ flex: 1 }}>
                {line}
              </AppText>
            </View>
          ))}
        </Card>

        {error ? (
          <AppText variant="footnote" color="danger" accessibilityRole="alert">
            {error}
          </AppText>
        ) : null}
        {cta}
        {test.lastAttemptId && state !== 'IN_PROGRESS' ? (
          <Button label="View last result" variant="ghost" fullWidth onPress={() => router.push({ pathname: '/results/[attemptId]', params: { attemptId: test.lastAttemptId!, testKind: test.kind, testId: test.id } })} />
        ) : null}
        {test.lastAttemptId ? <Button label="Leaderboard" icon="trophy-outline" variant="ghost" fullWidth onPress={() => router.push({ pathname: '/leaderboard', params: { testKind: test.kind, testId: test.id } })} /> : null}
      </Screen>
    </>
  );
}
