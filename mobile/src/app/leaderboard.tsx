import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { AppText, Card, EmptyState, ErrorState, ListGroup, Screen, SkeletonList } from '@/components/ui';
import { useLeaderboard } from '@/features/data/hooks';
import { useTheme } from '@/theme';

export default function Leaderboard() {
  const t = useTheme();
  const { testKind, testId } = useLocalSearchParams<{ testKind: string; testId: string }>();
  const q = useLeaderboard(testKind, testId);

  return (
    <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      {q.isPending ? (
        <SkeletonList rows={8} height={48} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.entries.length === 0 ? (
        <EmptyState icon="trophy-outline" title="No ranks yet" message="The leaderboard fills in as students finish this test." />
      ) : (
        <>
          {q.data.me && (
            <Card style={{ flexDirection: 'row', justifyContent: 'space-between', backgroundColor: t.colors.primarySoft, borderColor: t.colors.primary }} accessibilityLabel={`Your rank ${q.data.me.rank} of ${q.data.total}, score ${q.data.me.score}`}>
              <AppText variant="headline" color="onPrimarySoft">
                You: #{q.data.me.rank} of {q.data.total}
              </AppText>
              <AppText variant="headline" color="onPrimarySoft">
                {q.data.me.score}
              </AppText>
            </Card>
          )}
          <ListGroup>
            {q.data.entries.map((e) => (
              <View
                key={`${e.rank}-${e.name}`}
                accessible
                accessibilityLabel={`Rank ${e.rank}, ${e.name}${e.isMe ? ' (you)' : ''}, score ${e.score}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, minHeight: 48, paddingHorizontal: t.spacing.lg, backgroundColor: e.isMe ? t.colors.primarySoft : undefined }}>
                <AppText variant="callout" weight="700" color={e.rank <= 3 ? 'premium' : 'textMuted'} style={{ width: 36, fontVariant: ['tabular-nums'] }}>
                  {e.rank}
                </AppText>
                <AppText variant="body" style={{ flex: 1 }} numberOfLines={1}>
                  {e.name}
                  {e.isMe ? ' (you)' : ''}
                </AppText>
                <AppText variant="callout" weight="600" style={{ fontVariant: ['tabular-nums'] }}>
                  {e.score}
                </AppText>
              </View>
            ))}
          </ListGroup>
        </>
      )}
    </Screen>
  );
}
