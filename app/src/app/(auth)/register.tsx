import type { AuthResponse, OtpSendResponse } from '@mts/api-contracts';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, View, type TextInputInstance } from 'react-native';

import { AppText, Button, Icon, Screen, TextField } from '@/components/ui';
import { MIN_PASSWORD, authErrorMessage, isValidEmail } from '@/features/auth/auth-errors';
import { useAuth } from '@/features/auth/auth-context';
import { isFullName, isValidOtp, maskMobile, normalizeIndianMobile } from '@/features/auth/otp';
import { OtpBoxes } from '@/features/auth/otp-boxes';
import { PasswordField } from '@/features/auth/password-field';
import { WHATSAPP_LABEL, WHATSAPP_SENT, useWhatsAppOtp } from '@/features/auth/whatsapp';
import { useConfig } from '@/features/data/hooks';
import { ApiRequestError, apiFetch } from '@/lib/api';
import { deviceInfo } from '@/lib/device';
import { useTheme } from '@/theme';

type Step = 'form' | 'otp' | 'done';
type Errors = Partial<Record<'name' | 'mobile' | 'email' | 'password' | 'confirm' | 'terms', string>>;

export default function Register() {
  const t = useTheme();
  const { signIn } = useAuth();
  const config = useConfig();
  const params = useLocalSearchParams<{ mobile?: string }>();
  const busyRef = useRef(false);
  const [step, setStep] = useState<Step>('form');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState(params.mobile?.replace(/^\+91/, '') ?? '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [exists, setExists] = useState(false);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(30);
  const [done, setDone] = useState<AuthResponse | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const whatsapp = useWhatsAppOtp();
  const mobileRef = useRef<TextInputInstance>(null);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);

  // Registration needs password accounts + sign-up open; a stale link or config sends the student back to login.
  const gated = config.data ? !(config.data.features.otpSignUp && config.data.features.passwordLogin === true) : false;
  useEffect(() => {
    if (gated) router.replace('/login');
  }, [gated]);

  // The account already exists once step is 'done': Android back must not skip the User ID screen.
  useEffect(() => {
    if (step !== 'done') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [step]);

  useEffect(() => {
    if (step !== 'otp' || wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait, step]);

  const cleanName = name.trim().replace(/\s+/g, ' ');
  const m = normalizeIndianMobile(mobile);

  const sendOtp = async () => {
    if (busyRef.current) return;
    const e: Errors = {};
    if (!isFullName(name)) e.name = 'Enter your full name (2–80 characters).';
    if (!m) e.mobile = 'Enter a valid 10-digit Indian mobile number.';
    if (!isValidEmail(email)) e.email = 'Enter a valid email address.';
    if (password.length < MIN_PASSWORD) e.password = `Password must be at least ${MIN_PASSWORD} characters.`;
    if (confirm !== password) e.confirm = 'Passwords do not match.';
    if (!terms) e.terms = 'Please accept the Terms and Privacy Policy to continue.';
    setErrors(e);
    setFormError(null);
    setExists(false);
    if (Object.keys(e).length || !m) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await apiFetch<OtpSendResponse>('/auth/otp/send', { method: 'POST', body: { mobile: m, device: deviceInfo(), purpose: 'register', name: cleanName }, auth: false });
      setWait(r.resendAfterSeconds);
      setCode('');
      setStep('otp');
    } catch (err) {
      handle(err);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // Website sendRegisterOtpWhatsAppAction: re-delivers the pending code on WhatsApp.
  const sendWhatsApp = async () => {
    if (busyRef.current || !m) return;
    setFormError(null);
    setInfo(null);
    busyRef.current = true;
    try {
      const r = await apiFetch<OtpSendResponse>('/auth/otp/whatsapp', { method: 'POST', body: { mobile: m, device: deviceInfo(), purpose: 'register', name: cleanName }, auth: false });
      setWait(r.resendAfterSeconds);
      setInfo(WHATSAPP_SENT);
    } catch (err) {
      handle(err);
    } finally {
      busyRef.current = false;
    }
  };

  const handle = (err: unknown) => {
    if (err instanceof ApiRequestError && err.code === 'ACCOUNT_EXISTS') {
      setExists(true);
      setStep('form');
    } else {
      if (err instanceof ApiRequestError && err.code === 'OTP_EXPIRED') setWait(0);
      setFormError(authErrorMessage(err));
    }
  };

  const submit = async (value = code) => {
    if (busyRef.current) return;
    if (!isValidOtp(value) || !m) return setFormError('Enter the 6-digit code.');
    setFormError(null);
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await apiFetch<AuthResponse>('/auth/register', { method: 'POST', body: { name: cleanName, mobile: m, code: value, email: email.trim(), password, confirmPassword: confirm, acceptTerms: true, device: deviceInfo() }, auth: false });
      setDone(r);
      setStep('done');
    } catch (err) {
      setCode('');
      handle(err);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const clear = (k: keyof Errors) => setErrors((p) => ({ ...p, [k]: undefined }));

  if (step === 'done' && done) {
    return (
      <Screen edges={['top', 'bottom']}>
        <View style={{ gap: t.spacing.md, marginTop: t.spacing.xxl }}>
          <View style={{ width: 56, height: 56, borderRadius: t.radius.lg, backgroundColor: t.colors.primary, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="medical" size={30} color="onPrimary" />
          </View>
          <AppText variant="title1" accessibilityRole="header">
            Account created
          </AppText>
          <AppText variant="body" testID="user-id-message">
            Your User ID is {done.student.studentId}. You can log in with it, your email or your mobile.
          </AppText>
          <AppText variant="subhead" color="textMuted">
            Save it somewhere safe. This is shown only once.
          </AppText>
          <Button label="Continue" size="lg" fullWidth onPress={() => void signIn(done)} testID="register-continue" />
        </View>
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'bottom']} keyboardShouldPersistTaps="handled">
        <Button label={step === 'otp' ? 'Edit details' : 'Back to login'} icon="chevron-back" variant="ghost" onPress={() => (step === 'otp' ? (setCode(''), setFormError(null), setStep('form')) : router.back())} style={{ alignSelf: 'flex-start', borderWidth: 0, paddingHorizontal: 0 }} />
        <AppText variant="title1" accessibilityRole="header">
          {step === 'otp' ? 'Verify your mobile' : 'Create your account'}
        </AppText>

        {exists ? (
          <View style={{ gap: t.spacing.sm }} accessibilityRole="alert" testID="exists-box">
            <AppText variant="subhead" color="danger">
              An account with this email or mobile already exists.
            </AppText>
            <Button label="Log in" size="lg" fullWidth onPress={() => router.replace('/login')} testID="exists-login" />
            <Button label="Forgot password" variant="ghost" fullWidth onPress={() => router.replace('/forgot-password')} testID="exists-forgot" />
          </View>
        ) : null}

        {step === 'form' ? (
          <View style={{ gap: t.spacing.md }}>
            <TextField label="Full name" value={name} onChangeText={(v) => { setName(v); clear('name'); }} autoComplete="name" textContentType="name" autoCapitalize="words" maxLength={80} placeholder="Your full name" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => mobileRef.current?.focus()} error={errors.name} testID="name-input" />
            <TextField ref={mobileRef} label="Mobile number" prefix="+91" value={mobile} onChangeText={(v) => { setMobile(v); clear('mobile'); }} keyboardType="phone-pad" textContentType="telephoneNumber" autoComplete="tel" maxLength={16} placeholder="98765 43210" returnKeyType="next" onSubmitEditing={() => emailRef.current?.focus()} error={errors.mobile} testID="mobile-input" />
            <TextField ref={emailRef} label="Email" value={email} onChangeText={(v) => { setEmail(v); clear('email'); }} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="emailAddress" placeholder="you@example.com" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => passwordRef.current?.focus()} error={errors.email} testID="email-input" />
            <PasswordField ref={passwordRef} label="Password" value={password} onChangeText={(v) => { setPassword(v); clear('password'); }} autoComplete="new-password" textContentType="newPassword" placeholder="At least 8 characters" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => confirmRef.current?.focus()} error={errors.password} testID="password-input" />
            <PasswordField ref={confirmRef} label="Confirm password" value={confirm} onChangeText={(v) => { setConfirm(v); clear('confirm'); }} autoComplete="new-password" textContentType="newPassword" returnKeyType="done" onSubmitEditing={sendOtp} error={errors.confirm} testID="confirm-input" />
            <Pressable onPress={() => { setTerms((v) => !v); clear('terms'); }} accessibilityRole="checkbox" accessibilityState={{ checked: terms }} accessibilityLabel="I agree to the Terms and Privacy Policy" testID="terms-checkbox" style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, minHeight: 44 }}>
              <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: errors.terms ? t.colors.danger : t.colors.primary, backgroundColor: terms ? t.colors.primary : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                {terms ? <Icon name="checkmark" size={16} color="onPrimary" /> : null}
              </View>
              <AppText variant="subhead" style={{ flex: 1 }}>
                I agree to the Terms and Privacy Policy
              </AppText>
            </Pressable>
            <AppText variant="footnote" color="textMuted">
              Read the{' '}
              <AppText variant="footnote" color="primary" weight="600" accessibilityRole="link" onPress={() => void WebBrowser.openBrowserAsync(config.data?.termsUrl ?? 'https://mocktestseries.in/terms')}>
                Terms
              </AppText>{' '}
              and{' '}
              <AppText variant="footnote" color="primary" weight="600" accessibilityRole="link" onPress={() => void WebBrowser.openBrowserAsync(config.data?.privacyUrl ?? 'https://mocktestseries.in/privacy')}>
                Privacy Policy
              </AppText>
              .
            </AppText>
            {errors.terms ? (
              <AppText variant="footnote" color="danger" accessibilityRole="alert">
                {errors.terms}
              </AppText>
            ) : null}
            {formError ? (
              <AppText variant="footnote" color="danger" accessibilityRole="alert">
                {formError}
              </AppText>
            ) : null}
            <Button label="Send OTP" size="lg" fullWidth loading={busy} onPress={sendOtp} testID="send-otp" />
          </View>
        ) : (
          <View style={{ gap: t.spacing.md }}>
            <AppText variant="body" color="textMuted">
              Enter the 6-digit code sent to {m ? maskMobile(m) : ''}.
            </AppText>
            <OtpBoxes
              value={code}
              error={!!formError}
              onChange={(d) => {
                setCode(d);
                if (formError) setFormError(null);
                if (d.length === 6) void submit(d);
              }}
            />
            {info && !formError ? (
              <AppText variant="footnote" color="success" accessibilityRole="alert" align="center" testID="whatsapp-sent">
                {info}
              </AppText>
            ) : null}
            {formError ? (
              <AppText variant="footnote" color="danger" accessibilityRole="alert" align="center" testID="otp-error">
                {formError}
              </AppText>
            ) : null}
            <Button label="Verify and create account" size="lg" fullWidth loading={busy} onPress={() => submit()} testID="register-submit" />
            <View style={{ alignItems: 'center' }}>
              {wait > 0 ? (
                <AppText variant="subhead" color="textMuted" accessibilityLiveRegion="polite">
                  Resend in {Math.floor(wait / 60)}:{String(wait % 60).padStart(2, '0')}
                </AppText>
              ) : (
                <>
                  <Button label="Resend code" variant="ghost" onPress={() => { setInfo(null); void sendOtp(); }} style={{ borderWidth: 0 }} testID="resend" />
                  {whatsapp && <Button label={WHATSAPP_LABEL} variant="ghost" onPress={sendWhatsApp} style={{ borderWidth: 0 }} testID="resend-whatsapp" />}
                </>
              )}
            </View>
          </View>
        )}
      </Screen>
    </KeyboardAvoidingView>
  );
}
