// In-memory SecureStore so token/install-id code runs under Jest.
jest.mock('expo-secure-store', () => {
  const mem = new Map();
  return {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => void mem.set(k, v),
    getItemAsync: async (k) => mem.get(k) ?? null,
    setItemAsync: async (k, v) => void mem.set(k, v),
    deleteItemAsync: async (k) => void mem.delete(k),
    __mem: mem,
  };
});
jest.mock('expo-crypto', () => ({
  randomUUID: () => 'test-install-id',
  getRandomBytes: (n) => new Uint8Array(n).fill(7),
}));
jest.mock('expo-network', () => ({
  useNetworkState: () => ({ isConnected: true }),
  addNetworkStateListener: () => ({ remove() {} }),
}));
jest.mock('@sentry/react-native', () => ({ init: jest.fn(), wrap: (c) => c, captureException: jest.fn() }));
// MMKV v4 pulls ESM Nitro modules; an in-memory stand-in is enough for unit tests.
jest.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    const m = new Map();
    return {
      getString: (k) => (typeof m.get(k) === 'string' ? m.get(k) : undefined),
      getBoolean: (k) => (typeof m.get(k) === 'boolean' ? m.get(k) : undefined),
      getNumber: (k) => (typeof m.get(k) === 'number' ? m.get(k) : undefined),
      set: (k, v) => void m.set(k, v),
      remove: (k) => m.delete(k),
      clearAll: () => m.clear(),
      getAllKeys: () => [...m.keys()],
    };
  },
}));
// Reanimated 4's own mock boots the native initializer under jest-expo; a static stand-in avoids it.
jest.mock('react-native-reanimated', () => {
  const { View, Text, ScrollView, Image } = require('react-native');
  const id = (v) => v;
  const Animated = { View, Text, ScrollView, Image, createAnimatedComponent: id };
  return {
    __esModule: true,
    default: Animated,
    ...Animated,
    ReduceMotion: { System: 'system', Always: 'always', Never: 'never' },
    Easing: { linear: id, ease: id, out: () => id, in: () => id, inOut: () => id, bezier: () => id },
    useSharedValue: (v) => ({ value: v }),
    useAnimatedStyle: (fn) => fn(),
    useDerivedValue: (fn) => ({ value: fn() }),
    useAnimatedProps: (fn) => fn(),
    withTiming: id,
    withSpring: id,
    withRepeat: id,
    withSequence: (...a) => a[a.length - 1],
    withDelay: (_d, v) => v,
    cancelAnimation: () => {},
    runOnJS: (fn) => fn,
    interpolate: (v) => v,
    FadeIn: { duration: () => ({}) },
    FadeOut: { duration: () => ({}) },
    LinearTransition: {},
  };
});
