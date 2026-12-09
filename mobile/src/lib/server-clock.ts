/**
 * Server-corrected clock. The device clock is never trusted for exam timing:
 * every API response carries `serverNow`, and we keep the offset learned from
 * the request round-trip midpoint (assumes symmetric latency).
 */
let offsetMs = 0;
let bestRttMs = Number.POSITIVE_INFINITY;
let samples = 0;

export function recordServerTime(serverNowIso: string, sentAt: number, receivedAt: number): void {
  const server = Date.parse(serverNowIso);
  if (!Number.isFinite(server) || receivedAt < sentAt) return;
  const rtt = receivedAt - sentAt;
  // Prefer low-latency samples (more accurate), but always accept a fresh one
  // every 10 samples so a device clock change is picked up.
  samples += 1;
  if (rtt <= bestRttMs * 1.5 || samples % 10 === 0) {
    bestRttMs = Math.min(bestRttMs, rtt);
    offsetMs = server - (sentAt + rtt / 2);
  }
}

/** Epoch ms on the server's clock. */
export function serverNow(): number {
  return Date.now() + offsetMs;
}

export function serverOffsetMs(): number {
  return offsetMs;
}

/** Test-only. */
export function __resetServerClock(): void {
  offsetMs = 0;
  bestRttMs = Number.POSITIVE_INFINITY;
  samples = 0;
}
