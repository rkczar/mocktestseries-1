/** Binds the CBT engine to the real app: apiFetch, encrypted MMKV, server clock, expo-crypto UUIDs. */
import * as Crypto from 'expo-crypto';
import type {
  AttemptResponse,
  HeartbeatResponse,
  SaveAnswersResponse,
  SubmitResponse,
} from '@mts/api-contracts';

import { apiFetch } from '@/lib/api';
import { serverNow } from '@/lib/server-clock';
import { storage } from '@/lib/storage';

import { CbtEngine, getPendingAttempts as readPending, type CbtApi } from './engine';

type Now<T> = T & { serverNow?: string };
const path = (id: string, tail = '') => `/attempts/${encodeURIComponent(id)}${tail}`;

export const cbtApi: CbtApi = {
  getAttempt: (id, signal) => apiFetch<Now<AttemptResponse>>(path(id), { signal }),
  saveAnswers: (id, changes, signal) =>
    apiFetch<Now<SaveAnswersResponse>>(path(id, '/answers'), { method: 'POST', body: { changes }, signal }),
  heartbeat: (id, signal) => apiFetch<Now<HeartbeatResponse>>(path(id, '/heartbeat'), { method: 'POST', body: {}, signal }),
  submit: (id, body, signal) => apiFetch<Now<SubmitResponse>>(path(id, '/submit'), { method: 'POST', body, signal }),
};

export function createAppEngine(attemptId: string): CbtEngine {
  return new CbtEngine(attemptId, { api: cbtApi, kv: storage, serverNow, uuid: Crypto.randomUUID });
}

/** For the home screen: attempts left in progress on this device (app killed / phone restarted). */
export function getPendingAttempts() {
  return readPending(storage);
}
