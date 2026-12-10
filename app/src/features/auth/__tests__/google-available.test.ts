import type { ConfigResponse } from '@mts/api-contracts';
import { Platform } from 'react-native';

import { googleAvailable } from '../google';

const build = { googleIos: false };
jest.mock('expo-constants', () => ({ __esModule: true, default: { get expoConfig() { return { extra: build }; } } }));
jest.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: {} }), { virtual: true });

const cfg = (ids: Partial<ConfigResponse['googleClientIds']>) =>
  ({ features: { googleLogin: true }, googleClientIds: { android: null, ios: null, web: 'w', ...ids } }) as unknown as ConfigResponse;
const setOS = (os: 'ios' | 'android') => Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
const setIosBuild = (on: boolean) => (build.googleIos = on);

test('Android hides Google without an Android client id', () => {
  setOS('android');
  expect(googleAvailable(cfg({}))).toBe(false);
  expect(googleAvailable(cfg({ android: 'a' }))).toBe(true);
});

test('iOS needs both the client id and a build with the URL scheme', () => {
  setOS('ios');
  setIosBuild(false);
  expect(googleAvailable(cfg({ ios: 'i' }))).toBe(false);
  setIosBuild(true);
  expect(googleAvailable(cfg({}))).toBe(false);
  expect(googleAvailable(cfg({ ios: 'i' }))).toBe(true);
});

test('hidden when the server turns Google off', () => {
  setOS('android');
  expect(googleAvailable({ ...cfg({ android: 'a' }), features: { googleLogin: false } } as unknown as ConfigResponse)).toBe(false);
});
