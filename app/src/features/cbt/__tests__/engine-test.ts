/// <reference types="jest" />
import type { AnswerChange, AttemptResponse, CbtQuestion, SaveAnswersResponse } from '@mts/api-contracts';

import { CbtEngine, createEngineClock, getPendingAttempts, type CbtApi, type KV } from '../engine';

// ─── Fakes ──────────────────────────────────────────────────────────────────
const MIN = 60_000;
const SERVER_BASE = Date.parse('2027-03-01T09:00:00.000Z');
/** The server's clock: independent of the device wall clock. */
const serverTime = () => SERVER_BASE + performance.now();

function makeKV(): KV & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getString: (k) => map.get(k), set: (k, v) => void map.set(k, v), remove: (k) => void map.delete(k) };
}

function q(id: string, extra: Partial<CbtQuestion> = {}): CbtQuestion {
  return {
    questionId: id, index: 0, section: null, text: `Q ${id}`, imageUrl: null,
    options: ['A', 'B', 'C', 'D'].map((label) => ({ label, text: label, imageUrl: null })),
    questionType: 'SINGLE_CORRECT', selected: null, marked: false, reveal: null, ...extra,
  };
}

type Deferred = { resolve: () => void };

class FakeServer implements CbtApi {
  offline = false;
  status: AttemptResponse['status'] = 'IN_PROGRESS';
  answerMode: AttemptResponse['answerMode'] = 'EXAM';
  deadlineAt: number | null = SERVER_BASE + 60 * MIN;
  saved = new Map<string, AnswerChange>();
  submitIds: string[] = [];
  submitFailures = 0;
  saveCalls: AnswerChange[][] = [];
  heartbeatCalls = 0;
  hold = false;
  held: Deferred[] = [];
  errorCode: string | null = null;
  questions = [q('q1'), q('q2'), q('q3', { questionType: 'MULTIPLE_CORRECT' }), q('q4', { withdrawn: true })];

  private now() {
    return new Date(serverTime()).toISOString();
  }
  private gate() {
    if (this.offline) throw { code: 'NETWORK', status: 0, retryable: true };
    if (this.errorCode) throw { code: this.errorCode, status: 409, retryable: false };
  }

  async getAttempt(): Promise<AttemptResponse & { serverNow: string }> {
    this.gate();
    return {
      attemptId: 'a1', title: 'Mock 1', status: this.status, answerMode: this.answerMode,
      deadlineAt: this.deadlineAt == null ? null : new Date(this.deadlineAt).toISOString(),
      lastSeq: Math.max(0, ...[...this.saved.values()].map((c) => c.seq)),
      questions: this.questions.map((x) => {
        const s = this.saved.get(x.questionId);
        return s ? { ...x, selected: s.selected, selectedLabels: s.selectedLabels, marked: s.marked, reveal: this.reveal(x.questionId) } : x;
      }),
      serverNow: this.now(),
    };
  }

  private reveal(id: string) {
    return this.answerMode === 'PRACTICE' && this.saved.get(id)?.selected
      ? { correctLabel: 'B', explanation: 'because' }
      : null;
  }

  async saveAnswers(_id: string, changes: AnswerChange[]) {
    this.saveCalls.push(changes);
    if (this.hold) await new Promise<void>((resolve) => this.held.push({ resolve }));
    this.gate();
    const results: SaveAnswersResponse['results'] = changes.map((c) => {
      if (this.deadlineAt != null && serverTime() >= this.deadlineAt) return { questionId: c.questionId, seq: c.seq, status: 'REJECTED', code: 'EXPIRED' };
      const cur = this.saved.get(c.questionId);
      if (cur && cur.seq >= c.seq) return { questionId: c.questionId, seq: c.seq, status: 'STALE' };
      this.saved.set(c.questionId, c);
      return { questionId: c.questionId, seq: c.seq, status: 'SAVED' };
    });
    const reveals = Object.fromEntries(changes.map((c) => [c.questionId, this.reveal(c.questionId)]).filter(([, r]) => r));
    return { results, deadlineAt: this.deadlineAt == null ? null : new Date(this.deadlineAt).toISOString(), reveals, serverNow: this.now() };
  }

  async heartbeat() {
    this.heartbeatCalls += 1;
    this.gate();
    return { status: this.status, deadlineAt: this.deadlineAt == null ? null : new Date(this.deadlineAt).toISOString(), serverNow: this.now() };
  }

