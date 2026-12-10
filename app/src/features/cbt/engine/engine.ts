/**
 * CBT engine — TEST ENGINE CORE for the mobile app (mirrors ops/TEST-ENGINE.md
 * and lib/answer-save-queue.ts on the web).
 *
 * Contract:
 *  - Local-first: every edit is written to the encrypted store (outbox) BEFORE any
 *    network call; navigation never waits on the network.
 *  - Outbox = one change per question, latest seq wins. A change leaves the outbox
 *    only on a server verdict for that exact seq (SAVED / STALE / REJECTED).
 *    Network/5xx errors keep it and retry with exponential backoff + jitter.
 *  - STALE: the server holds a newer edit (e.g. from the web) → accept server state,
 *    keep an audit entry. REJECTED: kept in `rejected` and shown to the student.
 *  - seq = max(lastSeq + 1, serverNow) — server-corrected epoch ms, strictly increasing.
 *  - Timing: remaining = deadlineAt − engine clock (server-anchored, monotonic).
 *    The wall clock is read only on return to foreground, to add sleep time (forward only).
 *    Every response resyncs deadline + clock.
 *  - Submit: submissionId generated once and persisted; retries reuse it; auto-submit
 *    at 0 runs once. The server is authoritative (already submitted/expired → result).
 */
import { createEngineClock, type EngineClock } from './clock';
import { loadPaper, loadRecord, removePaper, savePaper, saveRecord } from './store';
import type {
  AnswerChange,
  AnswerValue,
  AttemptRecord,
  AttemptResponse,
  CbtApi,
  KV,
  Phase,
  RejectedAnswer,
  Reveal,
} from './types';

export interface EngineDeps {
  api: CbtApi;
  kv: KV;
  /** App-wide server-corrected clock; used only until the first response anchors the engine clock. */
  serverNow: () => number;
  uuid: () => string;
  /** Monotonic ms (performance.now). Never the wall clock. */
  mono?: () => number;
  random?: () => number;
  heartbeatMs?: number;
  flushDebounceMs?: number;
  requestTimeoutMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  batchSize?: number;
}

export type LoadStatus = 'LOADING' | 'READY' | 'LOAD_FAILED';

export interface EngineSnapshot {
  loadStatus: LoadStatus;
  loadError: string | null;
  paper: AttemptResponse | null;
  phase: Phase;
  blockedCode: string | null;
  answerMode: AttemptResponse['answerMode'];
  deadlineAt: number | null;
  answers: Record<string, AnswerValue>;
  reveals: Record<string, Reveal>;
  committed: Record<string, true>;
  visited: Record<string, true>;
  currentIndex: number;
  pendingCount: number;
  rejected: RejectedAnswer[];
  staleCount: number;
  online: boolean;
  syncing: boolean;
  maintenance: boolean;
  lastErrorCode: string | null;
}

/** The whole attempt is over / unusable on this device. */
const BLOCK_CODES = new Set([
  'OTHER_DEVICE', 'RESET', 'NOT_FOUND', 'FORBIDDEN', 'NO_ACCESS',
  'ACCOUNT_BLOCKED', 'UPGRADE_REQUIRED', 'NOT_AVAILABLE', 'PREMIUM_REQUIRED',
]);
/** The attempt is closed on the server → result path. */
const FINAL_CODES = new Set(['ALREADY_SUBMITTED', 'NOT_EDITABLE']);
const AUDIT_MAX = 200;

export function errorCode(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code ? code : 'NETWORK';
}

type SyncOutcome = 'ok' | 'retry' | 'stop';

export class CbtEngine {
  readonly attemptId: string;
  private readonly d: Required<Omit<EngineDeps, 'api' | 'kv' | 'serverNow' | 'uuid'>> & EngineDeps;
  private readonly clock: EngineClock;
  private rec: AttemptRecord | null = null;
  private paper: AttemptResponse | null = null;
  private loadStatus: LoadStatus = 'LOADING';
  private loadError: string | null = null;
  private online = true;
  private syncing = false;
  private maintenance = false;
  private lastErrorCode: string | null = null;
  private failures = 0;
  private syncInflight: Promise<SyncOutcome> | null = null;
  private submitPromise: Promise<void> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;
  private listeners = new Set<() => void>();
  private snapshot: EngineSnapshot;

