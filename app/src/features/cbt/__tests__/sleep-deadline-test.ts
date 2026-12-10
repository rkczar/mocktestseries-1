/// <reference types="jest" />
import { CbtEngine, type KV } from '../engine';
import { createEngineClock } from '../engine/clock';

const MIN = 60_000;
const BASE = Date.parse('2027-03-01T09:00:00.000Z');
let slept = 0; // real time that passed while performance.now() was frozen
const serverTime = () => BASE + performance.now() + slept;
const kv = (): KV => { const m = new Map<string, string>(); return { getString: (k) => m.get(k), set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k) }; };
const q = (id: string) => ({ questionId: id, index: 0, section: null, text: id, imageUrl: null, options: ['A', 'B'].map((l) => ({ label: l, text: l, imageUrl: null })), questionType: 'SINGLE_CORRECT' as const, selected: null as string | null, marked: false, reveal: null });

// Server model mirroring web/lib/mobile/cbt.ts: server time decides; heartbeat past deadline finalizes + EXPIRED;
// save past deadline → REJECTED EXPIRED; save after finalize → REJECTED NOT_EDITABLE; submit always accepted (idempotent).
class Srv {
  offline = false; holdHb = false; held: (() => void)[] = []; deadlineAt = BASE + 60 * MIN; submits = 0; seqs: number[] = [];
  status: 'IN_PROGRESS' | 'SUBMITTED' | 'EXPIRED' = 'IN_PROGRESS'; saved = new Map<string, { sel: string | null; at: number }>();
  now = () => new Date(serverTime()).toISOString();
  gate() { if (this.offline) throw { code: 'NETWORK', status: 0, retryable: true }; }
  expired() { return serverTime() >= this.deadlineAt; }
  finalize() { if (this.status === 'IN_PROGRESS') this.status = this.expired() ? 'EXPIRED' : 'SUBMITTED'; }
  async getAttempt() { this.gate(); if (this.status === 'IN_PROGRESS' && this.expired()) this.finalize();
    return { attemptId: 'a1', title: 't', status: this.status, answerMode: 'EXAM' as const, deadlineAt: new Date(this.deadlineAt).toISOString(), lastSeq: 0, questions: ['q1', 'q2'].map((id) => ({ ...q(id), selected: this.saved.get(id)?.sel ?? null })), serverNow: this.now() }; }
  async heartbeat() { if (this.holdHb) await new Promise<void>((r) => this.held.push(r)); this.gate();
    if (this.status === 'IN_PROGRESS' && this.expired()) { this.finalize(); return { status: 'EXPIRED' as const, deadlineAt: new Date(this.deadlineAt).toISOString(), serverNow: this.now() }; }
    return { status: this.status, deadlineAt: new Date(this.deadlineAt).toISOString(), serverNow: this.now() }; }
  async saveAnswers(_: string, ch: any[]) { this.gate(); this.seqs.push(...ch.map((c) => c.seq));
    const results = ch.map((c) => {
      if (this.status !== 'IN_PROGRESS') return { questionId: c.questionId, seq: c.seq, status: 'REJECTED' as const, code: 'NOT_EDITABLE' };
      if (this.expired()) return { questionId: c.questionId, seq: c.seq, status: 'REJECTED' as const, code: 'EXPIRED' };
      this.saved.set(c.questionId, { sel: c.selected, at: serverTime() }); return { questionId: c.questionId, seq: c.seq, status: 'SAVED' as const };
    });
    return { results, deadlineAt: new Date(this.deadlineAt).toISOString(), reveals: {}, serverNow: this.now() }; }
  async submit(_: string, body: any) { this.gate(); this.submits++; if (this.status === 'IN_PROGRESS') { if (body.changes?.length) await this.saveAnswers(_, body.changes); this.finalize(); }
    return { attemptId: 'a1', status: 'SUBMITTED' as const, resultAvailable: true, serverNow: this.now() }; }
}
const mk = (s: Srv) => new CbtEngine('a1', { api: s as any, kv: kv(), serverNow: () => Date.now(), uuid: () => 'u', mono: () => performance.now(), random: () => 1 });
const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const sleep = (ms: number) => { slept += ms; jest.setSystemTime(Date.now() + ms); }; // mono frozen, wall + server advance
const log = (_o: object) => undefined; // probes ported from QA7 (qa7/probe/engine.probe7.ts)

beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(BASE); slept = 0; });
afterEach(() => jest.useRealTimers());

