import type { BottomTabKey, MobileNavigation, TestTabKey } from '@mts/api-contracts';

import { useConfig } from '@/features/data/hooks';

/** Defaults when /config is unavailable or from an old server (same as web/lib/mobile/navigation.ts). */
export const DEFAULT_NAVIGATION: MobileNavigation = {
  testTabs: ['MOCK', 'SUBJECT', 'PYQ', 'LIVE', 'RESULTS'],
  bottomTabs: [
    { key: 'home', label: 'Home' },
    { key: 'tests', label: 'Tests' },
    { key: 'performance', label: 'Performance' },
    { key: 'profile', label: 'Profile' },
  ],
};
const ESSENTIAL: BottomTabKey[] = ['home', 'tests', 'profile'];

/** Admin Navigation Management (one config for Android + iOS). Essentials can never disappear, even with a bad payload. */
export function useNavigationConfig(): MobileNavigation {
  const nav = useConfig().data?.navigation;
  if (!nav) return DEFAULT_NAVIGATION;
  const known = new Set(DEFAULT_NAVIGATION.bottomTabs.map((b) => b.key));
  const seen = new Set<string>();
  // Defensive: a malformed or duplicated payload must never break the tab bar.
  const bottomTabs = (Array.isArray(nav.bottomTabs) ? nav.bottomTabs : []).filter(
    (b) => !!b && typeof b.label === 'string' && known.has(b.key) && !seen.has(b.key) && !!seen.add(b.key),
  );
  for (const k of ESSENTIAL) if (!seen.has(k)) bottomTabs.push(DEFAULT_NAVIGATION.bottomTabs.find((b) => b.key === k)!);
  const validTabs = new Set<TestTabKey>(DEFAULT_NAVIGATION.testTabs);
  const testTabs = [...new Set((Array.isArray(nav.testTabs) ? nav.testTabs : []).filter((k) => validTabs.has(k)))];
  return { bottomTabs, testTabs: testTabs.length ? testTabs : DEFAULT_NAVIGATION.testTabs };
}