  constructor(attemptId: string, deps: EngineDeps) {
    this.attemptId = attemptId;
    this.d = {
      mono: () => performance.now(),
      random: Math.random,
      heartbeatMs: 30_000,
      flushDebounceMs: 400,
      requestTimeoutMs: 15_000,
      backoffBaseMs: 1_000,
      backoffMaxMs: 30_000,
      batchSize: 100,
      ...deps,
    };
    this.clock = createEngineClock(this.d.mono, this.d.serverNow);
    this.snapshot = this.buildSnapshot();
  }

  // ─── Observable (useSyncExternalStore) ────────────────────────────────────
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snapshot;

  /** Server-corrected now (ms). */
  now(): number {
    return this.clock.now();
  }

  /** Timer reached 0 only through unconfirmed sleep time: the server must confirm before auto-submit. */
  timeUnconfirmed(): boolean {
    const deadline = this.rec?.deadlineAt ?? null;
    if (deadline == null || this.rec?.phase !== 'ACTIVE') return false;
    return this.clock.now() >= deadline && this.clock.now() - this.clock.unverifiedMs() < deadline;
  }

  /** null = untimed. */
  remainingMs(): number | null {
    const deadline = this.rec?.deadlineAt ?? null;
    return deadline == null ? null : Math.max(0, deadline - this.clock.now());
  }

  // ─── Load / resume ────────────────────────────────────────────────────────
  /** Safe to call again (retry, "use this device", React StrictMode remount). */
  async open(): Promise<void> {
    this.disposed = false;
    this.rec = loadRecord(this.d.kv, this.attemptId);
    this.paper = loadPaper(this.d.kv, this.attemptId);
    try {
      const res = await this.request((s) => this.d.api.getAttempt(this.attemptId, s));
      this.applyServerAttempt(res);
    } catch (e) {
      const code = errorCode(e);
      if (!this.rec || !this.paper) {
        this.loadStatus = 'LOAD_FAILED';
        this.loadError = code;
        return this.emit();
      }
      // Cached paper: keep answering offline; attempt-level refusals still apply.
      this.handleAttemptCode(code);
    }
    if (this.disposed || !this.rec) return;
    this.loadStatus = 'READY';
    this.persist();
    if (this.rec.phase === 'SUBMITTING') void this.submit();
    else if (this.rec.phase === 'ACTIVE') {
      this.checkDeadline();
      if (Object.keys(this.rec.outbox).length) this.scheduleFlush(0);
    }
  }

  /** Re-read server state (after STALE / a practice rejection). Local unsent edits win. */
  async refresh(): Promise<void> {
    try {
      this.applyServerAttempt(await this.request((s) => this.d.api.getAttempt(this.attemptId, s)));
      this.persist();
    } catch (e) {
      this.handleAttemptCode(errorCode(e));
    }
  }

