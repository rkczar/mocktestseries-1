/**
 * When an OTA (EAS Update) may be downloaded or applied. Never during an exam: an open /attempt/* screen,
 * or an attempt still running on this device (app killed mid-test → it resumes on the code it started with
 * until it is submitted, unless a cold launch already picked up an update downloaded earlier).
 */
export const OTA_CHECK_INTERVAL_MS = 30 * 60_000;

export interface OtaSafety {
  inExam: boolean;
  /** An attempt on this device is ACTIVE or SUBMITTING (cbt:index). */
  activeAttempt: boolean;
}

export const isOtaSafePoint = (s: OtaSafety) => !s.inExam && !s.activeAttempt;

export function shouldCheckForUpdate(s: OtaSafety & { lastCheckAt: number; now: number }) {
  return isOtaSafePoint(s) && s.now - s.lastCheckAt >= OTA_CHECK_INTERVAL_MS;
}
