import type { ChangePasswordResponse } from '@mts/api-contracts';
import { useRef, useState } from 'react';
import type { TextInputInstance } from 'react-native';

import { AppText, Button, ErrorState, Screen, SkeletonList } from '@/components/ui';
import { useAccountSecurity } from '@/features/account/hooks';
import { authErrorMessage } from '@/features/auth/auth-errors';
import { PasswordField } from '@/features/auth/password-field';
import { apiFetch } from '@/lib/api';

/** Website profile "Change Password" dialog: same rules on the server (lib/student-password.ts). */
export default function ChangePassword() {
  const sec = useAccountSecurity();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const nextRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);

  const submit = async () => {
    if (busyRef.current) return;
    setError(null);
    setSuccess(null);
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await apiFetch<ChangePasswordResponse>('/me/password', { method: 'POST', body: { currentPassword: current, newPassword: next, confirmPassword: confirm } });
      setSuccess(r.message);
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (e) {
      setError(authErrorMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (sec.isPending) return <Screen><SkeletonList rows={3} height={56} /></Screen>;
  if (sec.isError) return <Screen><ErrorState error={sec.error} onRetry={() => sec.refetch()} /></Screen>;
  if (!sec.data.canChangePassword) {
    return (
      <Screen>
        <AppText variant="body" color="textMuted" testID="no-password">
          This account signs in with Google or Mobile OTP and has no password to change.
        </AppText>
      </Screen>
    );
  }

  return (
    <Screen>
      <AppText variant="body" color="textMuted">
        Enter your current password and choose a new one.
      </AppText>
      <PasswordField label="Current password" value={current} onChangeText={setCurrent} autoComplete="current-password" textContentType="password" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => nextRef.current?.focus()} testID="current-password-input" />
      <PasswordField ref={nextRef} label="New password" value={next} onChangeText={setNext} autoComplete="new-password" textContentType="newPassword" placeholder="At least 8 characters" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => confirmRef.current?.focus()} testID="new-password-input" />
      <PasswordField ref={confirmRef} label="Confirm new password" value={confirm} onChangeText={setConfirm} autoComplete="new-password" textContentType="newPassword" returnKeyType="done" onSubmitEditing={submit} testID="confirm-password-input" />
      {error ? (
        <AppText variant="footnote" color="danger" accessibilityRole="alert" testID="change-password-error">
          {error}
        </AppText>
      ) : null}
      {success ? (
        <AppText variant="footnote" color="success" accessibilityRole="alert" testID="change-password-success">
          {success}
        </AppText>
      ) : null}
      <Button label="Change password" size="lg" fullWidth loading={busy} onPress={submit} testID="change-password-submit" />
    </Screen>
  );
}
