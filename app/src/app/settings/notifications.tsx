import type { PushPreferences } from '@mts/api-contracts';
import { useFocusEffect } from 'expo-router';
import * as Linking from 'expo-linking';
import { useCallback, useState } from 'react';
import { Switch } from 'react-native';

import { AppText, ListGroup, ListItem, Screen } from '@/components/ui';
import { PUSH_PREF, disablePush, enablePush, pushPermissionGranted, type PushResult } from '@/features/app/push';
import { usePushPreferences, useUpdatePushPreferences } from '@/features/data/hooks';
import { storage } from '@/lib/storage';
import { useTheme } from '@/theme';

const CATEGORIES: { key: keyof PushPreferences; title: string; subtitle: string; icon: 'megaphone-outline' | 'alarm-outline' | 'ribbon-outline' | 'star-outline' }[] = [
  { key: 'examAnnouncements', title: 'Exam announcements', subtitle: 'Notices from MockTestSeries about your exams', icon: 'megaphone-outline' },
  { key: 'testReminders', title: 'Test reminders', subtitle: 'Before a Live CBT you enrolled in starts', icon: 'alarm-outline' },
  { key: 'results', title: 'Results', subtitle: 'When a held result is published', icon: 'ribbon-outline' },
  { key: 'premiumAccess', title: 'Premium and access', subtitle: 'When Premium access starts or ends', icon: 'star-outline' },
];

const MESSAGES: Record<Exclude<PushResult, 'registered'>, string> = {
  denied: 'Notifications are turned off for MockTestSeries in system settings.',
  unsupported: 'Push notifications are not available in this build or on this device.',
  error: 'Could not register for notifications. Check your connection and try again.',
};

export default function NotificationSettings() {
  const t = useTheme();
  const [on, setOn] = useState(storage.getString(PUSH_PREF) === 'on');
  const [granted, setGranted] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const prefs = usePushPreferences();
  const updatePrefs = useUpdatePushPreferences();

  useFocusEffect(
    useCallback(() => {
      void pushPermissionGranted().then(setGranted);
    }, []),
  );

  const toggle = async (next: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      if (next) {
        const r = await enablePush();
        setOn(r === 'registered');
        if (r !== 'registered') setMessage(MESSAGES[r]);
      } else {
        await disablePush();
        setOn(false);
      }
      setGranted(await pushPermissionGranted());
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <ListGroup>
        <ListItem
          icon="notifications-outline"
          title="Push notifications"
          subtitle="Announcements, live test reminders, results and Premium updates"
          chevron={false}
          right={<Switch value={on} onValueChange={toggle} disabled={busy} trackColor={{ true: t.colors.primary, false: t.colors.borderStrong }} accessibilityLabel="Push notifications" />}
        />
      </ListGroup>
      {on && (
        <ListGroup title="What to send">
          {CATEGORIES.map((c) => (
            <ListItem
              key={c.key}
              icon={c.icon}
              title={c.title}
              subtitle={c.subtitle}
              chevron={false}
              right={
                <Switch
                  value={prefs.data?.[c.key] ?? true}
                  onValueChange={(v) => updatePrefs.mutate({ [c.key]: v })}
                  disabled={!prefs.data}
                  trackColor={{ true: t.colors.primary, false: t.colors.borderStrong }}
                  accessibilityLabel={c.title}
                />
              }
            />
          ))}
        </ListGroup>
      )}
      {message ? (
        <AppText variant="footnote" color="danger" accessibilityRole="alert">
          {message}
        </AppText>
      ) : null}
      {granted === false && (
        <ListGroup>
          <ListItem icon="settings-outline" title="Open system settings" subtitle="Allow notifications for MockTestSeries" onPress={() => Linking.openSettings()} />
        </ListGroup>
      )}
      <AppText variant="footnote" color="textMuted">
        You will always see alerts in the Alerts tab, even with push turned off.
      </AppText>
    </Screen>
  );
}
