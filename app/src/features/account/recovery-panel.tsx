import type { RecoveryResponse, RecoveryView } from '@mts/api-contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, Card, TextField } from '@/components/ui';
import { authErrorMessage } from '@/features/auth/auth-errors';
import { isValidOtp } from '@/features/auth/otp';
import { OtpBoxes } from '@/features/auth/otp-boxes';
import { apiFetch } from '@/lib/api';
import { useTheme } from '@/theme';

import { formatMobile } from './hooks';

/**
 * Website verify-mobile RecoveryPanel: the number the student proved belongs to
 * another account. The request was recorded on the server; here the student can
 * add optional email proof + a note, submit it for Admin review, or cancel it.
 */
export function RecoveryPanel({ view: initial, onUseDifferentNumber }: { view: RecoveryView | null; onUseDifferentNumber: () => void }) {
  const t = useTheme();
  const qc = useQueryClient();
  const [view, setView] = useState(initial);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const step = async (path: string, body: object, after?: () => void) => {
    if (busyRef.current || !view) return;
    setError(null);
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await apiFetch<RecoveryResponse>(path, { method: 'POST', body: { requestId: view.id, ...body } });
      setView(r.recovery);
      setNotice(r.notice ?? null);
      qc.setQueryData(['recovery'], r);
      after?.();
    } catch (e) {
      setError(authErrorMessage(e));
      void qc.invalidateQueries({ queryKey: ['recovery'] });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const other = <Button label="Use a different number" variant="ghost" onPress={onUseDifferentNumber} testID="recovery-different" />;
  const err = error ? (
    <AppText variant="footnote" color="danger" accessibilityRole="alert" testID="recovery-error">
      {error}
    </AppText>
  ) : null;

  if (!view || view.status === 'CANCELLED') {
    return (
      <View style={{ gap: t.spacing.md }} testID="recovery-cancelled">
        <AppText variant="body" color="textMuted">Request cancelled. You can verify a different number instead.</AppText>
        {other}
      </View>
    );
  }
  const number = formatMobile(view.mobile);

  if (view.status === 'PENDING') {
    return (
      <View style={{ gap: t.spacing.md }} testID="recovery-pending">
        <AppText variant="body">
          <AppText variant="body" weight="600">Request under review. </AppText>
          Our team will check your request to move {number} to this account. Please sign in again later. You can also verify a different number now.
        </AppText>
        {err}
        {other}
        <Button label="Cancel request" variant="ghost" loading={busy} onPress={() => step('/me/recovery/cancel', {})} style={{ borderWidth: 0 }} testID="recovery-cancel" />
      </View>
    );
  }

  if (view.status === 'REJECTED' || view.status === 'APPROVED') {
    return (
      <View style={{ gap: t.spacing.md }} testID={`recovery-${view.status.toLowerCase()}`}>
        <AppText variant="body">
          {view.status === 'REJECTED'
            ? `Your request to move ${number} to this account was not approved. Please verify a different number, or contact support.`
            : `Your request to move ${number} to this account was approved.`}
        </AppText>
        {other}
      </View>
    );
  }

  return (
    <View style={{ gap: t.spacing.md }} testID="recovery-draft">
      <Card style={{ gap: t.spacing.xs, borderColor: t.colors.warning, borderWidth: 1 }}>
        <AppText variant="headline">This number is linked to another account</AppText>
        <AppText variant="subhead" color="textMuted">
          You proved that {number} is yours, but another MockTestSeries account already uses it. For your security we never move or merge accounts automatically. You can ask our team to move the number to this account. The other account keeps all its tests, scores and purchases.
        </AppText>
      </Card>
      {view.proofExpired ? (
        <AppText variant="footnote" color="danger" accessibilityRole="alert">
          Your number verification has expired. Please verify the number again, then submit.
        </AppText>
      ) : null}

      {view.holderEmailMasked && view.emailProofAvailable ? (
        view.holderEmailProved ? (
          <AppText variant="subhead" color="success" testID="recovery-email-proved">
            You confirmed the other account&apos;s email ({view.holderEmailMasked}).
          </AppText>
        ) : (
          <Card style={{ gap: t.spacing.sm }}>
            <AppText variant="subhead">
              <AppText variant="subhead" weight="600">Optional, speeds up review: </AppText>
              if the other account is also yours, confirm its email {view.holderEmailMasked}.
            </AppText>
            {codeSent ? (
              <>
                {notice ? <AppText variant="footnote" color="textMuted">{notice}</AppText> : null}
                <OtpBoxes value={code} onChange={setCode} error={!!error} />
                <Button label="Confirm email" loading={busy} onPress={() => (isValidOtp(code) ? step('/me/recovery/email-proof/confirm', { code }) : setError('Enter the 6-digit code from the email.'))} testID="recovery-email-confirm" />
              </>
            ) : (
              <Button label={`Send code to ${view.holderEmailMasked}`} variant="ghost" loading={busy} onPress={() => step('/me/recovery/email-proof/send', {}, () => setCodeSent(true))} testID="recovery-email-send" />
            )}
          </Card>
        )
      ) : null}

      <TextField label="Anything our team should know? (optional)" value={note} onChangeText={setNote} maxLength={500} multiline numberOfLines={3} placeholder="For example: the other account was created by me earlier with phone login." testID="recovery-note" />
      {err}
      <Button label="Submit request for review" size="lg" fullWidth loading={busy} onPress={() => step('/me/recovery/submit', { note })} testID="recovery-submit" />
      <Button label="Use a different number instead" variant="ghost" onPress={onUseDifferentNumber} testID="recovery-different" />
    </View>
  );
}