  async submit(_id: string, body: { submissionId: string; changes?: AnswerChange[] }) {
    this.submitIds.push(body.submissionId);
    this.gate();
    if (this.submitFailures > 0) {
      this.submitFailures -= 1;
      throw { code: 'INTERNAL', status: 500, retryable: true };
    }
    this.status = 'SUBMITTED';
    return { attemptId: 'a1', status: 'SUBMITTED' as const, resultAvailable: true, serverNow: this.now() };
  }
}

let uuidN = 0;
function makeEngine(server: FakeServer, kv: KV) {
  return new CbtEngine('a1', {
    api: server,
    kv,
    // App-wide fallback clock = device clock + learned offset (only used before the first response).
    serverNow: () => Date.now(),
    uuid: () => `sub-${++uuidN}`,
    mono: () => performance.now(),
    random: () => 1, // deterministic jitter: upper bound of the window
  });
}

const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.useFakeTimers();
  uuidN = 0;
});
afterEach(() => {
  jest.useRealTimers();
});

// ─── Tests ──────────────────────────────────────────────────────────────────
test('answers are persisted before the network and survive an app restart while offline', async () => {
  const server = new FakeServer();
  const kv = makeKV();
  const e1 = makeEngine(server, kv);
  await e1.open();
  server.offline = true;
  expect(e1.setAnswer('q1', { selected: 'C' })).toBe(true);
  // On disk synchronously, before any request is made.
  expect(server.saveCalls).toHaveLength(0);
  expect(JSON.parse(kv.map.get('cbt:attempt:a1')!).outbox.q1.selected).toBe('C');
  await tick(500);
  expect(e1.getSnapshot().pendingCount).toBe(1);
  expect(e1.getSnapshot().online).toBe(false);
  e1.dispose(); // app killed

  expect(getPendingAttempts(kv)).toEqual([expect.objectContaining({ attemptId: 'a1', pendingCount: 1, phase: 'ACTIVE' })]);

  const e2 = makeEngine(server, kv); // relaunch, still offline: cached paper
  await e2.open();
  expect(e2.getSnapshot().loadStatus).toBe('READY');
  expect(e2.getSnapshot().answers.q1.selected).toBe('C');
  expect(e2.getSnapshot().pendingCount).toBe(1);

  server.offline = false; // reconnect
  await e2.flushNow();
  expect(server.saved.get('q1')?.selected).toBe('C');
  expect(e2.getSnapshot().pendingCount).toBe(0);
  e2.dispose();
});

test('a server answer for an older seq never removes a newer queued edit (out-of-order)', async () => {
  const server = new FakeServer();
  const e = makeEngine(server, makeKV());
  await e.open();
  server.hold = true;
  e.setAnswer('q1', { selected: 'A' });
  await tick(400); // batch with A in flight
  expect(server.saveCalls).toHaveLength(1);
  e.setAnswer('q1', { selected: 'B' });
  server.hold = false;
  server.held.shift()!.resolve(); // A's SAVED arrives after B was chosen
  await Promise.resolve();
  // B stayed queued after A's verdict and goes out as its own request right after.
  await tick(0);
  expect(server.saveCalls.map((batch) => batch.map((c) => c.selected))).toEqual([['A'], ['B']]);
  expect(server.saved.get('q1')?.selected).toBe('B');
  expect(e.getSnapshot().pendingCount).toBe(0);
  expect(e.getSnapshot().answers.q1.selected).toBe('B');
  e.dispose();
});

test('rapid edits are deduped per question: one change per question, latest wins, seq strictly increasing', async () => {
  const server = new FakeServer();
  const e = makeEngine(server, makeKV());
  await e.open();
  e.setAnswer('q1', { selected: 'A' });
  e.setAnswer('q1', { selected: 'B' });
  e.setAnswer('q1', { selected: 'C' });
  e.setAnswer('q2', { selected: 'D' });
  await tick(500);
  expect(server.saveCalls).toHaveLength(1);
  const batch = server.saveCalls[0];
  expect(batch.map((c) => [c.questionId, c.selected])).toEqual([['q1', 'C'], ['q2', 'D']]);
  expect(batch[1].seq).toBeGreaterThan(batch[0].seq);
  e.dispose();
});

test('STALE: the server already has a newer edit → accept server state and keep an audit entry', async () => {
  const server = new FakeServer();
  const e = makeEngine(server, makeKV());
  await e.open();
  // The web player saved D for q1 with a later seq.
  server.saved.set('q1', { questionId: 'q1', selected: 'D', marked: false, seq: serverTime() + 10 * MIN, clientTs: '' });
  e.setAnswer('q1', { selected: 'A' });
  await tick(500);
  await tick(0);
  const s = e.getSnapshot();
  expect(s.pendingCount).toBe(0);
  expect(s.staleCount).toBe(1);
  expect(s.answers.q1.selected).toBe('D');
  e.dispose();
});

