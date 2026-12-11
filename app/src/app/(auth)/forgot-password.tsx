import type { PasswordResetCompleteResponse, PasswordResetSendResponse, PasswordResetVerifyResponse } from '@mts/api-contracts';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, View, type TextInputInstance } from 'react-native';

import { AppText, Button, Screen, TextField } from '@/components/ui';
import { MIN_PASSWORD, authErrorMessage } from '@/features/auth/auth-errors';
import { isValidOtp } from '@/features/auth/otp';
import { OtpBoxes } from '@/features/auth/otp-boxes';
import { PasswordField } from '@/features/auth/password-field';
import { WHATSAPP_LABEL, useWhatsAppOtp } from '@/features/auth/whatsapp';
import { ApiRequestError, apiFetch } from '@/lib/api';
import { useTheme } from '@/theme';

type Step = 'identifier' | 'code' | 'password';
const post = <T,>(path: string, body: object) => apiFetch<T>(path, { method: 'POST', body, auth: false });

export default function ForgotPassword() {
  const t = useTheme();
  const [step, setStep] = useState<Step>('identifier');
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [token, setToken] = useState('');
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [info, setInfo] = useState<string | null>(null);
  const whatsapp = useWhatsAppOtp();
  const busyRef = useRef(false);
  const confirmInput = useRef<TextInputInstance>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const run = async (fn: () => Promise<void>) => {
    if (busyRef.current) return; // keyboard submit bypasses the disabled button
    setError(null);
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === 'OTP_EXPIRED') setWait(0);
      setError(authErrorMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const send = (channel?: 'SMS' | 'WHATSAPP') => {
    if (!identifier.trim()) return setError('Enter your User ID, email or mobile.');
    return run(async () => {
      const r = await post<PasswordResetSendResponse>('/auth/password-reset/send', { identifier: identifier.trim(), ...(channel ? { channel } : {}) });
      setWait(r.resendAfterSeconds);
      setCode('');
      setStep('code');
      // Website requestPasswordResetWhatsAppAction wording (same answer whether or not an account matched).
      setInfo(channel === 'WHATSAPP' ? 'If this account exists, the code was sent on WhatsApp to its registered mobile.' : null);
    });
  };

  const verify = (value = code) => {
    if (!isValidOtp(value)) return setError('Enter the 6-digit code.');
    return run(async () => {
      try {
        const r = await post<PasswordResetVerifyResponse>('/auth/password-reset/verify', { identifier: identifier.trim(), code: value });
        setToken(r.resetToken);
        setStep('password');
      } catch (e) {
        setCode('');
        throw e;
      }
    });
  };

  const complete = () => {
    if (pw.length < MIN_PASSWORD) return setError(`Password must be at least ${MIN_PASSWORD} characters.`);
    if (pw !== confirm) return setError('Passwords do not match.');
    return run(async () => {
      try {
        await post<PasswordResetCompleteResponse>('/auth/password-reset/complete', { resetToken: token, newPassword: pw, confirmPassword: confirm });
      } catch (e) {
        // Reset token is single use and lasts 10 minutes: start over from the code step.
        if (e instanceof ApiRequestError && ['OTP_EXPIRED', 'OTP_INVALID', 'UNAUTHENTICATED', 'TOKEN_EXPIRED', 'NOT_FOUND'].includes(e.code)) {
          setToken('');
          setPw('');
          setConfirm('');
          setCode('');
          setWait(0);
          setStep('code');
          throw new ApiRequestError(e.status, 'VALIDATION', 'Your reset session expired. Request a new code to continue.', false);
        }
        throw e;
      }
      router.replace({ pathname: '/login', params: { notice: "Password changed. You've been signed out everywhere." } });
    });
  };

  const err = error ? (
    <AppText variant="footnote" color="danger" accessibilityRole="alert" testID="reset-error">
      {error}
    </AppText>
  ) : null;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'bottom']}>
        <Button label={step === 'code' ? 'Change account' : 'Back'} icon="chevron-back" variant="ghost" onPress={() => (step === 'code' ? (setStep('identifier'), setError(null)) : router.back())} style={{ alignSelf: 'flex-start', borderWidth: 0, paddingHorizontal: 0 }} />
        <AppText variant="title1" accessibilityRole="header">
          {step === 'password' ? 'Set a new password' : 'Reset your password'}
        </AppText>

        {step === 'identifier' && (
          <View style={{ gap: t.spacing.md }}>
            <AppText variant="body" color="textMuted">
              Enter your User ID, email or mobile. We will send a code to your registered mobile.
            </AppText>
            <TextField label="User ID, email or mobile" value={identifier} onChangeText={(v) => { setIdentifier(v); setError(null); }} autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" returnKeyType="send" onSubmitEditing={() => send()} testID="identifier-input" />
            {err}
            <Button label="Send code" size="lg" fullWidth loading={busy} onPress={() => send()} testID="reset-send" />
          </View>
        )}

        {step === 'code' && (
          <View style={{ gap: t.spacing.md }}>
            <AppText variant="body" color="textMuted">
              If an account matches, we sent a 6-digit code to its registered mobile.
            </AppText>
            <OtpBoxes
              value={code}
              error={!!error}
              onChange={(d) => {
                setCode(d);
                setError(null);
                if (d.length === 6) void verify(d);
              }}
            />
            {info && !error ? (
              <AppText variant="footnote" color="success" accessibilityRole="alert" testID="whatsapp-sent">
                {info}
              </AppText>
            ) : null}
            {err}
            <Button label="Verify code" size="lg" fullWidth loading={busy} onPress={() => verify()} testID="reset-verify" />
            {wait > 0 ? (
              <AppText variant="subhead" color="textMuted" align="center" accessibilityLiveRegion="polite">
                Resend in {Math.floor(wait / 60)}:{String(wait % 60).padStart(2, '0')}
              </AppText>
            ) : (
              <View style={{ gap: t.spacing.xs }}>
                <Button label="Resend by SMS" variant="ghost" onPress={() => send('SMS')} testID="resend-sms" />
                {whatsapp && <Button label={WHATSAPP_LABEL} variant="ghost" onPress={() => send('WHATSAPP')} testID="resend-whatsapp" />}
              </View>
            )}
          </View>
        )}

        {step === 'password' && (
          <View style={{ gap: t.spacing.md }}>
            <PasswordField label="New password" value={pw} onChangeText={(v) => { setPw(v); setError(null); }} autoComplete="new-password" textContentType="newPassword" placeholder="At least 8 characters" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => confirmInput.current?.focus()} testID="new-password-input" />
            <PasswordField ref={confirmInput} label="Confirm new password" value={confirm} onChangeText={(v) => { setConfirm(v); setError(null); }} autoComplete="new-password" textContentType="newPassword" returnKeyType="done" onSubmitEditing={complete} testID="confirm-password-input" />
            {err}
            <Button label="Change password" size="lg" fullWidth loading={busy} onPress={complete} testID="reset-complete" />
          </View>
        )}
      </Screen>
    </KeyboardAvoidingView>
  );
}
