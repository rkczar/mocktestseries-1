import { act, fireEvent, screen } from '@testing-library/react-native';

import { AskAi } from '@/features/ai/ask-ai';
import { apiFetch } from '@/lib/api';
import { renderWithProviders } from './test-utils';

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, apiFetch: jest.fn() };
});
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const content = (concept: string) => ({ concept, optionAnalysis: {}, pointsToRemember: [], memoryTrick: '', examinerTraps: [], trapWords: [], examinerVariation: '' });
const styles = [{ id: 'simpler', label: 'Simpler Explanation' }, { id: 'step-by-step', label: 'Step-by-Step Breakdown' }];

beforeEach(() => {
  api.mockReset();
  api.mockImplementation(async (_path, opts) => {
    const v = (opts?.body as { variantId?: string }).variantId;
    return { answer: 'x', remainingToday: 7, content: content(v ? `Styled ${v}` : 'Default concept'), styles } as never;
  });
});

it('shows the website "Explain it:" styles and fetches a style through /ai/explain with variantId', async () => {
  await renderWithProviders(<AskAi attemptId="a1" questionId="q1" lang="en" explanation variants={false} />);
  await act(async () => fireEvent.press(screen.getByTestId('ask-ai-button')));
  expect(await screen.findByText('Default concept')).toBeTruthy();
  expect(screen.getByText('Explain it:')).toBeTruthy();
  expect(screen.getByText('Simpler Explanation')).toBeTruthy();
  expect(screen.getByText('Step-by-Step Breakdown')).toBeTruthy();

  await act(async () => fireEvent.press(screen.getByTestId('explain-style-simpler')));
  expect(await screen.findByText('Styled simpler')).toBeTruthy();
  expect(api).toHaveBeenLastCalledWith('/ai/explain', expect.objectContaining({ method: 'POST', body: { attemptId: 'a1', questionId: 'q1', lang: 'en', variantId: 'simpler' } }));

  // Back to Default: cached, no new request.
  const calls = api.mock.calls.length;
  await act(async () => fireEvent.press(screen.getByTestId('explain-style-default')));
  expect(await screen.findByText('Default concept')).toBeTruthy();
  expect(api.mock.calls.length).toBe(calls);
});

it('hides the chip row when the server sends no styles (older server)', async () => {
  api.mockImplementation(async () => ({ answer: 'x', remainingToday: 7, content: content('Default concept') }) as never);
  await renderWithProviders(<AskAi attemptId="a1" questionId="q1" lang="en" explanation variants={false} />);
  await act(async () => fireEvent.press(screen.getByTestId('ask-ai-button')));
  expect(await screen.findByText('Default concept')).toBeTruthy();
  expect(screen.queryByTestId('explain-styles')).toBeNull();
});

it('blocks every chip (Default included) while a style generates, then shows the error with Retry', async () => {
  let fail = true;
  let reject: (e: Error) => void = () => {};
  api.mockImplementation(async (_path, opts) => {
    const v = (opts?.body as { variantId?: string }).variantId;
    if (!v || !fail) return { answer: 'x', remainingToday: 6, content: content(v ? `Styled ${v}` : 'Default concept'), styles } as never;
    return new Promise((_res, rej) => (reject = rej)) as never; // held until the test fails it
  });
  await renderWithProviders(<AskAi attemptId="a1" questionId="q1" lang="en" explanation variants={false} />);
  await act(async () => fireEvent.press(screen.getByTestId('ask-ai-button')));
  await screen.findByText('Default concept');
  await act(async () => fireEvent.press(screen.getByTestId('explain-style-simpler')));
  expect(screen.getByTestId('explain-style-default').props.accessibilityState.disabled).toBe(true);
  expect(screen.getByTestId('explain-style-step-by-step').props.accessibilityState.disabled).toBe(true);
  fail = false;
  await act(async () => reject(new Error('boom')));
  const retry = await screen.findByText('Retry');
  expect(screen.getByTestId('explain-style-default').props.accessibilityState.disabled).toBe(false);
  await act(async () => fireEvent.press(retry));
  expect(await screen.findByText('Styled simpler')).toBeTruthy();
});
