import { Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ReactNode } from 'react';

import { useTheme } from '@/theme';

import { AppText } from './text';

/** Bottom sheet built on RN Modal (accessible, back-button aware on Android). */
export function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={{ flex: 1, backgroundColor: t.colors.overlay }} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <View
        accessibilityViewIsModal
        style={{
          backgroundColor: t.colors.card,
          borderTopLeftRadius: t.radius.xl,
          borderTopRightRadius: t.radius.xl,
          paddingHorizontal: t.spacing.lg,
          paddingTop: t.spacing.sm,
          paddingBottom: insets.bottom + t.spacing.lg,
          maxHeight: '85%',
          width: '100%',
          maxWidth: t.layout.maxContentWidth,
          alignSelf: 'center',
          gap: t.spacing.md,
        }}>
        <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: t.colors.borderStrong }} />
        <AppText variant="title2" accessibilityRole="header">
          {title}
        </AppText>
        {children}
      </View>
    </Modal>
  );
}
