import type { EmailVerifyConfirmResponse, EmailVerifySendResponse } from '@mts/api-contracts';
import { useRef, useState } from 'react';

import { AppText, Button, Screen } from '@/components/ui';
import { authErrorMessage } from '@/features/auth/auth-errors';
import { useAuth } from '@/features/auth/auth-context';
import { isValidOtp } from '@/features/auth/otp';
import { OtpBoxes } from '@/features/auth/otp-boxes';
import { apiFetch } from '@/lib/api';

/** Website profile "Verify your email" card (lib/email-otp.ts): the code goes to the email already on the account. */
export default function VerifyEmail() {
  const { student, setStudent } = useAuth();
  const [sent, setSent] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState(!!student?.emailVerified);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const run = async (fn: () => Promise<void>) => {
    if (busyRef.current) return;
    setError(null);
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(authErrorMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const send = () =>
    run(async () => {
      const r = await apiFetch<EmailVerifySendResponse>('/me/email/verify/send', { method: 'POST' });
      setCode('');
      setSent(r.maskedEmail ?? 'your email');
    });

  const confirm = (value = code) => {
    if (!isValidOtp(value)) return setError('Enter the 6-digit code from the email.');
    return run(async () => {
      try {
        const r = await apiFetch<EmailVerifyConfirmResponse>('/me/email/verify/confirm', { method: 'POST', body: { code: value } });
        setStudent(r.student);
        setVerified(true);
      } catch (e) {
        setCode('');
        throw e;
      }
    });
  };

  if (verified) {
    return (
      <Screen>
        <AppText variant="headline" color="success" accessibilityRole="alert" testID="email-verified">
          Email verified successfully.
        </AppText>
      </Screen>
    );
  }

  return (
    <Screen>
      <AppText variant="body" color="textMuted">
        Confirm that {student?.email ?? 'your email'} is yours. It helps us recover your account if you ever lose access to your phone.
      </AppText>
      {sent ? (
        <>
          <AppText variant="footnote" color="textMuted" testID="email-sent">
            We sent a 6-digit code to {sent}. It expires in 5 minutes.
          </AppText>
          <OtpBoxes value={code} error={!!error} onChange={(d) => { setCode(d); setError(null); if (d.length === 6) void confirm(d); }} />
        </>
      ) : null}
      {error ? (
        <AppText variant="footnote" color="danger" accessibilityRole="alert" testID="email-error">
          {error}
        </AppText>
      ) : null}
      {sent ? (
        <>
          <Button label="Verify email" size="lg" fullWidth loading={busy} onPress={() => confirm()} testID="email-confirm" />
          <Button label="Send a new code" variant="ghost" onPress={send} style={{ borderWidth: 0 }} testID="email-resend" />
        </>
      ) : (
        <Button label="Send code to my email" size="lg" fullWidth loading={busy} onPress={send} testID="email-send" />
      )}
    </Screen>
  );
}
