import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import ForgotPassword from '@/app/(auth)/forgot-password';
import Login from '@/app/(auth)/login';
import Register from '@/app/(auth)/register';
import { ApiRequestError, apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockSignIn = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), replace: (...a: unknown[]) => mockReplace(...a) }, useLocalSearchParams: () => mockParams }));
jest.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ signIn: mockSignIn }) }));
jest.mock('@/features/auth/google', () => ({ googleAvailable: (c?: { features?: { googleLogin?: boolean } }) => !!c?.features?.googleLogin, googleIdToken: jest.fn() }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const baseFeatures = { googleLogin: true, otpLogin: true, otpSignUp: true, askAi: true, storePurchases: false, liveCbt: true };
const cfg = (features: object) => ({ minSupportedVersion: '0.0.1', latestVersion: '1', maintenance: { active: false, message: null }, features: { ...baseFeatures, ...features }, googleClientIds: { android: 'a', ios: 'i', web: 'w' }, supportEmail: null, privacyUrl: 'p', termsUrl: 't', serverNow: '' });
const auth = { tokens: { accessToken: 'a', refreshToken: 'r' }, student: { studentId: 'MTS-000123' }, isNewStudent: true, needsProfile: false };
const err = (code: string, msg = 'server msg') => new ApiRequestError(400, code as never, msg, false);
const mockApi = (features: object, extra: (p: string, o?: any) => unknown = () => undefined) =>
  api.mockImplementation((async (path: string, o?: any) => {
    if (path === '/config') return cfg(features);
    const r = extra(path, o);
    if (r instanceof Error) throw r;
    if (r === undefined) throw new Error('unmocked ' + path);
    return r;
  }) as never);
const calls = (p: string) => api.mock.calls.filter((c) => c[0] === p);

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
});

const openPassword = async () => {
  await fireEvent.press(await screen.findByRole('tab', { name: 'Password' }));
  return screen.findByTestId('identifier-input');
};
const fillLogin = async () => {
  await fireEvent.changeText(await openPassword(), ' MTS-000123 ');
  await fireEvent.changeText(screen.getByTestId('password-input'), 'secret123');
};

