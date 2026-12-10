import { API_BASE_PATH, type ApiErrorCode, type RefreshResponse } from '@mts/api-contracts';

import { clearTokens, loadTokens, saveTokens } from './auth-tokens';
import { API_ORIGIN, APP_VERSION } from './env';
import { getInstallId } from './install-id';
import { recordServerTime } from './server-clock';

export class ApiRequestError extends Error {
  status: number;
  code: ApiErrorCode | 'NETWORK';
  retryable: boolean;
  constructor(status: number, code: ApiErrorCode | 'NETWORK', message: string, retryable: boolean) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export type ApiInit = { method?: string; body?: unknown; signal?: AbortSignal; auth?: boolean };

/** App-wide signals raised by any response (session ended, forced update, maintenance). */
export type ApiEvent = 'SESSION_EXPIRED' | 'UPGRADE_REQUIRED' | 'MAINTENANCE' | 'ACCOUNT_BLOCKED';
const listeners = new Set<(e: ApiEvent) => void>();
export function onApiEvent(fn: (e: ApiEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(e: ApiEvent) {
  listeners.forEach((fn) => fn(e));
}

const BASE = API_ORIGIN + API_BASE_PATH;

async function rawFetch(path: string, init: ApiInit, accessToken: string | null): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-App-Version': APP_VERSION,
    'X-Install-Id': getInstallId(),
  };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const sentAt = Date.now();
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init.signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiRequestError(0, 'NETWORK', 'No internet connection. Check your network and try again.', true);
  }
  const receivedAt = Date.now();
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (json && typeof json.serverNow === 'string') recordServerTime(json.serverNow, sentAt, receivedAt);
  return { status: res.status, json };
}

function toError(status: number, json: any): ApiRequestError {
  const err = json?.error;
  if (err && typeof err.code === 'string') {
    return new ApiRequestError(status, err.code, err.message || 'Request failed', !!err.retryable);
  }
  if (status === 401) return new ApiRequestError(status, 'UNAUTHENTICATED', 'Please sign in again.', false);
  if (status === 404) return new ApiRequestError(status, 'NOT_FOUND', 'Not found.', false);
  if (status === 429) return new ApiRequestError(status, 'RATE_LIMITED', 'Too many requests. Please wait a moment.', true);
  return new ApiRequestError(status, 'INTERNAL', 'Something went wrong. Please try again.', status >= 500 || status === 0);
}

// Single-flight refresh: concurrent 401s share one refresh request.
let refreshing: Promise<string | null> | null = null;

async function doRefresh(): Promise<string | null> {
  const tokens = await loadTokens();
  if (!tokens) return null;
  const { status, json } = await rawFetch('/auth/refresh', { method: 'POST', body: { refreshToken: tokens.refreshToken, installId: getInstallId() } }, null);
  if (status >= 200 && status < 300 && json?.tokens) {
    await saveTokens((json as RefreshResponse).tokens);
    return json.tokens.accessToken as string;
  }
  // Only a definitive auth rejection ends the session; network errors, timeouts, 5xx, 429 and
  // envelope-less 401/403 (proxy, captive portal) keep the tokens for a later retry.
  const ended = definitiveAuthRejection(status, json);
  if (ended) {
    await clearTokens();
    emit(ended);
    return null;
  }
  // 409 = another refresh for this session is in flight on the server: transient, never an exam block.
  if (status === 409) throw new ApiRequestError(409, 'NETWORK', 'Reconnecting. Please try again.', true);
  throw toError(status, json);
}

/** The server's own envelope saying this session is over: 401 UNAUTHENTICATED (revoked/reused/expired) or 403 ACCOUNT_BLOCKED. */
function definitiveAuthRejection(status: number, json: any): 'SESSION_EXPIRED' | 'ACCOUNT_BLOCKED' | null {
  const code = json?.error?.code;
  if (status === 401 && code === 'UNAUTHENTICATED') return 'SESSION_EXPIRED';
  if (status === 403 && code === 'ACCOUNT_BLOCKED') return 'ACCOUNT_BLOCKED';
  return null;
}

export function refreshAccessToken(): Promise<string | null> {
  if (!refreshing) {
    refreshing = doRefresh().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

export async function apiFetch<T>(path: string, init: ApiInit = {}): Promise<T> {
  const auth = init.auth !== false;
  let token = auth ? ((await loadTokens())?.accessToken ?? null) : null;
  // A refresh already in flight: wait for it rather than send a token we know is stale.
  if (auth && refreshing) token = await refreshing;
  let { status, json } = await rawFetch(path, init, token);

  if (auth && status === 401 && json?.error?.code === 'TOKEN_EXPIRED') {
    const fresh = await refreshAccessToken();
    if (!fresh) throw new ApiRequestError(401, 'UNAUTHENTICATED', 'Your session has ended. Please sign in again.', false);
    ({ status, json } = await rawFetch(path, init, fresh));
  }

  if (status >= 200 && status < 300) return json as T;

  const error = toError(status, json);
  if (error.code === 'UPGRADE_REQUIRED') emit('UPGRADE_REQUIRED');
  else if (error.code === 'MAINTENANCE') emit('MAINTENANCE');
  else if (error.code === 'ACCOUNT_BLOCKED') emit('ACCOUNT_BLOCKED');
  else if (auth && definitiveAuthRejection(status, json) === 'SESSION_EXPIRED') {
    await clearTokens();
    emit('SESSION_EXPIRED');
  }
  throw error;
}
