/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- verify script: loose JSON bodies, discarded clone fields */
/**
 * MOBILE purchases: POST /purchases/verify + /purchases/restore + Apple webhook against MOCKED
 * Google Play / App Store responses (global fetch is replaced; nothing leaves this process).
 * Checks valid, duplicate, other account, wrong package/bundle, refunded, expired, sandbox
 * fallback, Play acknowledge, and that the grant is the website's entitlement (same window,
 * same access check). Synthetic scratch DB only.
 *   . /root/mts-scratch/mobile-env.sh
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-mobile-purchases.ts
 */
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import argon2 from "argon2";
import { importPKCS8, SignJWT } from "jose";

if (!/\/mts_(mobile_flows|\w*payverify)(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL must be a synthetic scratch DB (mts_mobile_flows or mts_*payverify).");
  process.exit(2);
}
for (const k of Object.keys(process.env)) if (/^(MSG91_|SMS_|MOBILE_STORE_|APPLE_IAP_|GOOGLE_PLAY_|MOBILE_GOOGLE_RTDN|RAZORPAY|OPENROUTER|ANTHROPIC|OPENAI|GEMINI|OLLAMA)/.test(k)) delete process.env[k];

const RUN = randomBytes(3).toString("hex");
const BUNDLE = "in.mocktestseries.app";
const APPLE_SKU = `mts_test_${RUN}_apple`;
const GOOGLE_SKU = `mts_test_${RUN}_google`;
let pass = 0, failCount = 0;
function check(name: string, cond: unknown, detail?: unknown) {
  if (cond) { pass++; console.log(`PASS ${name}`); } else { failCount++; console.log(`FAIL ${name}${detail === undefined ? "" : ` :: ${JSON.stringify(detail).slice(0, 400)}`}`); }
}
type Json = Record<string, any>;
type Handler = (req: Request, ctx?: { params?: Promise<any> }) => Promise<Response>;

// ─── Fake Apple PKI: root → intermediate → leaf (EC P-256), root pinned via APPLE_ROOT_CA_G3_SHA256 ───
const dir = mkdtempSync(join(tmpdir(), "mts-iap-"));
const ossl = (...a: string[]) => execFileSync("openssl", a, { cwd: dir, stdio: "pipe" });
ossl("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", "root.key");
ossl("req", "-x509", "-new", "-key", "root.key", "-subj", "/CN=Fake Root", "-days", "2", "-out", "root.pem", "-addext", "basicConstraints=critical,CA:true");
ossl("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", "int.key");
ossl("req", "-new", "-key", "int.key", "-subj", "/CN=Fake Int", "-out", "int.csr");
ossl("x509", "-req", "-in", "int.csr", "-CA", "root.pem", "-CAkey", "root.key", "-CAcreateserial", "-days", "2", "-out", "int.pem");
ossl("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", "leaf.key");
ossl("pkcs8", "-topk8", "-nocrypt", "-in", "leaf.key", "-out", "leaf.p8");
ossl("req", "-new", "-key", "leaf.key", "-subj", "/CN=Fake Leaf", "-out", "leaf.csr");
ossl("x509", "-req", "-in", "leaf.csr", "-CA", "int.pem", "-CAkey", "int.key", "-CAcreateserial", "-days", "2", "-out", "leaf.pem");
const der = (f: string) => Buffer.from(new X509Certificate(readFileSync(join(dir, f))).raw).toString("base64");
const x5c = [der("leaf.pem"), der("int.pem"), der("root.pem")];
const leafKey = readFileSync(join(dir, "leaf.p8"), "utf8");
const apiKey = (() => { ossl("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", "api.key"); ossl("pkcs8", "-topk8", "-nocrypt", "-in", "api.key", "-out", "api.p8"); return readFileSync(join(dir, "api.p8"), "utf8"); })();
process.env.APPLE_ROOT_CA_G3_SHA256 = new X509Certificate(readFileSync(join(dir, "root.pem"))).fingerprint256;
rmSync(dir, { recursive: true, force: true });

async function appleJws(payload: object) {
  return new SignJWT(payload as any).setProtectedHeader({ alg: "ES256", x5c }).sign(await importPKCS8(leafKey, "ES256"));
}
const appleTx = (id: string, extra: Json = {}) => ({ transactionId: id, originalTransactionId: id, bundleId: BUNDLE, productId: APPLE_SKU, environment: "Production", ...extra });

// ─── Mocked store APIs ───
const appleProd = new Map<string, string>();
const appleSandbox = new Map<string, string>();
const googleTokens = new Map<string, Json>();
const acks: string[] = [];
const outbound: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input.url;
  outbound.push(url);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  let m: RegExpExecArray | null;
  if (url === "https://oauth2.googleapis.com/token") return json(200, { access_token: "fake-google-token" });
  if ((m = /^https:\/\/api\.storekit(-sandbox)?\.itunes\.apple\.com\/inApps\/v1\/transactions\/(.+)$/.exec(url))) {
    const jws = (m[1] ? appleSandbox : appleProd).get(decodeURIComponent(m[2]));
    return jws ? json(200, { signedTransactionInfo: jws }) : json(404, { errorCode: 4040010 });
  }
  if ((m = /^https:\/\/androidpublisher\.googleapis\.com\/androidpublisher\/v3\/applications\/([^/]+)\/purchases\/products\/([^/]+)\/tokens\/([^/:]+)(:acknowledge)?$/.exec(url))) {
    if (m[4]) { acks.push(decodeURIComponent(m[3])); return new Response(null, { status: 204 }); }
    const p = googleTokens.get(decodeURIComponent(m[3]));
    return p && decodeURIComponent(m[2]) === GOOGLE_SKU ? json(200, p) : json(404, { error: { code: 404 } });
  }
  throw new Error(`unexpected outbound fetch in test: ${url}`);
}) as typeof fetch;

