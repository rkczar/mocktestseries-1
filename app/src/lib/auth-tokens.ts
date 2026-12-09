import type { AuthTokens } from '@mts/api-contracts';
import * as SecureStore from 'expo-secure-store';

/** Tokens live in SecureStore (Keychain / Keystore) with an in-memory mirror. */
const KEY = 'mts.tokens';
let current: AuthTokens | null | undefined;

export async function loadTokens(): Promise<AuthTokens | null> {
  if (current !== undefined) return current;
  const raw = await SecureStore.getItemAsync(KEY);
  try {
    current = raw ? (JSON.parse(raw) as AuthTokens) : null;
  } catch {
    current = null;
  }
  return current;
}

export async function saveTokens(tokens: AuthTokens): Promise<void> {
  current = tokens;
  await SecureStore.setItemAsync(KEY, JSON.stringify(tokens));
}

export async function clearTokens(): Promise<void> {
  current = null;
  await SecureStore.deleteItemAsync(KEY);
}
