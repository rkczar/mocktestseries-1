import type { AuthResponse, OtpPurpose, OtpSendResponse } from '@mts/api-contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, TextInput, View, type TextInputInstance } from 'react-native';

import { AppText, Button, Screen, errorMessage } from '@/components/ui';
import { useAuth } from '@/features/auth/auth-context';
import { isValidOtp, maskMobile } from '@/features/auth/otp';
import { ApiRequestError, apiFetch } from '@/lib/api';
import { deviceInfo } from '@/lib/device';
import { useTheme } from '@/theme';

const LEN = 6;

export default function Verify() {
  const t = useTheme();
  const { signIn } = useAuth();
  const params = useLocalSearchParams<{ mobile: string; purpose?: string; name?: string; signUp?: string; resendAfter?: string; channel?: string }>();
  const mobile = params.mobile ?? '';
  const purpose: OtpPurpose = params.purpose === 'register' ? 'register' : 'login';
  const name = purpose === 'register' ? params.name : undefined;
  const [noAccount, setNoAccount] = useState(false);
  const signUpOpen = params.signUp !== '0'; // from Login's config (features.otpSignUp)
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(Number(params.resendAfter) || 30);
  const [channel, setChannel] = useState(params.channel === 'WHATSAPP' ? 'WhatsApp' : 'SMS');
  const input = useRef<TextInputInstance>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const verify = async (value = code) => {
    if (!isValidOtp(value)) return setError('Enter the 6-digit code.');
    setError(null);
    setBusy(true);
    try {
      const r = await apiFetch<AuthResponse>('/auth/otp/verify', { method: 'POST', body: { mobile, code: value, device: deviceInfo(), purpose, name }, auth: false });
      await signIn(r);
    } catch (e) {
      setNoAccount(e instanceof ApiRequestError && e.code === 'NOT_FOUND');
      setError(errorMessage(e));
      setCode('');
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setError(null);
    try {
      const r = await apiFetch<OtpSendResponse>('/auth/otp/send', { method: 'POST', body: { mobile, device: deviceInfo(), purpose, name }, auth: false });
      setWait(r.resendAfterSeconds);
      setChannel(r.channel === 'WHATSAPP' ? 'WhatsApp' : 'SMS');
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const onChange = (v: string) => {
    const digits = v.replace(/\D/g, '').slice(0, LEN);
    setCode(digits);
    if (error) setError(null);
    setNoAccount(false);
    if (digits.length === LEN && !busy) void verify(digits);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'bottom']}>
        <Button label="Change number" icon="chevron-back" variant="ghost" onPress={() => router.back()} style={{ alignSelf: 'flex-start', borderWidth: 0, paddingHorizontal: 0 }} />
        <AppText variant="title1" accessibilityRole="header">
          Enter verification code
        </AppText>
        <AppText variant="body" color="textMuted">
          We sent a 6-digit code by {channel} to {maskMobile(mobile)}.
        </AppText>

        <Pressable onPress={() => input.current?.focus()} accessibilityRole="none" accessibilityLabel={`Verification code, ${code.length} of 6 digits entered`}>
          <View style={{ flexDirection: 'row', gap: t.spacing.sm, justifyContent: 'center', marginVertical: t.spacing.lg }} importantForAccessibility="no-hide-descendants">
            {Array.from({ length: LEN }, (_, i) => {
              const active = i === code.length;
              return (
                <View
                  key={i}
                  style={{ flex: 1, maxWidth: 48, height: 48, borderRadius: t.radius.md, borderWidth: active ? 2 : 1, borderColor: error ? t.colors.danger : active ? t.colors.primary : t.colors.borderStrong, backgroundColor: t.colors.card, alignItems: 'center', justifyContent: 'center' }}>
                  <AppText variant="title2" style={{ fontVariant: ['tabular-nums'] }}>
                    {code[i] ?? ''}
                  </AppText>
                </View>
              );
            })}
          </View>
        </Pressable>
        {/* Real input sits on top of the boxes invisibly so autofill (SMS / one-time-code) works. */}
        <TextInput
          ref={input}
          testID="otp-input"
          value={code}
          onChangeText={onChange}
          autoFocus
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="sms-otp"
          maxLength={LEN}
          accessibilityLabel="Verification code"
          style={{ position: 'absolute', opacity: 0, height: 1, width: 1 }}
        />
        {error ? (
          <AppText variant="footnote" color="danger" accessibilityRole="alert" align="center" testID="otp-error">
            {error}
          </AppText>
        ) : null}
        {noAccount && signUpOpen ? (
          // shortcut: leaves the first Login under this one in the stack (P3 STITCH-BACKSTACK); fine until a fresh-params pop exists.
          <Button label="Create an account" size="lg" fullWidth onPress={() => router.replace({ pathname: '/login', params: { mode: 'register', mobile } })} testID="create-account" />
        ) : (
          <Button label="Verify" size="lg" fullWidth loading={busy} onPress={() => verify()} testID="verify-otp" />
        )}
        <View style={{ alignItems: 'center' }}>
          {wait > 0 ? (
            <AppText variant="subhead" color="textMuted" accessibilityLiveRegion="polite" style={{ fontVariant: ['tabular-nums'] }}>
              Resend in {Math.floor(wait / 60)}:{String(wait % 60).padStart(2, '0')}
            </AppText>
          ) : (
            <Button label="Resend code" variant="ghost" onPress={resend} style={{ borderWidth: 0 }} />
          )}
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}
