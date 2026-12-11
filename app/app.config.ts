import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * MockTestSeries app config. No credentials here: build-time values come from env
 * (EAS secrets / .env.local, never committed):
 *   EAS_PROJECT_ID              — set after `eas init` (enables Expo push tokens + EAS Update)
 *
 * OTA (docs/MOBILE_OTA_UPDATE_GUIDE.md): runtimeVersion = native fingerprint, so any native change
 * (module, permission, SDK, plugin config) yields a new runtime and old builds never receive that OTA.
 * checkAutomatically NEVER: the app checks only at safe points (src/features/app/ota-updates.tsx),
 * never while an exam is open or running on the device.
 *   GOOGLE_IOS_URL_SCHEME       — reversed iOS client id (com.googleusercontent.apps.…) for Google Sign-In
 *   SENTRY_ORG / SENTRY_PROJECT — source-map upload (DSN itself is EXPO_PUBLIC_SENTRY_DSN at runtime)
 */
const BRAND = '#008209';
const iosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME;
// Expo project (owner-created 2026-12-10). Not a secret: it ships in every build. Env can override for a separate staging project.
const easProjectId = process.env.EAS_PROJECT_ID || '52696e86-7ed9-40f1-aad1-8e6d1acea01b';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'MockTestSeries',
  slug: 'mocktestseries',
  version: '1.0.0',
  orientation: 'default',
  icon: './assets/images/icon.png',
  scheme: 'mocktestseries',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: 'in.mocktestseries.app',
    supportsTablet: true,
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: 'in.mocktestseries.app',
    // MTS monogram from web/scripts/generate-pwa-icons.mjs --app (same artwork as the website icons).
    adaptiveIcon: {
      backgroundColor: '#000000',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    // Minimal permissions: INTERNET/NETWORK_STATE (added by modules) + POST_NOTIFICATIONS (expo-notifications).
    blockedPermissions: ['android.permission.RECORD_AUDIO', 'android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE'],
    predictiveBackGestureEnabled: false,
  },
  web: { favicon: './assets/images/favicon.png' },
  plugins: [
    'expo-router',
    [
      'expo-splash-screen',
      {
        backgroundColor: '#000000',
        image: './assets/images/splash-icon.png',
        imageWidth: 120,
        dark: { backgroundColor: '#000000', image: './assets/images/splash-icon.png' },
      },
    ],
    'expo-secure-store',
    // Store billing (Play Billing / StoreKit). Purchases are verified server-side; see src/features/purchases.
    'expo-iap',
    ['expo-notifications', { color: BRAND, defaultChannel: 'default' }],
    ['@sentry/react-native', { organization: process.env.SENTRY_ORG, project: process.env.SENTRY_PROJECT }],
    // Google Sign-In's config plugin requires the iOS URL scheme; omitted until the client id exists.
    ...(iosUrlScheme ? [['@react-native-google-signin/google-signin', { iosUrlScheme }] as [string, object]] : []),
  ],
  runtimeVersion: { policy: 'fingerprint' },
  updates: {
    enabled: !!easProjectId,
    ...(easProjectId ? { url: `https://u.expo.dev/${easProjectId}` } : {}),
    checkAutomatically: 'NEVER',
    fallbackToCacheTimeout: 0,
  },
  experiments: { typedRoutes: true, reactCompiler: true },
  extra: {
    eas: easProjectId ? { projectId: easProjectId } : undefined,
    // Google Sign-In on iOS needs the URL scheme baked into the build; the app hides the button without it.
    googleIos: Boolean(iosUrlScheme),
  },
});