test('E3 forward jump > remaining, heartbeat held 2 s: no early submit', async () => {
  const s = new Srv(); s.deadlineAt = BASE + 10 * MIN; const e = mk(s); await e.open(); e.start();
  await e.setAppActive(false); sleep(1000); jest.setSystemTime(Date.now() + 60 * MIN);
  s.holdHb = true; const p = e.setAppActive(true);
  const remAfterCatchUp = e.remainingMs();
  await tick(2000); const phase = e.getSnapshot().phase;
  s.held.forEach((r) => r()); s.holdHb = false; await p; await tick(100);
  const r = { trueRemainingMs: s.deadlineAt - serverTime(), remAfterCatchUp, phaseBeforeHbReply: phase, submits: s.submits, finalPhase: e.getSnapshot().phase, remAfterSync: e.remainingMs() };
  log({ E3: r });
  expect(phase).toBe('ACTIVE'); expect(s.submits).toBe(0); expect(r.finalPhase).toBe('ACTIVE');
  expect(Math.abs(r.remAfterSync! - r.trueRemainingMs)).toBeLessThanOrEqual(1000); // RTT/2 midpoint with a 2 s one-sided hold (by design)
  e.dispose();
});

test('E4 forward jump > remaining, offline: no early submit, recovers on reconnect', async () => {
  const s = new Srv(); s.deadlineAt = BASE + 10 * MIN; const e = mk(s); await e.open(); e.start();
  await e.setAppActive(false); s.offline = true; sleep(1000); jest.setSystemTime(Date.now() + 60 * MIN);
  await e.setAppActive(true); await tick(2000);
  expect(e.timeUnconfirmed()).toBe(true); // QA7-1: UI shows 'Time may be up. Confirming with the server'
  const phaseOffline = e.getSnapshot().phase; const editOk = e.setAnswer('q1', { selected: 'A' });
  s.offline = false; await tick(60_000);
  const r = { trueRemainingMs: s.deadlineAt - serverTime(), phaseOffline, editOk, submits: s.submits, finalPhase: e.getSnapshot().phase, savedQ1: s.saved.get('q1')?.sel, rejected: e.getSnapshot().rejected.length };
  log({ E4: r });
  expect(phaseOffline).toBe('ACTIVE'); expect(editOk).toBe(true); expect(s.submits).toBe(0); expect(r.finalPhase).toBe('ACTIVE'); expect(r.savedQ1).toBe('A');
  e.dispose();
});

test('R1 online: real sleep past true deadline, heartbeat held 2 s → EXPIRED handled, edit in the gap REJECTED + kept', async () => {
  const s = new Srv(); s.deadlineAt = BASE + 10 * MIN; const e = mk(s); await e.open(); e.start();
  await e.setAppActive(false); sleep(15 * MIN);
  s.holdHb = true; const p = e.setAppActive(true);
  await tick(1500); const phaseGap = e.getSnapshot().phase; const gapEdit = e.setAnswer('q2', { selected: 'B' });
  s.held.forEach((r) => r()); s.holdHb = false; await p; await tick(5000);
  const snap = e.getSnapshot();
  const r = { phaseGap, gapEdit, submits: s.submits, serverStatus: s.status, finalPhase: snap.phase, rejected: snap.rejected.map((x: any) => ({ q: x.change.questionId, code: x.code })), savedQ2: s.saved.get('q2') ?? null };
  log({ R1: r });
  expect(r.finalPhase).toBe('SUBMITTED'); expect(r.serverStatus).toBe('EXPIRED'); expect(r.savedQ2).toBeNull();
  if (gapEdit) expect(r.rejected.some((x) => x.q === 'q2')).toBe(true); // never lost
  e.dispose();
});

test('R1b online: real sleep past deadline, fast heartbeat → submitted at once', async () => {
  const s = new Srv(); s.deadlineAt = BASE + 10 * MIN; const e = mk(s); await e.open(); e.start();
  e.setAnswer('q1', { selected: 'A' }); await tick(5000); // saved before deadline
  await e.setAppActive(false); sleep(15 * MIN);
  await e.setAppActive(true); await tick(100);
  const r = { finalPhase: e.getSnapshot().phase, serverStatus: s.status, savedQ1: s.saved.get('q1')?.sel, editAfter: e.setAnswer('q2', { selected: 'A' }) };
  log({ R1b: r });
  expect(r.finalPhase).toBe('SUBMITTED'); expect(r.savedQ1).toBe('A'); expect(r.editAfter).toBe(false);
  e.dispose();
});

test('R2 offline: real sleep past deadline; edits accepted locally, auto-submit bounded by synced remaining; on reconnect REJECTED EXPIRED + kept', async () => {
  const s = new Srv(); s.deadlineAt = BASE + 10 * MIN; const e = mk(s); await e.open(); e.start();
  e.setAnswer('q1', { selected: 'A' }); await tick(5000);
  const remSynced = s.deadlineAt - serverTime();
  await e.setAppActive(false); s.offline = true; sleep(15 * MIN);
  await e.setAppActive(true); await tick(1000);
  const shownRemaining = e.remainingMs(); const phase1 = e.getSnapshot().phase;
  const lateEdit = e.setAnswer('q1', { selected: 'B' }); const lateEdit2 = e.setAnswer('q2', { selected: 'A' });
  // keep app open offline; find when the client auto-submits by itself
  let fgMs = 1000; while (e.getSnapshot().phase === 'ACTIVE' && fgMs < 30 * MIN) { await tick(1000); fgMs += 1000; }
  const phaseOffline = e.getSnapshot().phase;
  s.offline = false; await tick(120_000);
  const snap = e.getSnapshot();
  const r = { remSyncedMs: remSynced, shownRemaining, phase1, lateEdit, lateEdit2, fgMsUntilLocalSubmit: fgMs, phaseOffline, finalPhase: snap.phase, serverStatus: s.status, serverQ1: s.saved.get('q1')?.sel, serverQ2: s.saved.get('q2')?.sel ?? null, rejected: snap.rejected.map((x: any) => ({ q: x.change.questionId, sel: x.change.selected, code: x.code })) };
  log({ R2: r });
  expect(shownRemaining).toBe(0); expect(fgMs).toBeLessThanOrEqual(remSynced + 2000);
  expect(r.finalPhase).toBe('SUBMITTED'); expect(r.serverQ1).toBe('A'); expect(r.serverQ2).toBeNull();
  expect(r.rejected).toEqual(expect.arrayContaining([expect.objectContaining({ q: 'q1', sel: 'B' }), expect.objectContaining({ q: 'q2', sel: 'A' })]));
  e.dispose();
});

