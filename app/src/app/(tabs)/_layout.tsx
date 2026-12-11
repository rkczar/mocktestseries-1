import type { BottomTabKey } from '@mts/api-contracts';
import { NativeTabs } from 'expo-router/native-tabs';

import { useNavigationConfig } from '@/features/app/navigation';
import { useTheme } from '@/theme';

/** Route file + icons per bottom item; order, labels and visibility come from Admin → Mobile App → Navigation Management. */
const TABS: Record<BottomTabKey, { name: string; sf: { default: string; selected: string } | string; md: string }> = {
  home: { name: 'index', sf: { default: 'house', selected: 'house.fill' }, md: 'home' },
  tests: { name: 'tests', sf: { default: 'doc.text', selected: 'doc.text.fill' }, md: 'assignment' },
  performance: { name: 'performance', sf: 'chart.bar.xaxis', md: 'insights' },
  profile: { name: 'profile', sf: { default: 'person.crop.circle', selected: 'person.crop.circle.fill' }, md: 'account_circle' },
};

/** Admin order never changes the launch tab: the app always opens on Home. */
export const unstable_settings = { initialRouteName: 'index' };

export default function TabsLayout() {
  const t = useTheme();
  const nav = useNavigationConfig();
  const shown = new Set(nav.bottomTabs.map((b) => b.key));
  // Enabled tabs in admin order, then disabled ones as hidden triggers (a route file must keep a trigger).
  const order = [...nav.bottomTabs, ...(Object.keys(TABS) as BottomTabKey[]).filter((k) => !shown.has(k)).map((key) => ({ key, label: key }))];
  return (
    <NativeTabs
      backgroundColor={t.colors.surface}
      indicatorColor={t.colors.primarySoft}
      iconColor={{ default: t.colors.textMuted, selected: t.colors.primary }}
      labelStyle={{ default: { color: t.colors.textMuted }, selected: { color: t.colors.primary } }}>
      {order.map((b) => {
        const tab = TABS[b.key];
        return (
          <NativeTabs.Trigger key={b.key} name={tab.name} hidden={!shown.has(b.key)}>
            <NativeTabs.Trigger.Label>{b.label}</NativeTabs.Trigger.Label>
            <NativeTabs.Trigger.Icon sf={tab.sf as never} md={tab.md as never} />
          </NativeTabs.Trigger>
        );
      })}
    </NativeTabs>
  );
}
