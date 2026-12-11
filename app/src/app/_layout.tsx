import * as Sentry from '@sentry/react-native';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { BootGate } from '@/features/app/boot-gate';
import { OfflineBanner } from '@/features/app/offline-banner';
import { openLink } from '@/features/app/deep-link';
import { startPushListeners, syncPushToken } from '@/features/app/push';
import { AuthProvider, useAuth } from '@/features/auth/auth-context';
import { SENTRY_DSN } from '@/lib/env';
import { persistOptions, queryClient } from '@/lib/query';
import { ThemeProvider, useTheme } from '@/theme';

void SplashScreen.preventAutoHideAsync();

Sentry.init({ dsn: SENTRY_DSN || undefined, enabled: !!SENTRY_DSN, sendDefaultPii: false, tracesSampleRate: 0.1 });

/** Route-level crash screen (expo-router error boundary). */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  const t = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16, backgroundColor: t.colors.background }}>
      <AppText variant="title2" align="center" accessibilityRole="header">
        Something went wrong
      </AppText>
      <AppText variant="body" color="textMuted" align="center">
        The screen hit an unexpected error. Your test answers are saved on the server.
      </AppText>
      <Button label="Try again" icon="refresh" onPress={retry} />
    </View>
  );
}

function RootStack() {
  const { status, needsProfile } = useAuth();
  const t = useTheme();
  const signedIn = status === 'signedIn';

  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync();
    if (signedIn) void syncPushToken().catch(() => undefined);
  }, [status, signedIn]);

  // Token refresh + notification taps, once the signed-in stack (deep-link targets) is mounted.
  const ready = signedIn && !needsProfile;
  useEffect(() => (ready ? startPushListeners(openLink) : undefined), [ready]);

  if (status === 'loading') return null; // native splash stays up while SecureStore restores the session

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: t.colors.surface },
        headerTintColor: t.colors.primary,
        headerTitleStyle: { color: t.colors.text },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
        contentStyle: { backgroundColor: t.colors.background },
      }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && needsProfile}>
        <Stack.Screen name="profile-setup" options={{ headerShown: false, gestureEnabled: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !needsProfile}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Home' }} />
        <Stack.Screen name="exams" options={{ title: 'Your exams', presentation: 'modal' }} />
        <Stack.Screen name="test/[kind]/[id]" options={{ title: 'Test details' }} />
        <Stack.Screen name="results/[attemptId]/index" options={{ title: 'Result' }} />
        <Stack.Screen name="results/[attemptId]/review" options={{ title: 'Answer review' }} />
        <Stack.Screen name="leaderboard" options={{ title: 'Leaderboard' }} />
        <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="premium" options={{ title: 'Premium' }} />
        <Stack.Screen name="payments" options={{ title: 'Payment history' }} />
        <Stack.Screen name="settings/account" options={{ title: 'Edit profile' }} />
        <Stack.Screen name="settings/devices" options={{ title: 'Devices' }} />
        <Stack.Screen name="settings/notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="settings/appearance" options={{ title: 'Appearance' }} />
        <Stack.Screen name="settings/delete-account" options={{ title: 'Delete account' }} />
        <Stack.Screen name="settings/change-password" options={{ title: 'Change password' }} />
        <Stack.Screen name="settings/verify-email" options={{ title: 'Verify email' }} />
        <Stack.Screen name="settings/verify-mobile" options={{ title: 'Verify mobile number' }} />
        {/* CBT player (owned by the CBT feature): full-screen, no swipe-back mid-exam. */}
        <Stack.Screen name="attempt/[attemptId]/index" options={{ headerShown: false, gestureEnabled: false, fullScreenGestureEnabled: false }} />
      </Stack.Protected>
    </Stack>
  );
}

function Themed() {
  const t = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }}>
      <StatusBar style={t.mode === 'dark' ? 'light' : 'dark'} />
      <OfflineBanner />
      <BootGate>
        <AuthProvider>
          <RootStack />
        </AuthProvider>
      </BootGate>
    </View>
  );
}

function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
          <ThemeProvider>
            <Themed />
          </ThemeProvider>
        </PersistQueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default Sentry.wrap(RootLayout);
