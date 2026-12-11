import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import TabsLayout from '@/app/(tabs)/_layout';
import Tests from '@/app/(tabs)/tests';
import { HeaderControls } from '@/features/home/header-controls';
import { apiFetch } from '@/lib/api';
import { storage } from '@/lib/storage';
import { useTheme } from '@/theme';

import { renderWithProviders } from './test-utils';

const mockPush = jest.fn();
const mockParams: { kind?: string } = {};
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), setParams: (p: { kind?: string }) => Object.assign(mockParams, p), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
// Native tabs render as plain text rows "<route>:<label>:<hidden>" so order/visibility can be asserted.
jest.mock('expo-router/native-tabs', () => {
  const { Text: T, View: V } = jest.requireActual('react-native');
  const NativeTabs = ({ children }: { children: unknown }) => <V testID="tabs">{children as never}</V>;
  const Label = ({ children }: { children: string }) => <T>{children}</T>;
  const Trigger = Object.assign(
    ({ name, hidden, children }: { name: string; hidden?: boolean; children: unknown }) => (
      <V testID={`tab-${name}`} accessibilityState={{ disabled: !!hidden }}>{children as never}</V>
    ),
    { Label, Icon: () => null },
  );
  NativeTabs.Trigger = Trigger;
  return { NativeTabs };
});
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, apiFetch: jest.fn() };
});
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const baseConfig = {
  minSupportedVersion: '0.0.1', latestVersion: '1.0.0', maintenance: { active: false, message: null },
  features: { googleLogin: false, otpLogin: true, askAi: true, storePurchases: false, liveCbt: true },
  googleClientIds: { android: null, ios: null, web: null }, supportEmail: null, privacyUrl: 'https://x/p', termsUrl: 'https://x/t', serverNow: '',
};
let navigation: unknown;
beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(mockParams)) delete (mockParams as Record<string, unknown>)[k];
  navigation = undefined;
  api.mockImplementation(async (path: string) => {
    if (path === '/config') return { ...baseConfig, ...(navigation ? { navigation } : {}) } as never;
    if (path.startsWith('/notifications')) return { notifications: [], unread: 3 } as never;
    if (path.startsWith('/exams')) return { exams: [], activeExamId: null } as never;
    if (path.startsWith('/attempts')) return { attempts: [], nextCursor: null } as never;
    return { tests: [] } as never;
  });
});

const tabRows = () => screen.getAllByTestId(/^tab-/).map((v) => `${v.props.testID.slice(4)}${v.props.accessibilityState?.disabled ? ':hidden' : ''}`);

describe('Bottom navigation (admin-controlled)', () => {
  it('defaults: Home, Tests, Performance, Profile — no Alerts tab', async () => {
    await renderWithProviders(<TabsLayout />);
    expect(await screen.findByText('Performance')).toBeTruthy();
    expect(tabRows()).toEqual(['index', 'tests', 'performance', 'profile']);
    expect(screen.queryByText('Alerts')).toBeNull();
  });

  it('follows the admin order and labels; a disabled item stays a hidden trigger; essentials are re-added', async () => {
    navigation = { testTabs: ['MOCK'], bottomTabs: [{ key: 'profile', label: 'Me' }, { key: 'home', label: 'Home' }] };
    await renderWithProviders(<TabsLayout />);
    expect(await screen.findByText('Me')).toBeTruthy();
    expect(tabRows()).toEqual(['profile', 'index', 'tests', 'performance:hidden']);
  });
});

describe('Tests screen tabs (admin-controlled)', () => {
  it('shows the admin order incl. Results, and Results lists the attempt history', async () => {
    navigation = { testTabs: ['PYQ', 'RESULTS', 'MOCK'], bottomTabs: [] };
    await renderWithProviders(<Tests />);
    await screen.findByText('Results');
    // Default tabs (incl. Results) render before the admin config arrives: wait for the config to apply.
    await waitFor(() => expect(screen.queryByText('Subject Tests')).toBeNull());
    expect(screen.queryByText('Live CBT')).toBeNull();
    const order = screen.getAllByText(/^(PYQ|Results|Full Mocks)$/).map((n) => n.props.children);
    expect(order).toEqual(['PYQ', 'Results', 'Full Mocks']);
    await act(async () => fireEvent.press(screen.getByText('Results')));
    expect(mockParams.kind).toBe('RESULTS');
  });

  it('a deep link to a disabled tab falls back to the first enabled tab', async () => {
    navigation = { testTabs: ['SUBJECT', 'MOCK'], bottomTabs: [] };
    mockParams.kind = 'LIVE';
    await renderWithProviders(<Tests />);
    await screen.findByText('Subject Tests', {}, { timeout: 5000 });
    expect(api).toHaveBeenCalledWith('/config', expect.anything());
    await waitFor(() => expect(screen.queryByText('Live CBT')).toBeNull());
  });
});

describe('Home header controls', () => {
  function Probe() {
    const t = useTheme();
    return <Text testID="probe">{`${t.name}|${t.textSize}|${t.typography.body.fontSize}`}</Text>;
  }
  it('bell shows the unread badge and opens Notifications', async () => {
    await renderWithProviders(<HeaderControls />);
    expect(await screen.findByText('3')).toBeTruthy();
    fireEvent.press(screen.getByTestId('header-bell'));
    expect(mockPush).toHaveBeenCalledWith('/notifications');
  });

  it('text size and theme apply app-wide and persist', async () => {
    await renderWithProviders(<><HeaderControls /><Probe /></>);
    const base = Number(screen.getByTestId('probe').props.children.split('|')[2]);
    await act(async () => fireEvent.press(screen.getByTestId('header-text-size')));
    await act(async () => fireEvent.press(screen.getByText('Large')));
    expect(screen.getByTestId('probe').props.children).toMatch(/\|lg\|/);
    expect(Number(screen.getByTestId('probe').props.children.split('|')[2])).toBe(Math.round(base * 1.125));
    expect(storage.getString('pref.textSize')).toBe('lg');
    await act(async () => fireEvent.press(screen.getByTestId('header-theme')));
    await act(async () => fireEvent.press(screen.getByText('Night')));
    expect(screen.getByTestId('probe').props.children).toMatch(/^dark\|/);
    expect(storage.getString('pref.theme')).toBe('dark');
  });
});
