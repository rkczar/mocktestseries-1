import type { LogoutOthersResponse } from '@mts/api-contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';

import { AppText, Badge, Button, ErrorState, ListGroup, ListItem, Screen, SkeletonList, errorMessage } from '@/components/ui';
import { useDevices } from '@/features/data/hooks';
import { apiFetch } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';

export default function Devices() {
  const qc = useQueryClient();
  const q = useDevices();
  const remove = useMutation({
    mutationFn: (id: string) => apiFetch(`/me/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['devices'] }),
    onError: (e) => Alert.alert('Could not remove device', errorMessage(e)),
  });

  // Website "Log out all other devices": every other web and app session ends; this one stays.
  const logoutOthers = useMutation({
    mutationFn: () => apiFetch<LogoutOthersResponse>('/me/sessions/logout-others', { method: 'POST' }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['devices'] });
      Alert.alert('Done', r.message);
    },
    onError: (e) => Alert.alert('Could not log out other devices', errorMessage(e)),
  });
  const confirmLogoutOthers = () =>
    Alert.alert('Log out all other devices?', 'Every other device will be signed out. This device stays signed in. Devices stay registered.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out others', style: 'destructive', onPress: () => logoutOthers.mutate() },
    ]);

  const confirm = (id: string, name: string) =>
    Alert.alert('Remove device?', `${name} will be signed out.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => remove.mutate(id) },
    ]);

  return (
    <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      {q.isPending ? (
        <SkeletonList rows={3} height={56} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <AppText variant="subhead" color="textMuted">
            You can stay signed in on up to {q.data.limit} devices. Remove one you no longer use.
          </AppText>
          <ListGroup>
            {q.data.devices.map((d) => (
              <ListItem
                key={d.id}
                icon={d.deviceType.toLowerCase().includes('mobile') || d.os ? 'phone-portrait-outline' : 'desktop-outline'}
                title={d.displayName}
                subtitle={`${d.os ?? d.deviceType} · last active ${fmtDateTime(d.lastSeenAt)}`}
                chevron={false}
                right={d.current ? <Badge label="This device" tone="primary" /> : <Button label="Remove" variant="ghost" onPress={() => confirm(d.id, d.displayName)} loading={remove.isPending && remove.variables === d.id} />}
              />
            ))}
          </ListGroup>
          <AppText variant="footnote" color="textMuted">
            Don&apos;t recognise a device? Sign it out and change your password.
          </AppText>
          <Button label="Log out all other devices" variant="ghost" icon="log-out-outline" loading={logoutOthers.isPending} onPress={confirmLogoutOthers} testID="logout-others" />
        </>
      )}
    </Screen>
  );
}
