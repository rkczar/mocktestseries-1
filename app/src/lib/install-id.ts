import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

const KEY = 'mts.installId';
let cached: string | null = null;

/** Stable random id for this install (survives restarts, reset on reinstall). */
export function getInstallId(): string {
  if (cached) return cached;
  let id = SecureStore.getItem(KEY);
  if (!id) {
    id = Crypto.randomUUID();
    SecureStore.setItem(KEY, id);
  }
  cached = id;
  return id;
}
