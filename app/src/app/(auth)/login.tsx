import type { AuthResponse, OtpPurpose, OtpSendResponse } from '@mts/api-contracts';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, View, type TextInputInstance } from 'react-native';

import { AppText, Button, Icon, Screen, Segmented, TextField, errorMessage } from '@/components/ui';
import { authErrorMessage } from '@/features/auth/auth-errors';
import { PasswordField } from '@/features/auth/password-field';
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
  const params = useLocalSearchParams<{ mode?: string; mobile?: string; notice?: string }>();
  const [mode, setMode] = useState<OtpPurpose>(params.mode === 'register' ? 'register' : 'login');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState(params.mobile?.replace(/^\+91/, '') ?? '');
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const mobileInput = useRef<TextInputInstance>(null);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [method, setMethod] = useState<'otp' | 'password'>('otp');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [notice, setNotice] = useState(params.notice);
  const [pwBusy, setPwBusy] = useState(false);
  const pwBusyRef = useRef(false); // keyboard submit bypasses the disabled button
  const passwordInput = useRef<TextInputInstance>(null);

  const signUpOpen = config.data?.features.otpSignUp ?? true;
  const otpLoginOpen = config.data?.features.otpLogin ?? true;
  // Phone sign-in off but sign-up open: the OTP block shows Create account only (QA20-F1).
  const passwordOn = config.data?.features.passwordLogin === true;
  const register = signUpOpen && !passwordOn && (mode === 'register' || !otpLoginOpen);
  const otpEnabled = register || otpLoginOpen;
  const usePassword = passwordOn && !register && (method === 'password' || !otpLoginOpen);
  const showOtp = otpEnabled && !usePassword;
  const canSwitch = signUpOpen && otpLoginOpen;
  const showGoogle = googleAvailable(config.data);

  const switchMode = () => {
    setMode(register ? 'login' : 'register');
    setError(null);
    setNameError(null);
  };

  const passwordSignIn = async () => {
    if (pwBusyRef.current) return;
    if (!identifier.trim() || !password) return setPwError('Enter your User ID, email or mobile, and your password.');
    setPwError(null);
    pwBusyRef.current = true;
    setPwBusy(true);
    try {
      const r = await apiFetch<AuthResponse>('/auth/password', { method: 'POST', body: { identifier: identifier.trim(), password, device: deviceInfo() }, auth: false });
      await signIn(r);
    } catch (e) {
      setPwError(authErrorMessage(e));
    } finally {
      pwBusyRef.current = false;
      setPwBusy(false);
    }
  };

  // With password accounts on, Create account is the one-form screen; otherwise the old OTP-only toggle.
  const createAccount = () => (passwordOn ? router.push('/register') : switchMode());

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
      router.push({ pathname: '/verify', params: { mobile: m, purpose, name: fullName ?? '', signUp: signUpOpen ? '1' : '0', ...(passwordOn ? { pw: '1' } : {}), resendAfter: String(r.resendAfterSeconds), channel: r.channel } });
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

        {notice ? (
          <AppText variant="subhead" color="primary" accessibilityRole="alert" testID="login-notice" style={{ marginTop: t.spacing.md }}>
            {notice}
          </AppText>
        ) : null}

        {passwordOn && otpLoginOpen && !register && (
          <View style={{ marginTop: t.spacing.lg }}>
            <Segmented value={method} onChange={(m) => { setMethod(m); setError(null); setPwError(null); }} options={[{ value: 'otp', label: 'Mobile OTP' }, { value: 'password', label: 'Password' }]} />
          </View>
        )}

        {usePassword && (
          <View style={{ gap: t.spacing.sm, marginTop: t.spacing.lg }}>
            <TextField
              label="User ID, email or mobile"
              value={identifier}
              onChangeText={(v) => { setNotice(undefined); setIdentifier(v); if (pwError) setPwError(null); }}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              textContentType="username"
              placeholder="MTS-000123, email or mobile"
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => passwordInput.current?.focus()}
              testID="identifier-input"
            />
            <PasswordField
              ref={passwordInput}
              label="Password"
              value={password}
              onChangeText={(v) => { setPassword(v); if (pwError) setPwError(null); }}
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={passwordSignIn}
              error={pwError}
              testID="password-input"
            />
            <Button label="Sign in" size="lg" fullWidth loading={pwBusy} onPress={passwordSignIn} testID="password-signin" />
            <Button label="Forgot password?" variant="ghost" onPress={() => router.push('/forgot-password')} style={{ borderWidth: 0 }} testID="forgot-link" />
            {signUpOpen && <Button label="New here? Create account" variant="ghost" onPress={createAccount} style={{ borderWidth: 0 }} testID="create-account-link" />}
          </View>
        )}

        {showOtp && (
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
                onPress={register ? switchMode : createAccount}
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
        {!otpEnabled && !usePassword && error ? (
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
