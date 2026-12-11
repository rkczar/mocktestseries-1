import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  MOBILE_SETTING_KEY,
  buildConfigResponse,
  clearMobileConfigCache,
} from "@/lib/mobile/config";
import { MOBILE_SESSION_METHOD } from "@/lib/mobile/auth";
import { normalizeNavigation, type StoredNavigation } from "@/lib/mobile/navigation";

/**
 * Admin → Mobile App: the one writer of Setting "mobile.app" from the admin panel.
 * Merges into the stored JSON, so keys the form does not own (storeProducts, unknown
 * future keys) are never dropped. Website settings are never touched here.
 */
export interface MobileAppSettingsPatch {
  /** "" clears the stored value (env fallback applies again). */
  googleClientIds?: Partial<Record<"android" | "ios" | "web", string>>;
  minSupportedVersion?: string;
  latestVersion?: string;
  /** Navigation Management: full ordered list for one section (normalised before saving). */
  navigation?: Partial<StoredNavigation>;
}

export class MobileAppSettingsError extends Error {}

const VERSION = /^\d+\.\d+\.\d+$/;
const APP_BROWSER = "MockTestSeries app"; // StudentDevice.browser set by lib/mobile/auth issueSession

export async function saveMobileAppSettings(patch: MobileAppSettingsPatch, actorId: string | undefined): Promise<void> {
  for (const k of ["minSupportedVersion", "latestVersion"] as const) {
    const v = patch[k];
    if (v !== undefined && v !== "" && !VERSION.test(v)) throw new MobileAppSettingsError(`${k === "latestVersion" ? "Latest" : "Minimum"} version must look like 1.2.3.`);
  }
  await prisma.$transaction(async (tx) => {
    // Serialise read-merge-write so two admins saving at once cannot drop a change (QA25 P3-2); also covers the first insert.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${MOBILE_SETTING_KEY}))`;
    const row = await tx.setting.findUnique({ where: { key: MOBILE_SETTING_KEY } });
    const stored = (row?.value && typeof row.value === "object" && !Array.isArray(row.value) ? row.value : {}) as Record<string, unknown>;
    const next: Record<string, unknown> = { ...stored };
    const changed: string[] = [];

    if (patch.googleClientIds) {
      const ids = { ...((stored.googleClientIds as Record<string, unknown>) ?? {}) };
      for (const k of ["android", "ios", "web"] as const) {
        const v = patch.googleClientIds[k];
        if (v === undefined) continue;
        const t = v.trim();
        if ((typeof ids[k] === "string" ? ids[k] : "") !== t) changed.push(`googleClientIds.${k}`);
        if (t) ids[k] = t;
        else delete ids[k];
      }
      next.googleClientIds = ids;
    }
    for (const k of ["minSupportedVersion", "latestVersion"] as const) {
      const v = patch[k];
      if (v === undefined) continue;
      if (stored[k] !== (v || undefined)) changed.push(`${k}=${v || "env default"}`);
      // Empty = no stored value, so the MOBILE_MIN_VERSION / MOBILE_LATEST_VERSION env fallback keeps working.
      if (v) next[k] = v;
      else delete next[k];
    }

    if (patch.navigation) {
      const merged = normalizeNavigation({ ...((stored.navigation as object) ?? {}), ...patch.navigation });
      const before = JSON.stringify(normalizeNavigation(stored.navigation));
      for (const k of ["testTabs", "bottomTabs"] as const) {
        if (patch.navigation[k] && JSON.stringify(merged[k]) !== JSON.stringify(JSON.parse(before)[k])) changed.push(`navigation.${k}`);
      }
      next.navigation = merged;
    }

    await tx.setting.upsert({
      where: { key: MOBILE_SETTING_KEY },
      create: { key: MOBILE_SETTING_KEY, value: next as Prisma.InputJsonValue },
      update: { value: next as Prisma.InputJsonValue },
    });
    await tx.auditLog.create({
      data: { actorId, action: "MOBILE_APP_SETTINGS_SAVED", entityType: "Setting", entityId: MOBILE_SETTING_KEY, metadata: { changed } },
    });
  });
  // shortcut: clears this worker's 15 s cache only; other PM2 workers pick the change up within 15 s.
  clearMobileConfigCache();
}

const DAY = 86_400_000;

/** Aggregates only (counts, versions) — never a student id, name or device row. */
export async function getMobileAppOverview(now = new Date()) {
  const since = (ms: number) => new Date(now.getTime() - ms);
  const mobileSession = (ms: number): Prisma.StudentSessionWhereInput => ({
    method: MOBILE_SESSION_METHOD,
    revokedAt: null,
    expiresAt: { gt: now },
    lastSeenAt: { gte: since(ms) },
  });

  const t0 = Date.now();
  const [db, config] = await Promise.all([
    prisma.$queryRaw`SELECT 1`.then(
      () => ({ ok: true as const, ms: Date.now() - t0 }),
      () => ({ ok: false as const, ms: Date.now() - t0 })
    ),
    buildConfigResponse().then(
      (c) => ({ ok: true as const, ms: Date.now() - t0, value: c }),
      () => ({ ok: false as const, ms: Date.now() - t0, value: null })
    ),
  ]);

  const [sessions24h, sessions7d, lastSync, devices30d, pushTokens, pushDeliveries7d, storeTx] = await Promise.all([
    prisma.studentSession.count({ where: mobileSession(DAY) }),
    prisma.studentSession.count({ where: mobileSession(7 * DAY) }),
    prisma.studentSession.findFirst({ where: { method: MOBILE_SESSION_METHOD }, orderBy: { lastSeenAt: "desc" }, select: { lastSeenAt: true } }),
    // shortcut: version split from the newest 5,000 app devices; use SQL GROUP BY if installs grow past that.
    prisma.studentDevice.findMany({
      where: { browser: APP_BROWSER, active: true, lastSeenAt: { gte: since(30 * DAY) } },
      select: { userAgent: true },
      orderBy: { lastSeenAt: "desc" },
      take: 5000,
    }),
    prisma.mobilePushToken.groupBy({ by: ["platform"], where: { revokedAt: null }, _count: { _all: true } }),
    prisma.mobilePushDelivery.groupBy({ by: ["status"], where: { createdAt: { gte: since(7 * DAY) } }, _count: { _all: true } }),
    prisma.storeTransaction.count(),
  ]);

  // userAgent = "MockTestSeriesApp/<version> (Android|iOS ...)" (lib/mobile/auth signalsFor).
  const versions = new Map<string, number>();
  const platforms = { android: 0, ios: 0 };
  for (const d of devices30d) {
    const m = /^MockTestSeriesApp\/(\S+) \((Android|iOS)/.exec(d.userAgent ?? "");
    if (!m) continue;
    const platform = m[2] === "iOS" ? "ios" : "android";
    platforms[platform]++;
    const key = `${platform === "ios" ? "iOS" : "Android"} ${m[1]}`;
    versions.set(key, (versions.get(key) ?? 0) + 1);
  }

  return {
    health: { db, config: { ok: config.ok, ms: config.ms } },
    config: config.value,
    usage: {
      sessions24h,
      sessions7d,
      lastSyncAt: lastSync?.lastSeenAt ?? null,
      devices30d: platforms,
      versions: [...versions.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10),
      pushTokens: Object.fromEntries(pushTokens.map((r) => [r.platform, r._count._all])) as Record<string, number>,
      pushDeliveries7d: Object.fromEntries(pushDeliveries7d.map((r) => [r.status, r._count._all])) as Record<string, number>,
      storeTransactions: storeTx,
    },
  };
}
