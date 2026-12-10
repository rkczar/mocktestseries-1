import { useEffect as mockUseEffect } from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import * as WebBrowser from 'expo-web-browser';

import NotificationSettings from '@/app/settings/notifications';
import { openLink, safeAppPath } from '@/features/app/deep-link';
import { PUSH_PREF, disablePush, enablePush, startPushListeners } from '@/features/app/push';
import { apiFetch } from '@/lib/api';
import { storage } from '@/lib/storage';

import { renderWithProviders } from './test-utils';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a) }, useFocusEffect: (cb: () => void) => mockUseEffect(cb, []) }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { eas: { projectId: 'proj-1' } } } } }));
const mockListeners: { token?: (t: unknown) => void; tap?: (r: unknown) => void } = {};
let mockLastResponse: unknown = null;
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  AndroidImportance: { DEFAULT: 3, HIGH: 4 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  getExpoPushTokenAsync: jest.fn(async (o: { devicePushToken?: { data: string } }) => ({ data: `ExponentPushToken[${o.devicePushToken?.data ?? 'first'}]` })),
  addPushTokenListener: (fn: (t: unknown) => void) => ((mockListeners.token = fn), { remove: jest.fn() }),
  addNotificationResponseReceivedListener: (fn: (r: unknown) => void) => ((mockListeners.tap = fn), { remove: jest.fn() }),
  getLastNotificationResponseAsync: jest.fn(async () => mockLastResponse),
  clearLastNotificationResponseAsync: jest.fn(async () => undefined),
}));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;
const response = (data: object, actionIdentifier = 'expo.modules.notifications.actions.DEFAULT') => ({ actionIdentifier, notification: { request: { content: { data } } } });

beforeEach(() => {
  jest.clearAllMocks();
  storage.remove(PUSH_PREF);
  mockLastResponse = null;
  api.mockResolvedValue({} as never);
});

describe('push registration', () => {
  it('enablePush registers the Expo token for this install and remembers the opt-in', async () => {
    await expect(enablePush()).resolves.toBe('registered');
    expect(api).toHaveBeenCalledWith('/push-tokens', { method: 'POST', body: { token: 'ExponentPushToken[first]', platform: expect.any(String), installId: 'test-install-id' } });
    expect(storage.getString(PUSH_PREF)).toBe('on');
  });

  it('denied permission → no registration', async () => {
    (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValueOnce({ granted: false });
    (Notifications.requestPermissionsAsync as jest.Mock).mockResolvedValueOnce({ granted: false });
    await expect(enablePush()).resolves.toBe('denied');
    expect(api).not.toHaveBeenCalled();
  });

  it('disablePush unregisters this install', async () => {
    await disablePush();
    expect(storage.getString(PUSH_PREF)).toBe('off');
    expect(api).toHaveBeenCalledWith('/push-tokens', { method: 'DELETE', body: { installId: 'test-install-id' } });
  });

  it('a rolled device token is re-registered only while opted in (and passed through, no loop)', async () => {
    const stop = startPushListeners(jest.fn());
    mockListeners.token!({ type: 'android', data: 'rolled' });
    await waitFor(() => expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled());
    storage.set(PUSH_PREF, 'on');
    mockListeners.token!({ type: 'android', data: 'rolled' });
    await waitFor(() => expect(api).toHaveBeenCalledWith('/push-tokens', expect.objectContaining({ method: 'POST', body: expect.objectContaining({ token: 'ExponentPushToken[rolled]' }) })));
    expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'proj-1', devicePushToken: { type: 'android', data: 'rolled' } });
    stop();
  });
});

describe('notification taps / deep links', () => {
  it('a tap opens the link, marks the item read and clears the response', async () => {
    const onTap = jest.fn();
    startPushListeners(onTap)();
    mockListeners.tap!(response({ link: '/results/att1', notificationId: 'd1' }));
    expect(onTap).toHaveBeenCalledWith('/results/att1');
    expect(api).toHaveBeenCalledWith('/notifications/read', { method: 'POST', body: { ids: ['d1'] } });
    expect(Notifications.clearLastNotificationResponseAsync).toHaveBeenCalled();
  });

  it('cold start: the launching notification is handled; no link → Alerts tab; non-default actions ignored', async () => {
    const onTap = jest.fn();
    mockLastResponse = response({});
    startPushListeners(onTap)();
    await waitFor(() => expect(onTap).toHaveBeenCalledWith('/notifications'));
    mockListeners.tap!(response({ link: '/premium' }, 'dismiss'));
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('push taps only follow allowlisted in-app paths (URLs, schemes, traversal → Alerts tab)', () => {
    const onTap = jest.fn();
    startPushListeners(onTap)();
    for (const link of ['https://evil.example/x', 'http://evil.example', 'javascript:alert(1)', 'mts://results/1', '//evil.example/results', '/student/dashboard', '/results/../../x', '/results/a:b', 42])
      mockListeners.tap!(response({ link }));
    mockListeners.tap!(response({ link: '/premium' }));
    expect(onTap.mock.calls.map((c) => c[0])).toEqual([...Array(9).fill('/notifications'), '/premium']);
    expect(safeAppPath('/test/LIVE/m1')).toBe('/test/LIVE/m1');
    expect(safeAppPath('/results\\..')).toBeNull();
  });

  it('openLink: app routes in-app, everything else in the browser', () => {
    openLink('/results/a1');
    openLink('/test/LIVE/m1');
    openLink('/notifications');
    openLink('/premium');
    expect(mockPush.mock.calls.map((c) => c[0])).toEqual(['/results/a1', '/test/LIVE/m1', '/notifications', '/premium']);
    openLink('/student/dashboard');
    openLink('https://example.in/x');
    openLink('http://example.in/plain');
    openLink('/resultsfoo');
    openLink(null);
    expect(mockPush).toHaveBeenCalledTimes(4);
    expect((WebBrowser.openBrowserAsync as jest.Mock).mock.calls.map((c) => c[0])).toEqual([expect.stringMatching(/\/student\/dashboard$/), 'https://example.in/x', expect.stringMatching(/http:\/\/example\.in\/plain$/), expect.stringMatching(/\/resultsfoo$/)]);
  });
});

describe('notification preferences', () => {
  it('shows the server categories when push is on and saves a toggle', async () => {
    storage.set(PUSH_PREF, 'on');
    const prefs = { examAnnouncements: true, testReminders: true, results: true, premiumAccess: false };
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => (path === '/notifications/preferences' ? (init?.method === 'PUT' ? { ...prefs, ...(init.body as object) } : prefs) : {}) as never);
    await renderWithProviders(<NotificationSettings />);
    const results = await screen.findByLabelText('Results');
    await waitFor(() => expect(results.props.value).toBe(true));
    expect(screen.getByLabelText('Premium and access').props.value).toBe(false);
    await act(async () => fireEvent(results, 'valueChange', false));
    expect(api).toHaveBeenCalledWith('/notifications/preferences', { method: 'PUT', body: { results: false } });
    await waitFor(() => expect(screen.getByLabelText('Results').props.value).toBe(false));
  });

  it('hides categories while push is off', async () => {
    await renderWithProviders(<NotificationSettings />);
    expect(screen.queryByLabelText('Results')).toBeNull();
  });
});
