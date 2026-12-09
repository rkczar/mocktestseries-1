import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';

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
    await Notifications.setNotificationChannelAsync('default', { name: 'General', importance: AndroidImportance.DEFAULT });
  }
  let granted = await pushPermissionGranted();
  if (!granted) {
    const req = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } });
    granted = req.granted;
  }
  if (!granted) return 'denied';
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return 'unsupported';
  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await apiFetch('/push-tokens', { method: 'POST', body: { token, platform: PLATFORM, installId: getInstallId() } });
    storage.set(PUSH_PREF, 'on');
    return 'registered';
  } catch {
    return 'error';
  }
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
