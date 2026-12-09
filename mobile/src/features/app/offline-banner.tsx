import * as Network from 'expo-network';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/ui/icon';
import { AppText } from '@/components/ui/text';
import { useTheme } from '@/theme';

export function OfflineBanner() {
  const net = Network.useNetworkState();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  if (net.isConnected !== false) return null;
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{ paddingTop: insets.top + 4, paddingBottom: 6, paddingHorizontal: 16, backgroundColor: t.colors.warningSoft, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      <Icon name="cloud-offline-outline" size={16} color="warning" />
      <AppText variant="footnote" color="warning" weight="600">
        {"You're offline. Showing saved data."}
      </AppText>
    </View>
  );
}
