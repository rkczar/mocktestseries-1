import type { MeResponse, OtpSendResponse } from '@mts/api-contracts';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, ErrorState, Screen, SkeletonList, TextField } from '@/components/ui';
import { RecoveryPanel } from '@/features/account/recovery-panel';
import { useRecovery } from '@/features/account/hooks';
import { authErrorMessage } from '@/features/auth/auth-errors';
import { useAuth } from '@/features/auth/auth-context';
import { isValidOtp, maskMobile, normalizeIndianMobile } from '@/features/auth/otp';
import { OtpBoxes } from '@/features/auth/otp-boxes';
import { WHATSAPP_LABEL, WHATSAPP_SENT, useWhatsAppOtp } from '@/features/auth/whatsapp';
import { ApiRequestError, apiFetch } from '@/lib/api';
import { useTheme } from '@/theme';

/**
 * Website /student/verify-mobile: one-time mobile verification, with the
 * duplicate-number recovery panel when the proven number belongs to another
 * account (lib/mobile-verification.ts + lib/account-recovery.ts on the server).
 */
export default function VerifyMobile() {
  const t = useTheme();
  const qc = useQueryClient();
  const { student, setStudent } = useAuth();
  const recovery = useRecovery();
  const whatsapp = useWhatsAppOtp();
  const [recoveryChoice, setShowRecovery] = useState<boolean | null>(null);
  const [mobile, setMobile] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // Like the website page: an existing request (open, or recently reviewed) opens the panel first.
  // Decided once when the data first arrives (adjust-state-during-render), so the panel stays open after a cancel.
  if (recoveryChoice === null && recovery.data) setShowRecovery(!!recovery.data.recovery);
  const showRecovery = recoveryChoice ?? false;

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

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

  const send = (via: 'SMS' | 'WHATSAPP' = 'SMS') => {
    const m = sentTo ?? normalizeIndianMobile(mobile);
    if (!m) return setError('Enter a valid 10-digit Indian mobile number.');
    return run(async () => {
      setInfo(null);
      const r = await apiFetch<OtpSendResponse>(via === 'WHATSAPP' ? '/me/mobile/otp/whatsapp' : '/me/mobile/otp/send', { method: 'POST', body: { mobile: m } });
      setSentTo(m);
      setCode('');
      setWait(r.resendAfterSeconds);
      if (r.channel === 'WHATSAPP') setInfo(WHATSAPP_SENT);
    });
  };

  const verify = (value = code) => {
    if (!sentTo || !isValidOtp(value)) return setError('Enter the 6-digit verification code.');
    return run(async () => {
      try {
        const r = await apiFetch<MeResponse>('/me/mobile/otp/verify', { method: 'POST', body: { mobile: sentTo, code: value } });
        setStudent(r.student);
        router.back();
      } catch (e) {
        setCode('');
        // A proven number held by another account: the server recorded a recovery request.
        if (e instanceof ApiRequestError && e.code === 'VALIDATION') {
          const fresh = await recovery.refetch();
          if (fresh.data?.recovery && fresh.data.recovery.mobile === `+91${sentTo}`) {
            setShowRecovery(true);
            return;
          }
        }
        throw e;
      }
    });
  };

  const changeNumber = () => {
    setShowRecovery(false);
    setSentTo(null);
    setCode('');
    setError(null);
    setInfo(null);
    void qc.invalidateQueries({ queryKey: ['recovery'] });
  };

  if (student?.mobileVerified) {
    return (
      <Screen>
        <AppText variant="headline" color="success" testID="mobile-verified">
          Mobile number verified successfully.
        </AppText>
      </Screen>
    );
  }
  if (recovery.isPending) return <Screen><SkeletonList rows={2} height={56} /></Screen>;
  if (recovery.isError) return <Screen><ErrorState error={recovery.error} onRetry={() => recovery.refetch()} /></Screen>;
  if (showRecovery) return <Screen><RecoveryPanel view={recovery.data.recovery} onUseDifferentNumber={changeNumber} /></Screen>;

  const err = error ? (
    <AppText variant="footnote" color="danger" accessibilityRole="alert" testID="verify-mobile-error">
      {error}
    </AppText>
  ) : null;

  return (
    <Screen>
      <AppText variant="body" color="textMuted">
        To keep MockTestSeries secure and protect student accounts, please verify your mobile number. This is required only once.
      </AppText>
      {!sentTo ? (
        <>
          <TextField label="Mobile number" prefix="+91" value={mobile} onChangeText={(v) => { setMobile(v); setError(null); }} keyboardType="phone-pad" textContentType="telephoneNumber" autoComplete="tel" maxLength={16} placeholder="98765 43210" returnKeyType="send" onSubmitEditing={() => send()} testID="verify-mobile-input" />
          {err}
          <Button label="Send verification OTP" size="lg" fullWidth loading={busy} onPress={() => send()} testID="verify-mobile-send" />
        </>
      ) : (
        <>
          <AppText variant="body">Enter the 6-digit code sent to {maskMobile(sentTo)}.</AppText>
          <OtpBoxes value={code} error={!!error} onChange={(d) => { setCode(d); setError(null); if (d.length === 6) void verify(d); }} />
          {info && !error ? (
            <AppText variant="footnote" color="success" accessibilityRole="alert" testID="whatsapp-sent">
              {info}
            </AppText>
          ) : null}
          {err}
          <Button label="Verify mobile number" size="lg" fullWidth loading={busy} onPress={() => verify()} testID="verify-mobile-confirm" />
          <View style={{ alignItems: 'center', gap: t.spacing.xs }}>
            {wait > 0 ? (
              <AppText variant="subhead" color="textMuted" accessibilityLiveRegion="polite">
                Resend in {Math.floor(wait / 60)}:{String(wait % 60).padStart(2, '0')}
              </AppText>
            ) : (
              <>
                <Button label="Resend code" variant="ghost" onPress={() => send()} style={{ borderWidth: 0 }} testID="resend-sms" />
                {whatsapp && <Button label={WHATSAPP_LABEL} variant="ghost" onPress={() => send('WHATSAPP')} style={{ borderWidth: 0 }} testID="resend-whatsapp" />}
              </>
            )}
            <Button label="Change number" variant="ghost" onPress={changeNumber} style={{ borderWidth: 0 }} testID="change-number" />
          </View>
        </>
      )}
    </Screen>
  );
}
