import type { ResultResponse, ReviewQuestion } from '@mts/api-contracts';
import { fireEvent, screen } from '@testing-library/react-native';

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
  const content = { concept: 'Alpha is right because **renin** rises.', optionAnalysis: { B: 'Beta is a distractor.' }, pointsToRemember: ['High yield: renin'], memoryTrick: 'RAAS', examinerTraps: ['Confusing A with B'], trapWords: ['always', 'never'], examinerVariation: 'Ask about B instead.' };
  const route = (opts: { locked?: boolean; askAi?: boolean; features?: Record<string, boolean>; ai?: () => unknown; variants?: () => unknown } = {}) =>
    api.mockImplementation(async (path: string) => {
      if (path === '/config') return { features: { ...config(opts.askAi ?? true).features, ...opts.features } } as never;
      if (path === '/attempts/a1/result') return result({ locked: !!opts.locked }) as never;
      if (path === '/attempts/a1/review') return { attemptId: 'a1', questions } as never;
      if (path === '/ai/explain') return opts.ai!() as never;
      if (path === '/ai/variants') return opts.variants!() as never;
      throw new Error(`unexpected ${path}`);
    });
  const next = () => fireEvent.press(screen.getByTestId('review-next'));

  it('held result: never requests the answer key', async () => {
    route({ locked: true });
    await renderWithProviders(<Review />);
    expect(await screen.findByText('Review not available yet', {}, { timeout: 5000 })).toBeTruthy();
    expect(api).not.toHaveBeenCalledWith('/attempts/a1/review', expect.anything());
  });

  it('step through: status, correct and chosen options, and the explanation on each question', async () => {
    route();
    await renderWithProviders(<Review />);
    expect(await screen.findByText('Question q1')).toBeTruthy();
    expect(screen.getByText('Because alpha.')).toBeTruthy();
    expect(screen.getAllByLabelText('Option A: Alpha, correct answer, your answer')).toHaveLength(1);
    await next();
    expect(await screen.findByText('Question q2')).toBeTruthy();
    expect(screen.getAllByLabelText('Option B: Beta, your answer')).toHaveLength(1);
    await next();
    expect(await screen.findByText('Not attempted')).toBeTruthy();
    await next();
    expect(await screen.findByText('Question q4')).toBeTruthy();
    expect(screen.getAllByText('Withdrawn').length).toBeGreaterThan(0);
  });

  it('Ask AI: posts attempt + question + language, shows the structured explanation and the usage line', async () => {
    route({ ai: () => ({ answer: 'plain', remainingToday: 7, content, isStale: true }) });
    await renderWithProviders(<Review />);
    await screen.findByText('Question q1');
    await next();
    await screen.findByText('Question q2');
    await fireEvent.press(screen.getByText('Ask AI'));
    expect(await screen.findByText('Concept')).toBeTruthy();
    expect(screen.getByText('Why the other options are wrong')).toBeTruthy();
    expect(screen.getByText('Examiner traps')).toBeTruthy();
    expect(screen.getByText('always, never')).toBeTruthy();
    expect(screen.getByText('This question was updated after this explanation was generated — it may be outdated.')).toBeTruthy();
    expect(screen.getByText('7 AI uses remaining today')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/ai/explain', expect.objectContaining({ method: 'POST', body: { attemptId: 'a1', questionId: 'q2', lang: 'en' } }));
  });

  it('withdrawn question: no AI buttons', async () => {
    mockParams = { attemptId: 'a1', q: '4' };
    route();
    await renderWithProviders(<Review />);
    await screen.findByText('Question q4');
    expect(screen.queryByText('Ask AI')).toBeNull();
    expect(screen.queryByText('AI Question Variant')).toBeNull();
  });

  it('Ask AI: the daily limit is shown inline with the reset hint and no Retry', async () => {
    route({
      ai: () => {
        throw new ApiRequestError(429, 'RATE_LIMITED', 'Daily AI limit reached.', false);
      },
    });
    await renderWithProviders(<Review />);
    await fireEvent.press(await screen.findByText('Ask AI'));
    expect(await screen.findByText('Daily AI limit reached.')).toBeTruthy();
    expect(screen.getByText("You've used your daily AI allowance. Free uses reset at midnight (IST).")).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();
  });

  it('Ask AI: a retryable failure offers Retry, which asks again', async () => {
    let n = 0;
    route({
      ai: () => {
        if (++n === 1) throw new ApiRequestError(503, 'NOT_AVAILABLE', 'AI is busy.', true);
        return { answer: 'ok', remainingToday: null, content };
      },
    });
    await renderWithProviders(<Review />);
    await fireEvent.press(await screen.findByText('Ask AI'));
    expect(await screen.findByText('AI is busy.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByText('Concept')).toBeTruthy();
    expect(screen.getByText('Unlimited AI')).toBeTruthy();
    expect(n).toBe(2);
  });

  it('AI Question Variant: lists variants; picking an option reveals the answer and explanation', async () => {
    route({
      variants: () => ({
        requested: 3, generatedNow: 1, remainingToday: 4,
        variants: [{ id: 'v1', code: 'RUHS 2024 AI01', slot: 'AI01', text: 'Variant stem', options: [{ label: 'A', text: 'Yes', isCorrect: true }, { label: 'B', text: 'No', isCorrect: false }], explanation: 'Because yes.', optionAnalysis: { B: 'No is wrong.' } }],
      }),
    });
    await renderWithProviders(<Review />);
    await fireEvent.press(await screen.findByText('AI Question Variant'));
    expect(await screen.findByText('Variant stem')).toBeTruthy();
    expect(screen.getByText('AI01')).toBeTruthy();
    expect(screen.getByText(/1 unique practice question \(3 requested/)).toBeTruthy();
    expect(screen.getByText('Only 4 AI uses remaining today')).toBeTruthy();
    expect(screen.queryByText(/Correct Answer/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('Option B: No'));
    expect(await screen.findByText(/Correct Answer: A\. Yes/)).toBeTruthy();
    expect(screen.getByText(/you chose B/)).toBeTruthy();
    expect(screen.getByText('Because yes.')).toBeTruthy();
    expect(screen.getByText(/No is wrong\./)).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/ai/variants', expect.objectContaining({ method: 'POST', body: { attemptId: 'a1', questionId: 'q1', lang: 'en' } }));
  });

  it('AI Question Variant: none could be generated → empty state with Try again', async () => {
    route({ variants: () => ({ requested: 3, generatedNow: 0, remainingToday: 9, variants: [] }) });
    await renderWithProviders(<Review />);
    await fireEvent.press(await screen.findByText('AI Question Variant'));
    expect(await screen.findByText('No sufficiently different practice questions could be generated this time.')).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
  });

  it('AI hidden when the server AI switch is off', async () => {
    route({ askAi: false });
    await renderWithProviders(<Review />);
    await screen.findByText('Question q1');
    expect(screen.queryByText('Ask AI')).toBeNull();
    expect(screen.queryByText('AI Question Variant')).toBeNull();
  });

  it('app switch aiExplanation off hides Ask AI only', async () => {
    route({ features: { aiExplanation: false, aiVariants: true } });
    await renderWithProviders(<Review />);
    await screen.findByText('Question q1');
    expect(screen.queryByText('Ask AI')).toBeNull();
    expect(screen.getByText('AI Question Variant')).toBeTruthy();
  });

  it('app switch aiVariants off hides AI Question Variant only', async () => {
    route({ features: { aiExplanation: true, aiVariants: false } });
    await renderWithProviders(<Review />);
    await screen.findByText('Question q1');
    expect(screen.getByText('Ask AI')).toBeTruthy();
    expect(screen.queryByText('AI Question Variant')).toBeNull();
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
