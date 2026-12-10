import * as Linking from 'expo-linking';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { Platform, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon, type IconName } from '@/components/ui/icon';
import { AppText } from '@/components/ui/text';
import { useTheme } from '@/theme';

const STORE_URL = Platform.select({
  ios: 'https://apps.apple.com/app/id0000000000', // shortcut: placeholder until the App Store id exists, set it before iOS release
  default: 'market://details?id=in.mocktestseries.app',
});

type Action = { label: string; onPress: () => void };

function Blocking({ icon, title, message, action, secondary }: { icon: IconName; title: string; message: string; action?: Action; secondary?: Action }) {
  const t = useTheme();
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xl, gap: t.spacing.lg }}>
      <View style={{ width: 88, height: 88, borderRadius: 44, backgroundColor: t.colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={40} color="onPrimarySoft" />
      </View>
      <AppText variant="title1" align="center" accessibilityRole="header">
        {title}
      </AppText>
      <AppText variant="body" color="textMuted" align="center" style={{ maxWidth: 420 }}>
        {message}
      </AppText>
      {action && <Button label={action.label} onPress={action.onPress} size="lg" />}
      {secondary && <Button label={secondary.label} onPress={secondary.onPress} size="lg" variant="secondary" />}
    </View>
  );
}

export function ForceUpdateScreen({ onResumeTest }: { onResumeTest?: () => void }) {
  const update = { label: 'Update now', onPress: () => Linking.openURL(STORE_URL!) };
  return (
    <Blocking
      icon="arrow-up-circle-outline"
      title="Update required"
      message={
        onResumeTest
          ? 'This version of MockTestSeries is no longer supported. Finish your running test first, then update.'
          : 'This version of MockTestSeries is no longer supported. Please update to keep practising with the latest tests.'
      }
      action={onResumeTest ? { label: 'Resume your test', onPress: onResumeTest } : update}
      secondary={onResumeTest ? update : undefined}
    />
  );
}

export function MaintenanceScreen({ message, onRetry, onResumeTest }: { message: string | null; onRetry: () => void; onResumeTest?: () => void }) {
  return (
    <Blocking
      icon="construct-outline"
      title="Back shortly"
      message={message || "We're doing scheduled maintenance. Your progress is safe. Please try again in a few minutes."}
      action={onResumeTest ? { label: 'Resume your test', onPress: onResumeTest } : { label: 'Try again', onPress: onRetry }}
      secondary={onResumeTest ? { label: 'Try again', onPress: onRetry } : undefined}
    />
  );
}
