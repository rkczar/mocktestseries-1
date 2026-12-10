import { router } from 'expo-router';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Alert, View } from 'react-native';

import { AppText, Badge, Button, Card, ListGroup, ListItem, Screen } from '@/components/ui';
import { useAuth } from '@/features/auth/auth-context';
import { useActiveExamId, useConfig, useEntitlements, useExams } from '@/features/data/hooks';
import { APP_VERSION } from '@/lib/env';
import { doctorName } from '@/lib/format';
import { themeLabels, useTheme, useThemePreference } from '@/theme';

export default function Profile() {
  const t = useTheme();
  const { student, signOut } = useAuth();
  const config = useConfig().data;
  const ent = useEntitlements().data;
  const { preference } = useThemePreference();
  const activeId = useActiveExamId();
  const activeExam = useExams().data?.exams.find((e) => e.id === activeId);
  const support = config?.supportEmail ?? 'support@mocktestseries.in';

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
      </ListGroup>

      <ListGroup title="Preferences">
        <ListItem icon="notifications-outline" title="Notifications" onPress={() => router.push('/settings/notifications')} />
        <ListItem icon="color-palette-outline" title="Appearance" subtitle={themeLabels[preference]} onPress={() => router.push('/settings/appearance')} />
      </ListGroup>

      <ListGroup title="Support">
        <ListItem icon="help-buoy-outline" title="Help & support" subtitle={support} onPress={() => Linking.openURL(`mailto:${support}?subject=${encodeURIComponent(`App support (v${APP_VERSION})`)}`)} />
        <ListItem icon="shield-outline" title="Privacy policy" onPress={() => WebBrowser.openBrowserAsync(config?.privacyUrl ?? 'https://mocktestseries.in/privacy')} />
        <ListItem icon="document-outline" title="Terms of service" onPress={() => WebBrowser.openBrowserAsync(config?.termsUrl ?? 'https://mocktestseries.in/terms')} />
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
