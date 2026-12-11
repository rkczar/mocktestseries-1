import "server-only";
import { X509Certificate, createPublicKey } from "node:crypto";
import { compactVerify, decodeProtectedHeader, importPKCS8, SignJWT } from "jose";
import { EntitlementSource, EntitlementStatus, Prisma } from "@prisma/client";
import type { EntitlementSummary, RestorePurchasesResponse, VerifyPurchaseRequest } from "@mts/api-contracts";
import { prisma } from "@/lib/prisma";
import { purchaseAccessWindowTx } from "@/lib/payments/orders";
import { assertPlatformOpen } from "@/lib/platform-controls";
import { MobileApiError } from "@/lib/mobile/http";
import { getMobileConfig, storePurchasesEnabled } from "@/lib/mobile/config";
import { verifyGooglePushToken } from "@/lib/mobile/google";
import { getEntitlements } from "@/lib/mobile/catalog";
import type { MobileStudent } from "@/lib/mobile/auth";

/**
 * STORE PURCHASES (App Store / Google Play) — architecture in place, DISABLED.
 *
 * Nothing here runs unless MOBILE_STORE_PURCHASES_ENABLED=1 AND the platform's
 * credentials exist (owner approval required to switch on; Razorpay on the
 * web is untouched). A verified store transaction is recorded once in
 * StoreTransaction ((platform, transactionId) unique → replays never grant
 * twice) and grants an ordinary StudentEntitlement (source PURCHASE), so the
 * existing access engine (lib/payments/access.ts) needs no change.
 *
 * Env: APPLE_IAP_ISSUER_ID, APPLE_IAP_KEY_ID, APPLE_IAP_PRIVATE_KEY (PKCS8 PEM),
 * APPLE_IAP_BUNDLE_ID, APPLE_IAP_ENVIRONMENT (Production|Sandbox), APPLE_ROOT_CA_G3_SHA256 (optional override);
 * GOOGLE_PLAY_PACKAGE_NAME, GOOGLE_PLAY_SERVICE_ACCOUNT (JSON key), MOBILE_GOOGLE_RTDN_AUDIENCE,
 * MOBILE_GOOGLE_RTDN_SENDER (push service-account email, optional).
 */

const DISABLED = "Store purchases are not enabled.";
// Apple Root CA - G3, SHA-256 fingerprint (apple.com/certificateauthority). Overridable by env.
const APPLE_ROOT_G3_SHA256 = "63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79";

function appleCreds() {
  const e = process.env;
  if (!e.APPLE_IAP_ISSUER_ID || !e.APPLE_IAP_KEY_ID || !e.APPLE_IAP_PRIVATE_KEY || !e.APPLE_IAP_BUNDLE_ID) return null;
  return {
    issuerId: e.APPLE_IAP_ISSUER_ID,
    keyId: e.APPLE_IAP_KEY_ID,
    privateKey: e.APPLE_IAP_PRIVATE_KEY.replace(/\\n/g, "\n"),
    bundleId: e.APPLE_IAP_BUNDLE_ID,
    sandbox: e.APPLE_IAP_ENVIRONMENT === "Sandbox",
  };
}

function googleCreds() {
  const pkg = process.env.GOOGLE_PLAY_PACKAGE_NAME;
  const raw = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT;
  if (!pkg || !raw) return null;
  try {
    const sa = JSON.parse(raw) as { client_email?: string; private_key?: string };
    return sa.client_email && sa.private_key ? { packageName: pkg, clientEmail: sa.client_email, privateKey: sa.private_key } : null;
  } catch {
    return null;
  }
}

export function storeReady(platform: "apple" | "google"): boolean {
  return storePurchasesEnabled() && (platform === "apple" ? !!appleCreds() : !!googleCreds());
}

// ─── Apple ──────────────────────────────────────────────────────────────────

