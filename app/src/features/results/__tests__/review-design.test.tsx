import type { ReviewQuestion } from '@mts/api-contracts';
import { screen } from '@testing-library/react-native';

import { renderWithProviders } from '@/__tests__/test-utils';
import { contrastRatio } from '@/theme/contrast';
import { palettes, type ThemeName } from '@/theme/tokens';

import { ReviewQuestionCard } from '../review-question';

jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));

const rq = (o: Partial<ReviewQuestion> = {}): ReviewQuestion => ({
  questionId: 'q1', index: 11, section: 'Medicine', text: 'Stem', imageUrl: null,
  options: [{ label: 'A', text: 'optA', imageUrl: null }, { label: 'B', text: 'optB', imageUrl: null }, { label: 'C', text: 'optC', imageUrl: null }],
  questionType: 'SINGLE_CORRECT', selected: 'B', marked: false, correctLabel: 'A', explanation: 'Because.', status: 'INCORRECT', ...o,
});

test('meta row, status pill, option notes and explanation heading', async () => {
  await renderWithProviders(<ReviewQuestionCard q={rq()} attemptId="a1" askAi={false} total={100} />);
  expect(screen.getByText('Q 12 of 100')).toBeTruthy();
  expect(screen.getByText('Medicine')).toBeTruthy();
  expect(screen.getByText('Incorrect')).toBeTruthy();
  expect(screen.getByText('Correct answer')).toBeTruthy();
  expect(screen.getByText('Your answer')).toBeTruthy();
  expect(screen.getByText('Explanation')).toBeTruthy();
  expect(screen.getByLabelText('Option A: optA, correct answer')).toBeTruthy();
  expect(screen.getByLabelText('Option B: optB, your answer')).toBeTruthy();
});

test('correct + chosen option shows both notes; no total → plain "Q n"', async () => {
  await renderWithProviders(<ReviewQuestionCard q={rq({ selected: 'A', status: 'CORRECT', section: null })} attemptId="a1" askAi={false} />);
  expect(screen.getByText('Q 12')).toBeTruthy();
  expect(screen.getByText('Correct answer · Your answer')).toBeTruthy();
});

// Review colour pairs not covered by the global theme test.
describe.each(Object.keys(palettes) as ThemeName[])('%s: review pairs >= 4.5', (name) => {
  const c = palettes[name];
  it.each([
    ['successSoft', 'success'], ['dangerSoft', 'danger'], ['textMuted', 'elevated'], ['text', 'elevated'],
    ['text', 'successSoft'], ['text', 'dangerSoft'], ['text', 'infoSoft'], ['text', 'primarySoft'], ['textMuted', 'primarySoft'],
  ] as const)('%s on %s', (fg, bg) => {
    expect(contrastRatio(c[fg], c[bg])).toBeGreaterThanOrEqual(4.5);
  });
});
