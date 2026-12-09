import type { CSSProperties } from "react";
import { redirect } from "next/navigation";
import { getStudentSession } from "@/lib/student-session";
import { getLoginPageConfig } from "@/lib/login-page";
import { getAuthProviderConfig } from "@/lib/auth-provider-config";
import { safeStudentCallback } from "@/lib/student-callback";
import { DEVICE_LIMIT_MESSAGE } from "@/lib/student-devices";
import { getPlatformControls, effectivePlatformControls, pausedMessage } from "@/lib/platform-controls";
import { LeftCanvas } from "./left-canvas";
import { LoginScreen } from "./login-screen";

export const metadata = { title: "Student Login — Mock Test Series.in", robots: { index: false } };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; tab?: string; error?: string }>;
}) {
  const { callbackUrl: rawCallbackUrl, tab, error } = await searchParams;
  // Validated once here; the form actions re-validate server-side anyway.
  const callbackUrl = safeStudentCallback(rawCallbackUrl);

  // Already signed in (e.g. a "Start Free" link opened in a logged-in tab):
  // go straight to where the link was headed, not always the dashboard.
  const session = await getStudentSession();
  if (session?.user) redirect(callbackUrl);

  const [pageConfig, rawProviderConfig, platform] = await Promise.all([getLoginPageConfig(), getAuthProviderConfig(), getPlatformControls()]);
  // Platform Controls: hide Create Account while registrations are paused
  // and explain a paused login. Display only — the sign-in providers and
  // registration actions enforce both server-side.
  const effective = effectivePlatformControls(platform);
  const providerConfig = { ...rawProviderConfig, registerEnabled: rawProviderConfig.registerEnabled && effective.registrationsOpen };
  const notice =
    error === "DeviceLimit"
      ? DEVICE_LIMIT_MESSAGE
      : !effective.loginOpen || error === "LoginPaused"
        ? pausedMessage(platform, "login")
        : error === "RegistrationPaused"
          ? pausedMessage(platform, "registrations")
          : error === "GoogleLinkUnverified"
            ? "An account with this email already exists. Sign in with your mobile number or password, verify your email in your profile, then you can use Google sign-in."
          : error
            ? "Sign-in didn't complete. Please try again."
            : undefined;

  const showLeft = pageConfig.splitLayout && pageConfig.leftPanelEnabled;

  // This page always renders the dark login aesthetic from Admin -> Website
  // -> Login Page, independent of the viewer's site-wide Day/Night/Eye-Saver
  // toggle: overriding the shared design-token custom properties here (not
  // just the two background colors) keeps every reused UI primitive
  // (Input, Label, Button) legible even when the rest of the site is in
  // Light mode.
  const tokenOverrides = {
    background: pageConfig.background.canvas,
    ["--right-panel-w"]: `${pageConfig.rightPanelWidth}px`,
    ["--color-foreground"]: "#ffffff",
    ["--color-muted-foreground"]: "rgba(255,255,255,0.55)",
    ["--color-border"]: pageConfig.background.border,
    ["--color-surface"]: "rgba(255,255,255,0.04)",
    ["--color-card"]: pageConfig.background.panel,
    ["--color-primary"]: "#6366f1",
    ["--color-action-fill"]: "#6366f1",
    ["--color-action-ink"]: "#ffffff",
    colorScheme: "dark",
  } as CSSProperties;

  return (
    <div className="relative flex min-h-screen flex-col sm:flex-row" style={tokenOverrides}>
      {showLeft ? <LeftCanvas config={pageConfig} /> : null}

      <div
        className="relative flex w-full flex-1 items-center justify-center px-4 py-12 sm:w-[var(--right-panel-w)] sm:flex-none"
        style={{ background: pageConfig.background.panel }}
      >
        {pageConfig.background.ambient ? (
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background: "radial-gradient(60% 50% at 70% 10%, rgba(99,102,241,0.15), transparent 60%)",
            }}
          />
        ) : null}

        <LoginScreen
          callbackUrl={callbackUrl}
          defaultMode={tab === "register" ? "register" : tab === "forgot" ? "forgot" : "signin"}
          defaultMethod={tab === "otp" ? "otp" : "password"}
          pageConfig={pageConfig}
          providerConfig={providerConfig}
          notice={notice}
        />
      </div>
    </div>
  );
}
