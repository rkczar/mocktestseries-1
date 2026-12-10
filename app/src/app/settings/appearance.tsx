import { AccessibilityInfo, View } from 'react-native';

import { AppText, Icon, ListGroup, ListItem, Screen } from '@/components/ui';
import { palettes, themeLabels, useTheme, useThemePreference, type ThemePreference } from '@/theme';

const ORDER: ThemePreference[] = ['system', 'light', 'dark', 'midnight', 'mono'];

function Swatch({ pref }: { pref: ThemePreference }) {
  const t = useTheme();
  const p = palettes[pref === 'system' ? 'light' : pref];
  const p2 = pref === 'system' ? palettes.dark : p;
  return (
    <View style={{ flexDirection: 'row', width: 40, height: 28, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: t.colors.border }}>
      <View style={{ flex: 1, backgroundColor: p.background, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.primary }} />
      </View>
      <View style={{ flex: 1, backgroundColor: p2.card }} />
    </View>
  );
}

export default function Appearance() {
  const { preference, setPreference } = useThemePreference();
  return (
    <Screen>
      <ListGroup title="Theme">
        {ORDER.map((p) => (
          <ListItem key={p} title={themeLabels[p]} chevron={false} selected={preference === p} onPress={() => { setPreference(p); AccessibilityInfo.announceForAccessibility(`${themeLabels[p]} theme selected`); }} right={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><Swatch pref={p} />{preference === p ? <Icon name="checkmark-circle" size={22} color="primary" /> : <View style={{ width: 22 }} />}</View>} accessibilityHint={preference === p ? undefined : 'Applies this theme'} />
        ))}
      </ListGroup>
      <AppText variant="footnote" color="textMuted">
        Midnight Monochrome uses true black to save battery on OLED screens. Text size follows your system font size.
      </AppText>
    </Screen>
  );
}
