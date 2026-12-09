import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { AppState, Platform } from 'react-native';

import { ApiRequestError } from './api';
import { APP_VERSION } from './env';
import { storage } from './storage';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 24 * 60 * 60 * 1000, // must be >= persist maxAge window we care about
      retry: (count, err) => (err instanceof ApiRequestError ? err.retryable && count < 2 : count < 2),
    },
    mutations: { retry: false },
  },
});

/** Only these list/summary queries are persisted (offline read). CBT/attempt state is owned by the CBT feature. */
const PERSIST = new Set(['config', 'me', 'exams', 'dashboard', 'tests', 'test', 'attempts', 'result', 'review', 'entitlements', 'plans', 'notifications']);

export const persistOptions = {
  persister: createSyncStoragePersister({
    storage: {
      getItem: (k: string) => storage.getString(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => {
        storage.remove(k);
      },
    },
    key: 'rq-cache',
    throttleTime: 2000,
  }),
  maxAge: 7 * 24 * 60 * 60 * 1000,
  buster: APP_VERSION,
  dehydrateOptions: {
    shouldDehydrateQuery: (q: { queryKey: readonly unknown[]; state: { status: string } }) => q.state.status === 'success' && PERSIST.has(String(q.queryKey[0])),
  },
};

// React Query <-> platform: refetch on app foreground, pause when offline.
if (Platform.OS !== 'web') {
  onlineManager.setEventListener((setOnline) => {
    const sub = Network.addNetworkStateListener((s) => setOnline(s.isConnected !== false));
    return () => sub.remove();
  });
  focusManager.setEventListener((setFocused) => {
    const sub = AppState.addEventListener('change', (s) => setFocused(s === 'active'));
    return () => sub.remove();
  });
}
