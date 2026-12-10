import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';

import { safeAppPath } from '@/features/app/deep-link';
import { apiFetch } from '@/lib/api';
import { PLATFORM } from '@/lib/env';
import { getInstallId } from '@/lib/install-id';
import { storage } from '@/lib/storage';

export const PUSH_PREF = 'pref.push'; // user's in-app toggle: 'on' | 'off'

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: true }),
});

export type PushResult = 'registered' | 'denied' | 'unsupported' | 'error';

export async function pushPermissionGranted(): Promise<boolean> {
  const p = await Notifications.getPermissionsAsync();
  return p.granted || p.ios?.status === IosAuthorizationStatus.PROVISIONAL;
}

/**
 * Ask permission (only when the user opts in), get the Expo push token and register it.
 * Expo push token needs the EAS projectId (set by `eas init` in app config extra.eas.projectId).
 */
export async function enablePush(): Promise<PushResult> {
  if (!Device.isDevice) return 'unsupported';
  if (Platform.OS === 'android') {
    // Android 13+: the permission prompt only appears once a channel exists.
    await Notifications.setNotificationChannelAsync('default', { name: 'General', importance: AndroidImportance.HIGH });
  }
  let granted = await pushPermissionGranted();
  if (!granted) {
    const req = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } });
    granted = req.granted;
  }
  if (!granted) return 'denied';
  try {
    await registerToken();
    storage.set(PUSH_PREF, 'on');
    return 'registered';
  } catch (e) {
    return e instanceof Error && e.message === 'NO_PROJECT_ID' ? 'unsupported' : 'error';
  }
}

/** Expo push token (Expo forwards to FCM/APNs) → POST /push-tokens (upsert; supersedes this install's old token). */
async function registerToken(devicePushToken?: Notifications.DevicePushToken): Promise<void> {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) throw new Error('NO_PROJECT_ID');
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId, devicePushToken });
  await apiFetch('/push-tokens', { method: 'POST', body: { token, platform: PLATFORM, installId: getInstallId() } });
}

export async function disablePush(): Promise<void> {
  storage.set(PUSH_PREF, 'off');
  await apiFetch('/push-tokens', { method: 'DELETE', body: { installId: getInstallId() } }).catch(() => undefined);
}

/** On sign-in: refresh the token silently if the user already opted in (never prompts). */
export async function syncPushToken(): Promise<void> {
  if (storage.getString(PUSH_PREF) !== 'on') return;
  if (await pushPermissionGranted()) await enablePush();
}

/**
 * While signed in: re-register when FCM/APNs rolls the token, and open the
 * notification's link on tap (cold start included). Returns a cleanup.
 */
export function startPushListeners(onTap: (link: string) => void): () => void {
  const tokenSub = Notifications.addPushTokenListener((devicePushToken) => {
    // Pass the new device token through: calling getDevicePushTokenAsync here would re-fire this listener.
    if (storage.getString(PUSH_PREF) === 'on') void registerToken(devicePushToken).catch(() => undefined);
  });
  const handle = (r: Notifications.NotificationResponse | null) => {
    if (!r || r.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const data = r.notification.request.content.data as { link?: unknown; notificationId?: unknown } | undefined;
    if (typeof data?.notificationId === 'string') void apiFetch('/notifications/read', { method: 'POST', body: { ids: [data.notificationId] } }).catch(() => undefined);
    // Payload is untrusted: only allowlisted in-app paths, never a URL or other scheme.
    onTap(safeAppPath(data?.link) ?? '/notifications');
    void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
  };
  void Notifications.getLastNotificationResponseAsync().then(handle).catch(() => undefined);
  const tapSub = Notifications.addNotificationResponseReceivedListener(handle);
  return () => {
    tokenSub.remove();
    tapSub.remove();
  };
}
