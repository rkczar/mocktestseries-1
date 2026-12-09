import type { AuthResponse, MeResponse, StudentMe } from '@mts/api-contracts';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { apiFetch, onApiEvent } from '@/lib/api';
import { clearTokens, loadTokens, saveTokens } from '@/lib/auth-tokens';
import { getInstallId } from '@/lib/install-id';
import { queryClient } from '@/lib/query';
import { storage } from '@/lib/storage';

import { googleSignOut } from './google';

type Status = 'loading' | 'signedOut' | 'signedIn';
type AuthCtx = {
  status: Status;
  student: StudentMe | null;
  needsProfile: boolean;
  signIn: (r: AuthResponse) => Promise<void>;
  setStudent: (s: StudentMe) => void;
  completeProfile: (s: StudentMe) => void;
  signOut: () => Promise<void>;
};

const NEEDS_PROFILE = 'auth.needsProfile';
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [student, setStudentState] = useState<StudentMe | null>(null);
  const [needsProfile, setNeedsProfile] = useState(() => storage.getBoolean(NEEDS_PROFILE) ?? false);

  const resetLocal = useCallback(async () => {
    await clearTokens();
    storage.remove(NEEDS_PROFILE);
    queryClient.clear();
    setStudentState(null);
    setNeedsProfile(false);
    setStatus('signedOut');
  }, []);

  // Boot: restore session from SecureStore; show cached profile immediately, refresh in background.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const tokens = await loadTokens();
      if (cancelled) return;
      if (!tokens) return setStatus('signedOut');
      const cached = queryClient.getQueryData<MeResponse>(['me']);
      if (cached) setStudentState(cached.student);
      setStatus('signedIn');
      apiFetch<MeResponse>('/me')
        .then((r) => {
          if (cancelled) return;
          queryClient.setQueryData(['me'], r);
          setStudentState(r.student);
        })
        .catch(() => {
          /* offline: keep cached session; auth failures arrive via SESSION_EXPIRED */
        });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () =>
      onApiEvent((e) => {
        if (e === 'SESSION_EXPIRED' || e === 'ACCOUNT_BLOCKED') void resetLocal();
      }),
    [resetLocal],
  );

  const value = useMemo<AuthCtx>(
    () => ({
      status,
      student,
      needsProfile,
      signIn: async (r) => {
        await saveTokens(r.tokens);
        queryClient.setQueryData(['me'], { student: r.student, serverNow: new Date().toISOString() });
        storage.set(NEEDS_PROFILE, r.needsProfile);
        setNeedsProfile(r.needsProfile);
        setStudentState(r.student);
        setStatus('signedIn');
      },
      setStudent: (s) => {
        setStudentState(s);
        queryClient.setQueryData(['me'], { student: s, serverNow: new Date().toISOString() });
      },
      completeProfile: (s) => {
        storage.remove(NEEDS_PROFILE);
        setNeedsProfile(false);
        setStudentState(s);
      },
      signOut: async () => {
        const tokens = await loadTokens();
        // Best effort: revoke server session + push token; local sign-out must never fail.
        await Promise.allSettled([
          tokens ? apiFetch('/auth/logout', { method: 'POST', body: { refreshToken: tokens.refreshToken }, auth: false }) : null,
          apiFetch('/push-tokens', { method: 'DELETE', body: { installId: getInstallId() } }),
          googleSignOut(),
        ]);
        await resetLocal();
      },
    }),
    [status, student, needsProfile, resetLocal],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}
