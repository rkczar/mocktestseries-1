import type { AuthResponse, OtpPurpose, OtpSendResponse } from '@mts/api-contracts';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, View, type TextInputInstance } from 'react-native';

import { AppText, Button, Icon, Screen, TextField, errorMessage } from '@/components/ui';
import { useAuth } from '@/features/auth/auth-context';
import { googleAvailable, googleIdToken } from '@/features/auth/google';
import { isFullName, normalizeIndianMobile } from '@/features/auth/otp';
import { useConfig } from '@/features/data/hooks';
import { ApiRequestError, apiFetch } from '@/lib/api';
import { deviceInfo } from '@/lib/device';
import { useTheme } from '@/theme';

export default function Login() {
  const t = useTheme();
  const { signIn } = useAuth();
  const config = useConfig();
  // verify.tsx sends a student with no account here as mode=register with the number filled in.
  const params = useLocalSearchParams<{ mode?: string; mobile?: string }>();
  const [mode, setMode] = useState<OtpPurpose>(params.mode === 'register' ? 'register' : 'login');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState(params.mobile?.replace(/^\+91/, '') ?? '');
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const mobileInput = useRef<TextInputInstance>(null);
  const [googleBusy, setGoogleBusy] = useState(false);

  const signUpOpen = config.data?.features.otpSignUp ?? true;
  const otpLoginOpen = config.data?.features.otpLogin ?? true;
  // Phone sign-in off but sign-up open: the OTP block shows Create account only (QA20-F1).
  const register = signUpOpen && (mode === 'register' || !otpLoginOpen);
  const otpEnabled = register || otpLoginOpen;
  const canSwitch = signUpOpen && otpLoginOpen;
  const showGoogle = googleAvailable(config.data);

  const switchMode = () => {
    setMode(register ? 'login' : 'register');
    setError(null);
    setNameError(null);
  };

  const sendOtp = async () => {
    if (register && !isFullName(name)) return setNameError('Enter your full name (2–80 characters).');
    setNameError(null);
    const m = normalizeIndianMobile(mobile);
    if (!m) return setError('Enter a valid 10-digit Indian mobile number.');
    setError(null);
    setSending(true);
    const purpose: OtpPurpose = register ? 'register' : 'login';
    const fullName = register ? name.trim().replace(/\s+/g, ' ') : undefined;
    try {
      const r = await apiFetch<OtpSendResponse>('/auth/otp/send', { method: 'POST', body: { mobile: m, device: deviceInfo(), purpose, name: fullName }, auth: false });
      router.push({ pathname: '/verify', params: { mobile: m, purpose, name: fullName ?? '', signUp: signUpOpen ? '1' : '0', resendAfter: String(r.resendAfterSeconds), channel: r.channel } });
    } catch (e) {
      // The server's name rule is stricter than isFullName (letters, hidden characters): show it under the name field.
      if (register && e instanceof ApiRequestError && e.code === 'VALIDATION' && /full name/i.test(e.message)) setNameError(e.message);
      else setError(errorMessage(e));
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
            {register ? 'Create your account' : 'Welcome, Doctor'}
          </AppText>
          <AppText variant="subhead" color="textMuted">
            {register ? 'Start your RUHS MO and UPSC CMS preparation.' : 'Sign in to continue your RUHS MO and UPSC CMS preparation.'}
          </AppText>
        </View>

        {otpEnabled && (
          <View style={{ gap: t.spacing.md, marginTop: t.spacing.lg }}>
            {register && (
              <TextField
                label="Full name"
                value={name}
                onChangeText={(v) => {
                  setName(v);
                  if (nameError) setNameError(null);
                }}
                autoComplete="name"
                textContentType="name"
                autoCapitalize="words"
                maxLength={80}
                placeholder="Your full name"
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => mobileInput.current?.focus()}
                error={nameError}
                testID="name-input"
              />
            )}
            <TextField
              ref={mobileInput}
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
            {canSwitch && (
              <Button
                label={register ? 'Already have an account? Sign in' : 'New here? Create an account'}
                variant="ghost"
                onPress={switchMode}
                style={{ borderWidth: 0 }}
                testID="switch-mode"
              />
            )}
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