describe('Login', () => {
  it('passwordLogin on: both methods, Google, and create-account link', async () => {
    mockApi({ passwordLogin: true });
    await renderWithProviders(<Login />);
    expect(await screen.findByRole('tab', { name: 'Mobile OTP' })).toBeTruthy();
    expect(screen.getByTestId('send-otp')).toBeTruthy(); // OTP is the default
    await openPassword();
    expect(screen.getByText('User ID, email or mobile')).toBeTruthy();
    expect(screen.getByTestId('forgot-link')).toBeTruthy();
    expect(screen.getByText('Continue with Google')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('create-account-link'));
    expect(mockPush).toHaveBeenCalledWith('/register');
    await fireEvent.press(screen.getByTestId('forgot-link'));
    expect(mockPush).toHaveBeenCalledWith('/forgot-password');
  });

  it.each([[{ passwordLogin: false }], [{}]])('password hidden when flag is %j (undefined = false)', async (f) => {
    mockApi(f);
    await renderWithProviders(<Login />);
    expect(await screen.findByTestId('send-otp')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Password' })).toBeNull();
    expect(screen.queryByTestId('forgot-link')).toBeNull();
    // Create account stays the old OTP toggle, not the /register screen.
    await fireEvent.press(await screen.findByTestId('switch-mode'));
    expect(mockPush).not.toHaveBeenCalled();
    expect(await screen.findByTestId('name-input')).toBeTruthy();
  });

  it('Google hidden when the feature is off', async () => {
    mockApi({ passwordLogin: true, googleLogin: false });
    await renderWithProviders(<Login />);
    await openPassword();
    expect(screen.queryByText('Continue with Google')).toBeNull();
  });

  it('password sign-in posts identifier/password/device and signs in', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/password' ? auth : undefined));
    await renderWithProviders(<Login />);
    await fillLogin();
    await fireEvent.press(screen.getByTestId('password-signin'));
    await waitFor(() => expect(mockSignIn).toHaveBeenCalledWith(auth));
    expect(calls('/auth/password')[0][1]).toMatchObject({ method: 'POST', auth: false, body: { identifier: 'MTS-000123', password: 'secret123', device: expect.any(Object) } });
  });

  it('empty fields: no API call; INVALID_CREDENTIALS shows friendly message', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/password' ? err('INVALID_CREDENTIALS') : undefined));
    await renderWithProviders(<Login />);
    await openPassword();
    await fireEvent.press(screen.getByTestId('password-signin'));
    expect(calls('/auth/password')).toHaveLength(0);
    expect(await screen.findByText(/Enter your User ID/)).toBeTruthy();
    await fillLogin();
    await fireEvent.press(screen.getByTestId('password-signin'));
    expect(await screen.findByText(/Wrong User ID, email, mobile or password/)).toBeTruthy();
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it('password field is masked and Show reveals it', async () => {
    mockApi({ passwordLogin: true });
    await renderWithProviders(<Login />);
    await openPassword();
    expect(screen.getByTestId('password-input').props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByLabelText('Show Password'));
    expect(screen.getByTestId('password-input').props.secureTextEntry).toBe(false);
  });

  it('shows the notice after a password reset', async () => {
    mockParams = { notice: "Password changed. You've been signed out everywhere." };
    mockApi({ passwordLogin: true });
    await renderWithProviders(<Login />);
    expect(await screen.findByTestId('login-notice')).toBeTruthy();
  });
});

const fillRegister = async (over: Record<string, string> = {}) => {
  const { noTerms, ...rest } = over;
  const v = { 'name-input': 'Dr Asha Verma', 'mobile-input': '9876543210', 'email-input': 'a@b.in', 'password-input': 'secret123', 'confirm-input': 'secret123', ...rest };
  for (const [id, val] of Object.entries(v)) await fireEvent.changeText(screen.getByTestId(id), val);
  if (!noTerms) await fireEvent.press(screen.getByTestId('terms-checkbox'));
};

describe('Register', () => {
  it('validates every field client-side and makes no API call', async () => {
    mockApi({ passwordLogin: true });
    await renderWithProviders(<Register />);
    await fireEvent.press(screen.getByTestId('send-otp'));
    for (const m of [/full name/, /10-digit/, /valid email/, /at least 8/, /accept the Terms/]) expect(screen.getByText(m)).toBeTruthy();
    expect(calls('/auth/otp/send')).toHaveLength(0);
    await fillRegister({ 'confirm-input': 'different1', noTerms: '1' });
    await fireEvent.press(screen.getByTestId('send-otp'));
    expect(screen.getByText(/do not match/)).toBeTruthy();
    expect(calls('/auth/otp/send')).toHaveLength(0);
  });

  it('send OTP (purpose register) -> code -> /auth/register -> shows User ID once -> signIn', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/otp/send' ? { sent: true, resendAfterSeconds: 30, channel: 'SMS' } : p === '/auth/register' ? auth : undefined));
    await renderWithProviders(<Register />);
    await fillRegister();
    await fireEvent.press(screen.getByTestId('send-otp'));
    await fireEvent.changeText(await screen.findByTestId('otp-input'), '123456');
    expect(await screen.findByTestId('user-id-message')).toHaveTextContent(/MTS-000123.*log in with it, your email or your mobile/);
    expect(calls('/auth/otp/send')[0][1]).toMatchObject({ body: { mobile: '9876543210', purpose: 'register', name: 'Dr Asha Verma' } });
    expect(calls('/auth/register')[0][1]).toMatchObject({ method: 'POST', auth: false, body: { name: 'Dr Asha Verma', mobile: '9876543210', code: '123456', email: 'a@b.in', password: 'secret123', confirmPassword: 'secret123', acceptTerms: true } });
    expect(mockSignIn).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('register-continue'));
    expect(mockSignIn).toHaveBeenCalledWith(auth);
  });

  it('ACCOUNT_EXISTS shows Log in / Forgot password buttons', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/otp/send' ? err('ACCOUNT_EXISTS') : undefined));
    await renderWithProviders(<Register />);
    await fillRegister();
    await fireEvent.press(screen.getByTestId('send-otp'));
    await fireEvent.press(await screen.findByTestId('exists-login'));
    expect(mockReplace).toHaveBeenCalledWith('/login');
    await fireEvent.press(screen.getByTestId('exists-forgot'));
    expect(mockReplace).toHaveBeenCalledWith('/forgot-password');
  });

  it('OTP_INVALID on register shows a friendly message and no sign-in', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/otp/send' ? { sent: true, resendAfterSeconds: 30, channel: 'SMS' } : p === '/auth/register' ? err('OTP_INVALID') : undefined));
    await renderWithProviders(<Register />);
    await fillRegister();
    await fireEvent.press(screen.getByTestId('send-otp'));
    await fireEvent.changeText(await screen.findByTestId('otp-input'), '000000');
    expect(await screen.findByText(/code is not correct/)).toBeTruthy();
    expect(mockSignIn).not.toHaveBeenCalled();
  });
});

