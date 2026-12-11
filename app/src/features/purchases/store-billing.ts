/**
 * Store billing (Google Play / App Store) via expo-iap. The server decides access: a purchase is sent
 * to POST /purchases/verify and the transaction is finished (Android: consumed → acknowledged) ONLY
 * after the server granted it. Nothing is unlocked on the device; entitlements are re-read.
 */
import type { EntitlementSummary, PlanItem, RestorePurchasesResponse, VerifyPurchaseRequest } from '@mts/api-contracts';
import { useQueryClient } from '@tanstack/react-query';
import {
  endConnection,
  ErrorCode,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  initConnection,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  type Purchase,
} from 'expo-iap';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { apiFetch } from '@/lib/api';

export type BillingState =
  | { kind: 'idle' }
  | { kind: 'buying'; productId: string }
  | { kind: 'pending' }
  | { kind: 'cancelled' }
  | { kind: 'success' }
  | { kind: 'error'; message: string };

// Read per call (not at import) so the value always matches the running OS.
const storePlatform = (): 'apple' | 'google' => (Platform.OS === 'ios' ? 'apple' : 'google');
export const storeSku = (p: PlanItem) => (storePlatform() === 'apple' ? p.storeProductIds.apple : p.storeProductIds.google);

function toVerify(purchase: Purchase, productId: string): VerifyPurchaseRequest | null {
  const platform = storePlatform();
  const receipt = purchase.purchaseToken ?? '';
  // iOS: id = StoreKit transactionId (server fetches it from Apple). Android: purchaseToken is the receipt.
  return receipt || platform === 'apple' ? { platform, productId, transactionId: purchase.id, receipt: receipt || purchase.id } : null;
}

/** expo-iap's error code for "user closed the payment sheet". */
const isCancel = (e: { code?: unknown }) => e.code === ErrorCode.UserCancelled;
const message = (e: unknown) => (e instanceof Error && e.message ? e.message : 'The purchase could not be completed. You were not charged twice; try Restore purchases.');

export function useStoreBilling(plans: PlanItem[], enabled: boolean) {
  const qc = useQueryClient();
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [state, setState] = useState<BillingState>({ kind: 'idle' });
  const [restoring, setRestoring] = useState(false);
  // store SKU → website productId (only plans mapped for this platform)
  const bySku = useMemo(() => new Map(plans.flatMap((p) => (storeSku(p) ? [[storeSku(p)!, p.productId] as const] : []))), [plans]);
  const bySkuRef = useRef(bySku);
  useEffect(() => { bySkuRef.current = bySku; }, [bySku]);
  const skuKey = [...bySku.keys()].sort().join(',');

  const setEntitlements = useCallback((e: EntitlementSummary) => {
    qc.setQueryData(['entitlements'], e);
    return Promise.all(['dashboard', 'tests', 'payments'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  }, [qc]);

  const settle = useCallback(async (purchase: Purchase) => {
    if (purchase.purchaseState === 'pending') return setState({ kind: 'pending' });
    const productId = bySkuRef.current.get(purchase.productId);
    const body = productId ? toVerify(purchase, productId) : null;
    if (!body) return setState({ kind: 'error', message: 'This purchase is not linked to a plan. Please contact support.' });
    try {
      const ent = await apiFetch<EntitlementSummary>('/purchases/verify', { method: 'POST', body });
      // Only now: Android consumes (= acknowledges, and allows buying again to extend), iOS finishes.
      await finishTransaction({ purchase, isConsumable: storePlatform() === 'google' });
      await setEntitlements(ent);
      setState({ kind: 'success' });
    } catch (e) {
      // Not finished: the store keeps it and Restore purchases (or the next launch) retries.
      setState({ kind: 'error', message: message(e) });
    }
  }, [setEntitlements]);

  useEffect(() => {
    if (!enabled || !skuKey) return;
    let alive = true;
    const subs = [
      purchaseUpdatedListener((p) => void settle(p)),
      purchaseErrorListener((e) => setState(isCancel(e) ? { kind: 'cancelled' } : { kind: 'error', message: e.message || message(null) })),
    ];
    (async () => {
      try {
        await initConnection();
        const products = (await fetchProducts({ skus: skuKey.split(','), type: 'in-app' })) ?? [];
        if (alive) setPrices(Object.fromEntries(products.map((p) => [p.id, p.displayPrice])));
      } catch {
        if (alive) setPrices({});
      }
    })();
    return () => {
      alive = false;
      subs.forEach((s) => s.remove());
      void endConnection().catch(() => {});
    };
  }, [enabled, skuKey, settle]);

  const buy = useCallback(async (plan: PlanItem) => {
    const sku = storeSku(plan);
    if (!enabled || !sku) return;
    setState({ kind: 'buying', productId: plan.productId });
    try {
      await requestPurchase({ request: { apple: { sku }, google: { skus: [sku] } }, type: 'in-app' });
    } catch (e) {
      setState(isCancel(e as { code?: unknown }) ? { kind: 'cancelled' } : { kind: 'error', message: message(e) });
    }
  }, [enabled]);

  /** Re-sends every purchase the store still holds; finishes only the ones the server accepted. */
  const restore = useCallback(async (): Promise<RestorePurchasesResponse | null> => {
    if (!enabled) return null;
    setRestoring(true);
    try {
      await initConnection();
      const held = (await getAvailablePurchases()).filter((p) => p.purchaseState === 'purchased');
      const pairs = held.flatMap((p) => {
        const productId = bySkuRef.current.get(p.productId);
        const body = productId ? toVerify(p, productId) : null;
        return body ? [{ p, body }] : [];
      });
      const res = await apiFetch<RestorePurchasesResponse>('/purchases/restore', { method: 'POST', body: { purchases: pairs.map((x) => x.body) } });
      for (const r of res.results) {
        const pair = pairs.find((x) => x.body.transactionId === r.transactionId);
        if (r.ok && pair) await finishTransaction({ purchase: pair.p, isConsumable: storePlatform() === 'google' }).catch(() => {});
      }
      await setEntitlements(res.entitlements);
      return res;
    } finally {
      setRestoring(false);
    }
  }, [enabled, setEntitlements]);

  return { prices, state, buy, restore, restoring, platform: storePlatform(), clearState: () => setState({ kind: 'idle' }) };
}
