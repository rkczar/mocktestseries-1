import type { TestCard as TestCardT } from '@mts/api-contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import TestDetail from '@/app/test/[kind]/[id]';
import { ApiRequestError, apiFetch } from '@/lib/api';

import { renderWithProviders } from '../../../__tests__/test-utils';
import { buildStartRequest, initialSetup } from '../test-setup';

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a), setParams: jest.fn(), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;

const DAY = 24 * 60 * 60_000;
const card = (o: Partial<TestCardT> = {}): TestCardT => ({
  id: 't1', kind: 'MOCK', title: 'Full Mock 1', questionCount: 100, durationMinutes: 120, negativeMarking: 0.33, access: 'FREE',
  availableFrom: null, availableUntil: null, inProgressAttemptId: null, lastAttemptId: null, ...o,
});
const exams = { exams: [{ id: 'e1', slug: 's', name: 'RUHS MO', shortName: 'RUHS MO', enrolled: true, examDate: null, examDateNote: null }], activeExamId: 'e1' };

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
});

describe('buildStartRequest', () => {
  const subject = card({ kind: 'SUBJECT', id: 's1', durationMinutes: null });
  it('non-configurable test sends no config', () => {
    expect(buildStartRequest(card(), { configurable: false, setup: initialSetup(card()), examId: 'e1' })).toEqual({ ok: true, body: { kind: 'MOCK', testId: 't1' } });
  });
  it('formal default = Exam Mode + Standard time', () => {
    expect(buildStartRequest(card(), { configurable: true, setup: initialSetup(card()), examId: null })).toEqual({ ok: true, body: { kind: 'MOCK', testId: 't1', config: { answerMode: 'EXAM', durationMode: 'FIXED' } } });
  });
  it('practice drops the duration; custom validates 1..600', () => {
    const s = initialSetup(card());
    expect(buildStartRequest(card(), { configurable: true, setup: { ...s, answerMode: 'PRACTICE', durationMode: 'CUSTOM' }, examId: null })).toMatchObject({ body: { config: { answerMode: 'PRACTICE' } } });
    expect(buildStartRequest(card(), { configurable: true, setup: { ...s, durationMode: 'CUSTOM', customMinutes: '601' }, examId: null })).toMatchObject({ ok: false });
    expect(buildStartRequest(card(), { configurable: true, setup: { ...s, durationMode: 'CUSTOM', customMinutes: '45' }, examId: null })).toMatchObject({ body: { config: { durationMode: 'CUSTOM', customMinutes: 45 } } });
  });
  it('subject: exam + count (+ topic), default 10 and 1 min per question', () => {
    expect(buildStartRequest(subject, { configurable: true, setup: initialSetup(subject), examId: 'e1', topicId: 'tp1' })).toEqual({
      ok: true,
      body: { kind: 'SUBJECT', testId: 's1', config: { answerMode: 'EXAM', durationMode: 'PER_QUESTION' }, subject: { examId: 'e1', count: 10, topicId: 'tp1' } },
    });
    expect(buildStartRequest(subject, { configurable: true, setup: { ...initialSetup(subject), count: '201' }, examId: 'e1' })).toMatchObject({ ok: false });
    expect(buildStartRequest(subject, { configurable: true, setup: initialSetup(subject), examId: null })).toMatchObject({ ok: false });
  });
});

