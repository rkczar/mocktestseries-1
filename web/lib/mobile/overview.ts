import "server-only";
import { prisma } from "@/lib/prisma";
import { getMobileConfig, isVersionSupported } from "@/lib/mobile/config";

const DAY = 86_400_000;

export interface PlatformStatus {
  /** App installs ever registered (StudentDevice rows from the app, incl. revoked). */
  installs: number;
  /** Device slot held + seen in the last 30 days. */
  active30d: number;
  lastSeenAt: Date | null;
  /** Active (30 d) devices on a version below minSupportedVersion. */
  belowMin: number;
  /** [version, active30d, installs], newest version first. */
  versions: [string, number, number][];
}

/**
 * Admin → Mobile App → App status (read-only aggregates, no ids).
 * Version comes from StudentDevice.userAgent "MockTestSeriesApp/<version> (Android|iOS ...)"
 * written by lib/mobile/auth signalsFor at sign-in. The app sends no build number and
 * no client error reports today, so both are reported as not collected.
 */
export async function getAppStatusOverview(now = new Date()) {
  // shortcut: StudentDevice has no index on browser/userAgent, so this is one scan + GROUP BY; fine at current install counts.
  const [rows, cfg] = await Promise.all([
    prisma.$queryRaw<{ platform: string; version: string; installs: number; active30d: number; lastSeenAt: Date | null }[]>`
      SELECT CASE WHEN "userAgent" LIKE '% (iOS%' THEN 'ios' ELSE 'android' END AS platform,
             substring("userAgent" from '^MockTestSeriesApp/([^ ]+) ') AS version,
             count(*)::int AS installs,
             (count(*) FILTER (WHERE active AND "lastSeenAt" >= ${new Date(now.getTime() - 30 * DAY)}))::int AS "active30d",
             max("lastSeenAt") AS "lastSeenAt"
      FROM "StudentDevice"
      WHERE browser = 'MockTestSeries app' AND "userAgent" LIKE 'MockTestSeriesApp/% (%'
      GROUP BY 1, 2`,
    getMobileConfig(),
  ]);

  const empty = (): PlatformStatus => ({ installs: 0, active30d: 0, lastSeenAt: null, belowMin: 0, versions: [] });
  const platforms = { android: empty(), ios: empty() };
  for (const raw of rows) {
    // Client-supplied version may be blank/odd (substring → NULL): never let one device break the admin page (QA29 P1-1).
    const r = { ...raw, version: raw.version && /^\d+(\.\d+)*$/.test(raw.version) ? raw.version : "unknown" };
    const p = platforms[r.platform === "ios" ? "ios" : "android"];
    p.installs += r.installs;
    p.active30d += r.active30d;
    if (r.lastSeenAt && (!p.lastSeenAt || r.lastSeenAt > p.lastSeenAt)) p.lastSeenAt = r.lastSeenAt;
    if (r.version === "unknown" || !isVersionSupported(r.version, cfg.minSupportedVersion)) p.belowMin += r.active30d;
    p.versions.push([r.version, r.active30d, r.installs]);
  }
  for (const p of Object.values(platforms)) {
    const known = p.versions.filter((v) => v[0] !== "unknown").sort((a, b) => (a[0] === b[0] ? 0 : isVersionSupported(a[0], b[0]) ? -1 : 1));
    const unknown = p.versions.filter((v) => v[0] === "unknown").reduce<[string, number, number] | null>((acc, v) => (acc ? [acc[0], acc[1] + v[1], acc[2] + v[2]] : [v[0], v[1], v[2]]), null);
    // Versions are client-set: show the newest 20 (+ one "unknown" bucket) so the list can't grow without bound.
    p.versions = [...known.slice(0, 20), ...(unknown ? [unknown] : [])];
  }

  return {
    minSupportedVersion: cfg.minSupportedVersion,
    latestVersion: cfg.latestVersion,
    android: platforms.android,
    ios: platforms.ios,
    buildNumberCollected: false as const,
    clientErrorsCollected: false as const,
  };
}
