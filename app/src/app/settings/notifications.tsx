import { useFocusEffect } from 'expo-router';
import * as Linking from 'expo-linking';
import { useCallback, useState } from 'react';
import { Switch } from 'react-native';

import { AppText, ListGroup, ListItem, Screen } from '@/components/ui';
import { PUSH_PREF, disablePush, enablePush, pushPermissionGranted, type PushResult } from '@/features/app/push';
import { storage } from '@/lib/storage';
import { useTheme } from '@/theme';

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
          subtitle="Live test reminders, result releases and new papers"
          chevron={false}
          right={<Switch value={on} onValueChange={toggle} disabled={busy} trackColor={{ true: t.colors.primary, false: t.colors.borderStrong }} accessibilityLabel="Push notifications" />}
        />
      </ListGroup>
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
