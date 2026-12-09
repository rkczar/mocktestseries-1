import { Image } from 'expo-image';
import { useState } from 'react';
import { Animated, Modal, PanResponder, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';

import { useTheme } from '@/theme';

/** Question/option figure: tap to open full screen; pinch to zoom (1–4×), drag to pan. Plain RN responders, so no gesture root is needed. */
export function ZoomableImage({ uri, label }: { uri: string; label: string }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable accessibilityRole="imagebutton" accessibilityLabel={`${label}. Double tap to enlarge.`} onPress={() => setOpen(true)}>
        <Image source={{ uri }} style={[styles.inline, { borderRadius: theme.radius.sm }]} contentFit="contain" />
      </Pressable>
      <Modal visible={open} animationType="fade" onRequestClose={() => setOpen(false)} supportedOrientations={['portrait', 'landscape']}>
        <View style={[styles.full, { backgroundColor: '#000' }]}>
          <PinchView uri={uri} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close image"
            onPress={() => setOpen(false)}
            style={[styles.close, { backgroundColor: theme.colors.card, borderRadius: theme.radius.pill }]}>
            <Text style={[theme.typography.headline, { color: theme.colors.text }]}>Close</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

function distance(e: GestureResponderEvent) {
  const [a, b] = e.nativeEvent.touches;
  return a && b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0;
}

function PinchView({ uri }: { uri: string }) {
  const scale = useState(() => (new Animated.Value(1)))[0];
  const tx = useState(() => (new Animated.Value(0)))[0];
  const ty = useState(() => (new Animated.Value(0)))[0];
  const g = useState(() => ({ scale: 1, x: 0, y: 0, startDist: 0, startScale: 1 }))[0];
  // Stable for the component lifetime (lazy init, never re-created).
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        g.startDist = distance(e);
        g.startScale = g.scale;
      },
      onPanResponderMove: (e, s) => {
        const d = distance(e);
        if (d > 0) {
          if (!g.startDist) {
            g.startDist = d;
            g.startScale = g.scale;
          }
          g.scale = Math.min(4, Math.max(1, (g.startScale * d) / g.startDist));
          scale.setValue(g.scale);
        } else if (g.scale > 1) {
          tx.setValue(g.x + s.dx);
          ty.setValue(g.y + s.dy);
        }
      },
      onPanResponderRelease: (_e, s) => {
        if (g.scale > 1 && !g.startDist) {
          g.x += s.dx;
          g.y += s.dy;
        }
        if (g.scale === 1) {
          g.x = g.y = 0;
          tx.setValue(0);
          ty.setValue(0);
        }
        g.startDist = 0;
      },
    }),
  );
  return (
    <Animated.View {...responder.panHandlers} style={[styles.full, { transform: [{ translateX: tx }, { translateY: ty }, { scale }] }]}>
      <Image source={{ uri }} style={styles.full} contentFit="contain" accessibilityLabel="Enlarged image. Pinch to zoom." />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  inline: { width: '100%', height: 200 },
  full: { flex: 1 },
  close: { position: 'absolute', top: 48, right: 16, paddingHorizontal: 18, paddingVertical: 10, minHeight: 44, justifyContent: 'center' },
});
