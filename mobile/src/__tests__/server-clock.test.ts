import { __resetServerClock, recordServerTime, serverNow, serverOffsetMs } from '@/lib/server-clock';

describe('server clock', () => {
  beforeEach(() => __resetServerClock());

  it('uses the round-trip midpoint to compute the offset', () => {
    // request sent at 1000, received at 1200 → midpoint 1100; server said 61100 → offset 60000
    recordServerTime(new Date(61_100).toISOString(), 1000, 1200);
    expect(serverOffsetMs()).toBe(60_000);
    const spy = jest.spyOn(Date, 'now').mockReturnValue(5_000);
    expect(serverNow()).toBe(65_000);
    spy.mockRestore();
  });

  it('prefers low-latency samples over slow ones', () => {
    recordServerTime(new Date(10_050).toISOString(), 10_000, 10_100); // rtt 100, offset 0
    recordServerTime(new Date(25_000).toISOString(), 20_000, 30_000); // rtt 10s, noisy → ignored
    expect(serverOffsetMs()).toBe(0);
  });

  it('ignores garbage timestamps', () => {
    recordServerTime('not-a-date', 0, 10);
    recordServerTime(new Date().toISOString(), 20, 10);
    expect(serverOffsetMs()).toBe(0);
  });
});
