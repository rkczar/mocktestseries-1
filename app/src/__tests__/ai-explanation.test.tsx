import { screen } from '@testing-library/react-native';

import { ExplanationView, cueTone } from '@/features/ai/explanation-view';
import { renderWithProviders } from './test-utils';

const full = {
  concept: 'Memory Trick: **RAAS** keeps pressure up.',
  optionAnalysis: { A: 'a wrong', C: 'c wrong' },
  pointsToRemember: ['p1', 'p2'],
  memoryTrick: 'Mnemonic',
  examinerTraps: ['t1'],
  trapWords: ['always', 'never'],
  examinerVariation: 'Variation text',
};
const HEADINGS = ['Concept', 'Why the other options are wrong', 'Points to remember', 'Memory trick', 'Examiner traps', 'Watch for these words', 'How the examiner can change this question'];

it('renders the website sections, headings and order', async () => {
  await renderWithProviders(<ExplanationView content={full} />);
  const headers = screen.getAllByRole('header').map((h) => h.props.children);
  expect(headers).toEqual(HEADINGS);
  expect(screen.getByText('always, never')).toBeTruthy();
  expect(screen.getByText('a wrong')).toBeTruthy();
  // Inline cue label and **bold** are split into their own runs, the asterisks dropped.
  expect(screen.getByText('RAAS')).toBeTruthy();
  expect(screen.queryByText(/\*\*/)).toBeNull();
});

it('skips empty sections like the website', async () => {
  await renderWithProviders(<ExplanationView content={{ ...full, optionAnalysis: {}, pointsToRemember: [], memoryTrick: '', examinerTraps: [], trapWords: [], examinerVariation: '' }} />);
  expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(['Concept']);
});

it('cue tones match the website table (first match wins)', () => {
  expect(cueTone('Examiner traps')).toBe('warning');
  expect(cueTone('Memory trick')).toBe('positive');
  expect(cueTone('Why the other options are wrong')).toBe('neutral');
  expect(cueTone('Points to remember')).toBe('primary');
  expect(cueTone('Concept')).toBe('secondary');
});
