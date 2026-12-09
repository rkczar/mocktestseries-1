import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

export const API_ORIGIN = (process.env.EXPO_PUBLIC_API_BASE_URL || 'https://mocktestseries.in').replace(/\/+$/, '');
export const SENTRY_DSN = process.env.EXPO_PUBLIC_SENTRY_DSN || '';
export const APP_VERSION = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '0.0.0';
export const PLATFORM: 'android' | 'ios' = Platform.OS === 'ios' ? 'ios' : 'android';

/** Semver-ish compare of dotted numeric versions: -1, 0, 1. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}
