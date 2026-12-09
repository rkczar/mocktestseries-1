/**
 * CBT engine types. Framework-free: no React, no Expo imports, so the engine is
 * unit-tested directly (see ../__tests__). Wire types come from @mts/api-contracts.
 */
import type {
  AnswerChange,
  ApiErrorCode,
  AttemptResponse,
  CbtQuestion,
  HeartbeatResponse,
  SaveAnswersResponse,
  SubmitRequest,
  SubmitResponse,
} from '@mts/api-contracts';

export type { AnswerChange, AttemptResponse, CbtQuestion };

/** Responses carry `serverNow` (ISO); the engine resyncs its clock from it. */
type WithNow<T> = T & { serverNow?: string };

export interface CbtApi {
  getAttempt(attemptId: string, signal?: AbortSignal): Promise<WithNow<AttemptResponse>>;
  saveAnswers(attemptId: string, changes: AnswerChange[], signal?: AbortSignal): Promise<WithNow<SaveAnswersResponse>>;
  heartbeat(attemptId: string, signal?: AbortSignal): Promise<WithNow<HeartbeatResponse>>;
  submit(attemptId: string, body: SubmitRequest, signal?: AbortSignal): Promise<WithNow<SubmitResponse>>;
}

/** Synchronous key-value store (encrypted MMKV in the app, a Map in tests). */
export interface KV {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export interface AnswerValue {
  selected: string | null;
  /** MULTIPLE_CORRECT only: the whole selected set, latest wins. */
  labels?: string[];
  marked: boolean;
}

export type Reveal = NonNullable<CbtQuestion['reveal']>;

/**
 * ACTIVE      answering
 * SUBMITTING  submit requested (manual or time up); retried with the same submissionId until the server answers
 * SUBMITTED   server confirmed (or the attempt was already finalized) → result screen
 * BLOCKED     server refused this device/attempt (OTHER_DEVICE, NOT_EDITABLE, RESET...) — unsent answers kept
 */
export type Phase = 'ACTIVE' | 'SUBMITTING' | 'SUBMITTED' | 'BLOCKED';

export interface RejectedAnswer {
  change: AnswerChange;
  code: ApiErrorCode | string;
  at: number;
}

export interface AuditEntry {
  questionId: string;
  seq: number;
  status: 'STALE';
  at: number;
}

/** Everything persisted per attempt (one JSON value, rewritten on every change). */
export interface AttemptRecord {
  v: 1;
  attemptId: string;
  title: string;
  answerMode: AttemptResponse['answerMode'];
  deadlineAt: number | null;
  lastSeq: number;
  phase: Phase;
  blockedCode: string | null;
  answers: Record<string, AnswerValue>;
  /** Unsent edits, one per question (latest seq wins). Removed only on a server verdict. */
  outbox: Record<string, AnswerChange>;
  rejected: RejectedAnswer[];
  audit: AuditEntry[];
  reveals: Record<string, Reveal>;
  /** Practice mode: questions whose answer was committed (locked) — waiting for or holding a reveal. */
  committed: Record<string, true>;
  visited: Record<string, true>;
  currentIndex: number;
  submissionId: string | null;
  updatedAt: number;
}

export interface PendingAttempt {
  attemptId: string;
  title: string;
  phase: Phase;
  deadlineAt: number | null;
  pendingCount: number;
  updatedAt: number;
}
