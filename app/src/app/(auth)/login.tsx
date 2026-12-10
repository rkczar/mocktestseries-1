import type { AuthResponse, OtpSendResponse } from '@mts/api-contracts';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';

import { AppText, Button, Icon, Screen, TextField, errorMessage } from '@/components/ui';
import { useAuth } from '@/features/auth/auth-context';
import { googleAvailable, googleIdToken } from '@/features/auth/google';
import { normalizeIndianMobile } from '@/features/auth/otp';
import { useConfig } from '@/features/data/hooks';
import { apiFetch } from '@/lib/api';
import { deviceInfo } from '@/lib/device';
import { useTheme } from '@/theme';

export default function Login() {
  const t = useTheme();
  const { signIn } = useAuth();
  const config = useConfig();
  const [mobile, setMobile] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const otpEnabled = config.data?.features.otpLogin ?? true;
  const showGoogle = googleAvailable(config.data);

  const sendOtp = async () => {
    const m = normalizeIndianMobile(mobile);
    if (!m) return setError('Enter a valid 10-digit Indian mobile number.');
    setError(null);
    setSending(true);
    try {
      const r = await apiFetch<OtpSendResponse>('/auth/otp/send', { method: 'POST', body: { mobile: m, device: deviceInfo() }, auth: false });
      router.push({ pathname: '/verify', params: { mobile: m, resendAfter: String(r.resendAfterSeconds), channel: r.channel } });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const google = async () => {
    if (!config.data) return;
    setError(null);
    setGoogleBusy(true);
    try {
      const idToken = await googleIdToken(config.data);
      if (!idToken) return;
      const r = await apiFetch<AuthResponse>('/auth/google', { method: 'POST', body: { idToken, device: deviceInfo() }, auth: false });
      await signIn(r);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'bottom']}>
        <View style={{ gap: t.spacing.md, marginTop: t.spacing.xxl }}>
          <View style={{ width: 56, height: 56, borderRadius: t.radius.lg, backgroundColor: t.colors.primary, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="medical" size={30} color="onPrimary" />
          </View>
          <AppText variant="title1" accessibilityRole="header">
            Welcome, Doctor
          </AppText>
          <AppText variant="subhead" color="textMuted">
            Sign in to continue your RUHS MO and UPSC CMS preparation.
          </AppText>
        </View>

        {otpEnabled && (
          <View style={{ gap: t.spacing.md, marginTop: t.spacing.lg }}>
            <TextField
              label="Mobile number"
              prefix="+91"
              value={mobile}
              onChangeText={(v) => {
                setMobile(v);
                if (error) setError(null);
              }}
              keyboardType="phone-pad"
              textContentType="telephoneNumber"
              autoComplete="tel"
              maxLength={16}
              placeholder="98765 43210"
              returnKeyType="send"
              onSubmitEditing={sendOtp}
              error={error}
              testID="mobile-input"
            />
            <Button label="Send OTP" size="lg" fullWidth loading={sending} onPress={sendOtp} testID="send-otp" />
          </View>
        )}

        {showGoogle && (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
              <View style={{ flex: 1, height: 1, backgroundColor: t.colors.border }} />
              <AppText variant="footnote" color="textMuted">
                or
              </AppText>
              <View style={{ flex: 1, height: 1, backgroundColor: t.colors.border }} />
            </View>
            <Button label="Continue with Google" icon="logo-google" variant="ghost" size="lg" fullWidth loading={googleBusy} onPress={google} />
          </>
        )}
        {!otpEnabled && error ? (
          <AppText variant="footnote" color="danger" accessibilityRole="alert">
            {error}
          </AppText>
        ) : null}

        <AppText variant="footnote" color="textMuted" align="center" style={{ marginTop: t.spacing.lg }}>
          By continuing you agree to our{' '}
          <AppText variant="footnote" color="primary" weight="600" accessibilityRole="link" onPress={() => void WebBrowser.openBrowserAsync(config.data?.termsUrl ?? 'https://mocktestseries.in/terms')}>
            Terms
          </AppText>{' '}
          and{' '}
          <AppText variant="footnote" color="primary" weight="600" accessibilityRole="link" onPress={() => void WebBrowser.openBrowserAsync(config.data?.privacyUrl ?? 'https://mocktestseries.in/privacy')}>
            Privacy Policy
          </AppText>
          .
        </AppText>
      </Screen>
    </KeyboardAvoidingView>
  );
}