const happy = (p: string) =>
  p === '/auth/password-reset/send' ? { sent: true, resendAfterSeconds: 30 } : p === '/auth/password-reset/verify' ? { resetToken: 'tok' } : p === '/auth/password-reset/complete' ? { ok: true } : undefined;

describe('ForgotPassword', () => {
  it('identifier -> code -> new password -> back to login with notice', async () => {
    mockApi({ passwordLogin: true }, happy);
    await renderWithProviders(<ForgotPassword />);
    await fireEvent.press(screen.getByTestId('reset-send'));
    // The screen reads /config (WhatsApp flag); nothing else may be called.
    expect(api.mock.calls.filter((c) => c[0] !== '/config')).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId('identifier-input'), ' MTS-000123 ');
    await fireEvent.press(screen.getByTestId('reset-send'));
    await fireEvent.changeText(await screen.findByTestId('otp-input'), '654321');
    await fireEvent.changeText(await screen.findByTestId('new-password-input'), 'newpass123');
    await fireEvent.changeText(screen.getByTestId('confirm-password-input'), 'mismatch1');
    await fireEvent.press(screen.getByTestId('reset-complete'));
    expect(screen.getByText(/do not match/)).toBeTruthy();
    expect(calls('/auth/password-reset/complete')).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId('confirm-password-input'), 'newpass123');
    await fireEvent.press(screen.getByTestId('reset-complete'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/login', params: { notice: "Password changed. You've been signed out everywhere." } }));
    expect(calls('/auth/password-reset/send')[0][1]).toMatchObject({ body: { identifier: 'MTS-000123' } });
    expect(calls('/auth/password-reset/verify')[0][1]).toMatchObject({ body: { identifier: 'MTS-000123', code: '654321' } });
    expect(calls('/auth/password-reset/complete')[0][1]).toMatchObject({ body: { resetToken: 'tok', newPassword: 'newpass123', confirmPassword: 'newpass123' } });
  });

  it('wrong code shows friendly error; resend offers SMS and WhatsApp after the timer', async () => {
    jest.useFakeTimers();
    try {
      mockApi({ passwordLogin: true, whatsappOtp: true }, (p) => (p === '/auth/password-reset/verify' ? err('OTP_INVALID') : happy(p)));
      await renderWithProviders(<ForgotPassword />);
      await fireEvent.changeText(screen.getByTestId('identifier-input'), 'a@b.in');
      await fireEvent.press(screen.getByTestId('reset-send'));
      await fireEvent.changeText(await screen.findByTestId('otp-input'), '111111');
      expect(await screen.findByText(/code is not correct/)).toBeTruthy();
      expect(screen.queryByTestId('resend-whatsapp')).toBeNull();
      for (let i = 0; i < 31; i++) await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
      await fireEvent.press(await screen.findByTestId('resend-whatsapp'));
      await waitFor(() => expect(calls('/auth/password-reset/send')[1][1]).toMatchObject({ body: { identifier: 'a@b.in', channel: 'WHATSAPP' } }));
    } finally {
      jest.useRealTimers();
    }
  });

  it('short new password is rejected client-side', async () => {
    mockApi({ passwordLogin: true }, happy);
    await renderWithProviders(<ForgotPassword />);
    await fireEvent.changeText(screen.getByTestId('identifier-input'), 'a@b.in');
    await fireEvent.press(screen.getByTestId('reset-send'));
    await fireEvent.changeText(await screen.findByTestId('otp-input'), '654321');
    await fireEvent.changeText(await screen.findByTestId('new-password-input'), 'short');
    await fireEvent.press(screen.getByTestId('reset-complete'));
    expect(screen.getByText(/at least 8/)).toBeTruthy();
  });
});