describe('Test detail start flows', () => {
  const routeApi = (path: string, detail: object) =>
    api.mockImplementation(async (p: string, init?: { method?: string }) => {
      if (p === path) return detail as never;
      if (p === '/exams') return exams as never;
      if (p === '/attempts' && init?.method === 'POST') return { attemptId: 'new1', resumed: false } as never;
      throw new Error(`unexpected ${p}`);
    });

  it('Subject Test: chooses count + Practice, sends subject {examId, count, topicId}', async () => {
    mockParams = { kind: 'SUBJECT', id: 's1', topicId: 'tp1' };
    routeApi('/tests/SUBJECT/s1', { test: card({ kind: 'SUBJECT', id: 's1', title: 'Anatomy', questionCount: 500, durationMinutes: null }), instructions: [], sections: [], configurable: true });
    await renderWithProviders(<TestDetail />);
    await fireEvent.press(await screen.findByLabelText('30'));
    await fireEvent.press(screen.getByLabelText('Show answer after each question'));
    expect(screen.queryByText('Choose test duration')).toBeNull();
    await waitFor(() => expect(api).toHaveBeenCalledWith('/exams', expect.anything()));
    await fireEvent.press(screen.getByTestId('start-test'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/attempt/new1'));
    expect(api).toHaveBeenCalledWith('/attempts', expect.objectContaining({
      body: { kind: 'SUBJECT', testId: 's1', config: { answerMode: 'PRACTICE' }, subject: { examId: 'e1', count: 30, topicId: 'tp1' } },
    }));
  });

  it('configurable mock: Custom time is sent as config', async () => {
    mockParams = { kind: 'MOCK', id: 't1' };
    routeApi('/tests/MOCK/t1', { test: card(), instructions: [], sections: [], configurable: true });
    await renderWithProviders(<TestDetail />);
    await fireEvent.press(await screen.findByLabelText('Custom time'));
    await fireEvent.changeText(screen.getByLabelText('Minutes total (1–600)'), '90');
    await fireEvent.press(screen.getByTestId('start-test'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/attempt/new1'));
    expect(api).toHaveBeenCalledWith('/attempts', expect.objectContaining({ body: { kind: 'MOCK', testId: 't1', config: { answerMode: 'EXAM', durationMode: 'CUSTOM', customMinutes: 90 } } }));
  });

  it('Live CBT not enrolled: Enroll, refresh, then Start', async () => {
    mockParams = { kind: 'LIVE', id: 'l1' };
    let enrolled = false;
    api.mockImplementation(async (p: string, init?: { method?: string }) => {
      if (p === '/tests/LIVE/l1') return { test: card({ kind: 'LIVE', id: 'l1' }), instructions: [], sections: [], configurable: false, enrollment: { required: true, enrolled } } as never;
      if (p === '/tests/LIVE/l1/enroll') {
        enrolled = true;
        return { status: 'ENROLLED' } as never;
      }
      if (p === '/attempts' && init?.method === 'POST') return { attemptId: 'live1', resumed: false } as never;
      throw new Error(`unexpected ${p}`);
    });
    await renderWithProviders(<TestDetail />);
    expect(screen.queryByTestId('start-test')).toBeNull();
    await fireEvent.press(await screen.findByTestId('enroll-test'));
    expect(api).toHaveBeenCalledWith('/tests/LIVE/l1/enroll', expect.objectContaining({ method: 'POST' }));
    await fireEvent.press(await screen.findByTestId('start-test'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/attempt/live1'));
    expect(screen.getByText("You're enrolled in this Live Test.")).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/attempts', expect.objectContaining({ body: { kind: 'LIVE', testId: 'l1' } }));
  });

  it('Live CBT upcoming: can enroll early; enroll errors are shown', async () => {
    mockParams = { kind: 'LIVE', id: 'l1' };
    api.mockImplementation(async (p: string) => {
      if (p === '/tests/LIVE/l1') return { test: card({ kind: 'LIVE', id: 'l1', availableFrom: new Date(Date.now() + DAY).toISOString() }), instructions: [], sections: [], enrollment: { required: true, enrolled: false } } as never;
      throw new ApiRequestError(409, 'NOT_AVAILABLE', 'Enrollment has not opened yet.', false);
    });
    await renderWithProviders(<TestDetail />);
    await fireEvent.press(await screen.findByTestId('enroll-test'));
    expect(await screen.findByText('Enrollment has not opened yet.')).toBeTruthy();
    expect(screen.queryByTestId('start-test')).toBeNull();
  });
});