/** Verifies an Apple JWS (x5c chain → Apple Root CA G3, then the signature) and returns its payload. */
export async function verifyAppleJws<T>(jws: string): Promise<T> {
  const header = decodeProtectedHeader(jws);
  const chain = (header.x5c ?? []).map((c) => new X509Certificate(Buffer.from(c, "base64")));
  if (header.alg !== "ES256" || chain.length < 3) throw new Error("bad apple jws header");
  const now = new Date();
  for (const cert of chain) if (new Date(cert.validFrom) > now || new Date(cert.validTo) < now) throw new Error("apple cert not valid now");
  for (let i = 0; i < chain.length - 1; i++) if (!chain[i].verify(chain[i + 1].publicKey)) throw new Error("apple chain broken");
  const root = chain[chain.length - 1];
  if (root.fingerprint256 !== (process.env.APPLE_ROOT_CA_G3_SHA256 ?? APPLE_ROOT_G3_SHA256)) throw new Error("apple root mismatch");
  const { payload } = await compactVerify(jws, createPublicKey(chain[0].toString()));
  return JSON.parse(new TextDecoder().decode(payload)) as T;
}

interface AppleTransaction {
  transactionId: string;
  originalTransactionId: string;
  bundleId: string;
  productId: string;
  environment: string;
  revocationDate?: number;
  expiresDate?: number;
}

async function appleFetchTransaction(transactionId: string): Promise<AppleTransaction> {
  const c = appleCreds()!;
  const token = await new SignJWT({ bid: c.bundleId })
    .setProtectedHeader({ alg: "ES256", kid: c.keyId, typ: "JWT" })
    .setIssuer(c.issuerId)
    .setAudience("appstoreconnect-v1")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(await importPKCS8(c.privateKey, "ES256"));
  const get = (base: string) =>
    fetch(`${base}/inApps/v1/transactions/${encodeURIComponent(transactionId)}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
  const SANDBOX = "https://api.storekit-sandbox.itunes.apple.com";
  let res = await get(c.sandbox ? SANDBOX : "https://api.storekit.itunes.apple.com");
  // App Review buys with sandbox accounts against the production build: Apple's advice is to retry the sandbox on "not found".
  if (res.status === 404 && !c.sandbox) res = await get(SANDBOX);
  if (!res.ok) throw new MobileApiError("VALIDATION", "The App Store could not confirm this purchase.", 400);
  const { signedTransactionInfo } = (await res.json()) as { signedTransactionInfo: string };
  const tx = await verifyAppleJws<AppleTransaction>(signedTransactionInfo).catch(() => {
    throw new MobileApiError("VALIDATION", "The App Store could not confirm this purchase.", 400);
  });
  if (tx.bundleId !== c.bundleId) throw new MobileApiError("VALIDATION", "This purchase belongs to another app.", 400);
  if (tx.transactionId !== transactionId) throw new MobileApiError("VALIDATION", "The App Store could not confirm this purchase.", 400);
  return tx;
}

// ─── Google ─────────────────────────────────────────────────────────────────

async function googleAccessToken(): Promise<string> {
  const c = googleCreds()!;
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/androidpublisher" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(c.clientEmail)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(await importPKCS8(c.privateKey, "RS256"));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error("google oauth failed");
  return ((await res.json()) as { access_token: string }).access_token;
}

/** One-time product purchase (purchaseToken = the receipt). purchaseState 0 = purchased. */
async function googleVerifyProduct(storeProductId: string, purchaseToken: string) {
  const c = googleCreds()!;
  const token = await googleAccessToken();
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(c.packageName)}/purchases/products/${encodeURIComponent(storeProductId)}/tokens/${encodeURIComponent(purchaseToken)}`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new MobileApiError("VALIDATION", "Google Play could not confirm this purchase.", 400);
  const p = (await res.json()) as { purchaseState?: number; orderId?: string; acknowledgementState?: number; purchaseType?: number };
  if (p.purchaseState !== 0) throw new MobileApiError("VALIDATION", "This purchase is not completed.", 400);
  return { orderId: p.orderId ?? null, test: p.purchaseType === 0, acknowledged: p.acknowledgementState === 1, ackUrl: `${url}:acknowledge`, token };
}

// ─── Grant ──────────────────────────────────────────────────────────────────

async function grant(input: {
  studentId: string;
  productId: string;
  platform: "apple" | "google";
  transactionId: string;
  originalTransactionId: string | null;
  storeProductId: string;
  environment: string;
}) {
  const now = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      const product = await tx.product.findUniqueOrThrow({ where: { id: input.productId } });
      // Same window as a website (Razorpay) purchase of this product: extension + Till-Exam floor.
      const window = await purchaseAccessWindowTx(tx, input.studentId, product, now);
      const ent = await tx.studentEntitlement.create({
        data: {
          studentId: input.studentId,
          productId: input.productId,
          source: EntitlementSource.PURCHASE,
          status: EntitlementStatus.ACTIVE,
          startsAt: window.startsAt,
          expiresAt: window.expiresAt,
          reason: `${input.platform.toUpperCase()}_STORE`,
        },
      });
      await tx.storeTransaction.create({
        data: { ...input, entitlementId: ent.id, status: "GRANTED" },
      });
    });
  } catch (error) {
    // (platform, transactionId) already recorded: a replay. Only its owner gets an (idempotent) success.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const prior = await prisma.storeTransaction.findUnique({ where: { platform_transactionId: { platform: input.platform, transactionId: input.transactionId } } });
      if (prior?.studentId !== input.studentId) throw new MobileApiError("FORBIDDEN", "This purchase is linked to another account.", 409);
      return;
    }
    throw error;
  }
}