  private applyServerAttempt(res: AttemptResponse & { serverNow?: string }) {
    const { serverNow: _ignored, ...paper } = res;
    this.paper = paper;
    savePaper(this.d.kv, paper);
    const rec: AttemptRecord = this.rec ?? {
      v: 1, attemptId: this.attemptId, title: res.title, answerMode: res.answerMode,
      deadlineAt: null, lastSeq: 0, phase: 'ACTIVE', blockedCode: null,
      answers: {}, outbox: {}, rejected: [], audit: [], reveals: {}, committed: {}, visited: {},
      currentIndex: 0, submissionId: null, updatedAt: 0,
    };
    this.rec = rec;
    rec.title = res.title;
    rec.answerMode = res.answerMode;
    rec.deadlineAt = parseDeadline(res.deadlineAt);
    // Never adopt a seq far past server time (the server would refuse every later save as STALE_SEQ).
    // 120 s = the server's FUTURE_SEQ_TOLERANCE_MS: anything it still treats as current we must outrank.
    rec.lastSeq = Math.max(rec.lastSeq, Math.min(res.lastSeq ?? 0, Math.floor(this.clock.now()) + 120_000));
    if (res.status === 'IN_PROGRESS' && rec.phase === 'BLOCKED') {
      // Student reopened it here and the server accepted this device again.
      rec.phase = 'ACTIVE';
      rec.blockedCode = null;
    }
    for (const q of res.questions) {
      if (!rec.outbox[q.questionId]) {
        rec.answers[q.questionId] = {
          selected: q.selected,
          marked: q.marked,
          ...(q.questionType === 'MULTIPLE_CORRECT' ? { labels: q.selectedLabels ?? [] } : {}),
        };
      }
      if (q.reveal) {
        rec.reveals[q.questionId] = q.reveal;
        rec.committed[q.questionId] = true;
      } else if (!rec.outbox[q.questionId]) {
        delete rec.committed[q.questionId]; // server has no commit for it (e.g. a rejected practice tap)
      }
    }
    if (!Object.keys(rec.visited).length && res.questions[0]) rec.visited[res.questions[0].questionId] = true;
    if (res.status === 'SUBMITTED') this.markSubmitted((rec.phase === 'ACTIVE' || rec.phase === 'BLOCKED') && Object.keys(rec.outbox).length > 0); // closed elsewhere: surface unsent answers
    else if (res.status === 'EXPIRED' && rec.phase === 'ACTIVE') this.handleAttemptCode('EXPIRED');
  }

  // ─── Answering ────────────────────────────────────────────────────────────
  /** Returns false when the edit was refused (time up, locked, withdrawn...). */
  setAnswer(questionId: string, patch: Partial<AnswerValue>): boolean {
    const rec = this.rec;
    const q = this.paper?.questions.find((x) => x.questionId === questionId);
    if (!rec || !q || rec.phase !== 'ACTIVE' || q.withdrawn) return false;
    if (this.checkDeadline()) return false;
    const prev = rec.answers[questionId] ?? { selected: null, marked: false };
    const next: AnswerValue = { ...prev, ...patch };
    const selectionChanged = next.selected !== prev.selected || !sameLabels(next.labels, prev.labels);
    if (!selectionChanged && next.marked === prev.marked) return true; // idempotent
    const practice = rec.answerMode === 'PRACTICE';
    if (practice && selectionChanged && rec.committed[questionId]) return false; // practice answers lock on commit
    const seq = Math.max(rec.lastSeq + 1, Math.floor(this.clock.now()));
    rec.lastSeq = seq;
    rec.answers[questionId] = next;
    const change: AnswerChange = {
      questionId,
      selected: next.selected,
      marked: next.marked,
      seq,
      clientTs: new Date(this.clock.now()).toISOString(),
      ...(next.labels ? { selectedLabels: next.labels } : {}),
    };
    rec.outbox[questionId] = change;
    const commits = practice && selectionChanged && (next.selected != null || (next.labels?.length ?? 0) > 0);
    if (commits) rec.committed[questionId] = true;
    this.persist(); // durable before any network call
    // While backing off, keep the backoff timer; a practice commit goes now.
    if (commits) this.scheduleFlush(0);
    else if (this.failures === 0) this.scheduleFlush(this.d.flushDebounceMs);
    return true;
  }

  toggleMark(questionId: string): boolean {
    return this.setAnswer(questionId, { marked: !(this.rec?.answers[questionId]?.marked ?? false) });
  }

  clearResponse(questionId: string): boolean {
    const q = this.paper?.questions.find((x) => x.questionId === questionId);
    return this.setAnswer(questionId, q?.questionType === 'MULTIPLE_CORRECT' ? { labels: [], selected: null } : { selected: null });
  }

