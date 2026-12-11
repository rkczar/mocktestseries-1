import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import Verify from '@/app/(auth)/verify';
import ChangePassword from '@/app/settings/change-password';
import Devices from '@/app/settings/devices';
import VerifyEmail from '@/app/settings/verify-email';
import VerifyMobile from '@/app/settings/verify-mobile';
import { ApiRequestError, apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

const mockBack = jest.fn();
const mockSetStudent = jest.fn();
let mockStudent: Record<string, unknown> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: (...a: unknown[]) => mockBack(...a), replace: jest.fn() },
  useLocalSearchParams: () => ({ mobile: '9876543210', purpose: 'login', resendAfter: '1', channel: 'SMS' }),
}));
jest.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ signIn: jest.fn(), setStudent: mockSetStudent, student: mockStudent }) }));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const cfg = (features: object) => ({
  minSupportedVersion: '0.0.1', latestVersion: '1', maintenance: { active: false, message: null },
  features: { googleLogin: false, otpLogin: true, otpSignUp: true, askAi: true, storePurchases: false, liveCbt: true, ...features },
  googleClientIds: { android: null, ios: null, web: null }, supportEmail: null, privacyUrl: 'p', termsUrl: 't', serverNow: '',
});
const mockApi = (handler: (p: string, o?: any) => unknown, features: object = {}) =>
  api.mockImplementation((async (path: string, o?: any) => {
    if (path === '/config') return cfg(features);
    const r = handler(path, o);
    if (r instanceof Error) throw r;
    if (r === undefined) throw new Error('unmocked ' + path);
    return r;
  }) as never);
const calls = (p: string) => api.mock.calls.filter((c) => c[0] === p);
const apiErr = (code: string, message: string) => new ApiRequestError(400, code as never, message, false);
const tick = async (ms: number) => { for (let i = 0; i < ms / 1000; i++) await act(async () => { await jest.advanceTimersByTimeAsync(1000); }); };

beforeEach(() => {
  jest.clearAllMocks();
  mockStudent = { name: 'Asha Verma', email: 'asha@example.com', emailVerified: false, mobileVerified: false };
});

