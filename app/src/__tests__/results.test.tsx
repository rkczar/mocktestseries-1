import type { ResultResponse, ReviewQuestion } from '@mts/api-contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import Leaderboard from '@/app/leaderboard';
import Result from '@/app/results/[attemptId]/index';
import Review from '@/app/results/[attemptId]/review';
import { ApiRequestError, apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, apiFetch: jest.fn() };
});
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const result = (o: Partial<ResultResponse> = {}): ResultResponse => ({
  attemptId: 'a1', title: 'Full Mock 3', locked: false, lockedUntil: null, review: { available: true, reason: null },
  score: 120, maxScore: 200, correct: 34, incorrect: 16, unattempted: 50, accuracyPercent: 68, timeTakenSeconds: 5400,
  rank: { rank: 12, total: 340, percentile: 96.6 },
  subjects: [
    { name: 'Anatomy', correct: 3, incorrect: 2, unattempted: 0, accuracyPercent: 60 },
    { name: 'Physiology', correct: 1, incorrect: 3, unattempted: 1, accuracyPercent: 25 },
  ],
  weakTopics: [{ name: 'Renal physiology', accuracyPercent: 25 }],
  ...o,
});
const q = (o: Partial<ReviewQuestion> & Pick<ReviewQuestion, 'questionId' | 'status'>): ReviewQuestion =>
  ({
    index: 0, section: null, text: `Question ${o.questionId}`, imageUrl: null, questionType: 'SINGLE_CORRECT',
    options: [{ label: 'A', text: 'Alpha', imageUrl: null }, { label: 'B', text: 'Beta', imageUrl: null }],
    selected: null, marked: false, correctLabel: 'A', explanation: null, ...o,
  }) as ReviewQuestion;
const config = (askAi: boolean) => ({ features: { googleLogin: false, otpLogin: true, askAi, storePurchases: false, liveCbt: true } });

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { attemptId: 'a1' };
});

