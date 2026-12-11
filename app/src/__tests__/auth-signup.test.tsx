// AUTH-OTP-NAMELESS / AUTH-OTP-SIGNUP: the app creates accounts only through Create account (name first).
import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import Login from '@/app/(auth)/login';
import Verify from '@/app/(auth)/verify';
import { isFullName } from '@/features/auth/otp';
import { ApiRequestError, apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockSignIn = jest.fn();
let mockParams: Record<string, string> = {};
// The WhatsApp button reads /config; these tests stub apiFetch call-by-call, so keep it off here.
jest.mock('@/features/auth/whatsapp', () => ({ ...jest.requireActual('@/features/auth/whatsapp'), useWhatsAppOtp: () => false }));
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), replace: (...a: unknown[]) => mockReplace(...a) },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ signIn: mockSignIn }) }));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const config = (otpSignUp = true) => ({
  minSupportedVersion: '0.0.1', latestVersion: '1.0.0', maintenance: { active: false, message: null },
  features: { googleLogin: false, otpLogin: true, otpSignUp, askAi: true, storePurchases: false, liveCbt: true },
  googleClientIds: { android: null, ios: null, web: null }, supportEmail: null, privacyUrl: 'https://x/p', termsUrl: 'https://x/t', serverNow: '',
});
const sent = { sent: true, resendAfterSeconds: 45, channel: 'SMS' };

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
});

describe('isFullName', () => {
  it('matches the server rule (2–80 after collapsing spaces)', () => {
    expect(isFullName(' A ')).toBe(false);
    expect(isFullName('  Asha   Verma ')).toBe(true);
    expect(isFullName('x'.repeat(80))).toBe(true);
    expect(isFullName('x'.repeat(81))).toBe(false);
  });
});

describe('Create account', () => {
  it('requires a name before any code is sent', async () => {
    api.mockImplementation(async (p: string) => (p === '/config' ? config() : sent) as never);
    await renderWithProviders(<Login />);
    await fireEvent.press(await screen.findByTestId('switch-mode'));
    await fireEvent.changeText(screen.getByTestId('mobile-input'), '9876543210');
    await fireEvent.press(screen.getByTestId('send-otp'));
    expect(await screen.findByText('Enter your full name (2–80 characters).')).toBeTruthy();
    expect(api).not.toHaveBeenCalledWith('/auth/otp/send', expect.anything());
  });

  it('sends purpose=register with the normalised name and carries both to verify', async () => {
    api.mockImplementation(async (p: string) => (p === '/config' ? config() : sent) as never);
    await renderWithProviders(<Login />);
    await fireEvent.press(await screen.findByTestId('switch-mode'));
    await fireEvent.changeText(screen.getByTestId('name-input'), '  Asha   Verma ');
    await fireEvent.changeText(screen.getByTestId('mobile-input'), '9876543210');
    await fireEvent.press(screen.getByTestId('send-otp'));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/auth/otp/send', expect.objectContaining({ body: expect.objectContaining({ purpose: 'register', name: 'Asha Verma' }) }))
    );
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/verify', params: expect.objectContaining({ purpose: 'register', name: 'Asha Verma' }) });
  });

  it('hides Create account when sign-up is closed (sign-in still works)', async () => {
    api.mockImplementation(async (p: string) => (p === '/config' ? config(false) : sent) as never);
    await renderWithProviders(<Login />);
    await screen.findByTestId('mobile-input');
    await waitFor(() => expect(screen.queryByTestId('switch-mode')).toBeNull());
    expect(screen.queryByTestId('name-input')).toBeNull();
  });

  it('phone sign-in off, sign-up open: Create account form only (QA20-F1)', async () => {
    api.mockImplementation(async (p: string) => (p === '/config' ? { ...config(), features: { ...config().features, otpLogin: false } } : sent) as never);
    await renderWithProviders(<Login />);
    expect(await screen.findByTestId('name-input')).toBeTruthy();
    expect(screen.queryByTestId('switch-mode')).toBeNull();
  });

  it('shows the name error under the name field', async () => {
    api.mockImplementation(async (p: string) => (p === '/config' ? config() : sent) as never);
    await renderWithProviders(<Login />);
    await fireEvent.press(await screen.findByTestId('switch-mode'));
    await fireEvent.press(screen.getByTestId('send-otp'));
    expect(await screen.findByText('Enter your full name (2–80 characters).')).toBeTruthy();
    expect(screen.getByTestId('mobile-input').props.accessibilityHint ?? '').not.toMatch(/full name/);
  });

  it("shows the server's name error under the name field (QA21-F4)", async () => {
    api.mockImplementation(async (p: string) => {
      if (p === '/config') return config() as never;
      throw new ApiRequestError(400, 'VALIDATION', 'Enter your full name (2–80 characters).', false);
    });
    await renderWithProviders(<Login />);
    await fireEvent.press(await screen.findByTestId('switch-mode'));
    await fireEvent.changeText(screen.getByTestId('name-input'), '12');
    await fireEvent.changeText(screen.getByTestId('mobile-input'), '9876543210');
    await fireEvent.press(screen.getByTestId('send-otp'));
    expect(await screen.findByText('Enter your full name (2–80 characters).')).toBeTruthy();
    expect(screen.getByTestId('name-input')).toBeTruthy();
  });

  it('opens in Create account mode from verify, number filled in', async () => {
    mockParams = { mode: 'register', mobile: '9876543210' };
    api.mockImplementation(async (p: string) => (p === '/config' ? config() : sent) as never);
    await renderWithProviders(<Login />);
    expect(await screen.findByTestId('name-input')).toBeTruthy();
    expect(screen.getByTestId('mobile-input').props.value).toBe('9876543210');
  });
});