test('a poisoned future lastSeq from the server (fast web clock) is capped, not adopted', async () => {
  const server = new FakeServer();
  server.saved.set('q1', { questionId: 'q1', selected: 'D', marked: false, seq: serverTime() + 30 * MIN, clientTs: '' });
  const e = makeEngine(server, makeKV());
  await e.open();
  e.setAnswer('q2', { selected: 'A' });
  await tick(500);
  await tick(0);
  const sent = server.saveCalls.flat().find((c) => c.questionId === 'q2');
  expect(sent).toBeDefined();
  expect(sent!.seq).toBeLessThanOrEqual(serverTime() + 2 * MIN);
  e.dispose();
});

test('a web save from a clock 90 s fast is outranked by the next app edit of the same question', async () => {
  const server = new FakeServer();
  server.saved.set('q1', { questionId: 'q1', selected: 'A', marked: false, seq: serverTime() + 90_000, clientTs: '' });
  const e = makeEngine(server, makeKV());
  await e.open();
  e.setAnswer('q1', { selected: 'D' });
  await tick(500);
  await tick(0);
  expect(e.getSnapshot().staleCount).toBe(0);
  expect(server.saved.get('q1')?.selected).toBe('D');
  e.dispose();
});

test('network failures back off exponentially and never drop the answer', async () => {
  const server = new FakeServer();
  const e = makeEngine(server, makeKV());
  await e.open();
  server.offline = true;
  e.setAnswer('q1', { selected: 'A' });
  await tick(400);
  expect(server.saveCalls).toHaveLength(1); // first try
  await tick(999);
  expect(server.saveCalls).toHaveLength(1);
  await tick(1); // +1 s
  expect(server.saveCalls).toHaveLength(2);
  await tick(2000); // +2 s
  expect(server.saveCalls).toHaveLength(3);
  await tick(3999);
  expect(server.saveCalls).toHaveLength(3);
  await tick(1); // +4 s
  expect(server.saveCalls).toHaveLength(4);
  await tick(10 * MIN); // capped at 30 s
  const calls = server.saveCalls.length;
  expect(calls).toBeLessThan(4 + 10 * 2 + 3);
  expect(e.getSnapshot().pendingCount).toBe(1);
  server.offline = false;
  await tick(30_000);
  expect(e.getSnapshot().pendingCount).toBe(0);
  e.dispose();
});

test('remaining time uses the server-anchored clock: device clock ±2 h changes nothing', async () => {
  const server = new FakeServer();
  server.deadlineAt = SERVER_BASE + 10 * MIN;
  const e = makeEngine(server, makeKV());
  await e.open();
  e.start();
  const before = e.remainingMs()!;
  expect(before).toBeGreaterThan(10 * MIN - 1000);
  jest.setSystemTime(Date.now() + 2 * 60 * MIN);
  expect(Math.abs(e.remainingMs()! - before)).toBeLessThan(5);
  jest.setSystemTime(Date.now() - 4 * 60 * MIN);
  expect(Math.abs(e.remainingMs()! - before)).toBeLessThan(5);
  await tick(5 * MIN);
  expect(Math.abs(e.remainingMs()! - (before - 5 * MIN))).toBeLessThan(5);
  expect(e.getSnapshot().phase).toBe('ACTIVE');
  await tick(5 * MIN + 1000);
  expect(e.remainingMs()).toBe(0);
  expect(e.getSnapshot().phase).toBe('SUBMITTED');
  e.dispose();
});

test('auto-submit at 0 happens exactly once', async () => {
  const server = new FakeServer();
  server.deadlineAt = SERVER_BASE + 1 * MIN;
  const e = makeEngine(server, makeKV());
  await e.open();
  e.start();
  e.setAnswer('q1', { selected: 'B' });
  await tick(MIN + 5000);
  e.checkDeadline();
  void e.submit();
  await e.heartbeat();
  await tick(60_000);
  expect(server.submitIds).toEqual(['sub-1']);
  expect(server.saved.get('q1')?.selected).toBe('B'); // flushed before submitting
  expect(e.getSnapshot().phase).toBe('SUBMITTED');
  expect(e.setAnswer('q2', { selected: 'A' })).toBe(false);
  e.dispose();
});

