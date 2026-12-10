import * as Sentry from '@sentry/react-native';
import * as Updates from 'expo-updates';
import { usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { getPendingAttempts } from '@/features/cbt/api';
import { isOtaSafePoint, shouldCheckForUpdate } from '@/lib/ota-policy';
import { useTheme } from '@/theme';

const hasActiveAttempt = () => getPendingAttempts().some((a) => a.phase === 'ACTIVE' || a.phase === 'SUBMITTING');

/**
 * EAS Update client (app.config.ts: checkAutomatically NEVER, so nothing native fetches on launch).
 * Checks at safe points only (launch / foreground, max every 30 min), downloads in the background and
 * never reloads by itself: the update applies on the next cold launch, or now if the student taps Restart.
 * Nothing here runs while an exam is open or still running on this device.
 */
export function OtaUpdates() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const inExam = usePathname().startsWith('/attempt/');
  const inExamRef = useRef(inExam);
  const lastCheckAt = useRef(0);
  const reportedFailure = useRef(false);
  const { isUpdatePending } = Updates.useUpdates();

  useEffect(() => {
    inExamRef.current = inExam;
  }, [inExam]);

  useEffect(() => {
    if (!Updates.isEnabled || __DEV__) return;
    if (Updates.isEmergencyLaunch) {
      // expo-updates fell back to the embedded bundle because the downloaded update failed to launch.
      Sentry.captureMessage('OTA emergency launch', { level: 'error', extra: { reason: Updates.emergencyLaunchReason } });
    }
    const run = async () => {
      const safety = () => ({ inExam: inExamRef.current, activeAttempt: hasActiveAttempt() });
      if (!shouldCheckForUpdate({ ...safety(), lastCheckAt: lastCheckAt.current, now: Date.now() })) return;
      lastCheckAt.current = Date.now();
      try {
        const check = await Updates.checkForUpdateAsync();
        if (check.isAvailable && isOtaSafePoint(safety())) await Updates.fetchUpdateAsync();
      } catch (e) {
        // Usually offline; retried at the next safe point. One report per app session keeps Sentry readable.
        if (!reportedFailure.current) Sentry.captureException(e, { tags: { area: 'ota' } });
        reportedFailure.current = true;
      }
    };
    void run();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void run();
    });
    return () => sub.remove();
  }, []);

  if (!isUpdatePending || !isOtaSafePoint({ inExam, activeAttempt: hasActiveAttempt() })) return null;
  return (
    <View
      accessibilityRole="alert"
      style={{
        position: 'absolute',
        left: t.spacing.md,
        right: t.spacing.md,
        top: insets.top + t.spacing.sm,
        padding: t.spacing.md,
        gap: t.spacing.sm,
        borderRadius: t.radius.lg,
        backgroundColor: t.colors.surface,
        borderWidth: 1,
        borderColor: t.colors.border,
        ...t.elevation(2),
      }}
    >
      <AppText variant="body">A new version of MockTestSeries is ready. It will be used the next time you open the app.</AppText>
      <Button label="Restart now" onPress={() => void Updates.reloadAsync()} />
    </View>
  );
}
