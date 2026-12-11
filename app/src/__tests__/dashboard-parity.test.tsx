/// <reference types="jest" />
import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import Home from '@/app/(tabs)/index';
import Profile from '@/app/(tabs)/profile';
import { resolveBlocks } from '@/features/home/blocks';
import { apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

const mockOpen = jest.fn();
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() } }));
jest.mock('expo-linking', () => ({ openURL: (...a: unknown[]) => mockOpen(...a) }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: (...a: unknown[]) => mockOpen(...a) }));
jest.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ student: { name: 'Asha' }, signOut: jest.fn() }) }));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const stats = { testsCompleted: 4, accuracyPercent: 62.5, averageScorePercent: null, streakDays: 3 };
const dash = { exam: null, countdown: null, recent: [], stats, premium: { hasFullAccess: false, plans: [], trialEligible: false } };

beforeEach(() => jest.clearAllMocks());

test('resolveBlocks keeps the admin order, drops hidden/unknown ids and shows the plan card once', () => {
  expect(resolveBlocks(['weak-topics', 'install-app', 'access-status', 'premium-upgrade', 'mock-tests'])).toEqual(['weak-topics', 'access-status', 'mock-tests']);
  expect(resolveBlocks([])).toEqual([]);
  expect(resolveBlocks(undefined)[0]).toBe('access-status');
});

test('home renders only the server-visible blocks, in the server order', async () => {
  api.mockImplementation(async (path: string) =>
    (path === '/exams' ? { exams: [], activeExamId: 'e1' } : path === '/config' ? { telegramUrl: null } : { ...dash, layout: ['previous-year-papers', 'performance-summary'] }) as never,
  );
  await renderWithProviders(<Home />);
  expect(await screen.findByText('Previous Years')).toBeTruthy();
  expect(screen.getByText('Tests completed')).toBeTruthy();
  expect(screen.queryByText('Full Mocks')).toBeNull();
  expect(screen.queryByText('Subject Tests')).toBeNull();
  expect(screen.queryByText('Recent activity')).toBeNull();
});

test('profile shows website support, legal and telegram links from /config', async () => {
  api.mockImplementation(async (path: string) =>
    (path === '/config'
      ? { supportEmail: 'help@x.in', supportWhatsapp: { href: 'https://wa.me/91', label: 'Chat with Us' }, telegramUrl: 'https://t.me/c', privacyUrl: 'https://x/privacy', termsUrl: 'https://x/terms', refundUrl: 'https://x/refund-policy' }
      : path === '/exams' ? { exams: [], activeExamId: null } : { hasFullAccess: false, plans: [] }) as never,
  );
  await renderWithProviders(<Profile />);
  fireEvent.press(await screen.findByText('Chat with Us'));
  expect(mockOpen).toHaveBeenCalledWith('https://wa.me/91');
  fireEvent.press(screen.getByText('Refund policy'));
  expect(mockOpen).toHaveBeenCalledWith('https://x/refund-policy');
  fireEvent.press(screen.getByText('Telegram channel'));
  expect(mockOpen).toHaveBeenCalledWith('https://t.me/c');
  await waitFor(() => expect(screen.getByText('Privacy policy')).toBeTruthy());
});
