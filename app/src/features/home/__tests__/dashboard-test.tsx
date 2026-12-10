/// <reference types="jest" />
import { fireEvent, screen } from '@testing-library/react-native';

import Home from '@/app/(tabs)/index';
import { apiFetch } from '@/lib/api';

import { renderWithProviders } from '../../../__tests__/test-utils';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), replace: jest.fn() } }));
jest.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ student: { name: 'Asha' } }) }));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const base = {
  exam: null,
  countdown: { status: 'UPCOMING', days: 10, label: '10 days to go' },
  recent: [],
  premium: { hasFullAccess: false, plans: [], trialEligible: false },
};

function serve(dashboard: object) {
  api.mockImplementation(async (path: string) =>
    (path === '/exams' ? { exams: [], activeExamId: 'e1' } : { ...base, ...dashboard }) as never,
  );
}

beforeEach(() => jest.clearAllMocks());

test('shows the web dashboard figures and weak topics linking to the topic subject test', async () => {
  serve({
    stats: { testsCompleted: 4, accuracyPercent: 62.5, averageScorePercent: null, streakDays: 3, mcqSolvedToday: 17, questionsAttempted: 240, averageScore: 88.333 },
    weakTopics: [
      { topicId: 't1', name: 'Cardiology', incorrectCount: 9, subjectId: 's1' },
      { topicId: 't2', name: 'Orphan topic', incorrectCount: 2, subjectId: null },
    ],
  });
  await renderWithProviders(<Home />);
  expect(await screen.findByText('3d')).toBeTruthy();
  expect(screen.getByLabelText('Accuracy (all exams): 62.5%')).toBeTruthy();
  expect(screen.getByLabelText('MCQs solved today: 17')).toBeTruthy();
  expect(screen.getByLabelText('Questions attempted: 240')).toBeTruthy();
  expect(screen.getByLabelText('Average score: 88.3')).toBeTruthy();
  await fireEvent.press(screen.getByText('Cardiology'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/test/[kind]/[id]', params: { kind: 'SUBJECT', id: 's1', topicId: 't1' } });
  expect(screen.queryByRole('button', { name: /Orphan topic/ })).toBeNull();
});

test('empty weak topics shows the web empty text; an older server without the new fields hides them', async () => {
  serve({ stats: { testsCompleted: 0, accuracyPercent: null, averageScorePercent: null, streakDays: 0, mcqSolvedToday: 0, questionsAttempted: 0, averageScore: null }, weakTopics: [] });
  const r = await renderWithProviders(<Home />);
  expect(await screen.findByText('Not enough data yet — keep practising.')).toBeTruthy();
  expect(screen.getByLabelText('Average score: —')).toBeTruthy();
  await r.unmount();

  serve({ stats: { testsCompleted: 1, accuracyPercent: null, averageScorePercent: null, streakDays: 0 } });
  await renderWithProviders(<Home />);
  expect(await screen.findByText('0d')).toBeTruthy();
  expect(screen.queryByText('Weak topics')).toBeNull();
  expect(screen.queryByText('MCQs solved today')).toBeNull();
});
