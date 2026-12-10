import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Alert } from 'react-native';

import Profile from '@/app/(tabs)/profile';
import Home from '@/app/(tabs)/index';
import Exams from '@/app/exams';
import { ApiRequestError, apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockSignOut = jest.fn();
let mockStudent: Record<string, unknown> | null = null;
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), back: (...a: unknown[]) => mockBack(...a), replace: jest.fn() },
  useLocalSearchParams: () => ({}),
}));
jest.mock('expo-linking', () => ({ openURL: jest.fn() }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ student: mockStudent, signOut: mockSignOut }) }));
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, apiFetch: jest.fn() };
});
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const config = { supportEmail: 'help@example.in', privacyUrl: 'https://x/privacy', termsUrl: 'https://x/terms', features: { askAi: true, liveCbt: true } };
const ent = (full: boolean) => ({ hasFullAccess: full, plans: [], trialEligible: false });
const exam = (id: string, enrolled: boolean, extra: object = {}) => ({ id, slug: id, name: `Exam ${id}`, shortName: null, enrolled, examDate: null, examDateNote: null, ...extra });

beforeEach(() => {
  jest.clearAllMocks();
  mockStudent = { name: 'Asha Verma', mobile: '+919876543210', email: 'asha@example.in', studentId: 'MTS123' };
});

describe('Profile', () => {
  const route = (full: boolean) => api.mockImplementation(async (path: string) => (path === '/config' ? config : path === '/entitlements' ? ent(full) : Promise.reject(new Error(path))) as never);

  it('shows the signed-in student and a Free plan', async () => {
    route(false);
    await renderWithProviders(<Profile />);
    expect(screen.getByText('Dr. Asha Verma')).toBeTruthy();
    expect(screen.getByText('A')).toBeTruthy();
    expect(screen.getByText('+919876543210 · asha@example.in')).toBeTruthy();
    expect(screen.getByText('Student ID MTS123')).toBeTruthy();
    expect(await screen.findByText('Free plan')).toBeTruthy();
  });

  it('Premium Active when the server says full access', async () => {
    route(true);
    await renderWithProviders(<Profile />);
    expect(await screen.findByText('Active')).toBeTruthy();
  });

  it('falls back when the profile is sparse', async () => {
    mockStudent = { name: '', mobile: null, email: null, studentId: null };
    route(false);
    await renderWithProviders(<Profile />);
    expect(screen.getByText('Dr. Student')).toBeTruthy();
    expect(screen.getByText('D')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.queryByText(/^ID /)).toBeNull();
  });

  it('navigates to account screens', async () => {
    route(false);
    await renderWithProviders(<Profile />);
    for (const [label, path] of [['Edit profile', '/settings/account'], ['Devices', '/settings/devices'], ['Premium', '/premium'], ['Exams', '/exams'], ['Notifications', '/settings/notifications'], ['Appearance', '/settings/appearance'], ['Delete account', '/settings/delete-account']]) {
      await fireEvent.press(screen.getByText(label));
      expect(mockPush).toHaveBeenLastCalledWith(path);
    }
  });

  it('support and legal links use the server config', async () => {
    route(false);
    await renderWithProviders(<Profile />);
    expect(await screen.findByText('help@example.in')).toBeTruthy();
    await fireEvent.press(screen.getByText('Help & support'));
    expect(Linking.openURL).toHaveBeenCalledWith(expect.stringMatching(/^mailto:help@example\.in\?subject=/));
    await fireEvent.press(screen.getByText('Privacy policy'));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://x/privacy');
    await fireEvent.press(screen.getByText('Terms of service'));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://x/terms');
  });

  it('sign out asks first and only signs out on confirm', async () => {
    route(false);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await renderWithProviders(<Profile />);
    await fireEvent.press(screen.getByText('Sign out'));
    expect(alert).toHaveBeenCalledWith('Sign out?', expect.any(String), expect.any(Array));
    expect(mockSignOut).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    buttons.find((b) => b.text === 'Sign out')!.onPress!();
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    alert.mockRestore();
  });
});