export async function verifyPurchase(student: MobileStudent, body: VerifyPurchaseRequest): Promise<EntitlementSummary> {
  if (!storeReady(body.platform)) throw new MobileApiError("FORBIDDEN", DISABLED, 403);
  await assertPlatformOpen("payments");
  const mapping = (await getMobileConfig()).storeProducts[body.productId]?.[body.platform];
  if (!mapping) throw new MobileApiError("NOT_FOUND", "This plan is not sold in the app.", 404);

  if (body.platform === "apple") {
    const tx = await appleFetchTransaction(body.transactionId);
    if (tx.productId !== mapping) throw new MobileApiError("VALIDATION", "Purchase and plan do not match.", 400);
    if (tx.revocationDate) throw new MobileApiError("VALIDATION", "This purchase was refunded.", 400);
    if (tx.expiresDate && tx.expiresDate < Date.now()) throw new MobileApiError("VALIDATION", "This purchase has expired.", 400);
    await grant({
      studentId: student.id,
      productId: body.productId,
      platform: "apple",
      transactionId: tx.transactionId,
      originalTransactionId: tx.originalTransactionId,
      storeProductId: tx.productId,
      environment: tx.environment,
    });
  } else {
    const p = await googleVerifyProduct(mapping, body.receipt);
    await grant({
      studentId: student.id,
      productId: body.productId,
      platform: "google",
      transactionId: body.receipt,
      originalTransactionId: p.orderId,
      storeProductId: mapping,
      environment: p.test ? "Sandbox" : "Production",
    });
    // Unacknowledged Play purchases are refunded after 3 days.
    // The app also consumes the purchase (which acknowledges it) after this call succeeds.
    if (!p.acknowledged) await fetch(p.ackUrl, { method: "POST", headers: { authorization: `Bearer ${p.token}` }, signal: AbortSignal.timeout(10_000) }).catch(() => {});
  }
  return getEntitlements(student.id);
}

/**
 * Restore: the app re-sends every store purchase it still holds. Each is verified exactly like
 * verifyPurchase (idempotent on transactionId; another account's purchase is refused). Failures
 * are reported per item; the current entitlements are always returned.
 */
