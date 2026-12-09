import { useEffect, useState, type ReactNode } from 'react';

import { useConfig } from '@/features/data/hooks';
import { onApiEvent } from '@/lib/api';
import { APP_VERSION, compareVersions } from '@/lib/env';

import { ForceUpdateScreen, MaintenanceScreen } from './blocking-screens';

/**
 * Applies GET /config before the app: forced update when below minSupportedVersion,
 * maintenance screen when active. Offline with no cached config → let the app run.
 */
export function BootGate({ children }: { children: ReactNode }) {
  const config = useConfig();
  const [forced, setForced] = useState<'UPGRADE_REQUIRED' | 'MAINTENANCE' | null>(null);

  useEffect(
    () =>
      onApiEvent((e) => {
        if (e === 'UPGRADE_REQUIRED' || e === 'MAINTENANCE') setForced(e);
      }),
    [],
  );

  const cfg = config.data;
  if (forced === 'UPGRADE_REQUIRED' || (cfg && compareVersions(APP_VERSION, cfg.minSupportedVersion) < 0)) return <ForceUpdateScreen />;
  if (forced === 'MAINTENANCE' || cfg?.maintenance.active)
    return (
      <MaintenanceScreen
        message={cfg?.maintenance.message ?? null}
        onRetry={() => {
          setForced(null);
          void config.refetch();
        }}
      />
    );
  return <>{children}</>;
}