test('submit retries reuse the persisted submissionId, also across a relaunch', async () => {
  const server = new FakeServer();
  const kv = makeKV();
  const e1 = makeEngine(server, kv);
  await e1.open();
  server.submitFailures = 2;
  void e1.submit();
  void e1.submit(); // double tap
  await tick(0);
  expect(server.submitIds).toEqual(['sub-1']);
  await tick(1000);
  expect(server.submitIds).toEqual(['sub-1', 'sub-1']);
  e1.dispose(); // killed while SUBMITTING
  expect(getPendingAttempts(kv)[0].phase).toBe('SUBMITTING');

  const e2 = makeEngine(server, kv);
  await e2.open();
  await tick(0);
  await tick(5000);
  expect(new Set(server.submitIds)).toEqual(new Set(['sub-1']));
  expect(e2.getSnapshot().phase).toBe('SUBMITTED');
  expect(getPendingAttempts(kv)).toEqual([]);
  e2.dispose();
});

test('offline at the deadline: late answers are synced, the server rejects them, and they are kept + reported', async () => {
  const server = new FakeServer();
  server.deadlineAt = SERVER_BASE + 2 * MIN;
  const kv = makeKV();
  const e = makeEngine(server, kv);
  await e.open();
  e.start();
  server.offline = true;
  await tick(MIN);
  e.setAnswer('q2', { selected: 'C' }); // made in time but never reached the server
  await tick(MIN + 2000); // deadline passes while offline → auto-submit keeps retrying
  expect(e.getSnapshot().phase).toBe('SUBMITTING');
  expect(e.getSnapshot().pendingCount).toBe(1);
  server.offline = false;
  await tick(30_000);
  const s = e.getSnapshot();
  expect(s.phase).toBe('SUBMITTED');
  expect(s.rejected).toEqual([expect.objectContaining({ code: 'EXPIRED', change: expect.objectContaining({ questionId: 'q2', selected: 'C' }) })]);
  expect(JSON.parse(kv.map.get('cbt:attempt:a1')!).rejected).toHaveLength(1);
  e.dispose();
});

test('app going to background flushes immediately (no debounce); foreground heartbeats', async () => {
  const server = new FakeServer();
  const e = makeEngine(server, makeKV());
  await e.open();
  e.setAnswer('q1', { selected: 'A' });
  await e.setAppActive(false);
  expect(server.saved.get('q1')?.selected).toBe('A');
  const hb = server.heartbeatCalls;
  await e.setAppActive(true);
  expect(server.heartbeatCalls).toBe(hb + 1);
  await tick(30_000);
  expect(server.heartbeatCalls).toBe(hb + 2);
  e.dispose();
});

test('OTHER_DEVICE blocks the attempt but keeps unsent answers', async () => {
  const server = new FakeServer();
  const e = makeEngine(server, makeKV());
  await e.open();
  server.errorCode = 'OTHER_DEVICE';
  e.setAnswer('q1', { selected: 'A' });
  await tick(500);
  expect(e.getSnapshot().phase).toBe('BLOCKED');
  expect(e.getSnapshot().blockedCode).toBe('OTHER_DEVICE');
  expect(e.getSnapshot().pendingCount).toBe(1);
  expect(e.setAnswer('q2', { selected: 'A' })).toBe(false);
  e.dispose();
});

test('already submitted elsewhere: unsent answers move to rejected, never silently dropped', async () => {
  const server = new FakeServer();
  const e = makeEngine(server, makeKV());
  await e.open();
  server.offline = true;
  e.setAnswer('q1', { selected: 'A' });
  await tick(500);
  server.offline = false;
  server.status = 'SUBMITTED';
  await e.heartbeat();
  const s = e.getSnapshot();
  expect(s.phase).toBe('SUBMITTED');
  expect(s.pendingCount).toBe(0);
  expect(s.rejected[0]).toMatchObject({ code: 'ALREADY_SUBMITTED', change: { questionId: 'q1', selected: 'A' } });
  e.dispose();
});

test('practice mode: a tap commits and locks, the reveal arrives from the server', async () => {
  const server = new FakeServer();
  server.answerMode = 'PRACTICE';
  server.deadlineAt = null;
  const e = makeEngine(server, makeKV());
  await e.open();
  expect(e.remainingMs()).toBeNull();
  expect(e.setAnswer('q1', { selected: 'C' })).toBe(true);
  expect(e.getSnapshot().committed.q1).toBe(true);
  expect(e.setAnswer('q1', { selected: 'B' })).toBe(false); // locked
  await tick(0);
  expect(e.getSnapshot().reveals.q1).toEqual({ correctLabel: 'B', explanation: 'because' });
  expect(e.toggleMark('q1')).toBe(true); // mark still allowed
  e.dispose();
});

