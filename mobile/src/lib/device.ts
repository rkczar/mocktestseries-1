import type { DeviceInfo } from '@mts/api-contracts';
import * as Device from 'expo-device';

import { APP_VERSION, PLATFORM } from './env';
import { getInstallId } from './install-id';

export function deviceInfo(): DeviceInfo {
  return { installId: getInstallId(), platform: PLATFORM, model: Device.modelName ?? null, osVersion: Device.osVersion ?? null, appVersion: APP_VERSION };
}
