import { fireEvent, screen } from '@testing-library/react-native';

import Profile from '@/app/(tabs)/profile';
import Exams from '@/app/exams';
import { apiFetch } from '@/lib/api';
import { contrastRatio } from '@/theme/contrast';
import { palettes, type ThemeName } from '@/theme/tokens';

import { renderWithProviders } from '../../../__tests__/test-utils';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), replace: jest.fn() } }));
jest.mock('expo-linking', () => ({ openURL: jest.fn() }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ student: { name: 'Asha', mobile: null, email: null, studentId: 'MTS1' }, signOut: jest.fn() }) }));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const exam = (id: string, enrolled: boolean, extra: object = {}) => ({ id, slug: id, name: `Exam ${id}`, shortName: null, enrolled, examDate: null, examDateNote: null, ...extra });
const exams = { exams: [exam('e1', true, { examDate: '2027-06-15T00:00:00.000Z' }), exam('e2', true), exam('e3', false, { examDateNote: 'Tentative' })], activeExamId: 'e1' };

beforeEach(() => jest.clearAllMocks());

test('exam cards: active card is selected and not a button; others are labelled actions', async () => {
  api.mockResolvedValue(exams as never);
  await renderWithProviders(<Exams />);
  expect(await screen.findByText('Active')).toBeTruthy();
  expect(screen.getByText(/^Exam date: /)).toBeTruthy();
  expect(screen.getByLabelText('Switch to Exam e2')).toBeTruthy();
  expect(screen.getByLabelText('Enroll in Exam e3, Tentative')).toBeTruthy();
  const active = screen.getByLabelText(/^Exam e1, Exam date: .*, Active exam$/);
  expect(active.props.accessibilityState).toMatchObject({ selected: true });
  expect(active.props.accessibilityRole).toBeUndefined();
});

test('profile shows the active exam card with Change, and the Premium badge only with full access', async () => {
  api.mockImplementation(async (path: string) => (path === '/exams' ? exams : path === '/entitlements' ? { hasFullAccess: true, plans: [], trialEligible: false } : {}) as never);
  await renderWithProviders(<Profile />);
  expect(await screen.findByLabelText('Active exam, Exam e1')).toBeTruthy();
  expect(await screen.findAllByText('Premium')).toHaveLength(2); // badge + settings row
  await fireEvent.press(screen.getByText('Change'));
  expect(mockPush).toHaveBeenLastCalledWith('/exams');
});

test('profile hides the active exam card and Premium badge when there is no data', async () => {
  api.mockImplementation(async (path: string) => (path === '/exams' ? { exams: [], activeExamId: null } : path === '/entitlements' ? { hasFullAccess: false, plans: [], trialEligible: false } : {}) as never);
  await renderWithProviders(<Profile />);
  expect(await screen.findByText('Free plan')).toBeTruthy();
  expect(screen.queryByText('Change')).toBeNull();
  expect(screen.queryByText('Active exam')).toBeNull();
  expect(screen.getAllByText('Premium')).toHaveLength(1);
});

// Pairs used by the exam cards / profile that the global theme test does not cover (pressed list rows sit on `elevated`).
describe.each(Object.keys(palettes) as ThemeName[])('%s: profile/exam colour pairs >= 4.5', (name) => {
  const c = palettes[name];
  it.each([['text', 'elevated'], ['textMuted', 'elevated'], ['onPrimarySoft', 'primarySoft'], ['onPrimary', 'primary'], ['premium', 'premiumSoft']] as const)('%s on %s', (fg, bg) => {
    expect(contrastRatio(c[fg], c[bg])).toBeGreaterThanOrEqual(4.5);
  });
});
