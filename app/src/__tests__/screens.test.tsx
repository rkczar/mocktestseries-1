import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import Home from '@/app/(tabs)/index';
import Login from '@/app/(auth)/login';
import Verify from '@/app/(auth)/verify';
import { ApiRequestError, apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

const mockPush = jest.fn();
const mockSignIn = jest.fn();
// The WhatsApp button reads /config; these tests stub apiFetch call-by-call, so keep it off here.
jest.mock('@/features/auth/whatsapp', () => ({ ...jest.requireActual('@/features/auth/whatsapp'), useWhatsAppOtp: () => false }));
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({ mobile: '9876543210', resendAfter: '30', channel: 'SMS' }),
}));
jest.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ signIn: mockSignIn, student: { name: 'Asha Verma' } }),
}));
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, apiFetch: jest.fn() };
});
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const config = {
  minSupportedVersion: '0.0.1', latestVersion: '1.0.0', maintenance: { active: false, message: null },
  features: { googleLogin: false, otpLogin: true, askAi: true, storePurchases: false, liveCbt: true },
  googleClientIds: { android: null, ios: null, web: null }, supportEmail: null, privacyUrl: 'https://x/p', termsUrl: 'https://x/t', serverNow: '',
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Login (OTP send)', () => {
  beforeEach(() => api.mockImplementation(async (path: string) => (path === '/config' ? config : { sent: true, resendAfterSeconds: 45, channel: 'SMS' }) as never));

  it('rejects an invalid number without calling the API', async () => {
    await renderWithProviders(<Login />);
    await fireEvent.changeText(screen.getByTestId('mobile-input'), '12345');
    await fireEvent.press(screen.getByTestId('send-otp'));
    expect(await screen.findByText('Enter a valid 10-digit Indian mobile number.')).toBeTruthy();
    expect(api).not.toHaveBeenCalledWith('/auth/otp/send', expect.anything());
  });

  it('sends a normalized number and opens verify', async () => {
    await renderWithProviders(<Login />);
    await fireEvent.changeText(screen.getByTestId('mobile-input'), '+91 98765 43210');
    await fireEvent.press(screen.getByTestId('send-otp'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: '/verify', params: { mobile: '9876543210', purpose: 'login', name: '', signUp: '1', resendAfter: '45', channel: 'SMS' } }));
    expect(api).toHaveBeenCalledWith('/auth/otp/send', expect.objectContaining({ method: 'POST', auth: false, body: expect.objectContaining({ mobile: '9876543210' }) }));
  });
});

describe('Verify (OTP)', () => {
  it('requires 6 digits', async () => {
    await renderWithProviders(<Verify />);
    await fireEvent.changeText(screen.getByTestId('otp-input'), '123');
    await fireEvent.press(screen.getByTestId('verify-otp'));
    expect(await screen.findByText('Enter the 6-digit code.')).toBeTruthy();
    expect(api).not.toHaveBeenCalled();
  });

  it('auto-submits on 6 digits and shows the server error', async () => {
    api.mockRejectedValueOnce(new ApiRequestError(400, 'OTP_INVALID', 'That code is incorrect.', false));
    await renderWithProviders(<Verify />);
    await fireEvent.changeText(screen.getByTestId('otp-input'), '123456');
    expect(await screen.findByText('That code is incorrect.')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/auth/otp/verify', expect.objectContaining({ body: expect.objectContaining({ mobile: '9876543210', code: '123456' }) }));
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it('signs in on success', async () => {
    const auth = { tokens: {}, student: {}, isNewStudent: false, needsProfile: false };
    api.mockResolvedValueOnce(auth as never);
    await renderWithProviders(<Verify />);
    await fireEvent.changeText(screen.getByTestId('otp-input'), '654321');
    await waitFor(() => expect(mockSignIn).toHaveBeenCalledWith(auth));
  });
});

describe('Home', () => {
  it('renders greeting, countdown, stats and recent attempts from the API', async () => {
    api.mockImplementation(async (path: string) => {
      if (path === '/exams') return { exams: [{ id: 'e1', slug: 'ruhs-mo', name: 'RUHS Medical Officer', shortName: 'RUHS MO', enrolled: true, examDate: null, examDateNote: null }], activeExamId: 'e1' } as never;
      if (path.startsWith('/dashboard')) {
        expect(path).toBe('/dashboard?examId=e1');
        return {
          exam: null,
          countdown: { status: 'UPCOMING', days: 42, label: 'Exam on 20 Jan 2027' },
          stats: { testsCompleted: 7, accuracyPercent: 68.4, averageScorePercent: 60, streakDays: 3 },
          recent: [{ attemptId: 'a1', title: 'Full Mock 3', kind: 'MOCK', status: 'SUBMITTED', score: 120, maxScore: 200, submittedAt: '2026-12-01T10:00:00Z' }],
          premium: { hasFullAccess: false, plans: [], trialEligible: true },
        } as never;
      }
      throw new Error(`unexpected ${path}`);
    });
    await renderWithProviders(<Home />);
    expect(screen.getByText('Welcome, Doctor')).toBeTruthy();
    expect(screen.getByText('Asha Verma')).toBeTruthy();
    expect(await screen.findByText('42')).toBeTruthy();
    expect(screen.getByText('68.4%')).toBeTruthy();
    expect(screen.getByText('Full Mock 3')).toBeTruthy();
    expect(screen.getByText('Free trial available')).toBeTruthy();
    await fireEvent.press(screen.getByText('Full Mock 3'));
    expect(mockPush).toHaveBeenCalledWith('/results/a1');
  });

  it('shows an error state with retry when the dashboard fails', async () => {
    api.mockImplementation(async (path: string) => {
      if (path === '/exams') return { exams: [], activeExamId: null } as never;
      throw new ApiRequestError(0, 'NETWORK', 'No internet connection. Check your network and try again.', true);
    });
    await renderWithProviders(<Home />);
    expect(await screen.findByText("You're offline")).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
  });
});
