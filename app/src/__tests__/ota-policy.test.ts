import { isOtaSafePoint, OTA_CHECK_INTERVAL_MS, shouldCheckForUpdate } from '@/lib/ota-policy';

test('an OTA is never downloaded or applied during an exam', () => {
  expect(isOtaSafePoint({ inExam: false, activeAttempt: false })).toBe(true);
  expect(isOtaSafePoint({ inExam: true, activeAttempt: false })).toBe(false);
  expect(isOtaSafePoint({ inExam: false, activeAttempt: true })).toBe(false);
});

test('update checks are throttled and skipped at unsafe points', () => {
  const base = { inExam: false, activeAttempt: false, lastCheckAt: 0 };
  expect(shouldCheckForUpdate({ ...base, now: OTA_CHECK_INTERVAL_MS })).toBe(true);
  expect(shouldCheckForUpdate({ ...base, lastCheckAt: 1, now: OTA_CHECK_INTERVAL_MS })).toBe(false);
  expect(shouldCheckForUpdate({ ...base, inExam: true, now: OTA_CHECK_INTERVAL_MS })).toBe(false);
});
