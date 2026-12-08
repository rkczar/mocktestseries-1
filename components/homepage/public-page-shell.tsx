import { getPublishedHomepage, getFallbackHomepage } from "@/lib/homepage";
import { resolveHomepage } from "@/lib/homepage-render";
import { SiteHeader } from "./site-header";
import { SiteFooter } from "./site-footer";
import { getFooterLastUpdated } from "@/lib/site-last-updated";
import { getBackgroundEffectsFor } from "@/lib/background-effects-settings";
import { BackgroundEffectsLayer } from "@/components/background-effects/layer";
import type { BgSurface } from "@/lib/background-effects";

/**
 * Same canonical Header/Footer used by the homepage (components/homepage/
 * homepage-view.tsx) — reused here so /contact, /privacy, /terms stay
 * visually and functionally consistent with the rest of the public site,
 * without duplicating the full section-rendering logic that's specific to
 * the homepage body.
 */
export async function getPublicChrome() {
  const published = await getPublishedHomepage();
  const config = published ?? getFallbackHomepage();
  // The footer exam pick is homepage-only (owner D1): every other page lists every public exam.
  const homepage = await resolveHomepage({
    ...config,
    sections: config.sections.map((s) =>
      s.key === "FOOTER" ? { ...s, references: { ...((s.references as Record<string, unknown>) ?? {}), examIds: [] } } : s
    ),
  });
  const byKey = new Map(homepage.sections.map((s) => [s.key, s]));
  return {
    header: byKey.get("HEADER"),
    footer: byKey.get("FOOTER"),
    contactInfo: byKey.get("CONTACT_INFO"),
  };
}

export async function PublicPageShell({
  children,
  studentSignedIn = false,
  surface = "PUBLIC",
}: {
  children: React.ReactNode;
  studentSignedIn?: boolean;
  /** Background Effects surface; exam pages pass "EXAM" (follows the homepage). */
  surface?: BgSurface;
}) {
  const [{ header, footer, contactInfo }, lastUpdated, backgroundEffects] = await Promise.all([
    getPublicChrome(),
    getFooterLastUpdated(),
    getBackgroundEffectsFor(surface),
  ]);
  const growWithUsEnabled = (contactInfo?.content as Record<string, unknown> | undefined)?.growWithUsEnabled !== false;

  return (
    <div className={`flex min-h-full flex-col bg-[var(--color-background)]${backgroundEffects ? " isolate" : ""}`}>
      {backgroundEffects ? <BackgroundEffectsLayer config={backgroundEffects} /> : null}
      {header?.isEnabled !== false ? (
        <SiteHeader
          content={(header?.content as Record<string, unknown>) ?? {}}
          growWithUsEnabled={growWithUsEnabled}
          studentSignedIn={studentSignedIn}
          examNav={header?.resolved?.examNav}
        />
      ) : null}
      <main className="flex-1">{children}</main>
      {footer?.isEnabled !== false ? (
        <SiteFooter
          content={(footer?.content as Record<string, unknown>) ?? {}}
          resolved={footer?.resolved ?? {}}
          growWithUsEnabled={growWithUsEnabled}
          lastUpdated={lastUpdated}
        />
      ) : null}
    </div>
  );
}
