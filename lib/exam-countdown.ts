/**
 * Student Dashboard exam countdown. Days are counted between IST calendar dates (Asia/Kolkata has no DST,
 * so a fixed +05:30 offset is exact). The date is the exam's own Exam.examDate (or upcomingDate), never a
 * plan expiry. An official status note (lib/exam-editorial-facts.ts, e.g. postponed) always hides the
 * countdown, so a stale date is never counted down to.
 */
export type ExamCountdown =
  | { kind: "POSTPONED"; note: string }
  | { kind: "TBA" }
  | { kind: "TODAY"; date: Date }
  | { kind: "PAST"; date: Date }
  | { kind: "DAYS"; days: number; date: Date };

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const istDay = (ms: number) => Math.floor((ms + IST_OFFSET_MS) / DAY_MS);

export function examCountdown(examDateIso: string | null, statusNote: string | null, nowMs: number): ExamCountdown {
  if (statusNote) return { kind: "POSTPONED", note: statusNote };
  if (!examDateIso) return { kind: "TBA" };
  const date = new Date(examDateIso);
  if (Number.isNaN(date.getTime())) return { kind: "TBA" };
  const days = istDay(date.getTime()) - istDay(nowMs);
  if (days === 0) return { kind: "TODAY", date };
  if (days < 0) return { kind: "PAST", date };
  return { kind: "DAYS", days, date };
}
