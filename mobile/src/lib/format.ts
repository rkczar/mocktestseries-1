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
