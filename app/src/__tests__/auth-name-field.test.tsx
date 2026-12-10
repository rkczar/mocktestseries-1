// QA22-N4 (permanent): the server name error must render inside the Full name field, never under Mobile.
import { fireEvent, screen, within } from '@testing-library/react-native';

import Login from '@/app/(auth)/login';
import { ApiRequestError, apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() }, useLocalSearchParams: () => ({}) }));
jest.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ signIn: jest.fn() }) }));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;
const config = {
  minSupportedVersion: '0.0.1', latestVersion: '1.0.0', maintenance: { active: false, message: null },
  features: { googleLogin: false, otpLogin: true, otpSignUp: true, askAi: true, storePurchases: false, liveCbt: true },
  googleClientIds: { android: null, ios: null, web: null }, supportEmail: null, privacyUrl: 'https://x/p', termsUrl: 'https://x/t', serverNow: '',
};
const MSG = 'Enter your full name (2–80 characters).';
const fieldOf = (testID: string) => screen.getByTestId(testID).parent!.parent!; // TextInput -> bordered View -> TextField root

async function sendWith(err: ApiRequestError) {
  api.mockImplementation(async (p: string) => { if (p === '/config') return config as never; throw err; });
  await renderWithProviders(<Login />);
  await fireEvent.press(await screen.findByTestId('switch-mode'));
  await fireEvent.changeText(screen.getByTestId('name-input'), '​​xy'); // passes the client check, server would refuse ZW
  await fireEvent.changeText(screen.getByTestId('mobile-input'), '9876543210');
  await fireEvent.press(screen.getByTestId('send-otp'));
}

it('server VALIDATION full-name error renders in the Name field, not in Mobile', async () => {
  await sendWith(new ApiRequestError(400, 'VALIDATION', MSG, false));
  await screen.findByText(MSG);
  expect(within(fieldOf('name-input')).queryByText(MSG)).toBeTruthy();
  expect(within(fieldOf('mobile-input')).queryByText(MSG)).toBeNull();
});

it('a non-name server error (mobile) stays under Mobile', async () => {
  const m = 'Enter a valid 10-digit Indian mobile number.';
  await sendWith(new ApiRequestError(400, 'VALIDATION', m, false));
  await screen.findByText(m);
  expect(within(fieldOf('name-input')).queryByText(m)).toBeNull();
});

it('editing the name clears the server name error', async () => {
  await sendWith(new ApiRequestError(400, 'VALIDATION', MSG, false));
  await screen.findByText(MSG);
  await fireEvent.changeText(screen.getByTestId('name-input'), 'Asha Verma');
  expect(screen.queryByText(MSG)).toBeNull();
});