describe('Verify', () => {
  it('sign-in with no account: shows the message and a Create account button', async () => {
    mockParams = { mobile: '9876543210', purpose: 'login' };
    api.mockRejectedValueOnce(new ApiRequestError(404, 'NOT_FOUND', 'No account is linked to this mobile number. Please create a new account.', false));
    await renderWithProviders(<Verify />);
    await fireEvent.changeText(screen.getByTestId('otp-input'), '123456');
    expect(await screen.findByText(/No account is linked/)).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/auth/otp/verify', expect.objectContaining({ body: expect.objectContaining({ purpose: 'login', name: undefined }) }));
    await fireEvent.press(screen.getByTestId('create-account'));
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/login', params: { mode: 'register', mobile: '9876543210' } });
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it('sign-in with no account while sign-up is closed: no Create account button', async () => {
    mockParams = { mobile: '9876543210', purpose: 'login', signUp: '0' };
    api.mockRejectedValueOnce(new ApiRequestError(404, 'NOT_FOUND', 'No account is linked to this mobile number. Please create a new account.', false));
    await renderWithProviders(<Verify />);
    await fireEvent.changeText(screen.getByTestId('otp-input'), '123456');
    expect(await screen.findByText(/No account is linked/)).toBeTruthy();
    expect(screen.queryByTestId('create-account')).toBeNull();
  });

  it('register: sends purpose and name with the code', async () => {
    mockParams = { mobile: '9876543210', purpose: 'register', name: 'Asha Verma' };
    api.mockResolvedValueOnce({ tokens: {}, student: {}, isNewStudent: true, needsProfile: false } as never);
    await renderWithProviders(<Verify />);
    await fireEvent.changeText(screen.getByTestId('otp-input'), '654321');
    await waitFor(() => expect(mockSignIn).toHaveBeenCalled());
    expect(api).toHaveBeenCalledWith('/auth/otp/verify', expect.objectContaining({ body: expect.objectContaining({ purpose: 'register', name: 'Asha Verma', code: '654321' }) }));
  });
});
