import type { AccountSecurityResponse, RecoveryResponse } from '@mts/api-contracts';
import { useQuery } from '@tanstack/react-query';

import { apiFetch } from '@/lib/api';

export const useAccountSecurity = () =>
  useQuery({ queryKey: ['account-security'], queryFn: ({ signal }) => apiFetch<AccountSecurityResponse>('/me/security', { signal }) });

export const useRecovery = () => useQuery({ queryKey: ['recovery'], queryFn: ({ signal }) => apiFetch<RecoveryResponse>('/me/recovery', { signal }) });

/** "+919876543210" → "+91 98765 43210" (website formatIndianMobile). */
export const formatMobile = (e164: string) => {
  const d = e164.replace(/^\+91/, '');
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : e164;
};
