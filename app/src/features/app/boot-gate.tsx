import { router, usePathname } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';

import { getPendingAttempts } from '@/features/cbt/api';
import { useConfig } from '@/features/data/hooks';
import { onApiEvent } from '@/lib/api';
import { APP_VERSION, compareVersions } from '@/lib/env';

import { ForceUpdateScreen, MaintenanceScreen } from './blocking-screens';
import { OtaUpdates } from './ota-updates';

/**
 * Applies GET /config before the app: forced update when below minSupportedVersion,
 * maintenance screen when active. Offline with no cached config → let the app run.
 * A running exam is never covered: the server keeps its endpoints open during maintenance, and an
 * exam left running on this device (app killed mid-test) can be resumed from the maintenance screen.
 */
export function BootGate({ children }: { children: ReactNode }) {
  const config = useConfig();
  const inExam = usePathname().startsWith('/attempt/');
  const [resumeId, setResumeId] = useState<string | null>(null);

  // Resume: lift the gate so the stack mounts, then open the attempt; once there, inExam keeps it lifted.
  if (resumeId && inExam) setResumeId(null);
  useEffect(() => {
    if (resumeId && !inExam) router.push(`/attempt/${resumeId}` as never);
  }, [resumeId, inExam]);
  const [forced, setForced] = useState<'UPGRADE_REQUIRED' | 'MAINTENANCE' | null>(null);

  useEffect(
    () =>
      onApiEvent((e) => {
        if (e === 'UPGRADE_REQUIRED' || e === 'MAINTENANCE') setForced(e);
      }),
    [],
  );

  const cfg = config.data;
  // A running exam is never covered: the server keeps attempt endpoints open for old versions and maintenance.
  const running = !inExam && !resumeId ? getPendingAttempts().find((a) => a.phase === 'ACTIVE' || a.phase === 'SUBMITTING') : undefined;
  const resume = running ? () => setResumeId(running.attemptId) : undefined;
  if (!inExam && !resumeId && (forced === 'UPGRADE_REQUIRED' || (cfg && compareVersions(APP_VERSION, cfg.minSupportedVersion) < 0))) {
    return <ForceUpdateScreen onResumeTest={resume} />;
  }
  if (!inExam && !resumeId && (forced === 'MAINTENANCE' || cfg?.maintenance.active)) {
    return (
      <MaintenanceScreen
        message={cfg?.maintenance.message ?? null}
        onRetry={() => {
          setForced(null);
          void config.refetch();
        }}
        onResumeTest={resume}
      />
    );
  }
  return (
    <>
      {children}
      <OtaUpdates />
    </>
  );
}
