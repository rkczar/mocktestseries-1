import type { ConfigResponse } from '@mts/api-contracts';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Native Google Sign-In (@react-native-google-signin/google-signin, needs a dev/production
 * build — not Expo Go). Loaded lazily so a build without the native module still boots.
 * Returns the Google ID token, or null when the user cancelled.
 */
function lib(): typeof import('@react-native-google-signin/google-signin') | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy: the native module is absent in Expo Go
    return require('@react-native-google-signin/google-signin');
  } catch {
    return null;
  }
}

export function googleAvailable(cfg: ConfigResponse | undefined): boolean {
  if (!cfg?.features.googleLogin || !cfg.googleClientIds.web) return false;
  // Android needs its own OAuth client (package + SHA-1), else Google returns DEVELOPER_ERROR.
  if (Platform.OS === 'android' && !cfg.googleClientIds.android) return false;
  // iOS crashes on sign-in if this build lacks the URL scheme, whatever the server says.
  if (Platform.OS === 'ios' && (!cfg.googleClientIds.ios || Constants.expoConfig?.extra?.googleIos !== true)) return false;
  return lib() !== null;
}

export async function googleIdToken(cfg: ConfigResponse): Promise<string | null> {
  const g = lib();
  if (!g) throw new Error('Google sign-in is not available in this build.');
  g.GoogleSignin.configure({ webClientId: cfg.googleClientIds.web ?? undefined, iosClientId: cfg.googleClientIds.ios ?? undefined });
  if (Platform.OS === 'android') await g.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  try {
    const res = await g.GoogleSignin.signIn();
    if (!g.isSuccessResponse(res)) return null;
    if (!res.data.idToken) throw new Error('Google did not return an ID token.');
    return res.data.idToken;
  } catch (e) {
    if (g.isErrorWithCode(e) && (e.code === g.statusCodes.SIGN_IN_CANCELLED || e.code === g.statusCodes.IN_PROGRESS)) return null;
    throw e;
  }
}

export async function googleSignOut(): Promise<void> {
  try {
    await lib()?.GoogleSignin.signOut();
  } catch {
    /* not signed in with Google */
  }
}
