import type { TestKind } from '@mts/api-contracts';

const dateFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export const fmtDate = (iso: string | null | undefined) => (iso ? dateFmt.format(new Date(iso)) : '—');
export const fmtDateTime = (iso: string | null | undefined) => (iso ? dateTimeFmt.format(new Date(iso)) : '—');
export const fmtPercent = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n)}%`);
export const fmtScore = (s: number | null, max: number | null) => (s == null ? '—' : max == null ? `${s}` : `${s}/${max}`);

export function fmtDuration(seconds: number | null | undefined) {
  if (seconds == null) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m} min`;
}

export const KIND_LABEL: Record<TestKind, string> = { MOCK: 'Full Mock', SUBJECT: 'Subject Test', PYQ: 'PYQ', LIVE: 'Live CBT' };

/** "Dr. <name>" for the profile header; a stored name already starting with "Dr"/"Dr." + space or dot is shown as is (QA23-F1). */
export function doctorName(name: string | null | undefined): string {
  const n = (name ?? '').trim();
  if (!n) return 'Dr. Student';
  return /^dr(?:\.|\s|$)/i.test(n) ? n : `Dr. ${n}`;
}
