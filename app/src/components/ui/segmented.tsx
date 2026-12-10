import { Pressable, ScrollView, View } from 'react-native';

import { useTheme } from '@/theme';

import { AppText } from './text';

/** Segmented control / tab strip. Scrolls horizontally when segments overflow. */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={{ flexGrow: 1 }}>
      <View style={{ flexDirection: 'row', flexGrow: 1, backgroundColor: t.colors.elevated, borderRadius: t.radius.md, padding: 3, gap: 3 }}>
        {options.map((o) => {
          const active = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={o.label}
              style={{
                flexGrow: 1,
                minHeight: 44,
                paddingHorizontal: t.spacing.md,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: t.radius.sm + 2,
                backgroundColor: active ? t.colors.card : 'transparent',
                ...(active ? t.elevation(1) : {}),
              }}>
              <AppText variant="callout" color={active ? 'text' : 'textMuted'} weight={active ? '600' : '500'} numberOfLines={1}>
                {o.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}
