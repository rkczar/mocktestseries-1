import type { MeResponse } from '@mts/api-contracts';
import { useState } from 'react';

import { AppText, Button, Screen, TextField, errorMessage } from '@/components/ui';
import { useAuth } from '@/features/auth/auth-context';
import { apiFetch } from '@/lib/api';

export default function ProfileSetup() {
  const { student, completeProfile, signOut } = useAuth();
  const [name, setName] = useState(student?.name ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const n = name.trim();
    if (n.length < 2) return setError('Please enter your full name.');
    setBusy(true);
    try {
      const r = await apiFetch<MeResponse>('/me', { method: 'PATCH', body: { name: n } });
      completeProfile(r.student);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <AppText variant="title1" accessibilityRole="header" style={{ marginTop: 32 }}>
        Set up your profile
      </AppText>
      <AppText variant="body" color="textMuted">
        Your name appears on your results and the leaderboard.
      </AppText>
      <TextField label="Full name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" autoCapitalize="words" placeholder="Your full name" error={error} returnKeyType="done" onSubmitEditing={save} />
      <Button label="Continue" size="lg" fullWidth loading={busy} onPress={save} />
      <Button label="Sign out" variant="ghost" onPress={signOut} style={{ borderWidth: 0 }} />
    </Screen>
  );
}