describe('Exam selector', () => {
  it('splits enrolled and other exams', async () => {
    api.mockResolvedValue({ exams: [exam('e1', true, { examDateNote: 'Tentative' }), exam('e2', false)], activeExamId: 'e1' } as never);
    await renderWithProviders(<Exams />);
    expect(await screen.findByText('Your exams')).toBeTruthy();
    expect(screen.getByText('Exam e1')).toBeTruthy();
    expect(screen.getByText('Add an exam')).toBeTruthy();
    expect(screen.getByText('Enroll')).toBeTruthy();
  });

  it('choosing an enrolled exam switches without enrolling, then goes back', async () => {
    api.mockImplementation(async (path: string) => (path === '/exams' ? { exams: [exam('e1', true), exam('e2', true)], activeExamId: 'e1' } : { ok: true }) as never);
    await renderWithProviders(<Exams />);
    await fireEvent.press(await screen.findByText('Exam e2'));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(api).toHaveBeenCalledWith('/exams/active', expect.objectContaining({ method: 'PUT', body: { examId: 'e2' } }));
    expect(api).not.toHaveBeenCalledWith(expect.stringMatching(/enroll$/), expect.anything());
  });

  it('choosing a new exam enrolls first, then switches', async () => {
    api.mockImplementation(async (path: string) => (path === '/exams' ? { exams: [exam('e1', true), exam('e2', false)], activeExamId: 'e1' } : { ok: true }) as never);
    await renderWithProviders(<Exams />);
    await fireEvent.press(await screen.findByText('Exam e2'));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    const paths = api.mock.calls.map((c) => c[0]);
    expect(paths.indexOf('/exams/e2/enroll')).toBeGreaterThan(-1);
    expect(paths.indexOf('/exams/e2/enroll')).toBeLessThan(paths.indexOf('/exams/active'));
  });

  it('a refused switch stays on the screen and shows why', async () => {
    api.mockImplementation(async (path: string) => {
      if (path === '/exams') return { exams: [exam('e1', true), exam('e2', true)], activeExamId: 'e1' } as never;
      throw new ApiRequestError(403, 'FORBIDDEN', 'Enroll in this exam first.', false);
    });
    await renderWithProviders(<Exams />);
    await fireEvent.press(await screen.findByText('Exam e2'));
    expect(await screen.findByText('Enroll in this exam first.')).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('load error shows retry', async () => {
    api.mockRejectedValue(new ApiRequestError(500, 'INTERNAL', 'Server error.', true));
    await renderWithProviders(<Exams />);
    expect(await screen.findByText('Server error.')).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
  });
});

describe('Home (dashboard) extra states', () => {
  const dash = (o: object) => ({
    exam: null, countdown: { status: 'TBA', days: null, label: 'Exam date to be announced' },
    stats: { testsCompleted: 0, accuracyPercent: null, averageScorePercent: null, streakDays: 0 },
    recent: [], premium: { hasFullAccess: false, plans: [], trialEligible: false }, ...o,
  });
  const route = (d: object, ex = { exams: [exam('e1', true)], activeExamId: 'e1' }) =>
    api.mockImplementation(async (path: string) => (path === '/exams' ? ex : path.startsWith('/dashboard') ? d : Promise.reject(new Error(path))) as never);

  it('new student: TBA countdown, em-dash accuracy, empty recent prompt', async () => {
    route(dash({}));
    await renderWithProviders(<Home />);
    expect(await screen.findByText('Date TBA')).toBeTruthy();
    expect(screen.getAllByText('—')).toHaveLength(2); // countdown days + accuracy
    expect(screen.getByText(/No attempts yet/)).toBeTruthy();
  });

  it('in-progress attempt gets a Resume card', async () => {
    route(dash({ recent: [{ attemptId: 'run1', title: 'Mock 4', kind: 'MOCK', status: 'IN_PROGRESS', score: null, maxScore: null, submittedAt: null }] }));
    await renderWithProviders(<Home />);
    await fireEvent.press(await screen.findByLabelText('Resume'));
    expect(mockPush).toHaveBeenCalledWith('/attempt/run1');
  });

  it('series tiles open the tests tab preselected', async () => {
    route(dash({}));
    await renderWithProviders(<Home />);
    await fireEvent.press(await screen.findByLabelText(/^Subject Tests/));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/tests', params: { kind: 'SUBJECT' } });
  });

  it('no exam chosen: dashboard is requested without examId and the chip asks to choose', async () => {
    route(dash({ countdown: null }), { exams: [exam('e2', false)], activeExamId: null } as never);
    await renderWithProviders(<Home />);
    expect(await screen.findByText('Choose your exam')).toBeTruthy();
    await waitFor(() => expect(api).toHaveBeenCalledWith('/dashboard', expect.anything()));
    await fireEvent.press(screen.getByLabelText('Active exam: none selected'));
    expect(mockPush).toHaveBeenCalledWith('/exams');
  });
});
