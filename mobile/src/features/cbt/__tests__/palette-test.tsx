/// <reference types="jest" />
import { fireEvent, render, screen } from '@testing-library/react-native';

import type { CbtQuestion } from '@mts/api-contracts';

import { Palette } from '../components/palette';
import { paletteCounts, paletteStatus } from '../engine';

jest.mock('@/lib/storage', () => ({ storage: { getString: () => undefined, set: () => undefined, remove: () => undefined } }));

const q = (id: string, extra: Partial<CbtQuestion> = {}): CbtQuestion => ({
  questionId: id, index: 0, section: null, text: id, imageUrl: null, options: [],
  questionType: 'SINGLE_CORRECT', selected: null, marked: false, reveal: null, ...extra,
});

const questions = [q('a'), q('b'), q('c'), q('d', { questionType: 'MULTIPLE_CORRECT' }), q('e'), q('f', { withdrawn: true })];
const answers = {
  a: { selected: 'A', marked: false },
  b: { selected: 'B', marked: true },
  c: { selected: null, marked: true },
  d: { selected: null, labels: [], marked: false }, // empty label set = unanswered
};
const visited = { a: true, b: true, c: true, d: true } as Record<string, true>;

test('status mapping follows the web precedence', () => {
  expect(questions.map((x) => paletteStatus(x, answers[x.questionId as keyof typeof answers], !!visited[x.questionId]))).toEqual([
    'answered', 'answered-marked', 'marked', 'not-answered', 'not-visited', 'withdrawn',
  ]);
  expect(paletteCounts(questions, answers, visited)).toEqual({
    answered: 1, 'answered-marked': 1, marked: 1, 'not-answered': 1, 'not-visited': 1, withdrawn: 1,
  });
});

test('palette renders legend counts, accessible cells, and navigates on press', async () => {
  const onSelect = jest.fn();
  await render(<Palette questions={questions} answers={answers} visited={visited} currentIndex={1} onSelect={onSelect} />);
  expect(screen.getByText('Answered (1)')).toBeTruthy();
  expect(screen.getByText('Not visited (1)')).toBeTruthy();
  expect(screen.getByText('Withdrawn (not scored) (1)')).toBeTruthy();
  expect(screen.getByLabelText('Question 2, Answered & marked, current')).toBeTruthy();
  expect(screen.getByLabelText('Question 4, Not answered')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('palette-5'));
  expect(onSelect).toHaveBeenCalledWith(4);
});
