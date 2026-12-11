/// <reference types="jest" />
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as iap from 'expo-iap';
import { Alert, Platform } from 'react-native';

import Premium from '@/app/premium';
import { apiFetch, ApiRequestError } from '@/lib/api';

import { renderWithProviders } from './test-utils';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() } }));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), apiFetch: jest.fn() }));
const api = apiFetch as jest.MockedFunction<typeof apiFetch>;
const mockIap = iap as unknown as jest.Mocked<typeof iap> & { __emitPurchase: (p: object) => void; __emitError: (e: object) => void };

const free = { hasFullAccess: false, plans: [], trialEligible: false };
const paid = { hasFullAccess: true, plans: [{ productId: 'p1', name: 'RUHS Premium', validUntil: '2027-07-18T18:29:59.000Z', source: 'GOOGLE' }], trialEligible: false };
const plans = {
  plans: [
    { productId: 'p1', name: 'RUHS Premium', description: null, webPriceInr: 999, storeProductIds: { apple: 'ruhs_mo_premium', google: 'ruhs_mo_premium' } },
    { productId: 'p2', name: 'Web only plan', description: null, webPriceInr: 200, storeProductIds: { apple: null, google: null } },
  ],
};
let storeOn = true;
let entitlements: object = free;
function serve(verify?: () => unknown) {
  api.mockImplementation(async (path: string) => {
    if (path === '/config') return { features: { storePurchases: storeOn } } as never;
    if (path === '/plans') return plans as never;
    if (path === '/exams') return { exams: [], activeExamId: 'e1' } as never;
    if (path === '/entitlements') return entitlements as never;
    if (path === '/purchases/verify') return (verify ? verify() : paid) as never;
    if (path === '/purchases/restore') return { entitlements: paid, results: [{ transactionId: 'GPA.1', ok: true, message: null }] } as never;
    return {} as never;
  });
}
const purchase = { id: 'GPA.1', productId: 'ruhs_mo_premium', purchaseToken: 'tok-1', purchaseState: 'purchased' };

beforeEach(() => {
  jest.clearAllMocks();
  storeOn = true;
  entitlements = free;
  Platform.OS = 'android';
  mockIap.fetchProducts.mockResolvedValue([{ id: 'ruhs_mo_premium', displayPrice: '₹999.00' }] as never);
});

test('flag off: no store connection, no buy button', async () => {
  storeOn = false;
  serve();
  await renderWithProviders(<Premium />);
  expect((await screen.findAllByText('In-app purchase coming soon')).length).toBe(2);
  expect(screen.queryByText(/mocktestseries\.in/)).toBeNull(); // store payment policies: no pointer to buying outside
  expect(mockIap.initConnection).not.toHaveBeenCalled();
});

test('shows the store price only for mapped plans', async () => {
  serve();
  await renderWithProviders(<Premium />);
  expect(await screen.findByText('Buy for ₹999.00')).toBeTruthy();
  expect(mockIap.fetchProducts).toHaveBeenCalledWith({ skus: ['ruhs_mo_premium'], type: 'in-app' });
  expect(screen.getAllByText('In-app purchase coming soon').length).toBe(1); // the unmapped web-only plan
});

test('buy → server verify → finish (consume) only after verify → entitlements refreshed', async () => {
  serve();
  await renderWithProviders(<Premium />);
  await fireEvent.press(await screen.findByText('Buy for ₹999.00'));
  expect(mockIap.requestPurchase).toHaveBeenCalledWith({ request: { apple: { sku: 'ruhs_mo_premium' }, google: { skus: ['ruhs_mo_premium'] } }, type: 'in-app' });
  expect(mockIap.finishTransaction).not.toHaveBeenCalled();
  await act(async () => mockIap.__emitPurchase(purchase));
  await waitFor(() => expect(mockIap.finishTransaction).toHaveBeenCalledWith({ purchase, isConsumable: true }));
  const verifyCall = api.mock.calls.find(([p]) => p === '/purchases/verify');
  expect(verifyCall?.[1]).toEqual({ method: 'POST', body: { platform: 'google', productId: 'p1', transactionId: 'GPA.1', receipt: 'tok-1' } });
  const verifyOrder = api.mock.invocationCallOrder[api.mock.calls.indexOf(verifyCall!)];
  expect(verifyOrder).toBeLessThan(mockIap.finishTransaction.mock.invocationCallOrder[0]);
  expect(await screen.findByText('Premium is active')).toBeTruthy(); // from the server's response, not the device
  expect(screen.getByText('Purchase confirmed. Premium is unlocked on this account.')).toBeTruthy();
});

test('server rejects → transaction NOT finished, nothing unlocked, error shown', async () => {
  serve(() => {
    throw new ApiRequestError(400, 'VALIDATION', 'Google Play could not confirm this purchase.', false);
  });
  await renderWithProviders(<Premium />);
  await screen.findByText('Buy for ₹999.00');
  await act(async () => mockIap.__emitPurchase(purchase));
  expect(await screen.findByText('Google Play could not confirm this purchase.')).toBeTruthy();
  expect(mockIap.finishTransaction).not.toHaveBeenCalled();
  expect(screen.getByText('You are on the free plan')).toBeTruthy();
});

test('pending and cancelled states; pending never calls the server', async () => {
  serve();
  await renderWithProviders(<Premium />);
  await screen.findByText('Buy for ₹999.00');
  await act(async () => mockIap.__emitPurchase({ ...purchase, purchaseState: 'pending' }));
  expect(await screen.findByText('Payment pending. Premium unlocks as soon as the store confirms it.')).toBeTruthy();
  await act(async () => mockIap.__emitError({ code: 'user-cancelled', message: 'cancelled' }));
  expect(await screen.findByText('Purchase cancelled. You were not charged.')).toBeTruthy();
  expect(api.mock.calls.some(([p]) => p === '/purchases/verify')).toBe(false);
  expect(mockIap.finishTransaction).not.toHaveBeenCalled();
});

test('restore re-sends held purchases and finishes only accepted ones', async () => {
  serve();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockIap.getAvailablePurchases.mockResolvedValue([purchase, { ...purchase, id: 'X', productId: 'unknown_sku' }] as never);
  await renderWithProviders(<Premium />);
  await screen.findByText('Buy for ₹999.00');
  await fireEvent.press(screen.getByText('Restore purchases'));
  await waitFor(() => expect(alert).toHaveBeenCalledWith('Restore purchases', 'Your premium access is active on this account.'));
  const call = api.mock.calls.find(([p]) => p === '/purchases/restore');
  expect(call?.[1]).toEqual({ method: 'POST', body: { purchases: [{ platform: 'google', productId: 'p1', transactionId: 'GPA.1', receipt: 'tok-1' }] } });
  expect(mockIap.finishTransaction).toHaveBeenCalledTimes(1);
});

test('iOS: only Apple-mapped plans, no website purchase wording', async () => {
  Platform.OS = 'ios';
  serve();
  await renderWithProviders(<Premium />);
  expect(await screen.findByText('Buy for ₹999.00')).toBeTruthy();
  expect(screen.queryByText('Web only plan')).toBeNull();
  expect(screen.queryByText(/mocktestseries\.in/)).toBeNull();
});