test('withdrawn questions and multiple-correct label sets', async () => {
  const server = new FakeServer();
  const e = makeEngine(server, makeKV());
  await e.open();
  expect(e.setAnswer('q4', { selected: 'A' })).toBe(false);
  e.setAnswer('q3', { labels: ['A', 'C'] });
  await tick(500);
  expect(server.saved.get('q3')?.selectedLabels).toEqual(['A', 'C']);
  e.clearResponse('q3');
  await tick(500);
  expect(server.saved.get('q3')?.selectedLabels).toEqual([]);
  e.dispose();
});

test('engine clock: midpoint sync, monotonic between syncs, fallback before first sync', () => {
  let mono = 1000;
  const clock = createEngineClock(() => mono, () => 42);
  expect(clock.now()).toBe(42);
  clock.sync(new Date(5_000_000).toISOString(), 800); // sent at 800, received at 1000 → rtt 200
  expect(clock.now()).toBe(5_000_100);
  mono += 5000;
  expect(clock.now()).toBe(5_005_100);
  clock.sync('garbage', 0);
  expect(clock.now()).toBe(5_005_100);
});

test('engine clock: catchUp adds sleep time mono missed; device clock changes alone never move it', () => {
  let mono = 1000;
  let wall = 1_000_000;
  const clock = createEngineClock(() => mono, () => 42, () => wall);
  clock.sync(new Date(5_000_000).toISOString(), 1000);
  wall += 600_000; // 10 min asleep, mono frozen
  expect(clock.now()).toBe(5_000_000); // no change until the app resumes
  clock.catchUp();
  expect(clock.now()).toBe(5_600_000);
  clock.catchUp(); // idempotent
  expect(clock.now()).toBe(5_600_000);
  wall -= 3_600_000; // wound back an hour
  mono += 2000;
  clock.catchUp();
  expect(clock.now()).toBe(5_602_000);
  wall += 3_600_000; // restored: must not cut exam time
  clock.catchUp();
  expect(clock.now()).toBe(5_602_000);
});

test('reopen after submit elsewhere: unsent offline answers move to rejected (QA P2 #4)', async () => {
  const server = new FakeServer();
  const kv = makeKV();
  const e1 = makeEngine(server, kv);
  await e1.open();
  server.offline = true;
  e1.setAnswer('q1', { selected: 'A' });
  await tick(500);
  e1.dispose();
  server.offline = false;
  server.status = 'SUBMITTED';
  const e2 = makeEngine(server, kv);
  await e2.open();
  const s = e2.getSnapshot();
  expect(s.phase).toBe('SUBMITTED');
  expect(s.pendingCount).toBe(0);
  expect(s.rejected[0]).toMatchObject({ code: 'ALREADY_SUBMITTED', change: { questionId: 'q1', selected: 'A' } });
  e2.dispose();
});

test('device clock jumps forward in background: no early auto-submit until the server confirms (QA6-1)', async () => {
  const server = new FakeServer();
  server.deadlineAt = SERVER_BASE + 10 * MIN;
  const e = makeEngine(server, makeKV());
  await e.open();
  e.start();
  await e.setAppActive(false);
  server.offline = true;
  jest.setSystemTime(Date.now() + 30 * MIN); // device clock jumps; mono (real elapsed) does not
  await e.setAppActive(true);
  await tick(3000);
  expect(e.getSnapshot().phase).toBe('ACTIVE');
  server.offline = false;
  await e.heartbeat(); // server time re-anchors: ~10 min really left
  await tick(1000);
  expect(e.getSnapshot().phase).toBe('ACTIVE');
  expect(e.remainingMs()!).toBeGreaterThan(9 * MIN);
  e.dispose();
});

test('taken over (BLOCKED) then submitted elsewhere: unsent answers move to rejected on reopen (QA5-4)', async () => {
  const server = new FakeServer();
  const kv = makeKV();
  const e1 = makeEngine(server, kv);
  await e1.open();
  server.errorCode = 'OTHER_DEVICE';
  e1.setAnswer('q1', { selected: 'A' });
  await tick(500);
  expect(e1.getSnapshot().phase).toBe('BLOCKED');
  e1.dispose();
  server.errorCode = null;
  server.status = 'SUBMITTED';
  const e2 = makeEngine(server, kv);
  await e2.open();
  const s = e2.getSnapshot();
  expect(s.phase).toBe('SUBMITTED');
  expect(s.pendingCount).toBe(0);
  expect(s.rejected[0]).toMatchObject({ code: 'ALREADY_SUBMITTED', change: { questionId: 'q1', selected: 'A' } });
  e2.dispose();
});