export async function restorePurchases(student: MobileStudent, items: VerifyPurchaseRequest[]): Promise<RestorePurchasesResponse> {
  if (!storePurchasesEnabled()) throw new MobileApiError("FORBIDDEN", DISABLED, 403);
  await assertPlatformOpen("payments"); // pause message, not per-item "Could not verify"
  const results: RestorePurchasesResponse["results"] = [];
  for (const item of items) {
    try {
      await verifyPurchase(student, item);
      results.push({ transactionId: item.transactionId, ok: true, message: null });
    } catch (error) {
      if (error instanceof MobileApiError && error.status === 403 && error.message === DISABLED) throw error;
      results.push({ transactionId: item.transactionId, ok: false, message: error instanceof MobileApiError ? error.message : "Could not verify this purchase." });
    }
  }
  return { entitlements: await getEntitlements(student.id), results };
}

// ─── Webhooks ───────────────────────────────────────────────────────────────

async function revokeStoreTransaction(platform: "apple" | "google", transactionId: string, reason: string) {
  const tx = await prisma.storeTransaction.findUnique({ where: { platform_transactionId: { platform, transactionId } } });
  if (!tx) return;
  await prisma.$transaction([
    prisma.storeTransaction.update({ where: { id: tx.id }, data: { status: reason } }),
    ...(tx.entitlementId
      ? [prisma.studentEntitlement.updateMany({ where: { id: tx.entitlementId, status: EntitlementStatus.ACTIVE }, data: { status: EntitlementStatus.REVOKED, revokedAt: new Date(), revokeReason: reason } })]
      : []),
  ]);
}

/** App Store Server Notifications v2: { signedPayload } → refund / revoke ends the entitlement. */
export async function handleAppleNotification(request: Request): Promise<object> {
  if (!storeReady("apple")) throw new MobileApiError("FORBIDDEN", DISABLED, 403);
  const body = (await request.json().catch(() => null)) as { signedPayload?: string } | null;
  if (!body?.signedPayload) throw new MobileApiError("VALIDATION", "signedPayload missing", 400);
  let note: { notificationType: string; data?: { bundleId?: string; signedTransactionInfo?: string } };
  try {
    note = await verifyAppleJws(body.signedPayload);
  } catch {
    throw new MobileApiError("FORBIDDEN", "Invalid signature.", 403);
  }
  if (note.data?.bundleId !== appleCreds()!.bundleId) throw new MobileApiError("FORBIDDEN", "Unknown app.", 403);
  if ((note.notificationType === "REFUND" || note.notificationType === "REVOKE") && note.data?.signedTransactionInfo) {
    const tx = await verifyAppleJws<AppleTransaction>(note.data.signedTransactionInfo);
    await revokeStoreTransaction("apple", tx.transactionId, note.notificationType);
  }
  return { received: true };
}

/** Play RTDN over Pub/Sub push (OIDC bearer from Google): voided purchase ends the entitlement. */
export async function handleGoogleNotification(request: Request): Promise<object> {
  if (!storeReady("google")) throw new MobileApiError("FORBIDDEN", DISABLED, 403);
  const audience = process.env.MOBILE_GOOGLE_RTDN_AUDIENCE;
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!audience || !bearer) throw new MobileApiError("FORBIDDEN", "Unauthenticated push.", 403);
  try {
    await verifyGooglePushToken(bearer, audience, process.env.MOBILE_GOOGLE_RTDN_SENDER ?? null);
  } catch {
    throw new MobileApiError("FORBIDDEN", "Invalid push token.", 403);
  }
  const body = (await request.json().catch(() => null)) as { message?: { data?: string } } | null;
  const data = body?.message?.data ? JSON.parse(Buffer.from(body.message.data, "base64").toString("utf8")) : null;
  if (data?.packageName !== googleCreds()!.packageName) return { received: true, ignored: true };
  if (data.voidedPurchaseNotification?.purchaseToken) {
    await revokeStoreTransaction("google", data.voidedPurchaseNotification.purchaseToken, "VOIDED");
  }
  return { received: true };
}