describe('Result', () => {
  it('released: score, counts, accuracy, time, rank, subject-wise and weak topics from the API', async () => {
    api.mockResolvedValue(result() as never);
    await renderWithProviders(<Result />);
    expect(await screen.findByText('120')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/attempts/a1/result', expect.anything());
    expect(screen.getByText('of 200')).toBeTruthy();
    expect(screen.getByText('68% accuracy')).toBeTruthy();
    expect(screen.getByText('Time taken: 1h 30m')).toBeTruthy();
    expect(screen.getByText('34')).toBeTruthy();
    expect(screen.getByText('16')).toBeTruthy();
    expect(screen.getByText('50')).toBeTruthy();
    expect(screen.getByLabelText('All-India rank 12 of 340, 97 percentile')).toBeTruthy();
    expect(screen.getByText('3 / 5 · 60%')).toBeTruthy();
    expect(screen.getByText('1 correct · 3 wrong · 1 skipped')).toBeTruthy();
    expect(screen.getByText('Renal physiology')).toBeTruthy();
    await fireEvent.press(screen.getByText('Review answers'));
    expect(mockPush).toHaveBeenCalledWith('/results/a1/review');
    expect(screen.queryByText('Leaderboard')).toBeNull(); // no test id known → no link
  });

  it('leaderboard link appears when the test is known; weak topic opens subject tests', async () => {
    mockParams = { attemptId: 'a1', testKind: 'MOCK', testId: 'm1' };
    api.mockResolvedValue(result() as never);
    await renderWithProviders(<Result />);
    await fireEvent.press(await screen.findByText('Leaderboard'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/leaderboard', params: { testKind: 'MOCK', testId: 'm1' } });
    await fireEvent.press(screen.getByLabelText(/Renal physiology/));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/tests', params: { kind: 'SUBJECT' } });
  });

  it('no rank yet: explains why', async () => {
    api.mockResolvedValue(result({ rank: null, subjects: [], weakTopics: [] }) as never);
    await renderWithProviders(<Result />);
    expect(await screen.findByText('Rank appears once enough students attempt this test.')).toBeTruthy();
    expect(screen.queryByText('Subject-wise')).toBeNull();
  });

  it('held result: locked screen with the release time, no score or review link', async () => {
    api.mockResolvedValue(
      result({ locked: true, lockedUntil: '2027-01-20T10:00:00Z', score: null, maxScore: null, correct: null, incorrect: null, unattempted: null, accuracyPercent: null, rank: null, subjects: [], weakTopics: [], review: { available: false, reason: 'LOCKED_RESULT' } }) as never,
    );
    await renderWithProviders(<Result />);
    expect(await screen.findByText('Result not released yet')).toBeTruthy();
    expect(screen.getByText(/Results and answer key unlock on /)).toBeTruthy();
    expect(screen.queryByText('Review answers')).toBeNull();
  });

  it('error: retryable error state', async () => {
    api.mockRejectedValue(new ApiRequestError(404, 'NOT_FOUND', 'Attempt not found.', false));
    await renderWithProviders(<Result />);
    expect(await screen.findByText('Attempt not found.')).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
  });
});

describe('Review', () => {
  const questions = [
    q({ questionId: 'q1', index: 0, status: 'CORRECT', selected: 'A', explanation: 'Because alpha.' }),
    q({ questionId: 'q2', index: 1, status: 'INCORRECT', selected: 'B' }),
    q({ questionId: 'q3', index: 2, status: 'UNATTEMPTED' }),
    q({ questionId: 'q4', index: 3, status: 'WITHDRAWN' }),
  ];
  const route = (opts: { locked?: boolean; askAi?: boolean; ai?: () => unknown } = {}) =>
    api.mockImplementation(async (path: string) => {
      if (path === '/config') return config(opts.askAi ?? true) as never;
      if (path === '/attempts/a1/result') return result({ locked: !!opts.locked }) as never;
      if (path === '/attempts/a1/review') return { attemptId: 'a1', questions } as never;
      if (path === '/ai/explain') return opts.ai!() as never;
      throw new Error(`unexpected ${path}`);
    });

  it('held result: never requests the answer key', async () => {
    route({ locked: true });
    await renderWithProviders(<Review />);
    expect(await screen.findByText('Review not available yet', {}, { timeout: 5000 })).toBeTruthy();
    expect(api).not.toHaveBeenCalledWith('/attempts/a1/review', expect.anything());
  });

  it('shows every question with status, marks correct and chosen options, and the explanation', async () => {
    route();
    await renderWithProviders(<Review />);
    expect(await screen.findByText('Question q1')).toBeTruthy();
    expect(screen.getByText('Because alpha.')).toBeTruthy();
    expect(screen.getByText('Not attempted')).toBeTruthy();
    expect(screen.getByText('Withdrawn')).toBeTruthy();
    expect(screen.getAllByLabelText('Option A: Alpha, correct answer, your answer')).toHaveLength(1);
    expect(screen.getAllByLabelText('Option B: Beta, your answer')).toHaveLength(1);
  });

  it('filters by status', async () => {
    route();
    await renderWithProviders(<Review />);
    await screen.findByText('Question q1');
    await fireEvent.press(screen.getByLabelText('Incorrect'));
    await waitFor(() => expect(screen.queryByText('Question q1')).toBeNull());
    expect(screen.getByText('Question q2')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Skipped'));
    expect(await screen.findByText('Question q3')).toBeTruthy();
    expect(screen.queryByText('Question q2')).toBeNull();
  });

  it('Ask AI: posts attempt + question and shows the answer and remaining quota; none on withdrawn', async () => {
    route({ ai: () => ({ answer: 'AI says alpha.', remainingToday: 7 }) });
    await renderWithProviders(<Review />);
    await screen.findByText('Question q1');
    const buttons = await screen.findAllByText('Ask AI to explain');
    expect(buttons).toHaveLength(3); // q4 is withdrawn
    await fireEvent.press(buttons[1]);
    expect(await screen.findByText('AI says alpha.')).toBeTruthy();
    expect(screen.getByText('7 AI explanations left today')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/ai/explain', expect.objectContaining({ method: 'POST', body: { attemptId: 'a1', questionId: 'q2' } }));
  });

  it('Ask AI: a gate refusal (quota) is shown inline', async () => {
    route({
      ai: () => {
        throw new ApiRequestError(429, 'RATE_LIMITED', 'Daily AI limit reached.', false);
      },
    });
    await renderWithProviders(<Review />);
    await fireEvent.press((await screen.findAllByText('Ask AI to explain'))[0]);
    expect(await screen.findByText('Daily AI limit reached.')).toBeTruthy();
  });

  it('Ask AI hidden when the feature is off', async () => {
    route({ askAi: false });
    await renderWithProviders(<Review />);
    await screen.findByText('Question q1');
    expect(screen.queryByText('Ask AI to explain')).toBeNull();
  });
});

describe('Leaderboard', () => {
  beforeEach(() => {
    mockParams = { testKind: 'MOCK', testId: 'm1' };
  });

  it('lists ranks, highlights me', async () => {
    api.mockResolvedValue({
      entries: [
        { rank: 1, name: 'Ravi', score: 180, isMe: false },
        { rank: 2, name: 'Asha', score: 170, isMe: true },
      ],
      me: { rank: 2, score: 170 },
      total: 40,
    } as never);
    await renderWithProviders(<Leaderboard />);
    expect(await screen.findByText('You: #2 of 40')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/leaderboard?testKind=MOCK&testId=m1', expect.anything());
    expect(screen.getByLabelText('Rank 1, Ravi, score 180')).toBeTruthy();
    expect(screen.getByLabelText('Rank 2, Asha (you), score 170')).toBeTruthy();
  });

  it('empty board', async () => {
    api.mockResolvedValue({ entries: [], me: null, total: 0 } as never);
    await renderWithProviders(<Leaderboard />);
    expect(await screen.findByText('No ranks yet')).toBeTruthy();
  });

  it('not available (no submission / held) shows the server message', async () => {
    api.mockRejectedValue(new ApiRequestError(409, 'NOT_AVAILABLE', 'The leaderboard opens when results are released.', false));
    await renderWithProviders(<Leaderboard />);
    expect(await screen.findByText('The leaderboard opens when results are released.')).toBeTruthy();
  });
});
