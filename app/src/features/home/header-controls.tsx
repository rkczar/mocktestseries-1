import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppText, Icon, ListItem, Sheet, type IconName } from '@/components/ui';
import { useNotifications } from '@/features/data/hooks';
import { TEXT_SIZE_LABELS, TEXT_SIZES, themeLabels, useTheme, useThemePreference, type ThemePreference } from '@/theme';

/** Round 44pt header button (website header: theme + text size + bell). */
function HeaderButton({ icon, label, onPress, badge, testID }: { icon: IconName; label: string; onPress: () => void; badge?: number; testID: string }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge} unread` : label}
      testID={testID}
      style={({ pressed }) => ({
        width: t.layout.minTouch,
        height: t.layout.minTouch,
        borderRadius: t.radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? t.colors.elevated : t.colors.card,
        borderWidth: 1,
        borderColor: t.colors.border,
      })}>
      <Icon name={icon} size={20} />
      {badge ? (
        <View
          testID={`${testID}-badge`}
          style={{ position: 'absolute', top: 2, right: 2, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: t.colors.danger, alignItems: 'center', justifyContent: 'center' }}>
          <AppText variant="caption" style={{ color: t.colors.background, fontSize: 11, lineHeight: 14 }}>
            {badge > 99 ? '99+' : String(badge)}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

/** Home header, right side: bell (unread badge → existing Alerts screen), theme, text size. Same stored preferences as Settings → Appearance. */
export function HeaderControls() {
  const t = useTheme();
  const unread = useNotifications().data?.unread ?? 0;
  const { preference, setPreference, textSize, setTextSize } = useThemePreference();
  const [open, setOpen] = useState<'theme' | 'text' | null>(null);
  return (
    <View style={{ flexDirection: 'row', gap: t.spacing.sm }}>
      <HeaderButton icon="text-outline" label={`Text size: ${TEXT_SIZE_LABELS[textSize]}`} onPress={() => setOpen('text')} testID="header-text-size" />
      <HeaderButton icon="color-palette-outline" label={`Theme: ${themeLabels[preference]}`} onPress={() => setOpen('theme')} testID="header-theme" />
      <HeaderButton icon="notifications-outline" label="Notifications" badge={unread} onPress={() => router.push('/notifications')} testID="header-bell" />
      <Sheet visible={open === 'theme'} onClose={() => setOpen(null)} title="Theme">
        {(Object.keys(themeLabels) as ThemePreference[]).map((p) => (
          <ListItem key={p} title={themeLabels[p]} selected={preference === p} onPress={() => { setPreference(p); setOpen(null); }} />
        ))}
      </Sheet>
      <Sheet visible={open === 'text'} onClose={() => setOpen(null)} title="Text size">
        {TEXT_SIZES.map((s) => (
          <ListItem key={s} title={TEXT_SIZE_LABELS[s]} selected={textSize === s} onPress={() => { setTextSize(s); setOpen(null); }} />
        ))}
      </Sheet>
    </View>
  );
}
