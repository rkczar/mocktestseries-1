import { ApiRequestError, apiFetch, onApiEvent } from '@/lib/api';
import { loadTokens, saveTokens } from '@/lib/auth-tokens';
import { __resetServerClock, serverOffsetMs } from '@/lib/server-clock';

const tokens = (access: string, refresh = 'r1') => ({ accessToken: access, accessTokenExpiresAt: '', refreshToken: refresh, refreshTokenExpiresAt: '' });
const json = (status: number, body: unknown) => Promise.resolve({ status, json: () => Promise.resolve(body) } as Response);
const serverNowIso = new Date().toISOString();

describe('apiFetch', () => {
  let fetchMock: jest.Mock;
  beforeEach(async () => {
    __resetServerClock();
    fetchMock = jest.fn();
    globalThis.fetch = fetchMock;
    await saveTokens(tokens('old'));
  });

  it('sends bearer + app headers and records serverNow', async () => {
    fetchMock.mockReturnValueOnce(json(200, { ok: 1, serverNow: new Date(Date.now() + 3_600_000).toISOString() }));
    await expect(apiFetch('/me')).resolves.toMatchObject({ ok: 1 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://mocktestseries.in/api/mobile/v1/me');
    expect(init.headers.Authorization).toBe('Bearer old');
    expect(init.headers['X-Install-Id']).toBe('test-install-id');
    expect(init.headers['X-App-Version']).toBeTruthy();
    expect(serverOffsetMs()).toBeGreaterThan(3_500_000);
  });

  it('refreshes once for concurrent TOKEN_EXPIRED responses and retries each request', async () => {
    let refreshCalls = 0;
    fetchMock.mockImplementation((url: string, init: RequestInit & { headers: Record<string, string> }) => {
      if (url.endsWith('/auth/refresh')) {
        refreshCalls++;
        expect(JSON.parse(String(init.body))).toEqual({ refreshToken: 'r1', installId: 'test-install-id' });
        return new Promise((res) => setTimeout(() => res({ status: 200, json: async () => ({ tokens: tokens('new', 'r2'), serverNow: serverNowIso }) } as Response), 10));
      }
      if (init.headers.Authorization === 'Bearer new') return json(200, { url, serverNow: serverNowIso });
      return json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired', retryable: true }, serverNow: serverNowIso });
    });
    const [a, b, c] = await Promise.all([apiFetch<{ url: string }>('/a'), apiFetch<{ url: string }>('/b'), apiFetch<{ url: string }>('/c')]);
    expect(refreshCalls).toBe(1);
    expect([a.url, b.url, c.url].map((u) => u.split('/').pop())).toEqual(['a', 'b', 'c']);
    expect((await loadTokens())?.refreshToken).toBe('r2');
  });

  it('ends the session when refresh is rejected', async () => {
    const events: string[] = [];
    const off = onApiEvent((e) => events.push(e));
    fetchMock.mockImplementation((url: string) =>
      url.endsWith('/auth/refresh')
        ? json(401, { error: { code: 'UNAUTHENTICATED', message: 'revoked', retryable: false }, serverNow: serverNowIso })
        : json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired', retryable: true }, serverNow: serverNowIso }),
    );
    await expect(apiFetch('/me')).rejects.toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
    expect(events).toContain('SESSION_EXPIRED');
    expect(await loadTokens()).toBeNull();
    off();
  });

  it.each([
    ['network error', () => Promise.reject(new TypeError('Network request failed'))],
    ['502 html', () => Promise.resolve({ status: 502, json: () => Promise.reject(new SyntaxError('html')) } as unknown as Response)],
    ['429', () => json(429, { error: { code: 'RATE_LIMITED', message: 'slow', retryable: true }, serverNow: serverNowIso })],
    ['409 refresh in flight', () => json(409, { error: { code: 'NOT_AVAILABLE', message: 'busy', retryable: true }, serverNow: serverNowIso })],
    ['401 without envelope (proxy)', () => Promise.resolve({ status: 401, json: () => Promise.reject(new SyntaxError('html')) } as unknown as Response)],
  ])('keeps tokens when refresh fails with %s', async (_name, refreshRes) => {
    const events: string[] = [];
    const off = onApiEvent((e) => events.push(e));
    fetchMock.mockImplementation((url: string) =>
      url.endsWith('/auth/refresh') ? refreshRes() : json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired', retryable: true }, serverNow: serverNowIso }),
    );
    const err = (await apiFetch('/me').catch((e: unknown) => e)) as ApiRequestError;
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err.code).not.toBe('NOT_AVAILABLE'); // would block a running exam
    expect(events).not.toContain('SESSION_EXPIRED');
    expect((await loadTokens())?.refreshToken).toBe('r1');
    off();
  });

  it('retries with the same refresh token after a lost refresh response (server grace window)', async () => {
    const sent: string[] = [];
    let refreshCalls = 0;
    fetchMock.mockImplementation((url: string, init: RequestInit & { headers: Record<string, string> }) => {
      if (url.endsWith('/auth/refresh')) {
        sent.push(JSON.parse(String(init.body)).refreshToken);
        return ++refreshCalls === 1 ? Promise.reject(new TypeError('Network request failed')) : json(200, { tokens: tokens('new', 'r3'), serverNow: serverNowIso });
      }
      if (init.headers.Authorization === 'Bearer new') return json(200, { ok: 1, serverNow: serverNowIso });
      return json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired', retryable: true }, serverNow: serverNowIso });
    });
    await expect(apiFetch('/me')).rejects.toMatchObject({ code: 'NETWORK' });
    await expect(apiFetch('/me')).resolves.toMatchObject({ ok: 1 });
    expect(sent).toEqual(['r1', 'r1']);
    expect((await loadTokens())?.refreshToken).toBe('r3');
  });

  it('does not clear tokens on an envelope-less 401 from a normal request', async () => {
    fetchMock.mockReturnValueOnce(Promise.resolve({ status: 401, json: () => Promise.reject(new SyntaxError('html')) } as unknown as Response));
    await expect(apiFetch('/me')).rejects.toMatchObject({ status: 401 });
    expect((await loadTokens())?.refreshToken).toBe('r1');
  });

  it('maps the error envelope', async () => {
    fetchMock.mockReturnValueOnce(json(403, { error: { code: 'PREMIUM_REQUIRED', message: 'Premium needed', retryable: false }, serverNow: serverNowIso }));
    const err = await apiFetch('/attempts', { method: 'POST', body: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ status: 403, code: 'PREMIUM_REQUIRED', message: 'Premium needed', retryable: false });
  });

  it('maps network failure to NETWORK (retryable)', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(apiFetch('/me')).rejects.toMatchObject({ code: 'NETWORK', retryable: true, status: 0 });
  });

  it('maps a non-JSON 502 to retryable INTERNAL', async () => {
    fetchMock.mockReturnValueOnce(Promise.resolve({ status: 502, json: () => Promise.reject(new SyntaxError('html')) } as unknown as Response));
    await expect(apiFetch('/me')).rejects.toMatchObject({ code: 'INTERNAL', retryable: true, status: 502 });
  });

  it('raises UPGRADE_REQUIRED / MAINTENANCE events', async () => {
    const events: string[] = [];
    const off = onApiEvent((e) => events.push(e));
    fetchMock
      .mockReturnValueOnce(json(426, { error: { code: 'UPGRADE_REQUIRED', message: 'update', retryable: false }, serverNow: serverNowIso }))
      .mockReturnValueOnce(json(503, { error: { code: 'MAINTENANCE', message: 'later', retryable: true }, serverNow: serverNowIso }));
    await apiFetch('/x').catch(() => undefined);
    await apiFetch('/y').catch(() => undefined);
    expect(events).toEqual(['UPGRADE_REQUIRED', 'MAINTENANCE']);
    off();
  });

  it('does not send the token when auth:false', async () => {
    fetchMock.mockReturnValueOnce(json(200, { serverNow: serverNowIso }));
    await apiFetch('/config', { auth: false });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });
});
