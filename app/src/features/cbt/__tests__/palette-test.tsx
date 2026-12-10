/// <reference types="jest" />
import { fireEvent, render, screen } from '@testing-library/react-native';

import type { CbtQuestion } from '@mts/api-contracts';

import { useTheme } from '@/theme';

import { Palette, paletteColors } from '../components/palette';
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
  // Stitch legend chips: "{label} {count}" (was "{label} ({count})").
  expect(screen.getByText('Answered 1')).toBeTruthy();
  expect(screen.getByText('Not visited 1')).toBeTruthy();
  expect(screen.getByText('Withdrawn (not scored) 1')).toBeTruthy();
  expect(screen.getByLabelText('Question 2, Answered & marked, current')).toBeTruthy();
  expect(screen.getByLabelText('Question 4, Not answered')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('palette-5'));
  expect(onSelect).toHaveBeenCalledWith(4);
});

test('palette colours follow the Stitch status set (answered = brand primary, marked = warning)', async () => {
  let theme!: ReturnType<typeof useTheme>;
  const Probe = () => { theme = useTheme(); return null; };
  await render(<Probe />);
  const c = theme.colors;
  expect(paletteColors(theme, 'answered')).toEqual({ bg: c.primary, fg: c.onPrimary, border: c.primary });
  expect(paletteColors(theme, 'answered-marked')).toEqual({ bg: c.warningSoft, fg: c.warning, border: c.warningSoft });
  expect(paletteColors(theme, 'not-answered')).toEqual({ bg: c.card, fg: c.danger, border: c.danger });
  expect(paletteColors(theme, 'not-visited')).toEqual({ bg: c.elevated, fg: c.textMuted, border: c.elevated });
});

test('current-question ring sits outside the filled cell in the text colour (visible on an answered pill)', async () => {
  let theme!: ReturnType<typeof useTheme>;
  function Probe() {
    theme = useTheme();
    return null;
  }
  await render(<Probe />);
  await render(<Palette questions={questions} answers={answers} visited={visited} currentIndex={0} onSelect={() => {}} />);
  const style = Object.assign({}, ...[screen.getByTestId('palette-1').props.style].flat(Infinity).filter(Boolean));
  expect(style.backgroundColor).toBe(theme.colors.primary); // answered pill
  expect(style.outlineColor).toBe(theme.colors.text);
  expect(style.outlineOffset).toBeGreaterThan(0);
  const other = Object.assign({}, ...[screen.getByTestId('palette-2').props.style].flat(Infinity).filter(Boolean));
  expect(other.outlineWidth).toBeUndefined();
});
