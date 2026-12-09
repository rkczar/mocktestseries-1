import { View } from 'react-native';

import { ApiRequestError } from '@/lib/api';
import { useTheme } from '@/theme';

import { Button } from './button';
import { Icon, type IconName } from './icon';
import { AppText } from './text';

export function EmptyState({ icon = 'file-tray-outline', title, message, actionLabel, onAction }: { icon?: IconName; title: string; message?: string; actionLabel?: string; onAction?: () => void }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: t.spacing.xxl, paddingHorizontal: t.spacing.xl, gap: t.spacing.md }}>
      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: t.colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={30} color="onPrimarySoft" />
      </View>
      <AppText variant="headline" align="center" accessibilityRole="header">
        {title}
      </AppText>
      {message ? (
        <AppText variant="subhead" color="textMuted" align="center">
          {message}
        </AppText>
      ) : null}
      {actionLabel && onAction ? <Button label={actionLabel} onPress={onAction} variant="secondary" /> : null}
    </View>
  );
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) return error.message;
  return 'Something went wrong. Please try again.';
}

export function ErrorState({ error, onRetry, title = "Couldn't load this" }: { error: unknown; onRetry?: () => void; title?: string }) {
  const t = useTheme();
  const offline = error instanceof ApiRequestError && error.code === 'NETWORK';
  return (
    <View style={{ alignItems: 'center', paddingVertical: t.spacing.xxl, paddingHorizontal: t.spacing.xl, gap: t.spacing.md }} accessibilityLiveRegion="polite">
      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: t.colors.dangerSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={offline ? 'cloud-offline-outline' : 'alert-circle-outline'} size={30} color="danger" />
      </View>
      <AppText variant="headline" align="center" accessibilityRole="header">
        {offline ? "You're offline" : title}
      </AppText>
      <AppText variant="subhead" color="textMuted" align="center">
        {errorMessage(error)}
      </AppText>
      {onRetry ? <Button label="Try again" icon="refresh" onPress={onRetry} variant="secondary" /> : null}
    </View>
  );
}
