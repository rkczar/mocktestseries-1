import type { NotificationItem } from '@mts/api-contracts';
import { Pressable, View } from 'react-native';

import { AppText, Icon } from '@/components/ui';
import { fmtDateTime } from '@/lib/format';
import { useTheme } from '@/theme';

/** Stitch "Alerts" card: icon disc, title, full body (no truncation: there is no detail screen), time, chevron when it opens a link. */
export function NotificationCard({ n, onPress }: { n: NotificationItem; onPress: () => void }) {
  const t = useTheme();
  const c = t.colors;
  const unread = !n.read;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${unread ? 'Unread. ' : ''}${n.title}. ${n.body}. ${fmtDateTime(n.createdAt)}`}
      accessibilityHint={n.link ? 'Opens the related screen' : unread ? 'Marks as read' : undefined}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.spacing.md,
        padding: t.spacing.lg,
        borderRadius: t.radius.lg,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: unread ? c.primarySoft : c.card,
        opacity: pressed ? 0.85 : 1,
        ...(unread ? null : t.elevation(1)),
      })}>
      <View style={{ width: 40, height: 40, borderRadius: 20, alignSelf: 'flex-start', alignItems: 'center', justifyContent: 'center', backgroundColor: unread ? c.card : c.primarySoft }}>
        <Icon name="notifications-outline" size={20} color={unread ? 'primary' : 'onPrimarySoft'} />
      </View>
      <View style={{ flex: 1, gap: t.spacing.xs }}>
        <AppText variant="headline" weight={unread ? '700' : '500'}>
          {n.title}
        </AppText>
        <AppText variant="subhead" color="textMuted">
          {n.body}
        </AppText>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.xs }}>
          <Icon name="time-outline" size={14} color="textMuted" />
          <AppText variant="caption" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
            {fmtDateTime(n.createdAt)}
          </AppText>
        </View>
      </View>
      {n.link ? <Icon name="chevron-forward" size={18} color="textMuted" /> : null}
      {unread ? <View style={{ position: 'absolute', top: t.spacing.md, right: t.spacing.md, width: 8, height: 8, borderRadius: 4, backgroundColor: c.primary }} /> : null}
    </Pressable>
  );
}