  goTo(index: number) {
    const rec = this.rec;
    const q = this.paper?.questions[index];
    if (!rec || !q) return;
    rec.currentIndex = index;
    rec.visited[q.questionId] = true;
    this.persist();
  }

  // ─── Sync ─────────────────────────────────────────────────────────────────
  /** Send the outbox now (app background, reconnect, manual retry). */
  flushNow(): Promise<void> {
    this.failures = 0;
    return this.flush();
  }

  private async flush(): Promise<void> {
    this.clearFlushTimer();
    const outcome = await this.syncOutbox();
    if (outcome === 'retry') this.scheduleFlush(this.backoffDelay());
  }

  private scheduleFlush(delayMs: number) {
    if (this.disposed) return;
    this.clearFlushTimer();
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, delayMs);
  }

  private clearFlushTimer() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
  }

  /** Exponential backoff with equal jitter, capped. */
  private backoffDelay(): number {
    const exp = Math.min(this.d.backoffMaxMs, this.d.backoffBaseMs * 2 ** Math.max(0, this.failures - 1));
    return Math.round(exp / 2 + (exp / 2) * this.d.random());
  }

  private syncOutbox(): Promise<SyncOutcome> {
    if (!this.syncInflight) {
      this.syncInflight = this.sendBatch().finally(() => {
        this.syncInflight = null;
      });
    }
    return this.syncInflight;
  }

  private async sendBatch(): Promise<SyncOutcome> {
    const rec = this.rec;
    if (!rec || this.disposed || (rec.phase !== 'ACTIVE' && rec.phase !== 'SUBMITTING')) return 'stop';
    const changes = Object.values(rec.outbox).slice(0, this.d.batchSize);
    if (!changes.length) return 'ok';
    const sent = new Map(changes.map((c) => [c.questionId, c]));
    this.syncing = true;
    this.emit();
    try {
      const res = await this.request((s) => this.d.api.saveAnswers(this.attemptId, changes, s));
      this.failures = 0;
      this.lastErrorCode = null;
      this.maintenance = false;
      if (res.deadlineAt !== undefined) rec.deadlineAt = parseDeadline(res.deadlineAt);
      let needRefresh = false;
      let attemptCode: string | null = null;
      for (const r of res.results ?? []) {
        const mine = sent.get(r.questionId);
        if (!mine || mine.seq !== r.seq) continue; // verdict for an older request
        if (rec.outbox[r.questionId]?.seq === r.seq) delete rec.outbox[r.questionId]; // a newer edit stays queued
        if (r.status === 'STALE') {
          rec.audit = [...rec.audit, { questionId: r.questionId, seq: r.seq, status: 'STALE' as const, at: this.clock.now() }].slice(-AUDIT_MAX);
          needRefresh = true;
        } else if (r.status === 'REJECTED') {
          const code = r.code ?? 'REJECTED';
          rec.rejected = [...rec.rejected, { change: mine, code, at: this.clock.now() }];
          if (code === 'EXPIRED' || code === 'OTHER_DEVICE') attemptCode ??= code;
          else needRefresh = true; // per-question refusal (e.g. practice answer already locked)
        }
      }
      for (const [qid, reveal] of Object.entries(res.reveals ?? {})) {
        if (reveal) {
          rec.reveals[qid] = reveal;
          rec.committed[qid] = true;
        }
      }
      this.persist();
      if (attemptCode) this.handleAttemptCode(attemptCode);
      if (needRefresh) void this.refresh();
      const more = Object.values(rec.outbox).some((c) => sent.get(c.questionId)?.seq !== c.seq);
      if (more && rec.phase === 'ACTIVE') this.scheduleFlush(0);
      return 'ok';
    } catch (e) {
      const code = errorCode(e);
      this.lastErrorCode = code;
      if (this.handleAttemptCode(code)) return 'stop';
      if (code === 'MAINTENANCE') this.maintenance = true;
      this.failures += 1;
      return 'retry';
    } finally {
      this.syncing = false;
      this.emit();
    }
  }

  // ─── Timing ───────────────────────────────────────────────────────────────
  async heartbeat(): Promise<void> {
    const rec = this.rec;
    if (!rec || rec.phase !== 'ACTIVE') return;
    try {
      const res = await this.request((s) => this.d.api.heartbeat(this.attemptId, s));
      rec.deadlineAt = parseDeadline(res.deadlineAt);
      this.maintenance = false;
      this.persist();
      if (res.status === 'SUBMITTED') this.handleAttemptCode('ALREADY_SUBMITTED');
      else if (res.status === 'EXPIRED') this.handleAttemptCode('EXPIRED');
      else this.checkDeadline();
    } catch (e) {
      const code = errorCode(e);
      if (code === 'MAINTENANCE') this.maintenance = true;
      this.handleAttemptCode(code);
      this.emit();
    }
  }

  /** True when time is up (and auto-submit was started). */
  checkDeadline(): boolean {
    const rec = this.rec;
    if (!rec || rec.deadlineAt == null || rec.phase !== 'ACTIVE') return false;
    // Sleep time added from the device clock (catchUp) never triggers auto-submit; only server-synced time does.
    if (this.clock.now() - this.clock.unverifiedMs() < rec.deadlineAt) return false;
    void this.submit();
    return true;
  }

  /** Foreground: heartbeat every 30 s + deadline check every second. */
  start() {
    this.stopTimers();
    if (this.disposed) return;
    this.heartbeatTimer = setInterval(() => void this.heartbeat(), this.d.heartbeatMs);
    this.tickTimer = setInterval(() => this.checkDeadline(), 1_000);
  }

  stopTimers() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.heartbeatTimer = this.tickTimer = null;
  }

  /** AppState bridge: background → flush now; foreground → heartbeat + resync + flush. */
  async setAppActive(active: boolean): Promise<void> {
    if (!active) {
      this.stopTimers();
      return this.flushNow();
    }
    this.clock.catchUp();
    this.start();
    await this.heartbeat();
    if (this.rec?.phase === 'ACTIVE') await this.flushNow();
  }

  // ─── Submit ───────────────────────────────────────────────────────────────
  /** Idempotent: one submit loop per engine; the persisted submissionId is reused across retries and relaunches. */
  submit(): Promise<void> {
    const rec = this.rec;
    if (!rec || rec.phase === 'SUBMITTED' || rec.phase === 'BLOCKED') return Promise.resolve();
    if (this.submitPromise) return this.submitPromise;
    rec.phase = 'SUBMITTING';
    rec.submissionId ??= this.d.uuid();
    this.clearFlushTimer();
    this.persist();
    this.submitPromise = this.runSubmit().finally(() => {
      this.submitPromise = null;
    });
    return this.submitPromise;
  }

  private async runSubmit(): Promise<void> {
    let failures = 0;
    while (!this.disposed && this.rec?.phase === 'SUBMITTING') {
      const rec = this.rec;
      // Per-question verdicts first (late answers get REJECTED → kept + shown); submit carries whatever is left.
      await this.syncOutbox();
      if (rec.phase !== 'SUBMITTING') return;
      try {
        await this.request((s) =>
          this.d.api.submit(this.attemptId, { submissionId: rec.submissionId!, changes: Object.values(rec.outbox) }, s),
        );
        rec.outbox = {};
        this.markSubmitted(false);
        return;
      } catch (e) {
        const code = errorCode(e);
        this.lastErrorCode = code;
        // Submission is always accepted, even late; EXPIRED here means the server already finalized it.
        if (code === 'EXPIRED' || FINAL_CODES.has(code)) return this.markSubmitted(true);
        if (BLOCK_CODES.has(code)) return this.block(code);
        if (code === 'MAINTENANCE') this.maintenance = true;
        failures += 1;
        this.emit();
        const exp = Math.min(this.d.backoffMaxMs, this.d.backoffBaseMs * 2 ** (failures - 1));
        await new Promise((r) => setTimeout(r, Math.round(exp / 2 + (exp / 2) * this.d.random())));
      }
    }
  }

  /**
   * Attempt-level server codes. Returns true when handled (no retry).
   * NOT_EDITABLE / ALREADY_SUBMITTED mean the attempt is closed → result path.
   */
  private handleAttemptCode(code: string): boolean {
    const rec = this.rec;
    if (!rec) return false;
    if (code === 'EXPIRED') {
      if (rec.phase === 'ACTIVE') void this.submit();
      return true;
    }
    if (FINAL_CODES.has(code)) {
      this.markSubmitted(true);
      return true;
    }
    if (BLOCK_CODES.has(code)) {
      this.block(code);
      return true;
    }
    if (code === 'NETWORK') this.online = false;
    return false;
  }

  private markSubmitted(keepUnsentAsRejected: boolean) {
    const rec = this.rec;
    if (!rec || rec.phase === 'SUBMITTED') return;
    if (keepUnsentAsRejected) {
      // The attempt closed elsewhere before these reached the server: never drop them silently.
      const at = this.clock.now();
      rec.rejected = [...rec.rejected, ...Object.values(rec.outbox).map((change) => ({ change, code: 'ALREADY_SUBMITTED', at }))];
      rec.outbox = {};
    }
    rec.phase = 'SUBMITTED';
    this.stopTimers();
    this.clearFlushTimer();
    removePaper(this.d.kv, this.attemptId);
    this.persist();
  }

  private block(code: string) {
    const rec = this.rec;
    if (!rec) return;
    rec.phase = 'BLOCKED';
    rec.blockedCode = code;
    this.stopTimers();
    this.clearFlushTimer();
    this.persist(); // unsent answers stay in the outbox
  }

  dispose() {
    this.disposed = true;
    this.stopTimers();
    this.clearFlushTimer();
  }

  // ─── Plumbing ─────────────────────────────────────────────────────────────
  private async request<T extends { serverNow?: string }>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const sentMono = this.clock.mono();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject({ code: 'NETWORK', message: 'timeout' });
      }, this.d.requestTimeoutMs);
    });
    try {
      const res = await Promise.race([fn(controller.signal), timeout]);
      this.clock.sync(res?.serverNow, sentMono);
      this.online = true;
      return res;
    } catch (e) {
      if (errorCode(e) === 'NETWORK') this.online = false;
      else this.online = true; // the server answered
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private persist() {
    if (!this.rec) return this.emit();
    this.rec.updatedAt = this.clock.now();
    saveRecord(this.d.kv, this.rec);
    this.emit();
  }

  private emit() {
    this.snapshot = this.buildSnapshot();
    for (const fn of [...this.listeners]) fn();
  }

  private buildSnapshot(): EngineSnapshot {
    const rec = this.rec;
    return {
      loadStatus: this.loadStatus,
      loadError: this.loadError,
      paper: this.paper,
      phase: rec?.phase ?? 'ACTIVE',
      blockedCode: rec?.blockedCode ?? null,
      answerMode: rec?.answerMode ?? 'EXAM',
      deadlineAt: rec?.deadlineAt ?? null,
      answers: { ...(rec?.answers ?? {}) },
      reveals: { ...(rec?.reveals ?? {}) },
      committed: { ...(rec?.committed ?? {}) },
      visited: { ...(rec?.visited ?? {}) },
      currentIndex: rec?.currentIndex ?? 0,
      pendingCount: rec ? Object.keys(rec.outbox).length : 0,
      rejected: rec?.rejected ?? [],
      staleCount: rec?.audit.length ?? 0,
      online: this.online,
      syncing: this.syncing,
      maintenance: this.maintenance,
      lastErrorCode: this.lastErrorCode,
    };
  }
}

function parseDeadline(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

function sameLabels(a?: string[], b?: string[]): boolean {
  if (!a && !b) return true;
  const x = [...(a ?? [])].sort().join(',');
  const y = [...(b ?? [])].sort().join(',');
  return x === y;
}
