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
        </>
      )}
    </Screen>
  );
}
