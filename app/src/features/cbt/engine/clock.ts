/**
 * Server-anchored monotonic clock. Every response's `serverNow` re-anchors it;
 * between responses it advances by a monotonic source (performance.now), so a
 * student changing the device clock (±hours) never changes the remaining time.
 * Before the first response it falls back to the app-wide serverNow().
 */
export interface EngineClock {
  now(): number;
  /** `sentMono` = mono() when the request left; the midpoint halves the round trip. */
  sync(serverNowIso: string | undefined, sentMono: number): void;
  mono(): number;
}

export function createEngineClock(mono: () => number, fallbackNow: () => number): EngineClock {
  let anchor: { server: number; mono: number } | null = null;
  return {
    mono,
    now: () => (anchor ? anchor.server + (mono() - anchor.mono) : fallbackNow()),
    sync(serverNowIso, sentMono) {
      const server = serverNowIso ? Date.parse(serverNowIso) : NaN;
      if (!Number.isFinite(server)) return;
      const received = mono();
      anchor = { server: server + (received - sentMono) / 2, mono: received };
    },
  };
}