test('R2b offline sleep past deadline then reconnect early (heartbeat EXPIRED): late edits rejected + kept', async () => {
  const s = new Srv(); s.deadlineAt = BASE + 10 * MIN; const e = mk(s); await e.open(); e.start();
  await e.setAppActive(false); s.offline = true; sleep(15 * MIN);
  await e.setAppActive(true); await tick(1000);
  e.setAnswer('q2', { selected: 'B' });
  s.offline = false; await tick(31_000); // next heartbeat
  const snap = e.getSnapshot();
  const r = { finalPhase: snap.phase, serverStatus: s.status, serverQ2: s.saved.get('q2') ?? null, rejected: snap.rejected.map((x: any) => ({ q: x.change.questionId, code: x.code })), outbox: Object.keys((e as any).rec.outbox).length };
  log({ R2b: r });
  expect(r.finalPhase).toBe('SUBMITTED'); expect(r.serverQ2).toBeNull(); expect(r.rejected.some((x) => x.q === 'q2')).toBe(true); expect(r.outbox).toBe(0);
  e.dispose();
});

test('R3 offline, repeated sleep/resume cycles: unverified accumulates; total answerable foreground time ≤ remaining at last sync', async () => {
  const s = new Srv(); s.deadlineAt = BASE + 10 * MIN; const e = mk(s); await e.open(); e.start();
  const remSynced = s.deadlineAt - serverTime(); s.offline = true;
  let fg = 0;
  for (let i = 0; i < 20 && e.getSnapshot().phase === 'ACTIVE'; i++) {
    await e.setAppActive(false); sleep(20 * MIN); await e.setAppActive(true);
    for (let k = 0; k < 120 && e.getSnapshot().phase === 'ACTIVE'; k++) { await tick(1000); fg += 1000; }
  }
  log({ R3: { remSyncedMs: remSynced, foregroundMsUntilLocalSubmit: fg, phase: e.getSnapshot().phase } });
  expect(e.getSnapshot().phase).toBe('SUBMITTING'); expect(fg).toBeLessThanOrEqual(remSynced + 2000);
  e.dispose();
});

test('R4 seq after offline honest sleep stays at server time (unchanged)', async () => {
  const s = new Srv(); const e = mk(s); await e.open(); e.start();
  await e.setAppActive(false); s.offline = true; sleep(10 * MIN); await e.setAppActive(true);
  const t = serverTime(); e.setAnswer('q1', { selected: 'A' }); s.offline = false; await tick(31_000);
  log({ R4: { seqMinusServerAtEdit: s.seqs[0] - t, remErr: e.remainingMs()! - (s.deadlineAt - serverTime()) } });
  expect(Math.abs(s.seqs[0] - t)).toBeLessThan(50);
  e.dispose();
});

test('C1 unverifiedMs invariants: wound back adds 0; forward adds missed; sync resets; now()-unverified = synced-mono time', () => {
  let mono = 0, wall = 1_700_000_000_000; const c = createEngineClock(() => mono, () => -1, () => wall);
  const S = 5_000_000_000; c.sync(new Date(S).toISOString(), 0);
  wall -= 3_600_000; c.catchUp(); const back = c.unverifiedMs();
  wall += 3_600_000; c.catchUp(); const restored = c.unverifiedMs();
  wall += 600_000; c.catchUp(); c.catchUp(); const fwd = c.unverifiedMs();
  mono += 5000; wall += 5000; c.catchUp(); const fg = c.unverifiedMs();
  const verified = c.now() - c.unverifiedMs();
  c.sync(new Date(S + 999).toISOString(), mono); const afterSync = c.unverifiedMs();
  c.sync('garbage', mono); const afterBadSync = c.unverifiedMs();
  log({ C1: { back, restored, fwd, fg, verifiedMinusSyncedMono: verified - (S + 5000), afterSync, afterBadSync } });
  expect([back, restored, fwd, fg, verified - (S + 5000), afterSync]).toEqual([0, 0, 600_000, 600_000, 0, 0]);
});
