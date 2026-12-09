import type { MeResponse } from '@mts/api-contracts';
import { router } from 'expo-router';
import { useState } from 'react';

import { AppText, Button, Screen, TextField, errorMessage } from '@/components/ui';
import { useAuth } from '@/features/auth/auth-context';
import { apiFetch } from '@/lib/api';

export default function Account() {
  const { student, setStudent } = useAuth();
  const [name, setName] = useState(student?.name ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const n = name.trim();
    if (n.length < 2) return setError('Please enter your full name.');
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<MeResponse>('/me', { method: 'PATCH', body: { name: n } });
      setStudent(r.student);
      router.back();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <TextField label="Full name" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" error={error} />
      <TextField label="Mobile" value={student?.mobile ?? 'Not added'} editable={false} />
      <TextField label="Email" value={student?.email ?? 'Not added'} editable={false} />
      <AppText variant="footnote" color="textMuted">
        To change your mobile number or email, contact support.
      </AppText>
      <Button label="Save" size="lg" fullWidth loading={busy} onPress={save} disabled={name.trim() === (student?.name ?? '')} />
    </Screen>
  );
}
