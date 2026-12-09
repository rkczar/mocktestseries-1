import { useLocalSearchParams } from 'expo-router';

import { CbtPlayer } from '@/features/cbt/cbt-player';

export default function AttemptScreen() {
  const { attemptId } = useLocalSearchParams<{ attemptId: string }>();
  // key: a different attempt id gets a fresh engine.
  return <CbtPlayer key={attemptId} attemptId={String(attemptId)} />;
}
