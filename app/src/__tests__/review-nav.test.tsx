import type { ResultResponse, ReviewQuestion } from '@mts/api-contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import Review from '@/app/results/[attemptId]/review';
import { apiFetch } from '@/lib/api';

import { renderWithProviders } from './test-utils';

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() }, useLocalSearchParams: () => mockParams }));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const q = (id: string, index: number, status: ReviewQuestion['status']): ReviewQuestion =>
  ({
    questionId: id, index, section: null, text: `Question ${id}`, imageUrl: null, questionType: 'SINGLE_CORRECT',
    options: [{ label: 'A', text: 'Alpha', imageUrl: null }, { label: 'B', text: 'Beta', imageUrl: null }],
    selected: status === 'UNATTEMPTED' ? null : status === 'CORRECT' ? 'A' : 'B', marked: false, correctLabel: 'A', explanation: null, status,
  }) as ReviewQuestion;
const questions = [q('q1', 0, 'CORRECT'), q('q2', 1, 'INCORRECT'), q('q3', 2, 'UNATTEMPTED'), q('q4', 3, 'WITHDRAWN')];
let aiCalls = 0;

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { attemptId: 'a1' };
  aiCalls = 0;
  api.mockImplementation(async (path: string) => {
    if (path === '/config') return { features: { askAi: true } } as never;
    if (path === '/attempts/a1/result') return { attemptId: 'a1', locked: false, review: { available: true, reason: null } } as Partial<ResultResponse> as never;
    if (path === '/attempts/a1/review') return { attemptId: 'a1', questions } as never;
    if (path === '/ai/explain') return { answer: `AI answer ${++aiCalls}`, remainingToday: 5 } as never;
    throw new Error(`unexpected ${path}`);
  });
});

const shown = (id: string) => screen.queryByText(`Question ${id}`);

test('one question at a time; Previous disabled on first, Next disabled on last; counter follows', async () => {
  await renderWithProviders(<Review />);
  expect(await screen.findByText('Question q1')).toBeTruthy();
  expect(shown('q2')).toBeNull();
  expect(screen.getByTestId('review-position')).toHaveTextContent('Question 1 of 4');
  expect(screen.getByTestId('review-prev')).toBeDisabled();
  expect(screen.getByTestId('review-next')).toBeEnabled();

  await fireEvent.press(screen.getByTestId('review-next'));
  expect(await screen.findByText('Question q2')).toBeTruthy();
  expect(shown('q1')).toBeNull();
  expect(screen.getByTestId('review-position')).toHaveTextContent('Question 2 of 4');
  expect(screen.getByTestId('review-prev')).toBeEnabled();

  await fireEvent.press(screen.getByTestId('review-next'));
  await fireEvent.press(screen.getByTestId('review-next'));
  expect(screen.getByTestId('review-position')).toHaveTextContent('Question 4 of 4');
  expect(screen.getByTestId('review-next')).toBeDisabled();
  await fireEvent.press(screen.getByTestId('review-prev'));
  expect(screen.getByTestId('review-position')).toHaveTextContent('Question 3 of 4');
});

test('grid: status labels for every cell, legend counts, filter, jump to a question', async () => {
  await renderWithProviders(<Review />);
  await screen.findByText('Question q1');
  expect(screen.getByText('Correct (1)')).toBeTruthy();
  expect(screen.getByText('Withdrawn (1)')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('review-open-grid'));
  expect(screen.getByLabelText('Go to question 1, correct, current')).toBeTruthy();
  expect(screen.getByLabelText('Go to question 2, incorrect')).toBeTruthy();
  expect(screen.getByLabelText('Go to question 3, not answered')).toBeTruthy();
  expect(screen.getByLabelText('Go to question 4, withdrawn')).toBeTruthy();

  await fireEvent.press(screen.getByLabelText('Incorrect'));
  expect(screen.queryByTestId('review-cell-1')).toBeNull();
  await fireEvent.press(screen.getByTestId('review-cell-2'));
  expect(await screen.findByText('Question q2')).toBeTruthy();
  expect(screen.getByTestId('review-position')).toHaveTextContent('Question 2 of 4');
});

test('deep link ?q=3 opens question 3', async () => {
  mockParams = { attemptId: 'a1', q: '3' };
  await renderWithProviders(<Review />);
  expect(await screen.findByText('Question q3')).toBeTruthy();
  expect(screen.getByTestId('review-position')).toHaveTextContent('Question 3 of 4');
});

test('deep link out of range clamps to the last question', async () => {
  mockParams = { attemptId: 'a1', q: '99' };
  await renderWithProviders(<Review />);
  await waitFor(() => expect(screen.getByTestId('review-position')).toHaveTextContent('Question 4 of 4'));
});

test('Ask AI answer survives navigating away and back (no second request)', async () => {
  await renderWithProviders(<Review />);
  await screen.findByText('Question q1');
  await fireEvent.press(await screen.findByText('Ask AI'));
  expect(await screen.findByText('AI answer 1')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('review-next'));
  await screen.findByText('Question q2');
  expect(screen.queryByText('AI answer 1')).toBeNull();
  await fireEvent.press(screen.getByTestId('review-prev'));
  expect(await screen.findByText('AI answer 1')).toBeTruthy();
  expect(aiCalls).toBe(1);
});
