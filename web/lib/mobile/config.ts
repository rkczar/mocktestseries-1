import "server-only";
import type { ConfigResponse } from "@mts/api-contracts";
import { prisma } from "@/lib/prisma";
import { getAuthProviderConfig, isWhatsAppOtpAvailable } from "@/lib/auth-provider-config";
import { getEffectivePlatformControls, getPlatformControls, DEFAULT_MAINTENANCE_MESSAGE } from "@/lib/platform-controls";
import { getSiteUrl } from "@/lib/site-url";
import { configParityFields } from "@/lib/mobile/dashboard-parity";
import { navigationForApp } from "@/lib/mobile/navigation";

/**
 * Mobile app runtime config. Stored in Setting "mobile.app" (JSON, edited by
 * the owner/admin directly for now) with env fallbacks, cached 15 s per worker:
 *   { minSupportedVersion, latestVersion,
 *     googleClientIds: { android, ios, web },   // android: one id, "id1,id2" or ["id1","id2"]
 *                                               // (EAS/Preview key + Play App Signing key; all accepted)
 *     storeProducts: { [productId]: { apple?: string, google?: string } } }
 * Env: MOBILE_MIN_VERSION, MOBILE_LATEST_VERSION, MOBILE_GOOGLE_CLIENT_IDS (same JSON
 * shape), MOBILE_STORE_PRODUCTS (JSON), MOBILE_STORE_PURCHASES_ENABLED=1, MOBILE_PUSH_ENABLED=1.
 */
export const MOBILE_SETTING_KEY = "mobile.app";

export interface MobileConfig {
  minSupportedVersion: string;
  latestVersion: string;
  googleClientIds: { android: string | null; ios: string | null; web: string | null };
  /** Every Android OAuth client id (first = googleClientIds.android). */
  googleAndroidClientIds: string[];
  storeProducts: Record<string, { apple: string | null; google: string | null }>;
  /** Raw Setting "mobile.app".navigation (normalised by lib/mobile/navigation.ts). */
  navigation: unknown;
}


const CACHE_MS = 15_000;
let cache: { at: number; value: MobileConfig } | null = null;

function json(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
/** "a, b" or ["a","b"] → ["a","b"] (blanks dropped). */
const strList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : []).map(str).filter((x): x is string => !!x);

export async function getMobileConfig(): Promise<MobileConfig> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const row = await prisma.setting.findUnique({ where: { key: MOBILE_SETTING_KEY } }).catch(() => null);
  const stored = (row?.value && typeof row.value === "object" ? row.value : {}) as Record<string, unknown>;
  const envIds = json(process.env.MOBILE_GOOGLE_CLIENT_IDS);
  const ids = { ...envIds, ...((stored.googleClientIds as Record<string, unknown>) ?? {}) };
  const products = { ...json(process.env.MOBILE_STORE_PRODUCTS), ...((stored.storeProducts as Record<string, unknown>) ?? {}) };
  const storeProducts: MobileConfig["storeProducts"] = {};
  for (const [productId, v] of Object.entries(products)) {
    const o = (v ?? {}) as Record<string, unknown>;
    storeProducts[productId] = { apple: str(o.apple), google: str(o.google) };
  }
  const androidIds = strList(ids.android);
  const value: MobileConfig = {
    minSupportedVersion: str(stored.minSupportedVersion) ?? str(process.env.MOBILE_MIN_VERSION) ?? "1.0.0",
    latestVersion: str(stored.latestVersion) ?? str(process.env.MOBILE_LATEST_VERSION) ?? "1.0.0",
    googleClientIds: { android: androidIds[0] ?? null, ios: str(ids.ios), web: str(ids.web) },
    googleAndroidClientIds: androidIds,
    storeProducts,
    navigation: stored.navigation,
  };
  cache = { at: Date.now(), value };
  return value;
}

/** Test hook. */
export function clearMobileConfigCache() {
  cache = null;
}

function parts(v: string): number[] {
  return v.split(/[.+-]/).slice(0, 3).map((x) => Number.parseInt(x, 10) || 0);
}

/** semver-ish compare (major.minor.patch); an unparsable version is treated as 0.0.0. */
export function isVersionSupported(version: string, min: string): boolean {
  const a = parts(version);
  const b = parts(min);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

export const storePurchasesEnabled = () => process.env.MOBILE_STORE_PURCHASES_ENABLED === "1";
export const pushEnabled = () => process.env.MOBILE_PUSH_ENABLED === "1";

/** Google client ids an ID token may be issued for: the app clients + the website's own client. */
export async function allowedGoogleAudiences(): Promise<string[]> {
  const [cfg, provider] = await Promise.all([getMobileConfig(), getAuthProviderConfig()]);
  const ids = [...cfg.googleAndroidClientIds, cfg.googleClientIds.ios, cfg.googleClientIds.web ?? (provider.google.clientId || null)];
  return [...new Set(ids.filter((x): x is string => !!x))];
}

export async function buildConfigResponse(): Promise<ConfigResponse> {
  const [cfg, provider, eff, state] = await Promise.all([
    getMobileConfig(),
    getAuthProviderConfig(),
    getEffectivePlatformControls(),
    getPlatformControls(),
  ]);
  const site = await getSiteUrl();
  const audiences = await allowedGoogleAudiences();
  const parity = await configParityFields();
  // Lockdown is not maintenance: the website stays usable and the paused parts show in `features` (QA P1 #2).
  const maintenance = eff.maintenanceOn;
  return {
    minSupportedVersion: cfg.minSupportedVersion,
    latestVersion: cfg.latestVersion,
    maintenance: {
      active: maintenance,
      message: maintenance ? state.maintenance.message.trim() || DEFAULT_MAINTENANCE_MESSAGE : null,
    },
    features: {
      googleLogin: provider.google.enabled && audiences.length > 0 && eff.loginOpen,
      otpLogin: provider.otpEnabled && eff.loginOpen,
      otpSignUp: provider.registerEnabled && eff.registrationsOpen,
      // askAi = old apps' single AI switch; new apps read aiExplanation / aiVariants.
      askAi: eff.aiOpen,
      storePurchases: storePurchasesEnabled() && eff.paymentsOpen,
      liveCbt: eff.testsOpen,
      passwordLogin: provider.passwordEnabled,
      whatsappOtp: (await isWhatsAppOtpAvailable()),
      aiExplanation: eff.aiOpen,
      aiVariants: eff.aiOpen,
      savedQuestions: true,
      analytics: true,
      leaderboard: true,
    },
    googleClientIds: {
      android: cfg.googleClientIds.android,
      ios: cfg.googleClientIds.ios,
      web: cfg.googleClientIds.web ?? (provider.google.clientId || null),
    },
    ...parity,
    supportEmail: parity.supportEmail || process.env.SUPPORT_EMAIL?.trim() || null,
    privacyUrl: `${site}/privacy`,
    termsUrl: `${site}/terms`,
    navigation: navigationForApp(cfg.navigation),
  };
}
