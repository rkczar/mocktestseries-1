import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { FlatList, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Icon, AppText, type IconName } from '@/components/ui';
import { ONBOARDING_DONE } from '@/features/auth/onboarding-flag';
import { storage } from '@/lib/storage';
import { useTheme } from '@/theme';

const SLIDES: { icon: IconName; title: string; body: string }[] = [
  { icon: 'medkit-outline', title: 'Built for medical officers', body: 'Full mocks, subject tests and previous-year papers for RUHS MO and UPSC CMS — in the exact CBT pattern.' },
  { icon: 'stopwatch-outline', title: 'Real exam conditions', body: 'Server-timed tests that survive calls, app switches and patchy networks. Resume on any device.' },
  { icon: 'analytics-outline', title: 'Know where you stand', body: 'Rank, accuracy and subject-wise analysis after every test, with explanations for each answer.' },
];

export default function Onboarding() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(0);
  const list = useRef<FlatList>(null);

  const finish = () => {
    storage.set(ONBOARDING_DONE, true);
    router.replace('/login');
  };
  const last = index === SLIDES.length - 1;

  return (
    <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom + t.spacing.lg }}>
      <View style={{ alignItems: 'flex-end', paddingHorizontal: t.spacing.lg }}>
        <Button label="Skip" variant="ghost" onPress={finish} style={{ borderWidth: 0 }} />
      </View>
      <FlatList
        ref={list}
        data={SLIDES}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        keyExtractor={(s) => s.title}
        onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
        renderItem={({ item }) => (
          <View style={{ width, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xxl, gap: t.spacing.xl }}>
            <View style={{ width: 132, height: 132, borderRadius: 66, backgroundColor: t.colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={item.icon} size={60} color="onPrimarySoft" />
            </View>
            <AppText variant="title1" align="center" accessibilityRole="header">
              {item.title}
            </AppText>
            <AppText variant="body" color="textMuted" align="center" style={{ maxWidth: 440 }}>
              {item.body}
            </AppText>
          </View>
        )}
      />
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, marginBottom: t.spacing.xl }} accessibilityLabel={`Slide ${index + 1} of ${SLIDES.length}`}>
        {SLIDES.map((s, i) => (
          <View key={s.title} style={{ width: i === index ? 24 : 8, height: 8, borderRadius: 4, backgroundColor: i === index ? t.colors.primary : t.colors.borderStrong }} />
        ))}
      </View>
      <View style={{ paddingHorizontal: t.spacing.xl, width: '100%', maxWidth: t.layout.maxContentWidth, alignSelf: 'center' }}>
        <Button
          size="lg"
          fullWidth
          label={last ? 'Get started' : 'Next'}
          onPress={() => (last ? finish() : (list.current?.scrollToIndex({ index: index + 1 }), setIndex(index + 1)))}
        />
      </View>
    </View>
  );
}
