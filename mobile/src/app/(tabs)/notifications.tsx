import type { NotificationItem } from '@mts/api-contracts';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { FlatList, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, EmptyState, ErrorState, SkeletonList } from '@/components/ui';
import { useMarkNotificationsRead, useNotifications } from '@/features/data/hooks';
import { API_ORIGIN } from '@/lib/env';
import { fmtDateTime } from '@/lib/format';
import { useTheme } from '@/theme';

function open(link: string | null) {
  if (!link) return;
  if (/^https?:\/\//.test(link)) return void WebBrowser.openBrowserAsync(link);
  // In-app paths we know; anything else opens on the website.
  if (/^\/(results|test|premium|tests|exams)\b/.test(link)) return router.push(link as never);
  void WebBrowser.openBrowserAsync(API_ORIGIN + (link.startsWith('/') ? link : `/${link}`));
}

export default function Notifications() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const q = useNotifications();
  const mark = useMarkNotificationsRead();
  const pad = { paddingHorizontal: t.spacing.lg, width: '100%' as const, maxWidth: t.layout.maxContentWidth, alignSelf: 'center' as const };

  const onPress = (n: NotificationItem) => {
    if (!n.read) mark.mutate([n.id]);
    open(n.link);
  };

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: t.colors.background }}
      contentContainerStyle={{ paddingTop: insets.top + t.spacing.lg, paddingBottom: t.spacing.xxl, gap: t.spacing.sm }}
      data={q.data?.notifications ?? []}
      keyExtractor={(n) => n.id}
      refreshing={q.isRefetching}
      onRefresh={() => q.refetch()}
      ListHeaderComponent={
        <View style={[pad, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: t.spacing.sm }]}>
          <AppText variant="title1" accessibilityRole="header">
            Alerts
          </AppText>
          {(q.data?.unread ?? 0) > 0 && (
            <Button label="Mark all read" variant="ghost" onPress={() => mark.mutate(q.data!.notifications.filter((n) => !n.read).map((n) => n.id))} style={{ borderWidth: 0 }} />
          )}
        </View>
      }
      renderItem={({ item: n }) => (
        <View style={pad}>
          <Pressable
            onPress={() => onPress(n)}
            accessibilityRole="button"
            accessibilityLabel={`${n.read ? '' : 'Unread. '}${n.title}. ${n.body}`}
            style={({ pressed }) => ({ flexDirection: 'row', gap: t.spacing.md, padding: t.spacing.lg, borderRadius: t.radius.lg, borderWidth: 1, borderColor: t.colors.border, backgroundColor: pressed ? t.colors.elevated : n.read ? t.colors.card : t.colors.primarySoft })}>
            <View style={{ width: 8, height: 8, borderRadius: 4, marginTop: 7, backgroundColor: n.read ? 'transparent' : t.colors.primary }} />
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="callout" weight={n.read ? '500' : '700'}>
                {n.title}
              </AppText>
              <AppText variant="subhead" color="textMuted">
                {n.body}
              </AppText>
              <AppText variant="caption" color="textSubtle">
                {fmtDateTime(n.createdAt)}
              </AppText>
            </View>
          </Pressable>
        </View>
      )}
      ListEmptyComponent={
        <View style={pad}>
          {q.isPending ? <SkeletonList rows={5} height={80} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <EmptyState icon="notifications-outline" title="You're all caught up" message="Live test reminders, result releases and new papers show up here." />}
        </View>
      }
    />
  );
}
