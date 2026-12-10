import type { TestCard as TestCardT } from '@mts/api-contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import Tests from '@/app/(tabs)/tests';
import TestDetail from '@/app/test/[kind]/[id]';
import { TestCard } from '@/features/tests/test-card';
import { ApiRequestError, apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

const mockPush = jest.fn();
const mockSetParams = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), setParams: (...a: unknown[]) => mockSetParams(...a), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, apiFetch: jest.fn() };
});
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const DAY = 24 * 60 * 60_000;
const card = (o: Partial<TestCardT> = {}): TestCardT => ({
  id: 't1', kind: 'MOCK', title: 'Full Mock 1', questionCount: 100, durationMinutes: 120, negativeMarking: 0.33, access: 'FREE',
  availableFrom: null, availableUntil: null, inProgressAttemptId: null, lastAttemptId: null, ...o,
});
const config = (liveCbt = true) => ({ features: { googleLogin: false, otpLogin: true, askAi: true, storePurchases: false, liveCbt } });
const exams = { exams: [{ id: 'e1', slug: 's', name: 'RUHS Medical Officer', shortName: 'RUHS MO', enrolled: true, examDate: null, examDateNote: null }], activeExamId: 'e1' };

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
});

describe('TestCard', () => {
  it('FREE + available: Free badge, compact meta, Start opens details', async () => {
    await renderWithProviders(<TestCard test={card()} />);
    expect(screen.getByText('Free')).toBeTruthy();
    expect(screen.getByText('100 Q · 120 min · −0.33')).toBeTruthy();
    await fireEvent.press(screen.getByText('Start'));
    expect(mockPush).toHaveBeenCalledWith('/test/MOCK/t1');
  });

  it('untimed, no negative marking: meta omits the penalty', async () => {
    await renderWithProviders(<TestCard test={card({ kind: 'SUBJECT', durationMinutes: null, negativeMarking: 0 })} />);
    expect(screen.getByText('100 Q · Untimed')).toBeTruthy();
    expect(screen.getByLabelText(/No negative/)).toBeTruthy();
  });

  it('LOCKED: Premium badge, Unlock opens details (never starts)', async () => {
    await renderWithProviders(<TestCard test={card({ access: 'LOCKED' })} />);
    expect(screen.getByText('Premium')).toBeTruthy();
    expect(screen.getByLabelText(/Premium required/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Unlock'));
    expect(mockPush).toHaveBeenCalledWith('/test/MOCK/t1');
  });

  it('IN_PROGRESS: Resume goes straight to the attempt', async () => {
    await renderWithProviders(<TestCard test={card({ inProgressAttemptId: 'att9', access: 'LOCKED' })} />);
    expect(screen.getByText('In progress')).toBeTruthy();
    await fireEvent.press(screen.getByText('Resume'));
    expect(mockPush).toHaveBeenCalledWith('/attempt/att9');
  });

  it('UPCOMING: shows when it opens and no Start button', async () => {
    await renderWithProviders(<TestCard test={card({ availableFrom: new Date(Date.now() + DAY).toISOString() })} />);
    expect(screen.getByText('Upcoming')).toBeTruthy();
    expect(screen.getByText(/^Opens /)).toBeTruthy();
    expect(screen.queryByText('Start')).toBeNull();
  });

  it('CLOSED: Closed badge, no Start, card still opens details', async () => {
    await renderWithProviders(<TestCard test={card({ access: 'UNLOCKED', availableUntil: new Date(Date.now() - DAY).toISOString() })} />);
    expect(screen.getByText('Closed')).toBeTruthy();
    expect(screen.queryByText('Start')).toBeNull();
    await fireEvent.press(screen.getByLabelText(/closed/));
    expect(mockPush).toHaveBeenCalledWith('/test/MOCK/t1');
  });

  it('UNLOCKED with a past attempt: Attempted badge', async () => {
    await renderWithProviders(<TestCard test={card({ access: 'UNLOCKED', lastAttemptId: 'a1' })} />);
    expect(screen.getByText('Attempted')).toBeTruthy();
    expect(screen.getByText('Start')).toBeTruthy();
  });
});

describe('Tests tab', () => {
  const route = (tests: TestCardT[], live = true) =>
    api.mockImplementation(async (path: string) => {
      if (path === '/config') return config(live) as never;
      if (path === '/exams') return exams as never;
      if (path.startsWith('/tests')) return { tests } as never;
      throw new Error(`unexpected ${path}`);
    });

  it('loads the active exam + kind from params and lists cards', async () => {
    mockParams = { kind: 'SUBJECT' };
    route([card({ kind: 'SUBJECT', id: 's1', title: 'Anatomy' })]);
    await renderWithProviders(<Tests />);
    expect(await screen.findByText('Anatomy')).toBeTruthy();
    expect(screen.getByText('RUHS Medical Officer')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/tests?examId=e1&kind=SUBJECT', expect.anything());
  });

  it('defaults to Full Mocks and switching kind updates the route params', async () => {
    route([card()]);
    await renderWithProviders(<Tests />);
    await screen.findByText('Full Mock 1');
    expect(api).toHaveBeenCalledWith('/tests?examId=e1&kind=MOCK', expect.anything());
    await fireEvent.press(screen.getByLabelText('PYQ'));
    expect(mockSetParams).toHaveBeenCalledWith({ kind: 'PYQ' });
  });

  it('hides the Live CBT tab when the feature is off', async () => {
    route([card()], false);
    await renderWithProviders(<Tests />);
    await screen.findByText('Full Mock 1');
    await waitFor(() => expect(screen.queryByLabelText('Live CBT')).toBeNull());
    expect(screen.getByLabelText('PYQ')).toBeTruthy();
  });

  it('no enrolled exam: asks to choose one and never requests tests', async () => {
    api.mockImplementation(async (path: string) => (path === '/config' ? config() : { exams: [], activeExamId: null }) as never);
    await renderWithProviders(<Tests />);
    await fireEvent.press(await screen.findByText('Choose exam'));
    expect(mockPush).toHaveBeenCalledWith('/exams');
    expect(api).not.toHaveBeenCalledWith(expect.stringMatching(/^\/tests/), expect.anything());
  });

  it('empty Live list shows the scheduling message', async () => {
    mockParams = { kind: 'LIVE' };
    route([]);
    await renderWithProviders(<Tests />);
    expect(await screen.findByText('No tests here yet')).toBeTruthy();
    expect(screen.getByText('Live CBTs will appear here when scheduled.')).toBeTruthy();
  });

  it('server error shows the error state with retry', async () => {
    api.mockImplementation(async (path: string) => {
      if (path === '/config') return config() as never;
      if (path === '/exams') return exams as never;
      throw new ApiRequestError(403, 'FORBIDDEN', 'Enroll in this exam first.', false);
    });
    await renderWithProviders(<Tests />);
    expect(await screen.findByText('Enroll in this exam first.')).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
  });
});

describe('Test detail', () => {
  const detail = (t: Partial<TestCardT>, extra: object = {}) =>
    api.mockImplementation(async (path: string) => {
      if (path === '/tests/MOCK/t1') return { test: card(t), instructions: [], sections: [], ...extra } as never;
      throw new Error(`unexpected ${path}`);
    });
  beforeEach(() => {
    mockParams = { kind: 'MOCK', id: 't1' };
  });

  it('available: shows stats + default instructions; Start creates the attempt and opens it', async () => {
    detail({});
    await renderWithProviders(<TestDetail />);
    expect(await screen.findByText('Full Mock 1')).toBeTruthy();
    expect(screen.getByLabelText('Questions: 100')).toBeTruthy();
    expect(screen.getByLabelText('Negative: −0.33')).toBeTruthy();
    expect(screen.getByText(/timer is controlled by the server/)).toBeTruthy();
    api.mockResolvedValueOnce({ attemptId: 'new1', resumed: false } as never);
    await fireEvent.press(screen.getByTestId('start-test'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/attempt/new1'));
    expect(api).toHaveBeenCalledWith('/attempts', expect.objectContaining({ method: 'POST', body: { kind: 'MOCK', testId: 't1' } }));
  });

  it('server instructions and sections replace the defaults', async () => {
    detail({}, { instructions: ['Read carefully.'], sections: [{ name: 'Paper I', questionCount: 60 }] });
    await renderWithProviders(<TestDetail />);
    expect(await screen.findByText('Read carefully.')).toBeTruthy();
    expect(screen.getByText('Paper I')).toBeTruthy();
    expect(screen.getByText('60 Qs')).toBeTruthy();
    expect(screen.queryByText(/timer is controlled by the server/)).toBeNull();
  });

  it('PREMIUM_REQUIRED from the server on start opens Premium', async () => {
    detail({});
    await renderWithProviders(<TestDetail />);
    await screen.findByTestId('start-test');
    api.mockRejectedValueOnce(new ApiRequestError(403, 'PREMIUM_REQUIRED', 'Premium needed.', false));
    await fireEvent.press(screen.getByTestId('start-test'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/premium'));
  });

  it('other start errors are shown inline', async () => {
    detail({});
    await renderWithProviders(<TestDetail />);
    await screen.findByTestId('start-test');
    api.mockRejectedValueOnce(new ApiRequestError(409, 'NOT_AVAILABLE', 'This test is not open yet.', false));
    await fireEvent.press(screen.getByTestId('start-test'));
    expect(await screen.findByText('This test is not open yet.')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('LOCKED: Unlock with Premium, no start button', async () => {
    detail({ access: 'LOCKED' });
    await renderWithProviders(<TestDetail />);
    await fireEvent.press(await screen.findByText('Unlock with Premium'));
    expect(mockPush).toHaveBeenCalledWith('/premium');
    expect(screen.queryByTestId('start-test')).toBeNull();
  });

  it('UPCOMING: disabled "Opens …" CTA, nothing is started', async () => {
    detail({ availableFrom: new Date(Date.now() + DAY).toISOString() });
    await renderWithProviders(<TestDetail />);
    await fireEvent.press(await screen.findByLabelText(/^Opens /));
    expect(screen.queryByTestId('start-test')).toBeNull();
    expect(api).not.toHaveBeenCalledWith('/attempts', expect.anything());
  });

  it('CLOSED: disabled closed CTA, nothing is started', async () => {
    detail({ availableUntil: new Date(Date.now() - DAY).toISOString() });
    await renderWithProviders(<TestDetail />);
    await fireEvent.press(await screen.findByLabelText('This test window has closed'));
    expect(api).not.toHaveBeenCalledWith('/attempts', expect.anything());
  });

  it('in progress: Resume test, no last-result link', async () => {
    detail({ inProgressAttemptId: 'run1' });
    await renderWithProviders(<TestDetail />);
    expect(await screen.findByText('Resume test')).toBeTruthy();
    expect(screen.queryByText('View last result')).toBeNull();
  });

  it('past attempt: Reattempt, last result and leaderboard links', async () => {
    detail({ lastAttemptId: 'done1' });
    await renderWithProviders(<TestDetail />);
    expect(await screen.findByText('Reattempt')).toBeTruthy();
    await fireEvent.press(screen.getByText('View last result'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/results/[attemptId]', params: { attemptId: 'done1', testKind: 'MOCK', testId: 't1' } });
    await fireEvent.press(screen.getByText('Leaderboard'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/leaderboard', params: { testKind: 'MOCK', testId: 't1' } });
  });
});
