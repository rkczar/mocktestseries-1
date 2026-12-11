import type { EntitlementSummary, VerifyPurchaseRequest } from './index';

/**
 * POST /purchases/restore — re-verify the store purchases the device still holds (same rules as
 * /purchases/verify, idempotent). Disabled (403) unless store purchases are enabled.
 */
export interface RestorePurchasesRequest { purchases: VerifyPurchaseRequest[] }
export interface RestorePurchasesResponse {
  entitlements: EntitlementSummary;
  results: { transactionId: string; ok: boolean; message: string | null }[];
}
