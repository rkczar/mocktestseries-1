import type { AttemptConfig, StartAttemptRequest, TestCard } from '@mts/api-contracts';

/**
 * Pre-test choices, mirrored from the website (web/lib/attempt-config.ts, test-mode-fields.tsx,
 * question-count-presets.tsx, subject-test/actions.ts). The server re-validates every value.
 */
export type TimeMode = NonNullable<AttemptConfig['durationMode']>;
export type AnswerMode = AttemptConfig['answerMode'];

export const MAX_CUSTOM_DURATION_MINUTES = 600;
export const MAX_SUBJECT_TEST_QUESTIONS = 200;
export const COUNT_PRESETS = [10, 20, 30, 50];
export const DEFAULT_SUBJECT_COUNT = 10;
/** Mock Test / Previous Year Paper (Exam Mode). */
export const FORMAL_TIME_MODES: readonly TimeMode[] = ['FIXED', 'PER_QUESTION', 'CUSTOM'];
/** Subject Test (Exam Mode). */
export const PRACTICE_TIME_MODES: readonly TimeMode[] = ['PER_QUESTION', 'UNLIMITED', 'CUSTOM'];

export const TIME_MODE_LABELS: Record<TimeMode, string> = {
  FIXED: 'Standard test time',
  PER_QUESTION: '1 minute per question',
  CUSTOM: 'Custom time',
  UNLIMITED: 'Unlimited time',
};

export const ANSWER_MODE_OPTIONS: readonly { value: AnswerMode; label: string; hint: string }[] = [
  { value: 'EXAM', label: 'Show answers after completing the test', hint: 'Complete the test first, then review answers and explanations.' },
  { value: 'PRACTICE', label: 'Show answer after each question', hint: 'Select an answer to immediately check it and learn before moving on.' },
];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function timeHint(mode: TimeMode, questionCount: number, standardMinutes: number | null): string {
  switch (mode) {
    case 'FIXED':
      return standardMinutes ? `Use the duration configured for this test (${plural(standardMinutes, 'minute')}).` : 'Use the duration configured for this test.';
    case 'PER_QUESTION':
      return `${plural(questionCount, 'question')} = ${plural(Math.max(questionCount, 1), 'minute')}`;
    case 'UNLIMITED':
      return 'No countdown, no auto-submit';
    case 'CUSTOM':
      return 'Choose your own duration.';
  }
}

export interface SetupState {
  answerMode: AnswerMode;
  durationMode: TimeMode;
  customMinutes: string;
  count: string;
}

export function initialSetup(test: TestCard): SetupState {
  const std = test.durationMinutes;
  return {
    answerMode: 'EXAM',
    durationMode: test.kind === 'SUBJECT' ? 'PER_QUESTION' : 'FIXED',
    customMinutes: String(std && std <= MAX_CUSTOM_DURATION_MINUTES ? std : 30),
    count: String(DEFAULT_SUBJECT_COUNT),
  };
}

const wholeIn = (raw: string, max: number) => (/^\d{1,4}$/.test(raw.trim()) && +raw >= 1 && +raw <= max ? +raw : null);

/**
 * Builds POST /attempts. `configurable` = TestDetailResponse.configurable (SUBJECT is always configurable).
 * Returns an error string (website wording) instead when a choice is invalid.
 */
export function buildStartRequest(
  test: TestCard,
  opts: { configurable: boolean; setup: SetupState; examId: string | null; topicId?: string | null },
): { ok: true; body: StartAttemptRequest } | { ok: false; error: string } {
  const body: StartAttemptRequest = { kind: test.kind, testId: test.id };
  const { setup } = opts;
  if (opts.configurable) {
    if (setup.answerMode === 'PRACTICE') body.config = { answerMode: 'PRACTICE' };
    else if (setup.durationMode === 'CUSTOM') {
      const m = wholeIn(setup.customMinutes, MAX_CUSTOM_DURATION_MINUTES);
      if (m === null) return { ok: false, error: `Custom time must be a whole number of minutes between 1 and ${MAX_CUSTOM_DURATION_MINUTES}.` };
      body.config = { answerMode: 'EXAM', durationMode: 'CUSTOM', customMinutes: m };
    } else body.config = { answerMode: 'EXAM', durationMode: setup.durationMode };
  }
  if (test.kind === 'SUBJECT') {
    if (!opts.examId) return { ok: false, error: 'Choose your exam first.' };
    const count = wholeIn(setup.count, MAX_SUBJECT_TEST_QUESTIONS);
    if (count === null) return { ok: false, error: `Question count must be between 1 and ${MAX_SUBJECT_TEST_QUESTIONS}.` };
    body.subject = { examId: opts.examId, count, ...(opts.topicId ? { topicId: opts.topicId } : {}) };
  }
  return { ok: true, body };
}