describe('WhatsApp OTP fallback (sign-in code screen)', () => {
  it('offers "Get OTP on WhatsApp" after the timer only when the server enables it, and re-delivers the code', async () => {
    jest.useFakeTimers();
    try {
      mockApi((p) => (p === '/auth/otp/whatsapp' ? { sent: true, resendAfterSeconds: 60, channel: 'WHATSAPP' } : undefined), { whatsappOtp: true });
      await renderWithProviders(<Verify />);
      expect(screen.queryByTestId('resend-whatsapp')).toBeNull();
      await tick(2000);
      await fireEvent.press(await screen.findByTestId('resend-whatsapp'));
      await waitFor(() => expect(calls('/auth/otp/whatsapp')[0][1]).toMatchObject({ method: 'POST', auth: false, body: { mobile: '9876543210', purpose: 'login' } }));
      expect(await screen.findByText('Code sent on WhatsApp. Enter the same 6-digit code here.')).toBeTruthy();
      expect(screen.getByText(/by WhatsApp/)).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('hides WhatsApp when the server flag is off (website rule)', async () => {
    jest.useFakeTimers();
    try {
      mockApi(() => undefined, { whatsappOtp: false });
      await renderWithProviders(<Verify />);
      await tick(2000);
      expect(await screen.findByTestId('resend-sms')).toBeTruthy();
      expect(screen.queryByTestId('resend-whatsapp')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('Change password', () => {
  it('posts the three fields and shows the website success message', async () => {
    mockApi((p) =>
      p === '/me/security' ? { canChangePassword: true, emailVerificationAvailable: false }
      : p === '/me/password' ? { message: 'Password changed. Your other devices have been signed out.', otherSessionsSignedOut: true } : undefined);
    await renderWithProviders(<ChangePassword />);
    await fireEvent.changeText(await screen.findByTestId('current-password-input'), 'oldpass12');
    await fireEvent.changeText(screen.getByTestId('new-password-input'), 'newpass123');
    await fireEvent.changeText(screen.getByTestId('confirm-password-input'), 'newpass123');
    await fireEvent.press(screen.getByTestId('change-password-submit'));
    expect(await screen.findByText('Password changed. Your other devices have been signed out.')).toBeTruthy();
    expect(calls('/me/password')[0][1]).toMatchObject({ method: 'POST', body: { currentPassword: 'oldpass12', newPassword: 'newpass123', confirmPassword: 'newpass123' } });
  });

  it('shows the server error (e.g. wrong current password)', async () => {
    mockApi((p) => (p === '/me/security' ? { canChangePassword: true, emailVerificationAvailable: false } : p === '/me/password' ? apiErr('VALIDATION', 'Current password is incorrect.') : undefined));
    await renderWithProviders(<ChangePassword />);
    await fireEvent.press(await screen.findByTestId('change-password-submit'));
    expect(await screen.findByText('Current password is incorrect.')).toBeTruthy();
  });

  it('Google / OTP accounts see the website explanation instead of a form', async () => {
    mockApi((p) => (p === '/me/security' ? { canChangePassword: false, emailVerificationAvailable: false } : undefined));
    await renderWithProviders(<ChangePassword />);
    expect(await screen.findByText('This account signs in with Google or Mobile OTP and has no password to change.')).toBeTruthy();
    expect(screen.queryByTestId('change-password-submit')).toBeNull();
  });
});

describe('Verify email', () => {
  it('sends a code to the account email, confirms it and updates the student', async () => {
    const verified = { ...mockStudent, emailVerified: true };
    mockApi((p) => (p === '/me/email/verify/send' ? { sent: true, maskedEmail: 'a****@example.com' } : p === '/me/email/verify/confirm' ? { student: verified } : undefined));
    await renderWithProviders(<VerifyEmail />);
    await fireEvent.press(screen.getByTestId('email-send'));
    expect(await screen.findByText(/a\*\*\*\*@example.com/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('otp-input'), '123456');
    expect(await screen.findByTestId('email-verified')).toBeTruthy();
    expect(calls('/me/email/verify/confirm')[0][1]).toMatchObject({ body: { code: '123456' } });
    expect(mockSetStudent).toHaveBeenCalledWith(verified);
  });

  it('shows a wrong-code error and keeps the form', async () => {
    mockApi((p) => (p === '/me/email/verify/send' ? { sent: true, maskedEmail: 'a****@example.com' } : p === '/me/email/verify/confirm' ? apiErr('OTP_INVALID', 'Incorrect code.') : undefined));
    await renderWithProviders(<VerifyEmail />);
    await fireEvent.press(screen.getByTestId('email-send'));
    await fireEvent.changeText(await screen.findByTestId('otp-input'), '000000');
    expect(await screen.findByText('That code is not correct. Check it and try again.')).toBeTruthy();
    expect(screen.getByTestId('email-confirm')).toBeTruthy();
  });
});

describe('Devices: log out all other devices', () => {
  it('confirms first, then calls the API and shows the website message', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockApi((p) =>
      p === '/me/devices' ? { devices: [{ id: 'd1', displayName: 'Pixel', deviceType: 'MOBILE', os: 'Android 14', lastSeenAt: new Date().toISOString(), current: true }], limit: 2 }
      : p === '/me/sessions/logout-others' ? { sessionsRevoked: 2, message: 'All other devices have been signed out.' } : undefined);
    await renderWithProviders(<Devices />);
    await fireEvent.press(await screen.findByTestId('logout-others'));
    expect(calls('/me/sessions/logout-others')).toHaveLength(0);
    const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    expect(alert.mock.calls[0][0]).toBe('Log out all other devices?');
    await act(async () => buttons.find((b) => b.text === 'Log out others')!.onPress!());
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Done', 'All other devices have been signed out.'));
    expect(calls('/me/sessions/logout-others')[0][1]).toMatchObject({ method: 'POST' });
    alert.mockRestore();
  });
});

describe('Verify mobile + account recovery', () => {
  const draft = { id: 'req1', status: 'DRAFT', mobile: '+919876543210', holderEmailMasked: 'h****@example.com', holderEmailProved: false, emailProofAvailable: true, proofExpired: false, submittedAt: null, studentNote: null };

  it('a number held by another account opens the recovery panel; submit sends the note', async () => {
    let recovery: unknown = null;
    mockApi((p, o) => {
      if (p === '/me/recovery') return { recovery };
      if (p === '/me/mobile/otp/send') return { sent: true, resendAfterSeconds: 60, channel: 'SMS' };
      if (p === '/me/mobile/otp/verify') {
        recovery = draft;
        return apiErr('VALIDATION', 'This mobile number is already linked to another account.');
      }
      if (p === '/me/recovery/submit') return { recovery: { ...draft, status: 'PENDING', studentNote: o.body.note, submittedAt: '2026-12-11T00:00:00Z' } };
      return undefined;
    });
    await renderWithProviders(<VerifyMobile />);
    await fireEvent.changeText(await screen.findByTestId('verify-mobile-input'), '98765 43210');
    await fireEvent.press(screen.getByTestId('verify-mobile-send'));
    await fireEvent.changeText(await screen.findByTestId('otp-input'), '123456');
    expect(await screen.findByTestId('recovery-draft')).toBeTruthy();
    expect(screen.getByText(/\+91 98765 43210 is yours/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('recovery-note'), 'old account is mine');
    await fireEvent.press(screen.getByTestId('recovery-submit'));
    expect(await screen.findByTestId('recovery-pending')).toBeTruthy();
    expect(calls('/me/recovery/submit')[0][1]).toMatchObject({ body: { requestId: 'req1', note: 'old account is mine' } });
  });

  it('an open request shows first; email proof send → confirm; cancel returns to number entry', async () => {
    mockApi((p) => {
      if (p === '/me/recovery') return { recovery: draft };
      if (p === '/me/recovery/email-proof/send') return { recovery: draft, notice: 'We sent a 6-digit code to h****@example.com.' };
      if (p === '/me/recovery/email-proof/confirm') return { recovery: { ...draft, holderEmailProved: true }, notice: 'Email confirmed.' };
      return undefined;
    });
    await renderWithProviders(<VerifyMobile />);
    await fireEvent.press(await screen.findByTestId('recovery-email-send'));
    expect(await screen.findByText('We sent a 6-digit code to h****@example.com.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('otp-input'), '654321');
    await fireEvent.press(screen.getByTestId('recovery-email-confirm'));
    expect(await screen.findByTestId('recovery-email-proved')).toBeTruthy();
    expect(calls('/me/recovery/email-proof/confirm')[0][1]).toMatchObject({ body: { requestId: 'req1', code: '654321' } });
    await fireEvent.press(screen.getAllByTestId('recovery-different')[0]);
    expect(await screen.findByTestId('verify-mobile-input')).toBeTruthy();
  });

  it('pending request can be cancelled (website "Cancel request")', async () => {
    mockApi((p) => (p === '/me/recovery' ? { recovery: { ...draft, status: 'PENDING' } } : p === '/me/recovery/cancel' ? { recovery: null, notice: 'Request cancelled.' } : undefined));
    await renderWithProviders(<VerifyMobile />);
    await fireEvent.press(await screen.findByTestId('recovery-cancel'));
    expect(await screen.findByTestId('recovery-cancelled')).toBeTruthy();
    expect(calls('/me/recovery/cancel')[0][1]).toMatchObject({ body: { requestId: 'req1' } });
  });
});
