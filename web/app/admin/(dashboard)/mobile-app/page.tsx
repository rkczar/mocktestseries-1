import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { getAuthProviderConfig } from "@/lib/auth-provider-config";
import { getEffectivePlatformControls, getPlatformControls } from "@/lib/platform-controls";
import { MOBILE_SETTING_KEY, getMobileConfig, pushEnabled, storePurchasesEnabled } from "@/lib/mobile/config";
import { BOTTOM_TABS, normalizeNavigation } from "@/lib/mobile/navigation";
import { getMobileAppOverview } from "@/lib/mobile/admin";
import { getAppStatusOverview } from "@/lib/mobile/overview";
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
  const [overview, appStatusOv, cfg, row, provider, eff, platform, audit] = await Promise.all([
    getMobileAppOverview(),
    getAppStatusOverview(),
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
  const nav = normalizeNavigation(stored.navigation);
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
            App status and compatibility. Features, AI, premium and exam settings are the website&apos;s own settings and apply to the app
            automatically — there are no app-only switches.
          </p>
        </div>
        {sp.saved ? <p className="text-sm text-[var(--color-success)]">Saved. The app picks it up on its next config fetch (server cache up to 15 s).</p> : null}
        {sp.error ? (
          <p className="text-sm text-[var(--color-error)]" role="alert">
            {sp.error === "forbidden" ? "Forbidden — you need Settings permission." : sp.error === "failed" ? "Something went wrong. Nothing was changed." : sp.error}
          </p>
        ) : null}
        <Link href="/admin/mobile-app/notifications" className="text-sm text-[var(--color-primary)] hover:underline">Push notifications (Master Admin) →</Link>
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

        <Card id="versions">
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

      <Card id="app-status">
        <CardHeader>
          <CardTitle>App status</CardTitle>
          <CardDescription>
            Read-only. App devices from sign-in records (active = device slot held and seen in 30 days). Minimum {appStatusOv.minSupportedVersion} · latest{" "}
            {appStatusOv.latestVersion} —{" "}
            <a href="#versions" className="text-[var(--color-primary)] hover:underline">edit versions / force update</a> ·{" "}
            <a href="#navigation" className="text-[var(--color-primary)] hover:underline">Navigation Management</a>.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-2">
          {(["android", "ios"] as const).map((k) => {
            const s = appStatusOv[k];
            return (
              <div key={k} className="text-sm" data-testid={`app-status-${k}`}>
                <p className="font-medium">{k === "ios" ? "iOS" : "Android"}</p>
                <Row label="Installs (all time) / active 30 d">{`${s.installs} / ${s.active30d}`}</Row>
                <Row label="Last seen (last sync)">{fmt(s.lastSeenAt)}</Row>
                <Row label={`Active devices below minimum ${appStatusOv.minSupportedVersion}`}>
                  <Badge variant={s.belowMin ? "warning" : "neutral"}>{s.belowMin}</Badge>
                </Row>
                {s.versions.length === 0 ? (
                  <Row label="Versions">No build seen yet</Row>
                ) : (
                  s.versions.map(([v, active, installs]) => (
                    <Row key={v} label={`Version ${v}`}>{`${active} active · ${installs} installs`}</Row>
                  ))
                )}
                <Row label="Build number">Not collected yet</Row>
              </div>
            );
          })}
          <div className="text-sm lg:col-span-2">
            <Row label="Recent app errors">Not collected yet — the app does not report client errors to the server.</Row>
          </div>
        </CardContent>
      </Card>

      <Card id="navigation">
        <CardHeader>
          <CardTitle>Navigation Management</CardTitle>
          <CardDescription>
            One configuration for Android and iOS, applied without a new app build (apps refresh /config on launch and every 5 minutes; server cache up to 15 s).
            Home, Tests and Profile always stay on.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-2">
          {([
            ["testTabs", "Tests category tabs", nav.testTabs.map((x) => ({ ...x, essential: false, editLabel: false }))],
            ["bottomTabs", "Bottom navigation", nav.bottomTabs.map((x) => ({ ...x, essential: BOTTOM_TABS.find((b) => b.key === x.key)?.essential ?? false, editLabel: true }))],
          ] as const).map(([section, title, items]) => (
            <form key={section} action={saveMobileAppAction} className="flex flex-col gap-2 text-sm" aria-label={title}>
              <input type="hidden" name="section" value={section} />
              <p className="font-medium">{title}</p>
              <p className="text-xs text-[var(--color-muted-foreground)]" data-testid={`nav-preview-${section}`}>
                Preview — what the apps show now: {items.filter((x) => x.enabled).map((x) => x.label).join(" → ")}. To move an item, choose the
                position it should take; the others shift around it.
              </p>
              {items.map((x, i) => (
                <div key={x.key} className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border)] py-2 last:border-0">
                  <label className="flex items-center gap-1">
                    <span className="sr-only">Position of {x.label}</span>
                    <input type="hidden" name={`cur_${x.key}`} value={i + 1} />
                    <select name={`pos_${x.key}`} defaultValue={i + 1} className="h-9 rounded-md border border-[var(--color-border)] bg-transparent px-2">
                      {items.map((_, n) => (
                        <option key={n} value={n + 1}>{n + 1}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name={`on_${x.key}`} defaultChecked={x.enabled} disabled={x.essential} className="h-4 w-4" />
                    {x.essential ? <input type="hidden" name={`on_${x.key}`} value="on" /> : null}
                    <span className="font-medium">{x.label}</span>
                    {x.essential ? <span className="text-xs text-[var(--color-muted-foreground)]">always on</span> : null}
                  </label>
                  {x.editLabel ? (
                    <Input name={`label_${x.key}`} defaultValue={x.label} maxLength={20} aria-label={`Label for ${x.key}`} className="h-9 w-40" />
                  ) : null}
                </div>
              ))}
              <PendingSubmitButton className="self-start">Save {title.toLowerCase()}</PendingSubmitButton>
            </form>
          ))}
        </CardContent>
      </Card>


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
