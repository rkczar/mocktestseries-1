import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { createMMKV } from 'react-native-mmkv';

/**
 * Encrypted MMKV for NON-secret caches (query cache, preferences, drafts).
 * Tokens never go here — they live in SecureStore (see auth-tokens.ts).
 * The MMKV encryption key itself is kept in SecureStore.
 */
const KEY_NAME = 'mts.mmkvKey';

function encryptionKey(): string {
  let key = SecureStore.getItem(KEY_NAME);
  if (!key) {
    // AES-256 takes a key of at most 32 bytes: 32 hex chars = 128 random bits.
    key = Array.from(Crypto.getRandomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
    SecureStore.setItem(KEY_NAME, key);
  }
  return key;
}

export const storage = createMMKV({ id: 'mts-app', encryptionKey: encryptionKey(), encryptionType: 'AES-256' });
