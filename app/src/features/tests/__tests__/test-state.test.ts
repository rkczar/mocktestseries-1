import type { TestCard } from '@mts/api-contracts';

import { __resetServerClock, recordServerTime } from '@/lib/server-clock';

import { testState } from '../test-state';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const card = (o: Partial<TestCard> = {}): TestCard => ({
  id: 't1', kind: 'MOCK', title: 'Mock', questionCount: 10, durationMinutes: 60, negativeMarking: 0.25, access: 'FREE',
  availableFrom: null, availableUntil: null, inProgressAttemptId: null, lastAttemptId: null, ...o,
});

describe('testState', () => {
  beforeEach(() => __resetServerClock());

  it('AVAILABLE for an open free or unlocked test', () => {
    expect(testState(card(), NOW)).toBe('AVAILABLE');
    expect(testState(card({ access: 'UNLOCKED' }), NOW)).toBe('AVAILABLE');
    expect(testState(card({ lastAttemptId: 'a0' }), NOW)).toBe('AVAILABLE');
  });

  it('AVAILABLE inside the window, including its exact edges', () => {
    expect(testState(card({ availableFrom: iso(NOW - 1000), availableUntil: iso(NOW + 1000) }), NOW)).toBe('AVAILABLE');
    expect(testState(card({ availableFrom: iso(NOW) }), NOW)).toBe('AVAILABLE');
    expect(testState(card({ availableUntil: iso(NOW) }), NOW)).toBe('AVAILABLE');
  });

  it('LOCKED for a premium test the student has no access to', () => {
    expect(testState(card({ access: 'LOCKED' }), NOW)).toBe('LOCKED');
  });

  it('UPCOMING before availableFrom', () => {
    expect(testState(card({ availableFrom: iso(NOW + 1) }), NOW)).toBe('UPCOMING');
  });

  it('CLOSED after availableUntil', () => {
    expect(testState(card({ availableUntil: iso(NOW - 1) }), NOW)).toBe('CLOSED');
  });

  it('IN_PROGRESS wins over every other state (resume must always be possible)', () => {
    const a = 'att1';
    expect(testState(card({ inProgressAttemptId: a, access: 'LOCKED' }), NOW)).toBe('IN_PROGRESS');
    expect(testState(card({ inProgressAttemptId: a, availableUntil: iso(NOW - 1) }), NOW)).toBe('IN_PROGRESS');
    expect(testState(card({ inProgressAttemptId: a, availableFrom: iso(NOW + 1) }), NOW)).toBe('IN_PROGRESS');
  });

  it('LOCKED wins over the window (premium prompt, not a countdown)', () => {
    expect(testState(card({ access: 'LOCKED', availableFrom: iso(NOW + 1) }), NOW)).toBe('LOCKED');
    expect(testState(card({ access: 'LOCKED', availableUntil: iso(NOW - 1) }), NOW)).toBe('LOCKED');
  });

  it('defaults to the server-corrected clock, not the device clock', () => {
    const spy = jest.spyOn(Date, 'now').mockReturnValue(NOW);
    try {
      const c = card({ availableFrom: iso(NOW + 30 * 60_000) });
      expect(testState(c)).toBe('UPCOMING');
      // Server is 1 h ahead of the device: the window is already open.
      recordServerTime(iso(NOW + 60 * 60_000), NOW, NOW);
      expect(testState(c)).toBe('AVAILABLE');
    } finally {
      spy.mockRestore();
    }
  });
});
