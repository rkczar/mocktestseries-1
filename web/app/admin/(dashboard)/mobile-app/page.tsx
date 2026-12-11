import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { getAuthProviderConfig } from "@/lib/auth-provider-config";
import { getEffectivePlatformControls, getPlatformControls } from "@/lib/platform-controls";
import { MOBILE_SETTING_KEY, getMobileConfig, pushEnabled, storePurchasesEnabled } from "@/lib/mobile/config";
import { getMobileAppOverview } from "@/lib/mobile/admin";
import { RestrictedCard } from "@/components/admin/restricted-card";
import { DashboardViewSwitch } from "@/components/admin/dashboard-view-switch";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { saveMobileAppAction } from "./actions";

export const metadata = { title: "Mobile App — Mock Test Series.in Admin" };
export const dynamic = "force-dynamic";

const PLATFORM = "/admin/system/platform-controls";
const AUTH = "/admin/settings/authentication";

/** What the app receives from /api/mobile/v1/config — website settings only (read-only here). */

const IST: Intl.DateTimeFormatOptions = { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" };
const fmt = (d: Date | null) => (d ? `${d.toLocaleString("en-IN", IST)} IST` : "never");
const onOff = (v: boolean, on = "On", off = "Off") => <Badge variant={v ? "success" : "neutral"}>{v ? on : off}</Badge>;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--color-border)] py-2 text-sm last:border-0">
      <span className="text-[var(--color-muted-foreground)]">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

