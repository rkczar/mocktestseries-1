/**
 * Admin → Mobile App → Navigation Management: Tests screen tabs + bottom navigation (one config for
 * Android and iOS, stored in Setting "mobile.app".navigation, served by /api/mobile/v1/config).
 * Pure functions: unknown keys dropped, missing keys appended with their defaults, essentials forced on.
 */
import type { BottomTabKey, MobileNavigation, TestTabKey } from "@mts/api-contracts";

export const TEST_TABS: { key: TestTabKey; label: string }[] = [
  { key: "MOCK", label: "Full Mocks" },
  { key: "SUBJECT", label: "Subject Tests" },
  { key: "PYQ", label: "PYQ" },
  { key: "LIVE", label: "Live CBT" },
  { key: "RESULTS", label: "Results" },
];
/** Home, Tests and Profile carry routes nothing else reaches (a hidden native tab cannot be opened), so they stay on. */
export const BOTTOM_TABS: { key: BottomTabKey; label: string; essential: boolean }[] = [
  { key: "home", label: "Home", essential: true },
  { key: "tests", label: "Tests", essential: true },
  { key: "performance", label: "Performance", essential: false },
  { key: "profile", label: "Profile", essential: true },
];
const LABEL_MAX = 20;

export interface StoredNavItem { key: string; enabled: boolean; label?: string }
export interface StoredNavigation { testTabs: StoredNavItem[]; bottomTabs: StoredNavItem[] }

function merge<K extends string>(defaults: { key: K; label: string; essential?: boolean }[], raw: unknown, withLabel: boolean): { key: K; enabled: boolean; label: string }[] {
  const known = new Map(defaults.map((d) => [d.key as string, d]));
  const out: { key: K; enabled: boolean; label: string }[] = [];
  const seen = new Set<string>();
  for (const r of Array.isArray(raw) ? raw : []) {
    const o = (r ?? {}) as Record<string, unknown>;
    const d = typeof o.key === "string" ? known.get(o.key) : undefined;
    if (!d || seen.has(d.key)) continue;
    seen.add(d.key);
    const label = withLabel && typeof o.label === "string" && o.label.trim() ? o.label.trim().slice(0, LABEL_MAX) : d.label;
    out.push({ key: d.key, enabled: d.essential ? true : o.enabled !== false, label });
  }
  for (const d of defaults) if (!seen.has(d.key)) out.push({ key: d.key, enabled: true, label: d.label });
  return out;
}

/** Full ordered lists (admin view). */
export function normalizeNavigation(raw: unknown) {
  const o = (raw ?? {}) as Record<string, unknown>;
  const testTabs = merge(TEST_TABS, o.testTabs, false);
  if (!testTabs.some((x) => x.enabled)) testTabs[0].enabled = true; // never an empty Tests screen
  return { testTabs, bottomTabs: merge(BOTTOM_TABS, o.bottomTabs, true) };
}

/** What the app receives: enabled items only, in admin order. */
export function navigationForApp(raw: unknown): MobileNavigation {
  const n = normalizeNavigation(raw);
  return {
    testTabs: n.testTabs.filter((x) => x.enabled).map((x) => x.key),
    bottomTabs: n.bottomTabs.filter((x) => x.enabled).map((x) => ({ key: x.key, label: x.label })),
  };
}

/**
 * Admin form → ordered list: every item the admin moved (position ≠ current) is taken out and inserted at
 * its chosen position, in position order; the rest keep the order shown on the form (QA28 P2-2).
 */
export function orderByPositions<T extends { pos: number; cur: number }>(items: T[]): T[] {
  const byCur = [...items].sort((a, b) => a.cur - b.cur);
  const moved = byCur.filter((x) => x.pos !== x.cur).sort((a, b) => a.pos - b.pos);
  const out = byCur.filter((x) => x.pos === x.cur);
  for (const m of moved) out.splice(Math.min(Math.max(m.pos - 1, 0), out.length), 0, m);
  return out;
}
