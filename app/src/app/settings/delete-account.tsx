import type { DeleteRequestResponse } from '@mts/api-contracts';
import { useState } from 'react';
import { Alert } from 'react-native';

import { AppText, Button, Card, Screen, TextField, errorMessage } from '@/components/ui';
import { useAuth } from '@/features/auth/auth-context';
import { apiFetch } from '@/lib/api';
import { useTheme } from '@/theme';

export default function DeleteAccount() {
  const t = useTheme();
  const { signOut } = useAuth();
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiFetch<DeleteRequestResponse>('/me/delete-request', { method: 'POST', body: {} });
      Alert.alert('Request received', 'Your account deletion request has been submitted. We will confirm by email or SMS. You will now be signed out.', [{ text: 'OK', onPress: () => void signOut() }]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Card style={{ gap: t.spacing.sm, backgroundColor: t.colors.dangerSoft, borderColor: t.colors.danger }}>
        <AppText variant="headline" color="danger">
          This cannot be undone
        </AppText>
        <AppText variant="subhead">
          Once an administrator approves the request, your account is closed and your name, email, mobile number, password and Google sign-in are removed. Past test attempts and payment records are kept without your identity. You can sign up again later as a new account. Active premium plans are not refunded automatically.
        </AppText>
      </Card>
      <TextField label='Type DELETE to confirm' value={confirm} onChangeText={setConfirm} autoCapitalize="characters" autoCorrect={false} error={error} />
      <Button label="Request account deletion" variant="danger" size="lg" fullWidth disabled={confirm.trim() !== 'DELETE'} loading={busy} onPress={submit} />
    </Screen>
  );
}
