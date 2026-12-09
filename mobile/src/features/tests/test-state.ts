import type { TestCard } from '@mts/api-contracts';

import { serverNow } from '@/lib/server-clock';

export type CardState = 'IN_PROGRESS' | 'LOCKED' | 'UPCOMING' | 'CLOSED' | 'AVAILABLE';

/** Derives what the student can do with a test, using the server-corrected clock. */
export function testState(c: TestCard, now = serverNow()): CardState {
  if (c.inProgressAttemptId) return 'IN_PROGRESS';
  if (c.access === 'LOCKED') return 'LOCKED';
  if (c.availableFrom && Date.parse(c.availableFrom) > now) return 'UPCOMING';
  if (c.availableUntil && Date.parse(c.availableUntil) < now) return 'CLOSED';
  return 'AVAILABLE';
}
