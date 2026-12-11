import type { AnalyticsResponse, SavedQuestionsResponse, TestCard } from '@mts/api-contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import Analytics from '@/app/analytics';
import SavedQuestions from '@/app/saved';
import { QuestionActions } from '@/features/study/question-actions';
import { groupByYear } from '@/features/tests/pyq-years';
import { ApiRequestError, apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => ({}),
  Stack: { Screen: () => null },
}));
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, apiFetch: jest.fn() };
});
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

beforeEach(() => jest.clearAllMocks());

describe('QuestionActions (player + review)', () => {
  it('shows difficulty; Save sends an idempotent PUT and flips to Saved', async () => {
    api.mockResolvedValue({ saved: true } as never);
    await renderWithProviders(<QuestionActions questionId="q1" attemptId="a1" saved={false} difficulty="MEDIUM" />);
    expect(screen.getByText('MEDIUM')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('save-q1'));
    await waitFor(() => expect(api).toHaveBeenCalledWith('/questions/q1/saved', { method: 'PUT', body: { saved: true } }));
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  it('Save rolls back when the server refuses', async () => {
    api.mockRejectedValue(new ApiRequestError(403, 'FORBIDDEN', 'no', false) as never);
    await renderWithProviders(<QuestionActions questionId="q1" saved />);
    await fireEvent.press(screen.getByTestId('save-q1'));
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
  });

  it('Report posts the web report type + message + attemptId', async () => {
    api.mockResolvedValue({ reported: true } as never);
    await renderWithProviders(<QuestionActions questionId="q1" attemptId="a1" />);
    await fireEvent.press(screen.getByTestId('report-q1'));
    await fireEvent.press(await screen.findByText('Wrong answer marked as correct'));
    await fireEvent.changeText(screen.getByLabelText('Details (optional)'), ' key is B ');
    await fireEvent.press(screen.getByTestId('report-submit'));
    await waitFor(() => expect(api).toHaveBeenCalledWith('/questions/q1/report', { method: 'POST', body: { reportType: 'WRONG_ANSWER', message: 'key is B', attemptId: 'a1' } }));
    expect(await screen.findByText(/our team will review/)).toBeTruthy();
  });
});

describe('PYQ year grouping', () => {
  it('groups by year in server order; no year goes last', () => {
    const c = (id: string, year: number | null) => ({ id, year }) as TestCard;
    expect(groupByYear([c('a', 2024), c('b', 2024), c('c', 2022), c('d', null)]).map(([y, l]) => [y, l.map((x) => x.id)])).toEqual([
      ['2024', ['a', 'b']],
      ['2022', ['c']],
      ['Other papers', ['d']],
    ]);
  });
});

describe('Saved questions screen', () => {
  it('shows the answer only when revealed; locked ones explain why', async () => {
    const data: SavedQuestionsResponse = {
      questions: [
        { id: 'q1', code: 'C1', text: 'Revealed stem', imageUrl: null, examName: 'Exam', subjectName: 'Anatomy', topicName: null, answerRevealed: true, lockReason: null, options: [{ label: 'A', text: 'Alpha', imageUrl: null, isCorrect: true }] },
        { id: 'q2', code: 'C2', text: 'Running stem', imageUrl: null, examName: 'Exam', subjectName: null, topicName: null, answerRevealed: false, lockReason: 'IN_PROGRESS', options: [{ label: 'A', text: 'Alpha', imageUrl: null }] },
      ],
    };
    api.mockImplementation(((path: string) => Promise.resolve(path.startsWith('/saved') ? data : { exams: [], activeExamId: null })) as never);
    await renderWithProviders(<SavedQuestions />);
    expect(await screen.findByText('Revealed stem')).toBeTruthy();
    expect(screen.getByLabelText('Option A, correct answer')).toBeTruthy();
    expect(screen.getByText('Answer unlocks after you submit the test.')).toBeTruthy();
  });
});

describe('Analytics screen', () => {
  it('renders overall rank, accuracy, weak topics and progress from /analytics', async () => {
    const a: AnalyticsResponse = {
      attempted: 40, unattempted: 10, correct: 30, incorrect: 10, accuracyPercent: 75,
      examPerformance: [{ examId: 'e1', name: 'RUHS MO', attempts: 3, averageScore: 51.25 }],
      subjectPerformance: [], weakTopics: [{ topicId: 't1', name: 'Renal', incorrectCount: 4 }],
      performanceOverTime: [{ date: '2026-12-01T10:00:00.000Z', score: 60, maxScore: 100, percentage: 60, testType: 'FULL_MOCK' }],
      savedQuestionsCount: 2,
      ranking: { examId: 'e1', examName: 'RUHS MO', overallRank: { examId: 'e1', examName: 'RUHS MO', rank: 5, total: 80, topPercent: 7, rankedTests: 3, required: 3 }, rankedTests: [] },
    };
    api.mockImplementation(((path: string) => Promise.resolve(path.startsWith('/analytics') ? a : { exams: [], activeExamId: null })) as never);
    await renderWithProviders(<Analytics />);
    expect(await screen.findByText('#5 of 80')).toBeTruthy();
    expect(screen.getByText('75%')).toBeTruthy();
    expect(screen.getByText('Renal')).toBeTruthy();
    expect(screen.getByText('Saved questions · 2')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Saved questions, 2'));
    expect(mockPush).toHaveBeenCalledWith('/saved');
  });
});