export default async function MobileAppAdminPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const session = await getAdminSession();
  if (!session?.user?.permissions?.includes(PERMISSIONS.SETTINGS_MANAGE)) return <RestrictedCard title="Mobile App" />;

  const sp = await searchParams;
  const [overview, cfg, row, provider, eff, platform, audit] = await Promise.all([
    getMobileAppOverview(),
    getMobileConfig(),
    prisma.setting.findUnique({ where: { key: MOBILE_SETTING_KEY } }),
    getAuthProviderConfig(),
    getEffectivePlatformControls(),
    getPlatformControls(),
    prisma.auditLog.findMany({
      where: { entityType: "Setting", entityId: MOBILE_SETTING_KEY },
      include: { actor: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);
  const stored = (row?.value && typeof row.value === "object" ? row.value : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const storedIds = (stored.googleClientIds ?? {}) as Record<string, unknown>;
  const idText = (v: unknown) => (Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : "");
  const { usage, health, config } = overview;
  const versionsFor = (p: "Android" | "iOS") => usage.versions.filter(([k]) => k.startsWith(p));
  const appStatus = (p: "Android" | "iOS", n: number) => {
    const v = versionsFor(p);
    return n === 0 ? "No build seen yet" : `${n} device(s) in 30 days · ${v.map(([k, c]) => `${k.slice(p.length + 1)} (${c})`).join(", ")}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <DashboardViewSwitch active="mobile" />
        <div>
          <h1 className="text-xl font-semibold text-[var(--color-foreground)]">Mobile App</h1>
          <p className="text-sm text-[var(--color-muted-foreground)]">
            App status and compatibility. Features, AI, premium and exam settings are the website's own settings and apply to the app
            automatically — there are no app-only switches.
          </p>
        </div>
        {sp.saved ? <p className="text-sm text-[var(--color-success)]">Saved. The app picks it up on its next config fetch (server cache up to 15 s).</p> : null}
        {sp.error ? (
          <p className="text-sm text-[var(--color-error)]" role="alert">
            {sp.error === "forbidden" ? "Forbidden — you need Settings permission." : sp.error === "failed" ? "Something went wrong. Nothing was changed." : sp.error}
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Operational status</CardTitle>
            <CardDescription>
              Maintenance and announcements come from the website —{" "}
              <Link href={PLATFORM} className="text-[var(--color-primary)] hover:underline">Platform Controls</Link> and{" "}
              <Link href="/admin/website/announcements" className="text-[var(--color-primary)] hover:underline">Announcements</Link> (they reach app Alerts and push). There is no
              app-only announcement.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Row label="Platform">{eff.status}</Row>
            <Row label="Maintenance">{eff.maintenanceOn ? `ON — “${platform.maintenance.message.trim() || "default message"}”` : "Off"}</Row>
            <Row label="Android">{appStatus("Android", usage.devices30d.android)}</Row>
            <Row label="iOS">{appStatus("iOS", usage.devices30d.ios)}</Row>
            <Row label="Minimum supported version (force update below this)">{cfg.minSupportedVersion}</Row>
            <Row label="Latest version">{cfg.latestVersion}</Row>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>API health (live self-check)</CardTitle>
            <CardDescription>Runs the /api/mobile/v1/config logic and a database ping on this server now.</CardDescription>
          </CardHeader>
          <CardContent>
            <Row label="Database">{onOff(health.db.ok, `OK · ${health.db.ms} ms`, "FAILED")}</Row>
            <Row label="/config">{onOff(health.config.ok, `OK · ${health.config.ms} ms`, "FAILED")}</Row>
            <Row label="Last app sync">{fmt(usage.lastSyncAt)}</Row>
            <Row label="App sessions active 24 h / 7 d">{`${usage.sessions24h} / ${usage.sessions7d}`}</Row>
            <Row label="Push tokens (Android / iOS)">{`${usage.pushTokens.android ?? 0} / ${usage.pushTokens.ios ?? 0}`}</Row>
            <Row label="Push deliveries 7 d">
              {Object.keys(usage.pushDeliveries7d).length ? Object.entries(usage.pushDeliveries7d).map(([k, v]) => `${k} ${v}`).join(" · ") : "none"}
            </Row>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Sign-in, push and purchases</CardTitle>
            <CardDescription>Effective state the app receives from /config (website settings only — no app switches).</CardDescription>
          </CardHeader>
          <CardContent>
            <Row label="Mobile OTP">{onOff(!!config?.features.otpLogin)}</Row>
            <Row label="Password">{onOff(!!config?.features.passwordLogin)}</Row>
            <Row label="Google">{onOff(!!config?.features.googleLogin)}</Row>
            <Row label="Google client id — Android / iOS / Web">
              {[cfg.googleClientIds.android, cfg.googleClientIds.ios, config?.googleClientIds.web ?? null].map((v) => (v ? "set" : "not set")).join(" / ")}
            </Row>
            <Row label="Website Google Sign-In">{onOff(provider.google.enabled)}</Row>
            <Row label="Push (env MOBILE_PUSH_ENABLED)">{onOff(pushEnabled())}</Row>
            <Row label="Push sender configured (EXPO_ACCESS_TOKEN)">{onOff(!!process.env.EXPO_ACCESS_TOKEN, "Yes", "No")}</Row>
            <Row label="Store purchases (env MOBILE_STORE_PURCHASES_ENABLED)">{onOff(storePurchasesEnabled())}</Row>
            <Row label="Store products mapped / transactions">{`${Object.keys(cfg.storeProducts).length} / ${usage.storeTransactions}`}</Row>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Versions and Google client ids</CardTitle>
            <CardDescription>Stored in Setting “mobile.app”. Empty = use the server env fallback.</CardDescription>
          </CardHeader>
          <CardContent>
            <form action={saveMobileAppAction} className="flex flex-col gap-3 text-sm">
              <input type="hidden" name="section" value="app" />
              <label className="flex flex-col gap-1">
                Minimum supported version (older apps must update)
                <Input name="minSupportedVersion" defaultValue={str(stored.minSupportedVersion)} placeholder={`${cfg.minSupportedVersion} (env default)`} pattern="\d+\.\d+\.\d+" />
              </label>
              <label className="flex flex-col gap-1">
                Latest version
                <Input name="latestVersion" defaultValue={str(stored.latestVersion)} placeholder={`${cfg.latestVersion} (env default)`} pattern="\d+\.\d+\.\d+" />
              </label>
              <label className="flex flex-col gap-1">
                Google client id — Android (comma-separated for several signing keys)
                <Input name="googleAndroid" defaultValue={idText(storedIds.android)} />
              </label>
              <label className="flex flex-col gap-1">
                Google client id — iOS
                <Input name="googleIos" defaultValue={idText(storedIds.ios)} />
              </label>
              <label className="flex flex-col gap-1">
                Google client id — Web (empty = website Google client)
                <Input name="googleWeb" defaultValue={idText(storedIds.web)} />
              </label>
              <PendingSubmitButton className="self-start">Save versions and ids</PendingSubmitButton>
            </form>
          </CardContent>
        </Card>
      </div>


      <Card>
        <CardHeader>
          <CardTitle>Recent changes</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          {audit.length === 0 ? (
            <p className="text-[var(--color-muted-foreground)]">No changes yet.</p>
          ) : (
            audit.map((a) => (
              <Row key={a.id} label={`${fmt(a.createdAt)} · ${a.actor?.name ?? "unknown"}`}>
                {(((a.metadata ?? {}) as { changed?: string[] }).changed ?? []).join(", ") || "no change"}
              </Row>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