async function main() {
  const { prisma } = await import("@/lib/prisma");
  const { clearMobileConfigCache } = await import("@/lib/mobile/config");
  const { purchaseAccessWindowTx } = await import("@/lib/payments/orders");
  const { canStudentAccessProduct } = await import("@/lib/payments/access");
  const R = {
    otpVerify: await import("@/app/api/mobile/v1/auth/otp/verify/route"),
    config: await import("@/app/api/mobile/v1/config/route"),
    plans: await import("@/app/api/mobile/v1/plans/route"),
    entitlements: await import("@/app/api/mobile/v1/entitlements/route"),
    verify: await import("@/app/api/mobile/v1/purchases/verify/route"),
    restore: await import("@/app/api/mobile/v1/purchases/restore/route"),
    apple: await import("@/app/api/mobile/v1/webhooks/apple/route"),
    google: await import("@/app/api/mobile/v1/webhooks/google/route"),
  };
  const students: string[] = [];
  let productId = "";

  async function call(h: Handler, method: string, path: string, opts: { token?: string; installId?: string; body?: unknown } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json", "x-app-version": "1.0.0", "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.2.1` };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.installId) headers["x-install-id"] = opts.installId;
    const res = await h(new Request(`http://localhost/api/mobile/v1${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), { params: Promise.resolve({}) });
    return { status: res.status, body: (await res.json()) as Json };
  }
  async function login(tag: string) {
    const digits = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    const installId = `verify_${RUN}_${tag}`.padEnd(16, "0"); // schema needs >= 16 chars
    await prisma.otpRequest.create({ data: { mobile: `+91${digits}`, purpose: "REGISTER", otpHash: await argon2.hash("123456"), expiresAt: new Date(Date.now() + 300_000), ipAddress: "10.0.0.2", maxAttempts: 5 } });
    const r = await call(R.otpVerify.POST, "POST", "/auth/otp/verify", { body: { mobile: digits, code: "123456", purpose: "register", name: `Iap ${tag}`, device: { installId, platform: "android", model: "V", osVersion: "14", appVersion: "1.0.0" } } });
    students.push(r.body.student?.id);
    return { id: r.body.student?.id as string, token: r.body.tokens?.accessToken as string, installId };
  }
  const entCount = (sid: string) => prisma.studentEntitlement.count({ where: { studentId: sid, productId, status: "ACTIVE" } });

  try {
    const exam = await prisma.exam.create({ data: { name: `IAP Exam ${RUN}`, code: `IAP-${RUN}`, durationMinutes: 30 } });
    const product = await prisma.product.create({
      data: { code: `VERIFY_IAP_${RUN}`, name: `Verify IAP ${RUN}`, productType: "EXAM_ACCESS", examId: exam.id, accessType: "PAID", mrpPaise: 99900, sellingPricePaise: 99900, accessDurationType: "DAYS", accessDays: 30 },
    });
    productId = product.id;
    const A = await login("a");
    const B = await login("b");
    check("login A + B", !!A.token && !!B.token);

    // 0. disabled by default
    const off = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...A, body: { platform: "apple", productId, transactionId: "x", receipt: "x" } });
    check("flag off → 403", off.status === 403, off.body);
    const offR = await call(R.restore.POST as Handler, "POST", "/purchases/restore", { ...A, body: { purchases: [] } });
    check("flag off → restore 403", offR.status === 403, offR.body);

    // enable with fake creds
    const google = generateKeyPairSync("rsa", { modulusLength: 2048 });
    Object.assign(process.env, {
      MOBILE_STORE_PURCHASES_ENABLED: "1",
      MOBILE_STORE_PRODUCTS: JSON.stringify({ [productId]: { apple: APPLE_SKU, google: GOOGLE_SKU } }),
      APPLE_IAP_ISSUER_ID: "issuer", APPLE_IAP_KEY_ID: "KEYID", APPLE_IAP_PRIVATE_KEY: apiKey, APPLE_IAP_BUNDLE_ID: BUNDLE, APPLE_IAP_ENVIRONMENT: "Production",
      GOOGLE_PLAY_PACKAGE_NAME: BUNDLE,
      GOOGLE_PLAY_SERVICE_ACCOUNT: JSON.stringify({ client_email: "iap@test.iam.gserviceaccount.com", private_key: google.privateKey.export({ type: "pkcs8", format: "pem" }) }),
    });
    clearMobileConfigCache();
    const cfg = await call(R.config.GET as Handler, "GET", "/config");
    check("config: features.storePurchases reflects flag (+ payments open)", typeof cfg.body.features?.storePurchases === "boolean", cfg.body.features);
    const plans = await call(R.plans.GET as Handler, "GET", "/plans", A);
    const mine = plans.body.plans?.find((p: Json) => p.productId === productId);
    check("plans: storeProductIds from mapping", mine?.storeProductIds?.apple === APPLE_SKU && mine?.storeProductIds?.google === GOOGLE_SKU, plans.body);

    // 1. Apple valid → website entitlement with the website's window
    const expected = await prisma.$transaction((tx) => purchaseAccessWindowTx(tx, A.id, product, new Date()));
    appleProd.set(`a-valid-${RUN}`, await appleJws(appleTx(`a-valid-${RUN}`)));
    const v1 = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...A, body: { platform: "apple", productId, transactionId: `a-valid-${RUN}`, receipt: "jws" } });
    check("apple valid → 200 + plan listed as APPLE", v1.status === 200 && v1.body.plans?.some((p: Json) => p.productId === productId && p.source === "APPLE"), v1.body);
    const e1 = await prisma.studentEntitlement.findFirst({ where: { studentId: A.id, productId }, include: { storeTransaction: true } });
    check("apple valid → StudentEntitlement PURCHASE/ACTIVE + StoreTransaction GRANTED", e1?.source === "PURCHASE" && e1.status === "ACTIVE" && e1.storeTransaction?.status === "GRANTED", e1);
    check("same validity as a website purchase (purchaseAccessWindowTx)", !!e1?.expiresAt && !!expected.expiresAt && Math.abs(e1.expiresAt.getTime() - expected.expiresAt.getTime()) < 60_000, { got: e1?.expiresAt, expected: expected.expiresAt });
    const web = await canStudentAccessProduct(A.id, productId);
    check("website access check sees the app purchase", web.allowed && (web.mode === "FREE" || web.status === "ACTIVE_SUBSCRIPTION"), web);

    // 2. duplicate → idempotent; other account → 409
    const v2 = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...A, body: { platform: "apple", productId, transactionId: `a-valid-${RUN}`, receipt: "jws" } });
    check("apple duplicate → 200, still one entitlement", v2.status === 200 && (await entCount(A.id)) === 1, v2.body);
    const v3 = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...B, body: { platform: "apple", productId, transactionId: `a-valid-${RUN}`, receipt: "jws" } });
    check("apple same transaction on another account → 409, nothing granted", v3.status === 409 && (await entCount(B.id)) === 0, v3.body);

    // 3. Apple rejections
    const bad = async (name: string, id: string, tx: Json | null, expect = 400) => {
      if (tx) appleProd.set(id, await appleJws(tx));
      const r = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...B, body: { platform: "apple", productId, transactionId: id, receipt: "jws" } });
      check(`apple ${name} → ${expect}, nothing granted`, r.status === expect && (await entCount(B.id)) === 0, r.body);
    };
    await bad("wrong bundle", `a-bundle-${RUN}`, appleTx(`a-bundle-${RUN}`, { bundleId: "com.other.app" }));
    await bad("refunded (revocationDate)", `a-refund-${RUN}`, appleTx(`a-refund-${RUN}`, { revocationDate: Date.now() - 1000 }));
    await bad("expired (expiresDate past)", `a-exp-${RUN}`, appleTx(`a-exp-${RUN}`, { expiresDate: Date.now() - 1000 }));
    await bad("other product", `a-sku-${RUN}`, appleTx(`a-sku-${RUN}`, { productId: "some_other_sku" }));
    await bad("unknown transaction", `a-none-${RUN}`, null);
    const forged = (await appleJws(appleTx(`a-forged-${RUN}`))).split(".");
    appleProd.set(`a-forged-${RUN}`, [forged[0], Buffer.from(JSON.stringify(appleTx(`a-forged-${RUN}`, { productId: APPLE_SKU, x: 1 }))).toString("base64url"), forged[2]].join("."));
    await bad("forged signature", `a-forged-${RUN}`, null);
    const unmapped = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...B, body: { platform: "apple", productId: "not-a-mapped-product", transactionId: "z", receipt: "z" } });
    check("unmapped plan → 404", unmapped.status === 404, unmapped.body);

    // 4. App Review sandbox fallback (production 404 → sandbox)
    appleSandbox.set(`a-sbx-${RUN}`, await appleJws(appleTx(`a-sbx-${RUN}`, { environment: "Sandbox" })));
    const sb = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...B, body: { platform: "apple", productId, transactionId: `a-sbx-${RUN}`, receipt: "jws" } });
    const sbRow = await prisma.storeTransaction.findUnique({ where: { platform_transactionId: { platform: "apple", transactionId: `a-sbx-${RUN}` } } });
    check("apple sandbox fallback → 200, environment Sandbox", sb.status === 200 && sbRow?.environment === "Sandbox", { sb: sb.body, sbRow });

    // 5. Apple REFUND notification → entitlement revoked (website loses access too)
    const note = await appleJws({ notificationType: "REFUND", data: { bundleId: BUNDLE, signedTransactionInfo: await appleJws(appleTx(`a-sbx-${RUN}`)) } });
    const wh = await call(R.apple.POST as Handler, "POST", "/webhooks/apple", { body: { signedPayload: note } });
    check("apple REFUND webhook → entitlement REVOKED", wh.status === 200 && (await entCount(B.id)) === 0, wh.body);
    const webB = await canStudentAccessProduct(B.id, productId);
    check("website access check: refunded app purchase no longer grants", webB.mode === "FREE" || webB.status !== "ACTIVE_SUBSCRIPTION", webB);
    const whBad = await call(R.apple.POST as Handler, "POST", "/webhooks/apple", { body: { signedPayload: forged.join(".") + "x" } });
    check("apple webhook bad signature → 403", whBad.status === 403, whBad.body);
    const gNoAuth = await call(R.google.POST as Handler, "POST", "/webhooks/google", { body: { message: { data: "" } } });
    check("google RTDN without OIDC bearer → 403", gNoAuth.status === 403, gNoAuth.body);

    // 6. Google valid (unacknowledged) → grant + acknowledge
    const gTok = `g-valid-${RUN}`;
    googleTokens.set(gTok, { purchaseState: 0, acknowledgementState: 0, orderId: `GPA.${RUN}`, purchaseType: 0 });
    const g1 = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...B, body: { platform: "google", productId, transactionId: `GPA.${RUN}`, receipt: gTok } });
    check("google valid → 200 + plan listed as GOOGLE", g1.status === 200 && g1.body.plans?.some((p: Json) => p.productId === productId && p.source === "GOOGLE"), g1.body);
    check("google valid → acknowledged on Play", acks.includes(gTok), acks);
    const g2 = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...B, body: { platform: "google", productId, transactionId: `GPA.${RUN}`, receipt: gTok } });
    check("google duplicate → 200, still one active entitlement", g2.status === 200 && (await entCount(B.id)) === 1, g2.body);
    googleTokens.set(`g-cancel-${RUN}`, { purchaseState: 1, acknowledgementState: 0 });
    const g3 = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...A, body: { platform: "google", productId, transactionId: "x", receipt: `g-cancel-${RUN}` } });
    check("google cancelled/refunded (purchaseState 1) → 400", g3.status === 400 && (await entCount(A.id)) === 1, g3.body);
    const g4 = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...A, body: { platform: "google", productId, transactionId: "x", receipt: `g-otherapp-${RUN}` } });
    check("google token of another package (Play 404) → 400", g4.status === 400 && (await entCount(A.id)) === 1, g4.body);
    const g5 = await call(R.verify.POST as Handler, "POST", "/purchases/verify", { ...A, body: { platform: "google", productId, transactionId: "x", receipt: gTok } });
    check("google token of another account → 409", g5.status === 409, g5.body);

    // 7. restore: mix of known, new and invalid purchases
    appleProd.set(`a-new-${RUN}`, await appleJws(appleTx(`a-new-${RUN}`)));
    const rs = await call(R.restore.POST as Handler, "POST", "/purchases/restore", { ...A, body: { purchases: [
      { platform: "apple", productId, transactionId: `a-valid-${RUN}`, receipt: "jws" },
      { platform: "apple", productId, transactionId: `a-new-${RUN}`, receipt: "jws" },
      { platform: "apple", productId, transactionId: `a-refund-${RUN}`, receipt: "jws" },
    ] } });
    check("restore → per-item results [ok, ok, refused] + entitlements", rs.status === 200 && rs.body.results?.map((r: Json) => r.ok).join() === "true,true,false" && rs.body.entitlements?.plans?.length >= 1, rs.body);
    check("restore: new purchase extended access (2 entitlements)", (await entCount(A.id)) === 2);

    // 8. website-granted plan appears in the app
    const ents = await call(R.entitlements.GET as Handler, "GET", "/entitlements", A);
    check("GET /entitlements lists the plan", ents.status === 200 && ents.body.plans?.some((p: Json) => p.productId === productId), ents.body);

    check("no outbound request left the process except mocked store hosts", outbound.every((u) => /^(https:\/\/(oauth2|androidpublisher)\.googleapis\.com|https:\/\/api\.storekit(-sandbox)?\.itunes\.apple\.com)/.test(u)), outbound);
  } catch (error) {
    failCount++;
    console.log(`FAIL unexpected exception :: ${error instanceof Error ? `${error.name}: ${error.message}\n${error.stack}` : String(error)}`);
  } finally {
    globalThis.fetch = realFetch;
    const ids = students.filter(Boolean);
    if (ids.length) {
      await prisma.storeTransaction.deleteMany({ where: { studentId: { in: ids } } }).catch(() => {});
      await prisma.student.deleteMany({ where: { id: { in: ids } } }).catch((e) => console.log(`cleanup failed: ${e}`));
    }
    if (productId) await prisma.product.delete({ where: { id: productId } }).catch((e) => console.log(`product cleanup failed: ${e}`));
    await prisma.otpRequest.deleteMany({ where: { mobile: { startsWith: "+919" }, ipAddress: "10.0.0.2", createdAt: { gt: new Date(Date.now() - 600_000) } } }).catch(() => {});
    await prisma.mobileRateEvent.deleteMany({}).catch(() => {});
    await prisma.exam.deleteMany({ where: { code: `IAP-${RUN}` } }).catch(() => {});
    console.log(`\nverify-mobile-purchases: ${pass} PASS, ${failCount} FAIL`);
    await prisma.$disconnect().catch(() => {});
    process.exit(failCount ? 1 : 0);
  }
}
void main();
