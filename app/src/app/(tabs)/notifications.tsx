import type { NotificationItem } from '@mts/api-contracts';
import { FlatList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, EmptyState, ErrorState, SkeletonList } from '@/components/ui';
import { openLink } from '@/features/app/deep-link';
import { useDismissNotification, useMarkNotificationsRead, useNotifications } from '@/features/data/hooks';
import { NotificationCard } from '@/features/notifications/notification-card';
import { useTheme } from '@/theme';

export default function Notifications() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const q = useNotifications();
  const mark = useMarkNotificationsRead();
  const dismiss = useDismissNotification();
  const unread = q.data?.unread ?? 0;
  const pad = { paddingHorizontal: t.spacing.lg, width: '100%' as const, maxWidth: t.layout.maxContentWidth, alignSelf: 'center' as const };

  const onPress = (n: NotificationItem) => {
    if (!n.read) mark.mutate([n.id]);
    openLink(n.link);
  };

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: t.colors.background }}
      contentContainerStyle={{ paddingTop: insets.top + t.spacing.lg, paddingBottom: t.spacing.xxl, gap: t.spacing.md }}
      data={q.data?.notifications ?? []}
      keyExtractor={(n) => n.id}
      refreshing={q.isRefetching}
      onRefresh={() => q.refetch()}
      ListHeaderComponent={
        <View style={[pad, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: t.spacing.xs }]}>
          <View style={{ flexShrink: 1 }}>
            <AppText variant="title1" accessibilityRole="header">
              Alerts
            </AppText>
            {unread > 0 && (
              <AppText variant="subhead" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
                {unread} unread
              </AppText>
            )}
          </View>
          {unread > 0 && (
            <Button label="Mark all read" variant="ghost" onPress={() => mark.mutate(q.data!.notifications.filter((n) => !n.read).map((n) => n.id))} style={{ borderWidth: 0 }} />
          )}
        </View>
      }
      renderItem={({ item: n }) => (
        <View style={pad}>
          <NotificationCard n={n} onPress={() => onPress(n)} />
          <Button label="Dismiss" variant="ghost" disabled={dismiss.isPending} onPress={() => dismiss.mutate(n.id)} style={{ borderWidth: 0, alignSelf: 'flex-end' }} />
        </View>
      )}
      ListEmptyComponent={
        <View style={pad}>
          {q.isPending ? <SkeletonList rows={5} height={80} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <EmptyState icon="notifications-outline" title="You're all caught up" message="Announcements, live test reminders, results and Premium updates show up here." />}
        </View>
      }
    />
  );
}
