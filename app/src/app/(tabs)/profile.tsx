import { router } from 'expo-router';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Alert, View } from 'react-native';

import { AppText, Badge, Button, Card, ListGroup, ListItem, Screen } from '@/components/ui';
import { useAccountSecurity } from '@/features/account/hooks';
import { useAuth } from '@/features/auth/auth-context';
import { useActiveExamId, useConfig, useEntitlements, useExams } from '@/features/data/hooks';
import { APP_VERSION } from '@/lib/env';
import { doctorName } from '@/lib/format';
import { themeLabels, useTheme, useThemePreference } from '@/theme';

export default function Profile() {
  const t = useTheme();
  const { student, signOut } = useAuth();
  const config = useConfig().data;
  const security = useAccountSecurity().data;
  const ent = useEntitlements().data;
  const { preference } = useThemePreference();
  const activeId = useActiveExamId();
  const activeExam = useExams().data?.exams.find((e) => e.id === activeId);
  const support = config?.supportEmail ?? null;
  const whatsapp = config?.supportWhatsapp ?? null;

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'You can sign back in any time with your mobile number or Google.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);

  return (
    <Screen edges={['top']}>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.lg }}>
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: t.colors.primary, alignItems: 'center', justifyContent: 'center' }}>
          <AppText variant="title2" color="onPrimary">
            {(student?.name || 'D').trim().charAt(0).toUpperCase()}
          </AppText>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: t.spacing.sm }}>
            <AppText variant="headline" numberOfLines={1} style={{ flexShrink: 1 }}>
              {doctorName(student?.name)}
            </AppText>
            {ent?.hasFullAccess && <Badge label="Premium" tone="premium" />}
          </View>
          <AppText variant="footnote" color="textMuted" numberOfLines={1}>
            {[student?.mobile, student?.email].filter(Boolean).join(' · ') || '—'}
          </AppText>
          {student?.studentId ? (
            <AppText variant="caption" color="textMuted" style={{ fontVariant: ['tabular-nums'] }}>
              Student ID {student.studentId}
            </AppText>
          ) : null}
        </View>
      </Card>

      {activeExam && (
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
          <View style={{ flex: 1, gap: 2 }} accessible accessibilityLabel={`Active exam, ${activeExam.name}`}>
            <AppText variant="footnote" color="textMuted">
              Active exam
            </AppText>
            <AppText variant="headline">{activeExam.name}</AppText>
          </View>
          <Button label="Change" variant="ghost" onPress={() => router.push('/exams')} accessibilityHint="Changes your active exam" style={{ borderWidth: 0 }} />
        </Card>
      )}

      <ListGroup title="Account">
        <ListItem icon="person-outline" title="Edit profile" onPress={() => router.push('/settings/account')} />
        <ListItem icon="phone-portrait-outline" title="Devices" subtitle="Manage signed-in devices" onPress={() => router.push('/settings/devices')} />
        <ListItem icon="diamond-outline" iconColor="premium" title="Premium" subtitle={ent?.hasFullAccess ? 'Active' : 'Free plan'} onPress={() => router.push('/premium')} />
        <ListItem icon="school-outline" title="Exams" onPress={() => router.push('/exams')} />
        <ListItem icon="receipt-outline" title="Payment history" onPress={() => router.push('/payments')} />
      </ListGroup>

      <ListGroup title="Security">
        <ListItem icon="key-outline" title="Change password" onPress={() => router.push('/settings/change-password')} />
        {student?.email && !student.emailVerified && security?.emailVerificationAvailable ? (
          <ListItem icon="mail-outline" title="Verify email" subtitle={student.email} onPress={() => router.push('/settings/verify-email')} />
        ) : null}
        {student && !student.mobileVerified ? (
          <ListItem icon="call-outline" title="Verify mobile number" subtitle="Required once to keep your account secure" onPress={() => router.push('/settings/verify-mobile')} />
        ) : null}
      </ListGroup>

      <ListGroup title="Preferences">
        <ListItem icon="notifications-outline" title="Notifications" onPress={() => router.push('/settings/notifications')} />
        <ListItem icon="color-palette-outline" title="Appearance" subtitle={themeLabels[preference]} onPress={() => router.push('/settings/appearance')} />
      </ListGroup>

      <ListGroup title="Support">
        {whatsapp && <ListItem icon="logo-whatsapp" title={whatsapp.label || 'Chat with us'} subtitle="WhatsApp support" onPress={() => void Linking.openURL(whatsapp.href)} />}
        {support && <ListItem icon="help-buoy-outline" title="Email support" subtitle={support} onPress={() => void Linking.openURL(`mailto:${support}?subject=${encodeURIComponent(`App support (v${APP_VERSION})`)}`)} />}
        {config?.telegramUrl && <ListItem icon="paper-plane-outline" title="Telegram channel" onPress={() => void Linking.openURL(config.telegramUrl!)} />}
      </ListGroup>

      <ListGroup title="Legal">
        {config && <ListItem icon="shield-outline" title="Privacy policy" onPress={() => WebBrowser.openBrowserAsync(config.privacyUrl)} />}
        {config && <ListItem icon="document-outline" title="Terms of service" onPress={() => WebBrowser.openBrowserAsync(config.termsUrl)} />}
        {config?.refundUrl && <ListItem icon="cash-outline" title="Refund policy" onPress={() => WebBrowser.openBrowserAsync(config.refundUrl!)} />}
      </ListGroup>

      <ListGroup>
        <ListItem icon="log-out-outline" title="Sign out" onPress={confirmSignOut} chevron={false} />
        <ListItem icon="trash-outline" title="Delete account" destructive onPress={() => router.push('/settings/delete-account')} />
      </ListGroup>

      <AppText variant="caption" color="textMuted" align="center">
        MockTestSeries v{APP_VERSION}
      </AppText>
    </Screen>
  );
}
