/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- verify script: loose JSON bodies, discarded clone fields */
/**
 * MOBILE admin (Admin → Mobile App = status + versions only): Setting "mobile.app" merge-save,
 * legacy app-only feature switches ignored (one platform: website settings decide),
 * website settings untouched, non-admin cannot save. Synthetic scratch DB only; restores
 * "mobile.app" and removes its own student/audit rows at the end.
 *   . /root/mts-scratch/mobile-env.sh
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-mobile-admin.ts
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import argon2 from "argon2";

if (!/\/mts_mobile_flows(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL must be the synthetic scratch DB mts_mobile_flows.");
  process.exit(2);
}
for (const k of Object.keys(process.env)) if (/^(MSG91_|SMS_|MOBILE_STORE_|MOBILE_PUSH|EXPO_|APPLE_IAP_|GOOGLE_PLAY_|OPENROUTER|ANTHROPIC|OPENAI|GEMINI|OLLAMA)/.test(k)) delete process.env[k];

const EXAM = "cmxfhpfrp00003mkzrx2h6gaq";
const FREE_MOCK = "cmxfhpg10008r3mkzjh7l6ob4";
const RUN = randomBytes(3).toString("hex");
let pass = 0, failCount = 0;
function check(name: string, cond: unknown, detail?: unknown) {
  if (cond) { pass++; console.log(`PASS ${name}`); } else { failCount++; console.log(`FAIL ${name}${detail === undefined ? "" : ` :: ${JSON.stringify(detail).slice(0, 400)}`}`); }
}
type Json = Record<string, any>;
type Handler = (req: Request, ctx?: { params?: Promise<any> }) => Promise<Response>;

async function main() {
  const started = new Date();
  const { prisma } = await import("@/lib/prisma");
  const { MOBILE_SETTING_KEY, clearMobileConfigCache } = await import("@/lib/mobile/config");
  const { saveMobileAppSettings, getMobileAppOverview, MobileAppSettingsError } = await import("@/lib/mobile/admin");
  const { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS } = await import("@/lib/permissions");
  const R = {
    config: await import("@/app/api/mobile/v1/config/route"),
    otpSend: await import("@/app/api/mobile/v1/auth/otp/send/route"),
    otpVerify: await import("@/app/api/mobile/v1/auth/otp/verify/route"),
    otpWhatsapp: await import("@/app/api/mobile/v1/auth/otp/whatsapp/route"),
    google: await import("@/app/api/mobile/v1/auth/google/route"),
    password: await import("@/app/api/mobile/v1/auth/password/route"),
    resetSend: await import("@/app/api/mobile/v1/auth/password-reset/send/route"),
    resetVerify: await import("@/app/api/mobile/v1/auth/password-reset/verify/route"),
    resetComplete: await import("@/app/api/mobile/v1/auth/password-reset/complete/route"),
    register: await import("@/app/api/mobile/v1/auth/register/route"),
    examEnroll: await import("@/app/api/mobile/v1/exams/[id]/enroll/route"),
    liveEnroll: await import("@/app/api/mobile/v1/tests/[kind]/[id]/enroll/route"),
    attempts: await import("@/app/api/mobile/v1/attempts/route"),
    saved: await import("@/app/api/mobile/v1/saved/route"),
    setSaved: await import("@/app/api/mobile/v1/questions/[id]/saved/route"),
    analytics: await import("@/app/api/mobile/v1/analytics/route"),
    leaderboard: await import("@/app/api/mobile/v1/leaderboard/route"),
    push: await import("@/app/api/mobile/v1/push-tokens/route"),
    pVerify: await import("@/app/api/mobile/v1/purchases/verify/route"),
    pRestore: await import("@/app/api/mobile/v1/purchases/restore/route"),
  };
  const created: string[] = [];
  const mobiles: string[] = [];
  const original = await prisma.setting.findUnique({ where: { key: MOBILE_SETTING_KEY } });
  const websiteSnapshot = async () =>
    JSON.stringify((await prisma.setting.findMany({ where: { key: { not: MOBILE_SETTING_KEY } }, orderBy: { key: "asc" } })).map((s) => [s.key, s.value, s.updatedAt]));
  const mobileValue = async () => ((await prisma.setting.findUnique({ where: { key: MOBILE_SETTING_KEY } }))?.value ?? null) as Json | null;

  async function call(h: Handler, method: string, path: string, opts: { token?: string; installId?: string; body?: unknown; params?: Json } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json", "x-app-version": "1.0.0", "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.3.3` };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.installId) headers["x-install-id"] = opts.installId;
    const res = await h(new Request(`http://localhost/api/mobile/v1${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), { params: Promise.resolve(opts.params ?? {}) });
    return { status: res.status, body: (await res.json()) as Json };
  }
  const device = (tag: string) => ({ installId: `verify_${RUN}_admin_${tag}`, platform: "android", model: "V", osVersion: "14", appVersion: "1.0.0" });
  async function login(tag: string) {
    const digits = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    mobiles.push(`+91${digits}`);
    await prisma.otpRequest.create({ data: { mobile: `+91${digits}`, purpose: "REGISTER", otpHash: await argon2.hash("123456"), expiresAt: new Date(Date.now() + 300_000), ipAddress: "10.0.0.1", maxAttempts: 5 } });
    const r = await call(R.otpVerify.POST, "POST", "/auth/otp/verify", { body: { mobile: digits, code: "123456", purpose: "register", name: `Verify ${RUN}`, device: device(tag) } });
    const id = r.body.student?.id as string;
    if (id) created.push(id);
    return { id, as: { token: r.body.tokens?.accessToken as string, installId: device(tag).installId } };
  }

  try {
    // Seed keys the admin form does not own: they must survive every save.
    await prisma.setting.upsert({
      where: { key: MOBILE_SETTING_KEY },
      create: { key: MOBILE_SETTING_KEY, value: { storeProducts: { p1: { google: "g.p1" } }, googleClientIds: { android: "a1,a2", web: "w1" }, minSupportedVersion: "1.0.0", latestVersion: "1.0.0", customKey: 7 } },
      update: { value: { storeProducts: { p1: { google: "g.p1" } }, googleClientIds: { android: "a1,a2", web: "w1" }, minSupportedVersion: "1.0.0", latestVersion: "1.0.0", customKey: 7 } },
    });
    clearMobileConfigCache();
    const A = await login("a");
    check("login ok", !!A.id && !!A.as.token, A);
    const en = await call(R.examEnroll.POST as Handler, "POST", `/exams/${EXAM}/enroll`, { ...A.as, params: { id: EXAM }, body: {} });
    check("exam enroll ok", en.status === 200, en.body);
    const web0 = await websiteSnapshot();

    // ── no app-only switches: a legacy stored "features" (all off) has NO effect (owner rule 2026-12-11) ──
    const legacy = { ...((await mobileValue()) ?? {}), features: { analytics: false, savedQuestions: false, leaderboard: false, aiExplanation: false, aiVariants: false, liveCbt: false, passwordLogin: false, storePurchases: false } };
    await prisma.setting.update({ where: { key: MOBILE_SETTING_KEY }, data: { value: legacy } });
    clearMobileConfigCache();
    await saveMobileAppSettings({ latestVersion: "1.0.1" }, undefined);
    const v1 = await mobileValue();
    check("merge: storeProducts / googleClientIds / versions / unknown key kept", v1?.storeProducts?.p1?.google === "g.p1" && v1?.googleClientIds?.android === "a1,a2" && v1?.googleClientIds?.web === "w1" && v1?.minSupportedVersion === "1.0.0" && v1?.customKey === 7, v1);
    check("website Setting rows untouched (value + updatedAt)", (await websiteSnapshot()) === web0);
    const audit = await prisma.auditLog.findFirst({ where: { action: "MOBILE_APP_SETTINGS_SAVED", entityId: MOBILE_SETTING_KEY, createdAt: { gte: started } }, orderBy: { createdAt: "desc" } });
    check("audit row written with changed keys", Array.isArray((audit?.metadata as Json)?.changed) && (audit?.metadata as Json).changed.includes("latestVersion=1.0.1"), audit?.metadata);
    const cfg = await call(R.config.GET as Handler, "GET", "/config");
    const f = cfg.body.features ?? {};
    check("/config: legacy app switches ignored (website settings decide)", cfg.status === 200 && ["savedQuestions", "analytics", "leaderboard", "aiExplanation", "aiVariants", "liveCbt"].every((k) => f[k] === true), f);

    const otpBody = (purpose: string) => ({ mobile: "9000000001", device: device("x"), purpose });
    const cases: [string, () => Promise<{ status: number; body: Json }>][] = [
      ["googleLogin: POST /auth/google", () => call(R.google.POST as Handler, "POST", "/auth/google", { body: { idToken: "x", device: device("g") } })],
      ["otpLogin: POST /auth/otp/send", () => call(R.otpSend.POST as Handler, "POST", "/auth/otp/send", { body: otpBody("login") })],
      ["otpLogin: POST /auth/otp/verify", () => call(R.otpVerify.POST as Handler, "POST", "/auth/otp/verify", { body: { ...otpBody("login"), code: "123456" } })],
      ["otpLogin: POST /auth/otp/whatsapp", () => call(R.otpWhatsapp.POST as Handler, "POST", "/auth/otp/whatsapp", { body: otpBody("login") })],
      ["registration: POST /auth/otp/send purpose register", () => call(R.otpSend.POST as Handler, "POST", "/auth/otp/send", { body: { ...otpBody("register"), name: "X" } })],
      ["registration: POST /auth/register", () => call(R.register.POST as Handler, "POST", "/auth/register", { body: {} })],
      ["passwordLogin: POST /auth/password", () => call(R.password.POST as Handler, "POST", "/auth/password", { body: {} })],
      ["passwordLogin: POST /auth/password-reset/send", () => call(R.resetSend.POST as Handler, "POST", "/auth/password-reset/send", { body: {} })],
      ["passwordLogin: POST /auth/password-reset/verify", () => call(R.resetVerify.POST as Handler, "POST", "/auth/password-reset/verify", { body: {} })],
      ["passwordLogin: POST /auth/password-reset/complete", () => call(R.resetComplete.POST as Handler, "POST", "/auth/password-reset/complete", { body: {} })],
      ["liveCbt: POST /tests/LIVE/:id/enroll", () => call(R.liveEnroll.POST as Handler, "POST", `/tests/LIVE/${FREE_MOCK}/enroll`, { ...A.as, params: { kind: "LIVE", id: FREE_MOCK }, body: {} })],
      ["liveCbt: POST /attempts kind LIVE", () => call(R.attempts.POST as Handler, "POST", "/attempts", { ...A.as, body: { kind: "LIVE", testId: FREE_MOCK } })],
      ["savedQuestions: GET /saved", () => call(R.saved.GET as Handler, "GET", "/saved", A.as)],
      ["savedQuestions: PUT /questions/:id/saved", () => call(R.setSaved.PUT as Handler, "PUT", "/questions/q1/saved", { ...A.as, params: { id: "q1" }, body: { saved: true } })],
      ["analytics: GET /analytics", () => call(R.analytics.GET as Handler, "GET", "/analytics", A.as)],
      ["leaderboard: GET /leaderboard", () => call(R.leaderboard.GET as Handler, "GET", "/leaderboard?testKind=MOCK&testId=x", A.as)],
      ["push: POST /push-tokens", () => call(R.push.POST as Handler, "POST", "/push-tokens", { ...A.as, body: {} })],
      ["storePurchases: POST /purchases/verify", () => call(R.pVerify.POST as Handler, "POST", "/purchases/verify", { ...A.as, body: {} })],
      ["storePurchases: POST /purchases/restore", () => call(R.pRestore.POST as Handler, "POST", "/purchases/restore", { ...A.as, body: {} })],
    ];
    for (const [name, run] of cases) {
      const r = await run();
      check(`no app switch → never 503 NOT_AVAILABLE · ${name}`, !(r.status === 503 && r.body.error?.code === "NOT_AVAILABLE"), r);
    }
    const an = await call(R.analytics.GET as Handler, "GET", "/analytics", A.as);
    const sv = await call(R.saved.GET as Handler, "GET", "/saved", A.as);
    check("/analytics and /saved answer 200", an.status === 200 && sv.status === 200, { an: an.status, sv: sv.status });

    // ── Navigation Management (Tests tabs + bottom nav; one config for Android + iOS) ──
    clearMobileConfigCache();
    const navDefault = (await call(R.config.GET as Handler, "GET", "/config")).body.navigation;
    check("nav: defaults when nothing stored (5 tests tabs incl. RESULTS; Home/Tests/Performance/Profile)",
      JSON.stringify(navDefault?.testTabs) === JSON.stringify(["MOCK", "SUBJECT", "PYQ", "LIVE", "RESULTS"]) && JSON.stringify(navDefault?.bottomTabs?.map((b: Json) => b.key)) === JSON.stringify(["home", "tests", "performance", "profile"]), navDefault);
    await saveMobileAppSettings({ navigation: { testTabs: [{ key: "PYQ", enabled: true }, { key: "RESULTS", enabled: false }, { key: "BOGUS", enabled: true }, { key: "MOCK", enabled: true }] } }, undefined);
    await saveMobileAppSettings({ navigation: { bottomTabs: [{ key: "profile", enabled: false, label: "  Me  " }, { key: "performance", enabled: false }, { key: "home", enabled: true, label: "x".repeat(40) }] } }, undefined);
    const nav = (await call(R.config.GET as Handler, "GET", "/config")).body.navigation;
    check("nav: tests tabs in admin order, disabled RESULTS hidden, unknown key dropped, missing appended", JSON.stringify(nav?.testTabs) === JSON.stringify(["PYQ", "MOCK", "SUBJECT", "LIVE"]), nav?.testTabs);
    check("nav: bottom order + trimmed/capped labels; essential Profile cannot be disabled; Performance hidden; Tests appended",
      JSON.stringify(nav?.bottomTabs) === JSON.stringify([{ key: "profile", label: "Me" }, { key: "home", label: "x".repeat(20) }, { key: "tests", label: "Tests" }]), nav?.bottomTabs);
    await saveMobileAppSettings({ navigation: { testTabs: ["MOCK", "SUBJECT", "PYQ", "LIVE", "RESULTS"].map((key) => ({ key, enabled: false })) } }, undefined);
    check("nav: all tests tabs off → first stays on (never an empty Tests screen)", JSON.stringify((await call(R.config.GET as Handler, "GET", "/config")).body.navigation?.testTabs) === JSON.stringify(["MOCK"]));
    const navAudit = await prisma.auditLog.findFirst({ where: { action: "MOBILE_APP_SETTINGS_SAVED", entityId: MOBILE_SETTING_KEY, createdAt: { gte: started } }, orderBy: { createdAt: "desc" } });
    check("nav: audit row names the changed section", ((navAudit?.metadata as Json)?.changed ?? []).includes("navigation.testTabs"), navAudit?.metadata);
    check("nav: website Setting rows untouched", (await websiteSnapshot()) === web0);
    const { orderByPositions } = await import("@/lib/mobile/navigation");
    const form = (moves: Record<string, number>) => orderByPositions(["MOCK", "SUBJECT", "PYQ", "LIVE", "RESULTS"].map((key, i) => ({ key, cur: i + 1, pos: moves[key] ?? i + 1 }))).map((x) => x.key).join(",");
    check("nav form: moving Results to position 1 puts it first (moved item wins a tie)", form({ RESULTS: 1 }) === "RESULTS,MOCK,SUBJECT,PYQ,LIVE", form({ RESULTS: 1 }));
    check("nav form: moving Full Mocks to 3 places it third", form({ MOCK: 3 }) === "SUBJECT,PYQ,MOCK,LIVE,RESULTS", form({ MOCK: 3 }));
    check("nav form: two moves (Results→1, PYQ→5) both land where chosen", form({ RESULTS: 1, PYQ: 5 }) === "RESULTS,MOCK,SUBJECT,LIVE,PYQ", form({ RESULTS: 1, PYQ: 5 }));
    await prisma.setting.update({ where: { key: MOBILE_SETTING_KEY }, data: { value: { ...((await mobileValue()) ?? {}), navigation: undefined } } });
    clearMobileConfigCache();

    // ── google ids / versions merge ──
    await saveMobileAppSettings({ googleClientIds: { android: "", ios: "ios-x" }, minSupportedVersion: "1.2.0", latestVersion: "1.3.0" }, undefined);
    const v2 = await mobileValue();
    check("ids: android cleared, ios set, web untouched; storeProducts/customKey kept", v2?.googleClientIds?.android === undefined && v2?.googleClientIds?.ios === "ios-x" && v2?.googleClientIds?.web === "w1" && v2?.storeProducts?.p1 && v2?.customKey === 7, v2);
    const cfg3 = await call(R.config.GET as Handler, "GET", "/config");
    check("/config shows new versions + ios id", cfg3.body.minSupportedVersion === "1.2.0" && cfg3.body.latestVersion === "1.3.0" && cfg3.body.googleClientIds?.ios === "ios-x", cfg3.body);
    const old = await call(R.saved.GET as Handler, "GET", "/saved", A.as); // header x-app-version 1.0.0 < 1.2.0
    check("force update: app 1.0.0 below min 1.2.0 → 426 UPGRADE_REQUIRED", old.status === 426, old);
    let refused = false;
    try { await saveMobileAppSettings({ minSupportedVersion: "1.2" }, undefined); } catch (e) { refused = e instanceof MobileAppSettingsError; }
    check("invalid version refused, nothing written", refused && (await mobileValue())?.minSupportedVersion === "1.2.0");
    await saveMobileAppSettings({ minSupportedVersion: "1.0.0" }, undefined);
    // QA25 P2-1: saving the form with blank version fields keeps the env fallback (nothing frozen).
    process.env.MOBILE_MIN_VERSION = "0.9.0"; process.env.MOBILE_LATEST_VERSION = "0.9.5";
    await saveMobileAppSettings({ minSupportedVersion: "", latestVersion: "" }, undefined);
    const vBlank = await mobileValue();
    clearMobileConfigCache();
    const cfgEnv = await call(R.config.GET as Handler, "GET", "/config");
    check("P2-1: blank version fields → no stored value, /config uses env defaults", vBlank?.minSupportedVersion === undefined && vBlank?.latestVersion === undefined && cfgEnv.body.minSupportedVersion === "0.9.0" && cfgEnv.body.latestVersion === "0.9.5", { vBlank, c: [cfgEnv.body.minSupportedVersion, cfgEnv.body.latestVersion] });
    delete process.env.MOBILE_MIN_VERSION; delete process.env.MOBILE_LATEST_VERSION;
    await saveMobileAppSettings({ minSupportedVersion: "1.0.0" }, undefined);

    // ── non-admin cannot save ──
    // The action imports next-auth (lib/rbac), which cannot load in a script: same static RBAC check as verify-backup / verify-coupon-creator.
    check("only MASTER_ADMIN holds SETTINGS_MANAGE (FULL_ADMIN + TEACHER cannot save)", !DEFAULT_ROLE_PERMISSIONS.FULL_ADMIN.includes(PERMISSIONS.SETTINGS_MANAGE) && !DEFAULT_ROLE_PERMISSIONS.TEACHER.includes(PERMISSIONS.SETTINGS_MANAGE));
    const src = readFileSync("app/admin/(dashboard)/mobile-app/actions.ts", "utf8");
    check("action checks SETTINGS_MANAGE before any save and stops on refusal", src.indexOf("requirePermission(PERMISSIONS.SETTINGS_MANAGE)") > 0 && src.indexOf("requirePermission(") < src.indexOf("await saveMobileAppSettings(") && /catch \{\s*redirect\(`\$\{PAGE\}\?error=forbidden`\);/.test(src));
    const writers = ["app", "lib"].flatMap((d) => execSync(`grep -rl "saveMobileAppSettings" ${d}`, { encoding: "utf8" }).trim().split("\n"));
    check("saveMobileAppSettings is only called from the admin action", writers.sort().join(",") === "app/admin/(dashboard)/mobile-app/actions.ts,lib/mobile/admin.ts", writers);
    const page = readFileSync("app/admin/(dashboard)/mobile-app/page.tsx", "utf8");
    check("page shows RestrictedCard without SETTINGS_MANAGE", /includes\(PERMISSIONS\.SETTINGS_MANAGE\)\)+ return <RestrictedCard/.test(page));
    check("website Setting rows still untouched at the end", (await websiteSnapshot()) === web0);

    // ── overview (aggregates only) ──
    const ov = await getMobileAppOverview();
    check("overview: DB + /config self-check OK, counts numeric", ov.health.db.ok && ov.health.config.ok && typeof ov.usage.sessions24h === "number" && ov.usage.sessions24h >= 1, ov.usage);
    check("overview: sees this android app device (1.0.0)", ov.usage.devices30d.android >= 1 && ov.usage.versions.some(([k]) => k === "Android 1.0.0"), ov.usage.versions);
    // ── App status overview (lib/mobile/overview.ts): synthetic iOS devices on A, removed with A ──
    const { getAppStatusOverview } = await import("@/lib/mobile/overview");
    const before = await getAppStatusOverview();
    const ua = (v: string) => `MockTestSeriesApp/${v} (iOS 17; Verify)`;
    await prisma.studentDevice.createMany({
      data: [
        { studentId: A.id, deviceHash: `verify_${RUN}_ios_old`, displayName: "V", deviceType: "MOBILE", browser: "MockTestSeries app", userAgent: ua("0.9.0") },
        { studentId: A.id, deviceHash: `verify_${RUN}_ios_new`, displayName: "V", deviceType: "MOBILE", browser: "MockTestSeries app", userAgent: ua("9.9.9") },
        { studentId: A.id, deviceHash: `verify_${RUN}_ios_gone`, displayName: "V", deviceType: "MOBILE", browser: "MockTestSeries app", userAgent: ua("9.9.9"), active: false },
      ],
    });
    const st = await getAppStatusOverview();
    check("app status: min version from config (1.0.0)", st.minSupportedVersion === "1.0.0", st.minSupportedVersion);
    check("app status: iOS installs +3, active +2", st.ios.installs - before.ios.installs === 3 && st.ios.active30d - before.ios.active30d === 2, { before: before.ios, st: st.ios });
    check("app status: 0.9.0 counted below minimum (+1), revoked device not counted", st.ios.belowMin - before.ios.belowMin === 1, st.ios);
    const v999 = st.ios.versions.find(([v]) => v === "9.9.9");
    check("app status: per-version active/installs (9.9.9 = 1/2), newest first", !!v999 && v999[1] - (before.ios.versions.find(([v]) => v === "9.9.9")?.[1] ?? 0) === 1 && v999[2] - (before.ios.versions.find(([v]) => v === "9.9.9")?.[2] ?? 0) === 2 && st.ios.versions[0][0] === "9.9.9", st.ios.versions);
    check("app status: android unaffected, sees A's 1.0.0 device, lastSeen set", st.android.installs === before.android.installs && st.android.versions.some(([v]) => v === "1.0.0") && !!st.android.lastSeenAt && !!st.ios.lastSeenAt, st.android);
    check("app status: build number + client errors reported as not collected; no ids", !st.buildNumberCollected && !st.clientErrorsCollected && !JSON.stringify(st).includes(A.id));
    await prisma.studentDevice.deleteMany({ where: { deviceHash: { startsWith: `verify_${RUN}_ios_` } } });
    check("overview: no ids / names in the payload", !JSON.stringify(ov.usage).includes(A.id) && !JSON.stringify(ov.usage).includes("Verify"));
  } finally {
    if (original) await prisma.setting.update({ where: { key: MOBILE_SETTING_KEY }, data: { value: original.value as object } });
    else await prisma.setting.deleteMany({ where: { key: MOBILE_SETTING_KEY } });
    clearMobileConfigCache();
    await prisma.auditLog.deleteMany({ where: { action: "MOBILE_APP_SETTINGS_SAVED", actorId: null, createdAt: { gte: started } } }).catch(() => {});
    if (created.length) await prisma.student.deleteMany({ where: { id: { in: created } } }).catch((e) => console.log(`cleanup failed: ${e}`));
    await prisma.otpRequest.deleteMany({ where: { mobile: { in: mobiles } } }).catch(() => {});
    await prisma.mobileRateEvent.deleteMany({}).catch(() => {});
  }
  console.log(`\n${pass} passed, ${failCount} failed`);
  await prisma.$disconnect();
  process.exit(failCount ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