const later = (v: unknown) => new Promise((r) => setTimeout(() => r(v), 30));

describe('review fixes', () => {
  it('login: double keyboard submit sends one request', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/password' ? (later(auth) as never) : undefined));
    await renderWithProviders(<Login />);
    await fillLogin();
    const field = screen.getByTestId('password-input');
    await act(async () => {
      void fireEvent(field, 'submitEditing');
      void fireEvent(field, 'submitEditing');
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(calls('/auth/password')).toHaveLength(1);
  });

  it('login: RATE_LIMITED shows wait message', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/password' ? err('RATE_LIMITED') : undefined));
    await renderWithProviders(<Login />);
    await fillLogin();
    await fireEvent.press(screen.getByTestId('password-signin'));
    expect(await screen.findByText(/Too many attempts/)).toBeTruthy();
  });

  it('login: passwordLogin on + otpLogin off shows password form without tabs', async () => {
    mockApi({ passwordLogin: true, otpLogin: false });
    await renderWithProviders(<Login />);
    await waitFor(() => expect(api).toHaveBeenCalledWith('/config', expect.anything()));
    expect(await screen.findByTestId('identifier-input')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Password' })).toBeNull();
    expect(screen.queryByTestId('send-otp')).toBeNull();
  });

  it('register: double submit of the form sends one OTP request', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/otp/send' ? (later({ sent: true, resendAfterSeconds: 30, channel: 'SMS' }) as never) : undefined));
    await renderWithProviders(<Register />);
    await fillRegister();
    const field = screen.getByTestId('confirm-input');
    await act(async () => {
      void fireEvent(field, 'submitEditing');
      void fireEvent(field, 'submitEditing');
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(calls('/auth/otp/send')).toHaveLength(1);
  });

  it('register: RATE_LIMITED on send shows message', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/otp/send' ? err('RATE_LIMITED') : undefined));
    await renderWithProviders(<Register />);
    await fillRegister();
    await fireEvent.press(screen.getByTestId('send-otp'));
    expect(await screen.findByText(/Too many attempts/)).toBeTruthy();
  });

  it('register: OTP_EXPIRED enables Resend immediately', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/otp/send' ? { sent: true, resendAfterSeconds: 30, channel: 'SMS' } : p === '/auth/register' ? err('OTP_EXPIRED') : undefined));
    await renderWithProviders(<Register />);
    await fillRegister();
    await fireEvent.press(screen.getByTestId('send-otp'));
    await fireEvent.changeText(await screen.findByTestId('otp-input'), '123456');
    expect(await screen.findByText(/has expired/)).toBeTruthy();
    expect(await screen.findByTestId('resend')).toBeTruthy();
  });

  it('register: ACCOUNT_EXISTS at the final /auth/register step', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/otp/send' ? { sent: true, resendAfterSeconds: 30, channel: 'SMS' } : p === '/auth/register' ? err('ACCOUNT_EXISTS') : undefined));
    await renderWithProviders(<Register />);
    await fillRegister();
    await fireEvent.press(screen.getByTestId('send-otp'));
    await fireEvent.changeText(await screen.findByTestId('otp-input'), '123456');
    expect(await screen.findByTestId('exists-box')).toBeTruthy();
  });

  it.each([[{ passwordLogin: false }], [{ passwordLogin: true, otpSignUp: false }]])('register gated: redirects to login for %j', async (f) => {
    mockApi(f);
    await renderWithProviders(<Register />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/login'));
  });

  it('register: Terms and Privacy links open config URLs', async () => {
    mockApi({ passwordLogin: true });
    const WB = require('expo-web-browser');
    await renderWithProviders(<Register />);
    await waitFor(() => expect(api).toHaveBeenCalledWith('/config', expect.anything()));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    await fireEvent.press(await screen.findByText('Terms'));
    await waitFor(() => expect(WB.openBrowserAsync).toHaveBeenCalledWith('t'));
    await fireEvent.press(screen.getByText('Privacy Policy'));
    expect(WB.openBrowserAsync).toHaveBeenCalledWith('p');
  });

  it('register: Android back is blocked on the User ID screen', async () => {
    const { BackHandler } = require('react-native');
    let handler: (() => boolean) | undefined;
    const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((_: string, h: () => boolean) => { handler = h; return { remove: jest.fn() }; }) as never);
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/otp/send' ? { sent: true, resendAfterSeconds: 30, channel: 'SMS' } : p === '/auth/register' ? auth : undefined));
    await renderWithProviders(<Register />);
    await fillRegister();
    await fireEvent.press(screen.getByTestId('send-otp'));
    await fireEvent.changeText(await screen.findByTestId('otp-input'), '123456');
    await screen.findByTestId('user-id-message');
    expect(handler?.()).toBe(true);
    spy.mockRestore();
  });

  it('forgot: expired reset token on the password step returns to the code step', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/password-reset/complete' ? err('OTP_EXPIRED') : happy(p)));
    await renderWithProviders(<ForgotPassword />);
    await fireEvent.changeText(screen.getByTestId('identifier-input'), 'a@b.in');
    await fireEvent.press(screen.getByTestId('reset-send'));
    await fireEvent.changeText(await screen.findByTestId('otp-input'), '654321');
    await fireEvent.changeText(await screen.findByTestId('new-password-input'), 'newpass123');
    await fireEvent.changeText(screen.getByTestId('confirm-password-input'), 'newpass123');
    await fireEvent.press(screen.getByTestId('reset-complete'));
    expect(await screen.findByText(/reset session expired/)).toBeTruthy();
    expect(screen.getByTestId('otp-input').props.value).toBe('');
    expect(await screen.findByTestId('resend-sms')).toBeTruthy();
  });

  it('forgot: double submit and RATE_LIMITED', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/password-reset/send' ? (later({ sent: true, resendAfterSeconds: 30 }) as never) : undefined));
    await renderWithProviders(<ForgotPassword />);
    await fireEvent.changeText(screen.getByTestId('identifier-input'), 'a@b.in');
    const field = screen.getByTestId('identifier-input');
    await act(async () => {
      void fireEvent(field, 'submitEditing');
      void fireEvent(field, 'submitEditing');
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(calls('/auth/password-reset/send')).toHaveLength(1);
  });

  it('forgot: RATE_LIMITED on send', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/password-reset/send' ? err('RATE_LIMITED') : undefined));
    await renderWithProviders(<ForgotPassword />);
    await fireEvent.changeText(screen.getByTestId('identifier-input'), 'a@b.in');
    await fireEvent.press(screen.getByTestId('reset-send'));
    expect(await screen.findByText(/Too many attempts/)).toBeTruthy();
  });
});

describe('OTP boxes', () => {
  it('boxes have fixed non-zero size; typing 6 digits shows them and calls verify', async () => {
    mockApi({ passwordLogin: true }, (p) => (p === '/auth/password-reset/send' ? { sent: true, resendAfterSeconds: 30 } : p === '/auth/password-reset/verify' ? { resetToken: 'tok' } : undefined));
    await renderWithProviders(<ForgotPassword />);
    await fireEvent.changeText(screen.getByTestId('identifier-input'), 'a@b.in');
    await fireEvent.press(screen.getByTestId('reset-send'));
    const input = await screen.findByTestId('otp-input');
    const style = StyleSheet.flatten(screen.getByTestId('otp-box-0', { hidden: true }).props.style);
    expect(style).toMatchObject({ width: 46, height: 52 });
    expect(style.flex).toBeUndefined();
    await fireEvent.changeText(input, '12345');
    expect(screen.getByTestId('otp-box-4', { hidden: true })).toHaveTextContent('5');
    expect(calls('/auth/password-reset/verify')).toHaveLength(0);
    await fireEvent.changeText(input, '123456');
    await waitFor(() => expect(calls('/auth/password-reset/verify')[0][1]).toMatchObject({ body: { code: '123456' } }));
  });
});
