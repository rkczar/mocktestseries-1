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
  /** Call on return to foreground, before the re-sync. */
  catchUp(): void;
  /** Time catchUp added since the last server sync (device-clock based, so not trusted for auto-submit). */
  unverifiedMs(): number;
}

export function createEngineClock(mono: () => number, fallbackNow: () => number, wall: () => number = Date.now): EngineClock {
  let anchor: { server: number; mono: number; wall: number } | null = null;
  let unverified = 0;
  return {
    mono,
    now: () => (anchor ? anchor.server + (mono() - anchor.mono) : fallbackNow()),
    // Monotonic clocks can pause while the phone sleeps: on return to foreground, add the wall time
    // that mono missed. Forward only, so winding the device clock back never adds exam time.
    catchUp() {
      if (!anchor) return;
      const missed = wall() - anchor.wall - (mono() - anchor.mono);
      // Advance the wall reference only by what was added: a clock wound back (missed < 0) and later restored adds nothing.
      anchor = { ...anchor, server: anchor.server + Math.max(0, missed), wall: anchor.wall + Math.max(0, missed) };
      unverified += Math.max(0, missed);
    },
    unverifiedMs: () => unverified,
    sync(serverNowIso, sentMono) {
      const server = serverNowIso ? Date.parse(serverNowIso) : NaN;
      if (!Number.isFinite(server)) return;
      const received = mono();
      anchor = { server: server + (received - sentMono) / 2, mono: received, wall: wall() };
      unverified = 0;
    },
  };
}
