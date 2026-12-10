/** React bridge for the CBT engine: lifecycle (AppState), reconnect flush, keep-awake, timer ticks. */
import * as Network from 'expo-network';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';

import { createAppEngine } from './api';
import type { CbtEngine } from './engine';

export function useCbtEngine(attemptId: string) {
  const [engine] = useState<CbtEngine>(() => createAppEngine(attemptId));
  const snapshot = useSyncExternalStore(engine.subscribe, engine.getSnapshot);

  useEffect(() => {
    let active = true;
    void engine.open().then(() => {
      if (active && AppState.currentState === 'active') engine.start();
    });
    const appSub = AppState.addEventListener('change', (state) => {
      // 'inactive' (iOS app switcher / call banner) is treated like background: flush now.
      void engine.setAppActive(state === 'active');
    });
    const netSub = Network.addNetworkStateListener((s) => {
      if (s.isConnected && s.isInternetReachable !== false) void engine.flushNow();
    });
    return () => {
      active = false;
      appSub.remove();
      netSub.remove();
      void engine.flushNow().finally(() => engine.dispose());
    };
  }, [engine]);

  return { engine, snapshot };
}

const WARN_MS = 5 * 60_000;
const DANGER_MS = 60_000;

/** Remaining ms (null = untimed), refreshed every second, with screen-reader announcements at 5 min and 1 min. */
export function useRemaining(engine: CbtEngine, enabled: boolean) {
  const [remaining, setRemaining] = useState<number | null>(() => engine.remainingMs());
  const [unconfirmed, setUnconfirmed] = useState(() => engine.timeUnconfirmed());
  useEffect(() => {
    if (!enabled) return;
    let announced5 = (engine.remainingMs() ?? Infinity) <= WARN_MS;
    let announced1 = (engine.remainingMs() ?? Infinity) <= DANGER_MS;
    const update = () => {
      const r = engine.remainingMs();
      setRemaining(r);
      setUnconfirmed(engine.timeUnconfirmed());
      if (r == null) return;
      if (!announced5 && r <= WARN_MS) {
        announced5 = true;
        AccessibilityInfo.announceForAccessibility('5 minutes remaining');
      }
      if (!announced1 && r <= DANGER_MS) {
        announced1 = true;
        AccessibilityInfo.announceForAccessibility('1 minute remaining');
      }
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [engine, enabled]);
  const level: 'normal' | 'warning' | 'danger' =
    remaining == null || remaining > WARN_MS ? 'normal' : remaining > DANGER_MS ? 'warning' : 'danger';
  return { remaining, level, unconfirmed };
}

export function formatRemaining(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
