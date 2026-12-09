/** Durable per-attempt persistence (encrypted MMKV in the app). Writes are synchronous: state is on disk before any network call. */
import type { AttemptRecord, AttemptResponse, KV, PendingAttempt } from './types';

const INDEX_KEY = 'cbt:index';
const recordKey = (attemptId: string) => `cbt:attempt:${attemptId}`;
const paperKey = (attemptId: string) => `cbt:paper:${attemptId}`;

function readJson<T>(kv: KV, key: string): T | null {
  const raw = kv.getString(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null; // corrupt value: treat as absent, never crash the player
  }
}

function readIndex(kv: KV): string[] {
  const ids = readJson<string[]>(kv, INDEX_KEY);
  return Array.isArray(ids) ? ids : [];
}

export function loadRecord(kv: KV, attemptId: string): AttemptRecord | null {
  const rec = readJson<AttemptRecord>(kv, recordKey(attemptId));
  return rec && rec.v === 1 && rec.attemptId === attemptId ? rec : null;
}

export function saveRecord(kv: KV, rec: AttemptRecord): void {
  kv.set(recordKey(rec.attemptId), JSON.stringify(rec));
  const ids = readIndex(kv);
  if (!ids.includes(rec.attemptId)) kv.set(INDEX_KEY, JSON.stringify([...ids, rec.attemptId]));
}

/** The question paper, cached so a killed app can resume offline. */
export function loadPaper(kv: KV, attemptId: string): AttemptResponse | null {
  return readJson<AttemptResponse>(kv, paperKey(attemptId));
}

export function savePaper(kv: KV, paper: AttemptResponse): void {
  kv.set(paperKey(paper.attemptId), JSON.stringify(paper));
}

/** Drop the cached paper once the attempt is over; the small record (rejected answers, audit) stays. */
export function removePaper(kv: KV, attemptId: string): void {
  kv.remove(paperKey(attemptId));
}

/** Forget an attempt entirely (e.g. after its result was shown). */
export function forgetAttempt(kv: KV, attemptId: string): void {
  kv.remove(recordKey(attemptId));
  removePaper(kv, attemptId);
  kv.set(INDEX_KEY, JSON.stringify(readIndex(kv).filter((id) => id !== attemptId)));
}

/** In-progress attempts found on this device (after an app kill / restart) — the home screen offers Resume. */
export function getPendingAttempts(kv: KV): PendingAttempt[] {
  const out: PendingAttempt[] = [];
  for (const id of readIndex(kv)) {
    const rec = loadRecord(kv, id);
    if (!rec || rec.phase === 'SUBMITTED') continue;
    out.push({
      attemptId: rec.attemptId,
      title: rec.title,
      phase: rec.phase,
      deadlineAt: rec.deadlineAt,
      pendingCount: Object.keys(rec.outbox).length,
      updatedAt: rec.updatedAt,
    });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}
