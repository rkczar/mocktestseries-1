import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import Login from '@/app/(auth)/login';
import { ApiRequestError, apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

// Both sign-in methods on one screen, each independent of the other.
const mockPush = jest.fn();
const mockSignIn = jest.fn();
const mockGoogleToken = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), replace: jest.fn() }, useLocalSearchParams: () => ({}) }));
jest.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ signIn: mockSignIn }) }));
jest.mock('@/features/auth/google', () => ({ googleAvailable: () => true, googleIdToken: () => mockGoogleToken() }));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const config = {
  minSupportedVersion: '0.0.1', latestVersion: '1.0.0', maintenance: { active: false, message: null },
  features: { googleLogin: true, otpLogin: true, askAi: true, storePurchases: false, liveCbt: true },
  googleClientIds: { android: 'a', ios: 'i', web: 'w' }, supportEmail: null, privacyUrl: 'https://x/p', termsUrl: 'https://x/t', serverNow: '',
};
const tokens = { accessToken: 'at', refreshToken: 'rt' };

beforeEach(() => {
  jest.clearAllMocks();
  api.mockImplementation(async (path: string) => {
    if (path === '/config') return config as never;
    if (path === '/auth/otp/send') return { sent: true, resendAfterSeconds: 30, channel: 'SMS' } as never;
    if (path === '/auth/google') return tokens as never;
    throw new Error(path);
  });
});

// The button can render before /config resolves (the handler then ignores the tap), so tap until Google is asked.
const tapGoogle = async () => {
  const btn = await screen.findByText('Continue with Google');
  await waitFor(async () => {
    await fireEvent.press(btn);
    expect(mockGoogleToken).toHaveBeenCalled();
  });
};

it('shows both methods', async () => {
  await renderWithProviders(<Login />);
  expect(await screen.findByText('Continue with Google')).toBeTruthy();
  expect(screen.getByTestId('send-otp')).toBeTruthy();
});

it('Google success signs in with the server tokens', async () => {
  mockGoogleToken.mockResolvedValue('id-token');
  await renderWithProviders(<Login />);
  await tapGoogle();
  await waitFor(() => expect(mockSignIn).toHaveBeenCalledWith(tokens));
  expect(api).toHaveBeenCalledWith('/auth/google', expect.objectContaining({ body: expect.objectContaining({ idToken: 'id-token' }) }));
});

it('Google cancelled: no API call, no error', async () => {
  mockGoogleToken.mockResolvedValue(null);
  await renderWithProviders(<Login />);
  await tapGoogle();
  expect(api).not.toHaveBeenCalledWith('/auth/google', expect.anything());
  expect(mockSignIn).not.toHaveBeenCalled();
  expect(screen.queryByText(/wrong|error|failed/i)).toBeNull();
});

it('unverified Google email shows the server message and never signs in', async () => {
  mockGoogleToken.mockResolvedValue('id-token');
  const msg = 'Your Google email address is not verified. Verify it with Google or sign in with your mobile number.';
  api.mockImplementation(async (path: string) => {
    if (path === '/config') return config as never;
    throw new ApiRequestError(409, 'GOOGLE_LINK_UNVERIFIED', msg, false);
  });
  await renderWithProviders(<Login />);
  await tapGoogle();
  expect(await screen.findByText(msg)).toBeTruthy();
  expect(mockSignIn).not.toHaveBeenCalled();
});

it('a Google failure leaves OTP working', async () => {
  mockGoogleToken.mockRejectedValue(new Error('DEVELOPER_ERROR'));
  await renderWithProviders(<Login />);
  await tapGoogle();
  await fireEvent.changeText(screen.getByTestId('mobile-input'), '9876543210');
  await fireEvent.press(screen.getByTestId('send-otp'));
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/verify' })));
});
