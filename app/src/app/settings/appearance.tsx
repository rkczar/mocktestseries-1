import { AccessibilityInfo, View } from 'react-native';

import { AppText, Icon, ListGroup, ListItem, Screen } from '@/components/ui';
import { palettes, TEXT_SIZE_LABELS, TEXT_SIZES, themeLabels, useTheme, useThemePreference, type ThemePreference } from '@/theme';

const ORDER: ThemePreference[] = ['system', 'light', 'dark', 'eyesaver'];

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
  const { preference, setPreference, textSize, setTextSize } = useThemePreference();
  return (
    <Screen>
      <ListGroup title="Theme">
        {ORDER.map((p) => (
          <ListItem key={p} title={themeLabels[p]} chevron={false} selected={preference === p} onPress={() => { setPreference(p); AccessibilityInfo.announceForAccessibility(`${themeLabels[p]} theme selected`); }} right={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><Swatch pref={p} />{preference === p ? <Icon name="checkmark-circle" size={22} color="primary" /> : <View style={{ width: 22 }} />}</View>} accessibilityHint={preference === p ? undefined : 'Applies this theme'} />
        ))}
      </ListGroup>
      <ListGroup title="Text size">
        {TEXT_SIZES.map((v) => (
          <ListItem key={v} title={TEXT_SIZE_LABELS[v]} chevron={false} selected={textSize === v} onPress={() => { setTextSize(v); AccessibilityInfo.announceForAccessibility(`${TEXT_SIZE_LABELS[v]} text selected`); }} right={textSize === v ? <Icon name="checkmark-circle" size={22} color="primary" /> : <View style={{ width: 22 }} />} />
        ))}
      </ListGroup>
      <AppText variant="footnote" color="textMuted">
        Night and Eye-Saving use true black to save battery on OLED screens; Eye-Saving is greyscale with high-contrast white text. Text size uses the website&apos;s sizes and also follows your phone&apos;s font size setting.
      </AppText>
    </Screen>
  );
}
