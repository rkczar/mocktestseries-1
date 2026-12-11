/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- verify script: loose JSON bodies, discarded clone fields */
/**
 * MOBILE API v1 — end-to-end verification against the SYNTHETIC scratch DB.
 *
 * Calls the real Next route handlers (app/api/mobile/v1/**) with plain
 * `new Request(...)` objects: auth (OTP, refresh rotation + reuse, suspension,
 * device revocation, Google rejection paths with a local JWKS), the CBT engine
 * adapters (exam-mode payload, seq ordering, cross-platform web/mobile,
 * OTHER_DEVICE, deadline, idempotent submit, practice reveal, result hold),
 * premium refusal and the disabled store verifier. Creates its own students
 * and removes them at the end. Never sends an SMS (OtpRequest rows are made
 * the way lib/otp.ts makes them).
 *
 *   . /root/mts-scratch/mobile-env.sh
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-mobile-api.ts
 */
import { randomBytes, randomUUID } from "node:crypto";
import argon2 from "argon2";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";

if (!/\/mts_mobile_flows(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL must be the synthetic scratch DB mts_mobile_flows.");
  process.exit(2);
}
// Never reach a real SMS / Google / store provider from a test process.
for (const k of Object.keys(process.env)) if (/^(MSG91_|SMS_|MOBILE_STORE_|APPLE_IAP_|GOOGLE_PLAY_|OPENROUTER|ANTHROPIC|OPENAI|GEMINI|GOOGLE_AI|OLLAMA)/.test(k)) delete process.env[k];
process.env.GOOGLE_CLIENT_ID = "verify-web.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "verify-secret";
process.env.MOBILE_GOOGLE_CLIENT_IDS = JSON.stringify({ android: "verify-android.apps.googleusercontent.com" });

const EXAM = "cmxfhpfrp00003mkzrx2h6gaq";
const FREE_MOCK = "cmxfhpg10008r3mkzjh7l6ob4";
const PAID_MOCK = "cmxfhpg1a00923mkzqw8xq4es";
const PRODUCT = "cmxfhpg1p009o3mkzvirec9v9";
const RUN = randomBytes(3).toString("hex");

let pass = 0;
let failCount = 0;
function check(name: string, cond: unknown, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`PASS ${name}`);
  } else {
    failCount++;
    console.log(`FAIL ${name}${detail === undefined ? "" : ` :: ${JSON.stringify(detail).slice(0, 400)}`}`);
  }
}

type Json = Record<string, any>;
type Handler = (req: Request, ctx?: { params?: Promise<any> }) => Promise<Response>;

async function main() {
  const { prisma } = await import("@/lib/prisma");
  const { startMockTestAttempt, saveAnswer, submitAttempt } = await import("@/lib/test-attempt");
  const { getOwnedAttempt } = await import("@/lib/student-data");
  const { revokeStudentDevice, logoutAllStudentSessions } = await import("@/lib/student-devices");
  const { setGoogleKeySetForTests } = await import("@/lib/mobile/google");
  const { mobileDeviceHash } = await import("@/lib/mobile/auth");
  const { hashToken } = await import("@/lib/device-cookie");
  const R = {
    config: await import("@/app/api/mobile/v1/config/route"),
    otpVerify: await import("@/app/api/mobile/v1/auth/otp/verify/route"),
    google: await import("@/app/api/mobile/v1/auth/google/route"),
    password: await import("@/app/api/mobile/v1/auth/password/route"),
    register: await import("@/app/api/mobile/v1/auth/register/route"),
    resetSend: await import("@/app/api/mobile/v1/auth/password-reset/send/route"),
    resetVerify: await import("@/app/api/mobile/v1/auth/password-reset/verify/route"),
    resetComplete: await import("@/app/api/mobile/v1/auth/password-reset/complete/route"),
    refresh: await import("@/app/api/mobile/v1/auth/refresh/route"),
    logout: await import("@/app/api/mobile/v1/auth/logout/route"),
    me: await import("@/app/api/mobile/v1/me/route"),
    devices: await import("@/app/api/mobile/v1/me/devices/route"),
    exams: await import("@/app/api/mobile/v1/exams/route"),
    dashboard: await import("@/app/api/mobile/v1/dashboard/route"),
    tests: await import("@/app/api/mobile/v1/tests/route"),
    testDetail: await import("@/app/api/mobile/v1/tests/[kind]/[id]/route"),
    attempts: await import("@/app/api/mobile/v1/attempts/route"),
    attempt: await import("@/app/api/mobile/v1/attempts/[id]/route"),
    answers: await import("@/app/api/mobile/v1/attempts/[id]/answers/route"),
    heartbeat: await import("@/app/api/mobile/v1/attempts/[id]/heartbeat/route"),
    submit: await import("@/app/api/mobile/v1/attempts/[id]/submit/route"),
    result: await import("@/app/api/mobile/v1/attempts/[id]/result/route"),
    review: await import("@/app/api/mobile/v1/attempts/[id]/review/route"),
    entitlements: await import("@/app/api/mobile/v1/entitlements/route"),
    plans: await import("@/app/api/mobile/v1/plans/route"),
    purchase: await import("@/app/api/mobile/v1/purchases/verify/route"),
    push: await import("@/app/api/mobile/v1/push-tokens/route"),
    notifications: await import("@/app/api/mobile/v1/notifications/route"),
    notificationsRead: await import("@/app/api/mobile/v1/notifications/read/route"),
    pushPrefs: await import("@/app/api/mobile/v1/notifications/preferences/route"),
    examsActive: await import("@/app/api/mobile/v1/exams/active/route"),
    leaderboard: await import("@/app/api/mobile/v1/leaderboard/route"),
    aiExplain: await import("@/app/api/mobile/v1/ai/explain/route"),
  };

  const createdStudents: string[] = [];
  const mobiles: string[] = [];
  const extraIdentifiers: string[] = [];
  const freeMockBefore = await prisma.mockTest.findUniqueOrThrow({ where: { id: FREE_MOCK }, select: { resultReleaseMode: true, resultReleaseAt: true, availableFrom: true, availableUntil: true } });

  const ipFor = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  const install = () => `verify_${RUN}_${randomBytes(8).toString("hex")}`;
  const device = (installId: string) => ({ installId, platform: "android", model: "Verify Phone", osVersion: "14", appVersion: "1.0.0" });

  async function call(h: Handler, method: string, path: string, opts: { token?: string; installId?: string; body?: unknown; params?: Json; version?: string } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json", "x-app-version": opts.version ?? "1.0.0", "x-forwarded-for": ipFor() };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.installId) headers["x-install-id"] = opts.installId;
    const req = new Request(`http://localhost/api/mobile/v1${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
    const res = await h(req, { params: Promise.resolve(opts.params ?? {}) });
    return { status: res.status, body: (await res.json()) as Json };
  }

  /** Signs in with OTP exactly as a phone would after receiving a code (the OtpRequest row is made like lib/otp.ts). */
  async function otpLogin(installId: string, mobileDigits?: string) {
    const digits = mobileDigits ?? `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    const e164 = `+91${digits}`;
    if (!mobiles.includes(e164)) mobiles.push(e164);
    const code = String(Math.floor(100000 + Math.random() * 899999));
    // Sign-in never creates an account (AUTH-OTP-NAMELESS): a new number goes through Create Account.
    const register = (await prisma.student.count({ where: { mobile: e164 } })) === 0;
    await prisma.otpRequest.create({
      data: { mobile: e164, purpose: register ? "REGISTER" : "LOGIN", otpHash: await argon2.hash(code), expiresAt: new Date(Date.now() + 5 * 60_000), ipAddress: "10.0.0.1", maxAttempts: 5 },
    });
    const r = await call(R.otpVerify.POST, "POST", "/auth/otp/verify", { body: { mobile: digits, code, device: device(installId), purpose: register ? "register" : "login", name: `Verify ${RUN}` } });
    if (r.body.student?.id && !createdStudents.includes(r.body.student.id)) createdStudents.push(r.body.student.id);
    return { ...r, digits, e164 };
  }

  try {
    // ── config ───────────────────────────────────────────────────────────
    const cfg = await call(R.config.GET, "GET", "/config");
    check("config: 200 with minSupportedVersion + serverNow", cfg.status === 200 && typeof cfg.body.minSupportedVersion === "string" && !!cfg.body.serverNow, cfg.body);

    // QA P1 #2: lockdown is not maintenance (the app must not blank itself); the paused parts show in features.
    {
      const pc = await import("@/lib/platform-controls");
      const prev = await prisma.setting.findUnique({ where: { key: pc.PLATFORM_CONTROLS_KEY } });
      const st = pc.defaultPlatformControls();
      st.lockdown = { ...st.lockdown, on: true, until: null };
      const value = JSON.parse(JSON.stringify(st));
      await prisma.setting.upsert({ where: { key: pc.PLATFORM_CONTROLS_KEY }, update: { value }, create: { key: pc.PLATFORM_CONTROLS_KEY, value } });
      pc.bumpPlatformControlsCache();
      const lc = await call(R.config.GET, "GET", "/config");
      check("lockdown: config maintenance.active=false, otpLogin/liveCbt off", lc.body.maintenance?.active === false && lc.body.features?.otpLogin === false && lc.body.features?.liveCbt === false, lc.body);
      if (prev) await prisma.setting.update({ where: { key: pc.PLATFORM_CONTROLS_KEY }, data: { value: prev.value as object } });
      else await prisma.setting.delete({ where: { key: pc.PLATFORM_CONTROLS_KEY } });
      pc.bumpPlatformControlsCache();
    }
    const old = await call(R.me.GET as Handler, "GET", "/me");
    check("unauthenticated /me → 401 UNAUTHENTICATED", old.status === 401 && old.body.error?.code === "UNAUTHENTICATED", old.body);

    // ── OTP login → tokens → /me ─────────────────────────────────────────
    const insA = install();
    const a = await otpLogin(insA);
    check("otp verify: new account → 200 tokens + isNewStudent", a.status === 200 && !!a.body.tokens?.accessToken && !!a.body.tokens?.refreshToken && a.body.isNewStudent === true, a.body);
    const studentA = a.body.student?.id as string;
    const me = await call(R.me.GET as Handler, "GET", "/me", { token: a.body.tokens.accessToken, installId: insA });
    check("/me with access token → own profile", me.status === 200 && me.body.student?.id === studentA && me.body.student?.mobileVerified === true, me.body);
    const wrongInstall = await call(R.me.GET as Handler, "GET", "/me", { token: a.body.tokens.accessToken, installId: install() });
    check("/me with another X-Install-Id → 401", wrongInstall.status === 401, wrongInstall.body);
    const badCode = await call(R.otpVerify.POST, "POST", "/auth/otp/verify", { body: { mobile: a.digits, code: "000000", device: device(insA) } });
    check("otp verify: wrong/absent code → 4xx OTP error", badCode.status >= 400 && /OTP_/.test(badCode.body.error?.code ?? ""), badCode.body);
    const again = await otpLogin(insA, a.digits);
    check("otp verify: existing number signs in (not new)", again.status === 200 && again.body.isNewStudent === false && again.body.student?.id === studentA, again.body);
    const sessions = await prisma.studentSession.count({ where: { studentId: studentA, revokedAt: null, method: "MOBILE" } });
    check("one live MOBILE session per install (re-login replaces)", sessions === 1, sessions);
    let tokA = again.body.tokens;

    // ── refresh rotation + reuse revocation ──────────────────────────────
    const r1 = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: tokA.refreshToken, installId: insA } });
    check("refresh → new pair, rotated refresh token", r1.status === 200 && r1.body.tokens?.refreshToken && r1.body.tokens.refreshToken !== tokA.refreshToken, r1.body);
    const meAfter = await call(R.me.GET as Handler, "GET", "/me", { token: r1.body.tokens.accessToken, installId: insA });
    check("new access token works", meAfter.status === 200, meAfter.body);
    // QA P2 #5: a lost refresh response → the app retries with the just-retired token.
    const liveSession = async (sid: string) => !!(await prisma.studentSession.findFirst({ where: { id: sid, revokedAt: null } }));
    const sidA = (await prisma.mobileRetiredRefreshToken.findUniqueOrThrow({ where: { tokenHash: await hashToken(tokA.refreshToken) } })).sessionId;
    const grace = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: tokA.refreshToken, installId: insA } });
    check("grace: retired token replayed within 60 s, same install → 200 new pair", grace.status === 200 && !!grace.body.tokens?.refreshToken && grace.body.tokens.refreshToken !== r1.body.tokens.refreshToken, grace.body);
    const meGrace = await call(R.me.GET as Handler, "GET", "/me", { token: grace.body.tokens?.accessToken, installId: insA });
    check("grace: session still alive, new access token works", (await liveSession(sidA)) && meGrace.status === 200, meGrace.body);
    const graceStored = await prisma.studentSession.findUniqueOrThrow({ where: { id: sidA }, select: { tokenHash: true } });
    check("grace: only hashes stored (no plaintext token in session/retired rows)",
      graceStored.tokenHash === (await hashToken(grace.body.tokens.refreshToken)) &&
        (await prisma.mobileRetiredRefreshToken.count({ where: { tokenHash: { in: [tokA.refreshToken, r1.body.tokens.refreshToken, grace.body.tokens.refreshToken] } } })) === 0,
      graceStored);
    const reuse = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: tokA.refreshToken, installId: install() } });
    check("reuse: retired token from ANOTHER install within window → 401", reuse.status === 401 && reuse.body.error?.code === "UNAUTHENTICATED", reuse.body);
    const afterReuse = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: grace.body.tokens.refreshToken, installId: insA } });
    check("reuse revoked the whole session: newest refresh token also dead", afterReuse.status === 401 && !(await liveSession(sidA)), afterReuse.body);
    const meDead = await call(R.me.GET as Handler, "GET", "/me", { token: grace.body.tokens.accessToken, installId: insA });
    check("…and its access token is refused", meDead.status === 401, meDead.body);
    {
      const t0 = (await otpLogin(insA, a.digits)).body.tokens;
      const t1 = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: t0.refreshToken, installId: insA } });
      const h0 = await hashToken(t0.refreshToken);
      const sid = (await prisma.mobileRetiredRefreshToken.update({ where: { tokenHash: h0 }, data: { retiredAt: new Date(Date.now() - 61_000) } })).sessionId;
      const late = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: t0.refreshToken, installId: insA } });
      check("reuse: same install but AFTER the 60 s window → 401", t1.status === 200 && late.status === 401, late.body);
      const lateNewest = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: t1.body.tokens.refreshToken, installId: insA } });
      check("…and the session is revoked (newest refresh dead)", lateNewest.status === 401 && !(await liveSession(sid)), lateNewest.body);
    }
    // QA5-2/3: grace is single-use, latest-only, refuses dead sessions, keeps 403 for blocked, survives parallel retries.
    {
      const refresh = (refreshToken: string) => call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken, installId: insA } });
      /** Retired rows of a fresh session (t0 retired by one refresh), plus a helper that ages them on the DB clock. */
      const fresh = async () => {
        const t0 = (await otpLogin(insA, a.digits)).body.tokens;
        const t1 = await refresh(t0.refreshToken);
        const sid = (await prisma.mobileRetiredRefreshToken.findUniqueOrThrow({ where: { tokenHash: await hashToken(t0.refreshToken) } })).sessionId;
        const age = (s: number) => prisma.$executeRaw`UPDATE "MobileRetiredRefreshToken" SET "retiredAt" = "retiredAt" - make_interval(secs => ${s}) WHERE "sessionId" = ${sid}`;
        return { t0, t1, sid, age };
      };
      {
        const { t0, sid, age } = await fresh();
        const g1 = await refresh(t0.refreshToken);
        await age(15); // past REFRESH_IN_FLIGHT_MS, still inside the 60 s grace window
        const g2 = await refresh(t0.refreshToken);
        check("grace single-use: second replay of the same retired token → 401 + session revoked", g1.status === 200 && g2.status === 401 && !(await liveSession(sid)), { g1: g1.status, g2: g2.body });
      }
      {
        const { t0, t1, sid, age } = await fresh();
        const t2 = await refresh(t1.body.tokens.refreshToken);
        await age(15);
        const old = await refresh(t0.refreshToken);
        check("grace latest-only: older retired token inside 60 s → 401 + session revoked", t2.status === 200 && old.status === 401 && !(await liveSession(sid)), old.body);
      }
      {
        const { t0, t1 } = await fresh();
        await call(R.logout.POST, "POST", "/auth/logout", { body: { refreshToken: t1.body.tokens.refreshToken } });
        const g = await refresh(t0.refreshToken);
        check("grace on a logged-out (revoked) session → 401", g.status === 401 && g.body.error?.code === "UNAUTHENTICATED", g.body);
      }
      {
        const { t0, sid } = await fresh();
        // Real "log out all" (web parity: it revokes the sessions; sessionsValidAfter only cuts untracked web tokens).
        await logoutAllStudentSessions(studentA, { studentId: studentA });
        const g = await refresh(t0.refreshToken);
        await prisma.student.update({ where: { id: studentA }, data: { sessionsValidAfter: null } });
        check("grace on a logged-out-all session → 401 + revoked", g.status === 401 && g.body.error?.code === "UNAUTHENTICATED" && !(await liveSession(sid)), g.body);
      }
      {
        const { t0, sid } = await fresh();
        await prisma.student.update({ where: { id: studentA }, data: { status: "SUSPENDED" } });
        const g = await refresh(t0.refreshToken);
        await prisma.student.update({ where: { id: studentA }, data: { status: "ACTIVE" } });
        check("grace on a blocked student → 403 ACCOUNT_BLOCKED (same as normal path)", g.status === 403 && g.body.error?.code === "ACCOUNT_BLOCKED" && (await liveSession(sid)), g.body);
      }
      {
        const { t0, sid } = await fresh();
        const both = await Promise.all([refresh(t0.refreshToken), refresh(t0.refreshToken)]);
        const won = both.find((r) => r.status === 200);
        const lost = both.find((r) => r.status !== 200);
        const next = won ? await refresh(won.body.tokens.refreshToken) : null;
        check("concurrent grace retries: one 200, other 409 retryable, session alive",
          !!won && lost?.status === 409 && lost.body.error?.retryable === true && next?.status === 200 && (await liveSession(sid)),
          both.map((r) => [r.status, r.body.error]));
      }
    }
    tokA = (await otpLogin(insA, a.digits)).body.tokens;
    const lo = await call(R.logout.POST, "POST", "/auth/logout", { body: { refreshToken: tokA.refreshToken } });
    const meLo = await call(R.me.GET as Handler, "GET", "/me", { token: tokA.accessToken, installId: insA });
    check("logout ends the session", lo.status === 200 && meLo.status === 401, { lo: lo.body, meLo: meLo.body });
    tokA = (await otpLogin(insA, a.digits)).body.tokens;

    // ── suspension ───────────────────────────────────────────────────────
    await prisma.student.update({ where: { id: studentA }, data: { status: "SUSPENDED" } });
    const susp = await call(R.me.GET as Handler, "GET", "/me", { token: tokA.accessToken, installId: insA });
    const suspRefresh = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: tokA.refreshToken, installId: insA } });
    check("suspended student: token refused (403 ACCOUNT_BLOCKED)", susp.status === 403 && susp.body.error?.code === "ACCOUNT_BLOCKED", susp.body);
    check("suspended student: refresh refused", suspRefresh.status === 403 || suspRefresh.status === 401, suspRefresh.body);
    await prisma.student.update({ where: { id: studentA }, data: { status: "ACTIVE" } });
    const unsusp = await call(R.me.GET as Handler, "GET", "/me", { token: tokA.accessToken, installId: insA });
    check("re-activated: same token works again", unsusp.status === 200, unsusp.body);

    // ── second device + revocation + OTHER_DEVICE ────────────────────────
    const insB = install();
    const b = await otpLogin(insB, a.digits);
    check("second install signs in (device limit 2)", b.status === 200, b.body);
    const tokB = b.body.tokens;
    const devs = await call(R.devices.GET as Handler, "GET", "/me/devices", { token: tokA.accessToken, installId: insA });
    check("devices list shows 2 with one current", devs.status === 200 && devs.body.devices?.length === 2 && devs.body.devices.filter((d: Json) => d.current).length === 1, devs.body);

    // Catalog for the synthetic exam.
    await call(R.exams.GET as Handler, "GET", "/exams", { token: tokA.accessToken, installId: insA });
    const tests = await call(R.tests.GET as Handler, "GET", `/tests?examId=${EXAM}&kind=MOCK`, { token: tokA.accessToken, installId: insA });
    const freeCard = tests.body.tests?.find((t: Json) => t.id === FREE_MOCK);
    const paidCard = tests.body.tests?.find((t: Json) => t.id === PAID_MOCK);
    check("tests: free mock FREE, paid mock LOCKED", tests.status === 200 && freeCard?.access === "FREE" && paidCard?.access === "LOCKED", tests.body);
    const detail = await call(R.testDetail.GET as Handler, "GET", `/tests/MOCK/${FREE_MOCK}`, { token: tokA.accessToken, installId: insA, params: { kind: "MOCK", id: FREE_MOCK } });
    check("test detail: 200 + configurable flag", detail.status === 200 && typeof detail.body.configurable === "boolean", detail.body);
    const dash = await call(R.dashboard.GET as Handler, "GET", "/dashboard", { token: tokA.accessToken, installId: insA });
    check("dashboard: 200 with exam + stats", dash.status === 200 && dash.body.exam?.id === EXAM && typeof dash.body.stats?.testsCompleted === "number", dash.body);

    // Premium refusal.
    const paid = await call(R.attempts.POST as Handler, "POST", "/attempts", { token: tokA.accessToken, installId: insA, body: { kind: "MOCK", testId: PAID_MOCK } });
    check("start PAID mock without plan → 403 PREMIUM_REQUIRED/NO_ACCESS", paid.status === 403 && ["PREMIUM_REQUIRED", "NO_ACCESS"].includes(paid.body.error?.code), paid.body);

    // Start (EXAM) on device A.
    const st = await call(R.attempts.POST as Handler, "POST", "/attempts", { token: tokA.accessToken, installId: insA, body: { kind: "MOCK", testId: FREE_MOCK, config: { answerMode: "EXAM" } } });
    check("start free mock (EXAM) → attemptId", st.status === 200 && !!st.body.attemptId && st.body.resumed === false, st.body);
    const attemptId = st.body.attemptId as string;
    const p = { id: attemptId };
    const g = await call(R.attempt.GET as Handler, "GET", `/attempts/${attemptId}`, { token: tokA.accessToken, installId: insA, params: p });
    const qs = (g.body.questions ?? []) as Json[];
    check("GET attempt: IN_PROGRESS, 10 questions, deadlineAt set", g.status === 200 && g.body.status === "IN_PROGRESS" && qs.length === 10 && !!g.body.deadlineAt, { status: g.status, n: qs.length, e: g.body.error });
    const leaks = qs.filter(
      (q) => q.reveal !== null || "correctLabel" in q || "explanation" in q || "isCorrect" in q || q.options?.some((o: Json) => Object.keys(o).some((k) => !["label", "text", "imageUrl"].includes(k)))
    );
    check("EXAM mode: no correct answer / explanation in question payload", qs.length > 0 && leaks.length === 0, leaks.map((q) => Object.keys(q)));
    const again2 = await call(R.attempts.POST as Handler, "POST", "/attempts", { token: tokA.accessToken, installId: insA, body: { kind: "MOCK", testId: FREE_MOCK } });
    check("start again → same attempt, resumed", again2.body.attemptId === attemptId && again2.body.resumed === true, again2.body);

    // seq ordering.
    const q0 = qs[0];
    const [L0, L1, L2] = q0.options.map((o: Json) => o.label);
    const base = Date.now();
    const s1 = await call(R.answers.POST as Handler, "POST", `/attempts/${attemptId}/answers`, {
      token: tokA.accessToken,
      installId: insA,
      params: p,
      body: { changes: [{ questionId: q0.questionId, selected: L0, marked: false, seq: base + 3, clientTs: new Date().toISOString() }] },
    });
    const s2 = await call(R.answers.POST as Handler, "POST", `/attempts/${attemptId}/answers`, {
      token: tokA.accessToken,
      installId: insA,
      params: p,
      body: { changes: [{ questionId: q0.questionId, selected: L1, marked: false, seq: base + 2, clientTs: new Date().toISOString() }] },
    });
    check("save seq N → SAVED (echoes seq)", s1.body.results?.[0]?.status === "SAVED" && s1.body.results[0].seq === base + 3, s1.body);
    check("older seq arriving later → STALE", s2.body.results?.[0]?.status === "STALE", s2.body);
    const s3 = await call(R.answers.POST as Handler, "POST", `/attempts/${attemptId}/answers`, {
      token: tokA.accessToken,
      installId: insA,
      params: p,
      body: {
        changes: [
          { questionId: q0.questionId, selected: L2, marked: true, seq: base + 10, clientTs: "x" },
          { questionId: q0.questionId, selected: L1, marked: false, seq: base + 9, clientTs: "x" },
          { questionId: qs[1].questionId, selected: qs[1].options[0].label, marked: false, seq: base + 9, clientTs: "x" },
        ],
      },
    });
    check(
      "batch: one result per change, highest seq wins within a batch",
      s3.body.results?.length === 3 && s3.body.results[0].status === "SAVED" && s3.body.results[1].status === "STALE" && s3.body.results[2].status === "SAVED",
      s3.body
    );
    const future = await call(R.answers.POST as Handler, "POST", `/attempts/${attemptId}/answers`, {
      token: tokA.accessToken,
      installId: insA,
      params: p,
      body: { changes: [{ questionId: q0.questionId, selected: L0, marked: false, seq: Date.now() + 60 * 60_000, clientTs: "x" }] },
    });
    check("seq far in the future → REJECTED STALE_SEQ", future.body.results?.[0]?.status === "REJECTED" && future.body.results[0].code === "STALE_SEQ", future.body);
    const g2 = await call(R.attempt.GET as Handler, "GET", `/attempts/${attemptId}`, { token: tokA.accessToken, installId: insA, params: p });
    const g2q0 = g2.body.questions?.find((q: Json) => q.questionId === q0.questionId);
    check("persisted answer = highest seq (L2, marked) + lastSeq", g2q0?.selected === L2 && g2q0?.marked === true && g2.body.lastSeq === base + 10, { sel: g2q0?.selected, marked: g2q0?.marked, lastSeq: g2.body.lastSeq });

    // Cross-platform: the web lib sees the mobile save and vice versa.
    const web = await getOwnedAttempt(attemptId, studentA);
    check("web lib (getOwnedAttempt) sees the mobile save", web?.questions.find((q) => q.questionId === q0.questionId)?.answer?.selectedOptionLabel === L2);
    await saveAnswer(attemptId, studentA, qs[2].questionId, qs[2].options[1].label, false, Date.now());
    const g3 = await call(R.attempt.GET as Handler, "GET", `/attempts/${attemptId}`, { token: tokA.accessToken, installId: insA, params: p });
    check("mobile GET sees a web-lib save", g3.body.questions?.find((q: Json) => q.questionId === qs[2].questionId)?.selected === qs[2].options[1].label);

    // QA P1 #1: a web save from a fast clock (+30 min) must not poison the app's lastSeq.
    await saveAnswer(attemptId, studentA, qs[2].questionId, qs[2].options[0].label, false, Date.now() + 30 * 60_000);
    const g4 = await call(R.attempt.GET as Handler, "GET", `/attempts/${attemptId}`, { token: tokA.accessToken, installId: insA, params: p });
    check("lastSeq ignores a poisoned future web seq", g4.body.lastSeq <= Date.now() + 2 * 60_000, { lastSeq: g4.body.lastSeq });
    const s4 = await call(R.answers.POST as Handler, "POST", `/attempts/${attemptId}/answers`, {
      token: tokA.accessToken,
      installId: insA,
      params: p,
      body: { changes: [{ questionId: qs[2].questionId, selected: qs[2].options[1].label, marked: false, seq: Math.max(g4.body.lastSeq + 1, Date.now()), clientTs: "x" }] },
    });
    check("app save after a poisoned web seq → SAVED (overwrites it)", s4.body.results?.[0]?.status === "SAVED", s4.body);

    // OTHER_DEVICE (lease held by A).
    const gb = await call(R.attempt.GET as Handler, "GET", `/attempts/${attemptId}`, { token: tokB.accessToken, installId: insB, params: p });
    check("device B opening A's running attempt → 409 OTHER_DEVICE", gb.status === 409 && gb.body.error?.code === "OTHER_DEVICE", gb.body);
    const hbB = await call(R.heartbeat.POST as Handler, "POST", `/attempts/${attemptId}/heartbeat`, { token: tokB.accessToken, installId: insB, params: p });
    check("heartbeat from B → OTHER_DEVICE", hbB.status === 409 && hbB.body.error?.code === "OTHER_DEVICE", hbB.body);
    const sbB = await call(R.answers.POST as Handler, "POST", `/attempts/${attemptId}/answers`, {
      token: tokB.accessToken,
      installId: insB,
      params: p,
      body: { changes: [{ questionId: q0.questionId, selected: L0, marked: false, seq: Date.now(), clientTs: "x" }] },
    });
    check("save from B → OTHER_DEVICE (thrown, attempt-wide)", sbB.status === 409 && sbB.body.error?.code === "OTHER_DEVICE", sbB.body);
    const hbA = await call(R.heartbeat.POST as Handler, "POST", `/attempts/${attemptId}/heartbeat`, { token: tokA.accessToken, installId: insA, params: p });
    check("heartbeat from A → IN_PROGRESS + deadlineAt", hbA.status === 200 && hbA.body.status === "IN_PROGRESS" && !!hbA.body.deadlineAt, hbA.body);

    // Device revocation (web-lib admin/student action).
    const devB = await prisma.studentDevice.findFirstOrThrow({ where: { studentId: studentA, deviceHash: await mobileDeviceHash(insB) }, select: { id: true } });
    await revokeStudentDevice(studentA, devB.id, { studentId: studentA });
    const meB = await call(R.me.GET as Handler, "GET", "/me", { token: tokB.accessToken, installId: insB });
    const refB = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: tokB.refreshToken, installId: insB } });
    check("revoked device: access token refused", meB.status === 401, meB.body);
    check("revoked device: refresh refused", refB.status === 401, refB.body);

    // Idempotent double submit.
    const sub1 = await call(R.submit.POST as Handler, "POST", `/attempts/${attemptId}/submit`, {
      token: tokA.accessToken,
      installId: insA,
      params: p,
      body: { submissionId: `sub-${RUN}-1`, changes: [{ questionId: qs[3].questionId, selected: qs[3].options[0].label, marked: false, seq: Date.now(), clientTs: "x" }] },
    });
    check("submit → SUBMITTED + per-change results", sub1.status === 200 && sub1.body.status === "SUBMITTED" && sub1.body.results?.[0]?.status === "SAVED", sub1.body);
    const scoreAfter1 = await prisma.testAttempt.findUniqueOrThrow({ where: { id: attemptId }, select: { score: true, submittedAt: true } });
    const sub2 = await call(R.submit.POST as Handler, "POST", `/attempts/${attemptId}/submit`, { token: tokA.accessToken, installId: insA, params: p, body: { submissionId: `sub-${RUN}-1` } });
    const scoreAfter2 = await prisma.testAttempt.findUniqueOrThrow({ where: { id: attemptId }, select: { score: true, submittedAt: true } });
    check(
      "double submit: same 200 answer, graded once",
      sub2.status === 200 && sub2.body.status === "SUBMITTED" && scoreAfter1.score === scoreAfter2.score && scoreAfter1.submittedAt?.getTime() === scoreAfter2.submittedAt?.getTime(),
      sub2.body
    );
    const lateSave = await call(R.answers.POST as Handler, "POST", `/attempts/${attemptId}/answers`, {
      token: tokA.accessToken,
      installId: insA,
      params: p,
      body: { changes: [{ questionId: q0.questionId, selected: L0, marked: false, seq: Date.now(), clientTs: "x" }] },
    });
    check("save after submit → REJECTED NOT_EDITABLE/EXPIRED", lateSave.body.results?.[0]?.status === "REJECTED", lateSave.body);
    const res = await call(R.result.GET as Handler, "GET", `/attempts/${attemptId}/result`, { token: tokA.accessToken, installId: insA, params: p });
    check("result (IMMEDIATE release) → unlocked with score", res.status === 200 && res.body.locked === false && typeof res.body.score === "number", res.body);
    const rev = await call(R.review.GET as Handler, "GET", `/attempts/${attemptId}/review`, { token: tokA.accessToken, installId: insA, params: p });
    check("review after release → correct labels present", rev.status === 200 && rev.body.questions?.length === 10 && rev.body.questions.every((q: Json) => typeof q.correctLabel === "string"), { s: rev.status, e: rev.body.error });
    const list = await call(R.attempts.GET as Handler, "GET", "/attempts", { token: tokA.accessToken, installId: insA });
    check("attempt history lists it", list.status === 200 && list.body.attempts?.some((x: Json) => x.attemptId === attemptId), list.body);

    // ── deadline → EXPIRED ───────────────────────────────────────────────
    const insC = install();
    const c = await otpLogin(insC);
    const tokC = c.body.tokens;
    const stC = await call(R.attempts.POST as Handler, "POST", "/attempts", { token: tokC.accessToken, installId: insC, body: { kind: "MOCK", testId: FREE_MOCK } });
    const pc = { id: stC.body.attemptId };
    await call(R.attempt.GET as Handler, "GET", `/attempts/${pc.id}`, { token: tokC.accessToken, installId: insC, params: pc });
    await prisma.testAttempt.update({ where: { id: pc.id }, data: { startedAt: new Date(Date.now() - 3 * 60 * 60_000) } });
    const expSave = await call(R.answers.POST as Handler, "POST", `/attempts/${pc.id}/answers`, {
      token: tokC.accessToken,
      installId: insC,
      params: pc,
      body: { changes: [{ questionId: qs[0].questionId, selected: L0, marked: false, seq: Date.now(), clientTs: "x" }] },
    });
    check("save past deadline → REJECTED EXPIRED", expSave.body.results?.[0]?.status === "REJECTED" && expSave.body.results[0].code === "EXPIRED", expSave.body);
    const expHb = await call(R.heartbeat.POST as Handler, "POST", `/attempts/${pc.id}/heartbeat`, { token: tokC.accessToken, installId: insC, params: pc });
    check("heartbeat past deadline → EXPIRED", expHb.status === 200 && expHb.body.status === "EXPIRED", expHb.body);
    const expGet = await call(R.attempt.GET as Handler, "GET", `/attempts/${pc.id}`, { token: tokC.accessToken, installId: insC, params: pc });
    check("GET past deadline → status EXPIRED", expGet.status === 200 && expGet.body.status === "EXPIRED", expGet.body);
    const expSub = await call(R.submit.POST as Handler, "POST", `/attempts/${pc.id}/submit`, { token: tokC.accessToken, installId: insC, params: pc, body: { submissionId: `sub-${RUN}-c` } });
    check("submit after EXPIRED is harmless (200 SUBMITTED)", expSub.status === 200 && expSub.body.status === "SUBMITTED", expSub.body);

    // ── Practice mode reveal ─────────────────────────────────────────────
    const insD = install();
    const d = await otpLogin(insD);
    const tokD = d.body.tokens;
    const stD = await call(R.attempts.POST as Handler, "POST", "/attempts", { token: tokD.accessToken, installId: insD, body: { kind: "MOCK", testId: FREE_MOCK, config: { answerMode: "PRACTICE" } } });
    const pd = { id: stD.body.attemptId };
    const gD = await call(R.attempt.GET as Handler, "GET", `/attempts/${pd.id}`, { token: tokD.accessToken, installId: insD, params: pd });
    check("PRACTICE attempt: answerMode PRACTICE, no deadline, no reveals yet", gD.body.answerMode === "PRACTICE" && gD.body.deadlineAt === null && gD.body.questions?.every((q: Json) => q.reveal === null), {
      s: stD.body,
      m: gD.body.answerMode,
      d: gD.body.deadlineAt,
    });
    const dq = gD.body.questions?.[0] as Json;
    const markOnly = await call(R.answers.POST as Handler, "POST", `/attempts/${pd.id}/answers`, {
      token: tokD.accessToken,
      installId: insD,
      params: pd,
      body: { changes: [{ questionId: dq.questionId, selected: null, marked: true, seq: Date.now(), clientTs: "x" }] },
    });
    check("PRACTICE mark-only save → SAVED, no reveal", markOnly.body.results?.[0]?.status === "SAVED" && !markOnly.body.reveals, markOnly.body);
    const commit = await call(R.answers.POST as Handler, "POST", `/attempts/${pd.id}/answers`, {
      token: tokD.accessToken,
      installId: insD,
      params: pd,
      body: { changes: [{ questionId: dq.questionId, selected: dq.options[0].label, marked: false, seq: Date.now(), clientTs: "x" }] },
    });
    check("PRACTICE selection commits → reveals carries correctLabel", commit.body.results?.[0]?.status === "SAVED" && typeof commit.body.reveals?.[dq.questionId]?.correctLabel === "string", commit.body);
    const recommit = await call(R.answers.POST as Handler, "POST", `/attempts/${pd.id}/answers`, {
      token: tokD.accessToken,
      installId: insD,
      params: pd,
      body: { changes: [{ questionId: dq.questionId, selected: dq.options[1].label, marked: false, seq: Date.now() + 1, clientTs: "x" }] },
    });
    check("PRACTICE changing a committed answer → REJECTED", recommit.body.results?.[0]?.status === "REJECTED", recommit.body);
    const gD2 = await call(R.attempt.GET as Handler, "GET", `/attempts/${pd.id}`, { token: tokD.accessToken, installId: insD, params: pd });
    const others = gD2.body.questions?.filter((q: Json) => q.questionId !== dq.questionId) ?? [];
    check("PRACTICE GET: only the committed question carries a reveal", gD2.body.questions?.find((q: Json) => q.questionId === dq.questionId)?.reveal && others.every((q: Json) => q.reveal === null));

    // ── Result held (CUSTOM_DATE in the future) → locked, then released ─
    await prisma.mockTest.update({ where: { id: FREE_MOCK }, data: { resultReleaseMode: "CUSTOM_DATE", resultReleaseAt: new Date(Date.now() + 24 * 60 * 60_000) } });
    const insE = install();
    const e = await otpLogin(insE);
    const tokE = e.body.tokens;
    const stE = await call(R.attempts.POST as Handler, "POST", "/attempts", { token: tokE.accessToken, installId: insE, body: { kind: "MOCK", testId: FREE_MOCK } });
    const pe = { id: stE.body.attemptId };
    const subE = await call(R.submit.POST as Handler, "POST", `/attempts/${pe.id}/submit`, { token: tokE.accessToken, installId: insE, params: pe, body: { submissionId: `sub-${RUN}-e` } });
    check("held mock: submit says resultAvailable=false", subE.status === 200 && subE.body.resultAvailable === false, subE.body);
    const resE = await call(R.result.GET as Handler, "GET", `/attempts/${pe.id}/result`, { token: tokE.accessToken, installId: insE, params: pe });
    check("held mock: result locked, no score, review LOCKED_RESULT", resE.status === 200 && resE.body.locked === true && resE.body.score === null && resE.body.review?.reason === "LOCKED_RESULT" && !!resE.body.lockedUntil, resE.body);
    const revE = await call(R.review.GET as Handler, "GET", `/attempts/${pe.id}/review`, { token: tokE.accessToken, installId: insE, params: pe });
    check("held mock: review refused", revE.status === 409 && revE.body.error?.code === "NOT_AVAILABLE", revE.body);
    await prisma.mockTest.update({ where: { id: FREE_MOCK }, data: { resultReleaseAt: new Date(Date.now() - 60_000) } });
    const resE2 = await call(R.result.GET as Handler, "GET", `/attempts/${pe.id}/result`, { token: tokE.accessToken, installId: insE, params: pe });
    check("after release time: result unlocked with score", resE2.status === 200 && resE2.body.locked === false && typeof resE2.body.score === "number" && resE2.body.review?.available === true, resE2.body);

    // ── Google rejection paths (local JWKS) ──────────────────────────────
    const good = await generateKeyPair("RS256", { extractable: true });
    const evil = await generateKeyPair("RS256", { extractable: true });
    const jwk = { ...(await exportJWK(good.publicKey)), kid: "verify-kid", alg: "RS256", use: "sig" };
    setGoogleKeySetForTests(createLocalJWKSet({ keys: [jwk] }));
    const gToken = (key: CryptoKey, claims: Json, aud = "verify-android.apps.googleusercontent.com") =>
      new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "verify-kid" }).setIssuer("https://accounts.google.com").setAudience(aud).setSubject(claims.sub).setIssuedAt().setExpirationTime("5m").sign(key);
    const insG = install();
    const okEmail = `verify-g-${RUN}@example.test`;
    const badSig = await call(R.google.POST, "POST", "/auth/google", { body: { idToken: await gToken(evil.privateKey, { sub: `g-${RUN}-1`, email: okEmail, email_verified: true }), device: device(insG) } });
    check("google: bad signature → 401", badSig.status === 401 && badSig.body.error?.code === "UNAUTHENTICATED", badSig.body);
    const badAud = await call(R.google.POST, "POST", "/auth/google", { body: { idToken: await gToken(good.privateKey, { sub: `g-${RUN}-1`, email: okEmail, email_verified: true }, "someone-else.apps"), device: device(insG) } });
    check("google: wrong audience → 401", badAud.status === 401, badAud.body);
    // Negative ID-token cases; a fresh install each so the per-install failure limit is never what answers.
    const gTry = async (idToken: string) => call(R.google.POST, "POST", "/auth/google", { body: { idToken, device: device(install()) } });
    const gBase = (claims: Json) => new SignJWT({ email: okEmail, email_verified: true, ...claims }).setProtectedHeader({ alg: "RS256", kid: "verify-kid" }).setSubject(`g-${RUN}-neg`).setIssuedAt();
    const AUD = "verify-android.apps.googleusercontent.com";
    const neg: [string, string][] = [
      ["expired token", await gBase({}).setIssuer("https://accounts.google.com").setAudience(AUD).setIssuedAt(Math.floor(Date.now() / 1000) - 7200).setExpirationTime(Math.floor(Date.now() / 1000) - 3600).sign(good.privateKey)],
      ["wrong iss", await gBase({}).setIssuer("https://evil.example").setAudience(AUD).setExpirationTime("5m").sign(good.privateKey)],
      ["wrong aud", await gBase({}).setIssuer("https://accounts.google.com").setAudience("other-client.apps.googleusercontent.com").setExpirationTime("5m").sign(good.privateKey)],
      ["wrong azp", await gBase({ azp: "attacker-client.apps.googleusercontent.com" }).setIssuer("https://accounts.google.com").setAudience(AUD).setExpirationTime("5m").sign(good.privateKey)],
      ["HS256", await new SignJWT({ email: okEmail, email_verified: true }).setProtectedHeader({ alg: "HS256", kid: "verify-kid" }).setSubject(`g-${RUN}-neg`).setIssuer("https://accounts.google.com").setAudience(AUD).setIssuedAt().setExpirationTime("5m").sign(new TextEncoder().encode("x".repeat(32)))],
      ["alg none", [Buffer.from(JSON.stringify({ alg: "none", kid: "verify-kid" })).toString("base64url"), Buffer.from(JSON.stringify({ sub: `g-${RUN}-neg`, iss: "https://accounts.google.com", aud: AUD, exp: Math.floor(Date.now() / 1000) + 300, email: okEmail, email_verified: true })).toString("base64url"), ""].join(".")],
    ];
    for (const [name, tok] of neg) {
      const r = await gTry(tok);
      check(`google: ${name} → 401 UNAUTHENTICATED`, r.status === 401 && r.body.error?.code === "UNAUTHENTICATED", r.body);
    }
    const azpOk = await gTry(await gBase({ azp: "verify-web.apps.googleusercontent.com", email: `verify-azp-${RUN}@example.test` }).setSubject(`g-${RUN}-azp`).setIssuer("https://accounts.google.com").setAudience(AUD).setExpirationTime("5m").sign(good.privateKey));
    if (azpOk.body.student?.id) createdStudents.push(azpOk.body.student.id);
    check("google: azp = our web client id → accepted", azpOk.status === 200, azpOk.body);
    const unvEmail = `verify-nv-${RUN}@example.test`;
    const notVerified = await gTry(await gBase({ email: unvEmail, email_verified: false }).setSubject(`g-${RUN}-nv`).setIssuer("https://accounts.google.com").setAudience(AUD).setExpirationTime("5m").sign(good.privateKey));
    check("google: email_verified=false → 409 GOOGLE_LINK_UNVERIFIED, no account created", notVerified.status === 409 && notVerified.body.error?.code === "GOOGLE_LINK_UNVERIFIED" && (await prisma.student.count({ where: { email: unvEmail } })) === 0, notVerified.body);

    const unverifiedEmail = `verify-u-${RUN}@example.test`;
    const holder = await prisma.student.create({ data: { studentId: `VFY${RUN}${Math.floor(Math.random() * 1000)}`, name: "Verify Holder", email: unverifiedEmail, authProvider: "CREDENTIALS" } });
    createdStudents.push(holder.id);
    const unlinked = await call(R.google.POST, "POST", "/auth/google", { body: { idToken: await gToken(good.privateKey, { sub: `g-${RUN}-2`, email: unverifiedEmail, email_verified: true }), device: device(insG) } });
    check("google: existing account with unverified email → 409 GOOGLE_LINK_UNVERIFIED", unlinked.status === 409 && unlinked.body.error?.code === "GOOGLE_LINK_UNVERIFIED", unlinked.body);
    const gOk = await call(R.google.POST, "POST", "/auth/google", { body: { idToken: await gToken(good.privateKey, { sub: `g-${RUN}-3`, email: okEmail, email_verified: true, name: "G Verify" }), device: device(insG) } });
    if (gOk.body.student?.id) createdStudents.push(gOk.body.student.id);
    check("google: valid token → signed in (new account)", gOk.status === 200 && gOk.body.isNewStudent === true && !!gOk.body.tokens?.accessToken, gOk.body);
    // QA22-N5: Google sign-up names pass the shared student-name rule (hidden characters removed; invalid → "Student").
    for (const [i, raw, want] of [["n5a", "\u202eG\u200b Name\u0007", "G Name"], ["n5b", "\u200b\u200b", "Student"]] as const) {
      const g = await call(R.google.POST, "POST", "/auth/google", { body: { idToken: await gToken(good.privateKey, { sub: `g-${RUN}-${i}`, email: `verify-g-${i}-${RUN}@example.test`, email_verified: true, name: raw }), device: device(insG) } });
      if (g.body.student?.id) createdStudents.push(g.body.student.id);
      const stored = g.body.student?.id ? (await prisma.student.findUnique({ where: { id: g.body.student.id }, select: { name: true } }))?.name : undefined;
      check(`QA22-N5: Google name ${JSON.stringify(raw)} stored as ${JSON.stringify(want)}`, g.status === 200 && stored === want, { status: g.status, stored });
    }

    // ── OTP + Google parity (owner decision: both platforms offer OTP + Google on the website's logic) ──
    {
      // Returning Google user → same student, not new.
      const gAgain = await call(R.google.POST, "POST", "/auth/google", { body: { idToken: await gToken(good.privateKey, { sub: `g-${RUN}-3`, email: okEmail, email_verified: true }), device: device(insG) } });
      check("google returning user: same student, isNewStudent=false", gAgain.status === 200 && gAgain.body.student?.id === gOk.body.student?.id && gAgain.body.isNewStudent === false, gAgain.body);
      // Google session: refresh rotates, logout ends it — same as OTP sessions.
      const gRef = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: gAgain.body.tokens.refreshToken, installId: insG } });
      const gMe = await call(R.me.GET as Handler, "GET", "/me", { token: gRef.body.tokens?.accessToken, installId: insG });
      check("google session: refresh → new pair, new access token works", gRef.status === 200 && gRef.body.tokens.refreshToken !== gAgain.body.tokens.refreshToken && gMe.status === 200 && gMe.body.student?.id === gOk.body.student?.id, { gRef: gRef.body, gMe: gMe.body });
      const gLo = await call(R.logout.POST, "POST", "/auth/logout", { body: { refreshToken: gRef.body.tokens.refreshToken } });
      const gMeLo = await call(R.me.GET as Handler, "GET", "/me", { token: gRef.body.tokens.accessToken, installId: insG });
      const gRefLo = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: gRef.body.tokens.refreshToken, installId: insG } });
      check("google session: logout → access 401, refresh 401", gLo.status === 200 && gMeLo.status === 401 && gRefLo.status === 401, { gLo: gLo.body, gMeLo: gMeLo.status, gRefLo: gRefLo.status });

      // Existing WEBSITE account: verified email + OTP-verified mobile, exam enrollment, active entitlement.
      const wEmail = `verify-w-${RUN}@example.test`;
      const wDigits = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
      mobiles.push(`+91${wDigits}`);
      const web = await prisma.student.create({
        data: { studentId: `VFW${RUN}${Math.floor(Math.random() * 1000)}`, name: "Verify Web", email: wEmail, emailVerifiedAt: new Date(), mobile: `+91${wDigits}`, mobileVerifiedAt: new Date(), authProvider: "CREDENTIALS" },
      });
      createdStudents.push(web.id);
      await prisma.studentExamEnrollment.create({ data: { studentId: web.id, examId: EXAM } });
      await prisma.studentEntitlement.create({ data: { studentId: web.id, productId: PRODUCT, source: "ADMIN_GRANT", status: "ACTIVE", startsAt: new Date() } });
      const before = await prisma.student.count({ where: { email: wEmail } });
      const insW1 = install();
      const gW = await call(R.google.POST, "POST", "/auth/google", { body: { idToken: await gToken(good.privateKey, { sub: `g-${RUN}-web`, email: wEmail, email_verified: true }), device: device(insW1) } });
      const after = await prisma.student.count({ where: { email: wEmail } });
      check("google + existing website account (verified email) → SAME student, no new row", gW.status === 200 && gW.body.student?.id === web.id && gW.body.student?.studentId === web.studentId && gW.body.isNewStudent === false && before === 1 && after === 1, { gW: gW.body, before, after });
      const insW2 = install();
      const oW = await otpLogin(insW2, wDigits);
      check("OTP with the same account's verified mobile → SAME student", oW.status === 200 && oW.body.student?.id === web.id && oW.body.student?.studentId === web.studentId && oW.body.isNewStudent === false, oW.body);
      const view = async (tok: string, ins: string) => {
        const [me, ex, en] = await Promise.all([
          call(R.me.GET as Handler, "GET", "/me", { token: tok, installId: ins }),
          call(R.exams.GET as Handler, "GET", "/exams", { token: tok, installId: ins }),
          call(R.entitlements.GET as Handler, "GET", "/entitlements", { token: tok, installId: ins }),
        ]);
        return { id: me.body.student?.id, enrolled: (ex.body.exams ?? []).filter((e: Json) => e.enrolled).map((e: Json) => e.id).sort(), full: en.body.hasFullAccess, plans: JSON.stringify(en.body.plans) };
      };
      const vG = await view(gW.body.tokens.accessToken, insW1);
      const vO = await view(oW.body.tokens.accessToken, insW2);
      check("OTP and Google sessions: same /me student, same exam enrollment, same entitlements", vG.id === web.id && JSON.stringify(vG) === JSON.stringify(vO) && vG.enrolled.includes(EXAM), { vG, vO });

      // OTP expired code → OTP_EXPIRED, nothing created.
      const xDigits = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
      mobiles.push(`+91${xDigits}`);
      await prisma.otpRequest.create({ data: { mobile: `+91${xDigits}`, purpose: "LOGIN", otpHash: await argon2.hash("123456"), expiresAt: new Date(Date.now() - 60_000), ipAddress: "10.0.0.1", maxAttempts: 5 } });
      const xp = await call(R.otpVerify.POST, "POST", "/auth/otp/verify", { body: { mobile: xDigits, code: "123456", device: device(install()), name: "Verify" } });
      check("OTP expired code → 400 OTP_EXPIRED, no tokens, no student", xp.status === 400 && xp.body.error?.code === "OTP_EXPIRED" && !xp.body.tokens && (await prisma.student.count({ where: { mobile: `+91${xDigits}` } })) === 0, xp.body);

      // Too many wrong codes → locked after the website's 5 attempts per code (even the right code is refused).
      const lDigits = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
      mobiles.push(`+91${lDigits}`);
      await prisma.otpRequest.create({ data: { mobile: `+91${lDigits}`, purpose: "LOGIN", otpHash: await argon2.hash("654321"), expiresAt: new Date(Date.now() + 5 * 60_000), ipAddress: "10.0.0.1", maxAttempts: 5 } });
      const insL = install();
      const wrong: number[] = [];
      for (let k = 0; k < 5; k++) wrong.push((await call(R.otpVerify.POST, "POST", "/auth/otp/verify", { body: { mobile: lDigits, code: "000000", device: device(insL) } })).status);
      const locked = await call(R.otpVerify.POST, "POST", "/auth/otp/verify", { body: { mobile: lDigits, code: "654321", device: device(insL) } });
      check("OTP 5 wrong codes → 400 each, then the correct code → 429 RATE_LIMITED, no student",
        wrong.every((st) => st === 400) && locked.status === 429 && locked.body.error?.code === "RATE_LIMITED" && !locked.body.tokens && (await prisma.student.count({ where: { mobile: `+91${lDigits}` } })) === 0,
        { wrong, locked: locked.body });
    }

    // ── AUTH-FULL: password sign-in, one-form registration, Forgot Password (website logic) ──
    {
      const ident = (s: string) => { extraIdentifiers.push(s.trim().toLowerCase()); return s; };
      const newDigits = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
      /** A REGISTER code for the number, made the way lib/otp.ts makes it (no SMS). */
      const regCode = async (digits: string, purpose: "REGISTER" | "RESET_PASSWORD" = "REGISTER") => {
        const code = String(Math.floor(100000 + Math.random() * 899999));
        if (!mobiles.includes(`+91${digits}`)) mobiles.push(`+91${digits}`);
        await prisma.otpRequest.create({ data: { mobile: `+91${digits}`, purpose, otpHash: await argon2.hash(code), expiresAt: new Date(Date.now() + 5 * 60_000), ipAddress: "10.0.0.1", maxAttempts: 5 } });
        return code;
      };
      const pending = (digits: string) => prisma.otpRequest.count({ where: { mobile: `+91${digits}`, purpose: "REGISTER", consumedAt: null } });
      const reg = (body: Json) => call(R.register.POST, "POST", "/auth/register", { body: { acceptTerms: true, ...body } });
      const pwLogin = (identifier: string, password: string, installId: string) => call(R.password.POST, "POST", "/auth/password", { body: { identifier, password, device: device(installId) } });
      const PW = `Verify-${RUN}-pass1`;

      const cfgPw = await call(R.config.GET, "GET", "/config");
      check("config: features.passwordLogin = website passwordEnabled (default on)", cfgPw.body.features?.passwordLogin === true, cfgPw.body.features);

      // Registration success: ONE student, verified mobile, lowercase email, password, website side-effects.
      const rDigits = newDigits();
      const rEmail = ident(`Verify-Reg-${RUN}@Example.test`);
      const insR = install();
      const rOk = await reg({ name: "  Verify   Register ", mobile: `+91 ${rDigits}`, code: await regCode(rDigits), email: rEmail, password: PW, confirmPassword: PW, device: device(insR) });
      if (rOk.body.student?.id) createdStudents.push(rOk.body.student.id);
      const rRow = rOk.body.student?.id ? await prisma.student.findUnique({ where: { id: rOk.body.student.id }, include: { profile: true } }) : null;
      const rAct = rRow ? await prisma.studentActivity.findFirst({ where: { studentId: rRow.id, activity: "REGISTERED" } }) : null;
      check("register: 200 tokens, isNewStudent, email lowercased, mobile E.164 verified, argon2 password, name normalised, profile + REGISTERED",
        rOk.status === 200 && rOk.body.isNewStudent === true && !!rOk.body.tokens?.refreshToken && rRow?.email === rEmail.toLowerCase() && rRow?.mobile === `+91${rDigits}` && !!rRow?.mobileVerifiedAt &&
          rRow?.passwordHash?.startsWith("$argon2") && rRow?.name === "Verify Register" && rRow?.authProvider === "CREDENTIALS" && !!rRow?.profile && (rAct?.metadata as Json)?.method === "password" &&
          rOk.body.student?.mobileVerified === true && rOk.body.student?.emailVerified === false,
        { body: rOk.body, rRow: rRow && { ...rRow, passwordHash: !!rRow.passwordHash } });
      const rMe = await call(R.me.GET as Handler, "GET", "/me", { token: rOk.body.tokens?.accessToken, installId: insR });
      check("register: access token works (/me)", rMe.status === 200 && rMe.body.student?.id === rRow?.id, rMe.body);

      // ACCOUNT_EXISTS only after the OTP is proven (no account lookup without the code).
      const eDigits = newDigits();
      const eCode = await regCode(eDigits);
      const eGuess = await reg({ name: "Verify Dup", mobile: eDigits, code: "000000", email: rEmail.toUpperCase(), password: PW, confirmPassword: PW, device: device(install()) });
      await regCode(rDigits); // a pending code exists for the taken number; the guess is wrong
      const mGuess = await reg({ name: "Verify Dup", mobile: rDigits, code: "000000", email: ident(`verify-guess-${RUN}@example.test`), password: PW, confirmPassword: PW, device: device(install()) });
      check("register: wrong code with an existing email / existing mobile → 400 OTP_INVALID, never ACCOUNT_EXISTS (no enumeration)",
        eGuess.status === 400 && eGuess.body.error?.code === "OTP_INVALID" && mGuess.status === 400 && mGuess.body.error?.code === "OTP_INVALID", { eGuess: eGuess.body, mGuess: mGuess.body });
      const eDup = await reg({ name: "Verify Dup", mobile: eDigits, code: eCode, email: rEmail.toUpperCase(), password: PW, confirmPassword: PW, device: device(install()) });
      check("register: right code + same email (any case) → 409 ACCOUNT_EXISTS, no student",
        eDup.status === 409 && eDup.body.error?.code === "ACCOUNT_EXISTS" && (await prisma.student.count({ where: { mobile: `+91${eDigits}` } })) === 0, eDup.body);
      // ACCOUNT_EXISTS — mobile, including an old account that stored the number without +91.
      const mDup = await reg({ name: "Verify Dup", mobile: rDigits, code: await regCode(rDigits), email: ident(`verify-reg2-${RUN}@example.test`), password: PW, confirmPassword: PW, device: device(install()) });
      check("register: same mobile → 409 ACCOUNT_EXISTS", mDup.status === 409 && mDup.body.error?.code === "ACCOUNT_EXISTS" && (await prisma.student.count({ where: { email: `verify-reg2-${RUN}@example.test` } })) === 0, mDup.body);
      const lDigits2 = newDigits();
      const legacy = await prisma.student.create({ data: { studentId: `VFL${RUN}${Math.floor(Math.random() * 1000)}`, name: "Verify Legacy", mobile: lDigits2, authProvider: "CREDENTIALS" } });
      createdStudents.push(legacy.id);
      const lDup = await reg({ name: "Verify Dup", mobile: `0${lDigits2}`, code: await regCode(lDigits2), email: ident(`verify-reg3-${RUN}@example.test`), password: PW, confirmPassword: PW, device: device(install()) });
      check("register: mobile stored in an old spelling (no +91) → 409 ACCOUNT_EXISTS", lDup.status === 409 && lDup.body.error?.code === "ACCOUNT_EXISTS" && (await prisma.student.count({ where: { email: `verify-reg3-${RUN}@example.test` } })) === 0, lDup.body);

      // Website registerSchema rules (same messages), checked before the code is consumed.
      const vDigits = newDigits();
      const vCode = await regCode(vDigits);
      const base = { name: "Verify Valid", mobile: vDigits, code: vCode, email: ident(`verify-v-${RUN}@example.test`), password: PW, confirmPassword: PW, device: device(install()) };
      const bad: [string, Json, RegExp][] = [
        ["passwords differ", { confirmPassword: `${PW}x` }, /Passwords do not match/],
        ["password < 8", { password: "short", confirmPassword: "short" }, /at least 8/],
        ["bad email", { email: "not-an-email" }, /valid email/],
        ["terms not accepted", { acceptTerms: false }, /Terms/],
        ["name too short", { name: "A" }, /full name/],
        ["non-Indian mobile", { mobile: "+1 5551234567" }, /Indian mobile/],
      ];
      for (const [label, patch, msg] of bad) {
        const r = await reg({ ...base, ...patch });
        check(`register validation: ${label} → 400 VALIDATION`, r.status === 400 && r.body.error?.code === "VALIDATION" && msg.test(r.body.error?.message ?? ""), r.body);
      }
      check("register validation: no OTP consumed, no student", (await pending(vDigits)) === 1 && (await prisma.student.count({ where: { mobile: `+91${vDigits}` } })) === 0);
      const wrongCode = await reg({ ...base, code: "000000" });
      check("register: wrong code → 400 OTP_INVALID, no student", wrongCode.status === 400 && wrongCode.body.error?.code === "OTP_INVALID" && (await prisma.student.count({ where: { mobile: `+91${vDigits}` } })) === 0, wrongCode.body);
      // Unique-constraint race: two parallel registrations for one number → exactly one student.
      const raceDigits = newDigits();
      const raceCode = await regCode(raceDigits);
      const race = await Promise.all([0, 1].map((k) => reg({ name: "Verify Race", mobile: raceDigits, code: raceCode, email: ident(`verify-race${k}-${RUN}@example.test`), password: PW, confirmPassword: PW, device: device(install()) })));
      for (const r of race) if (r.body.student?.id) createdStudents.push(r.body.student.id);
      check("register race: same number twice in parallel → exactly one student, the other refused",
        (await prisma.student.count({ where: { mobile: `+91${raceDigits}` } })) === 1 && race.filter((r) => r.status === 200).length === 1 && race.some((r) => r.status >= 400), race.map((r) => r.body));

      // Password sign-in: User ID / email / mobile spellings → same student (same install: one device).
      const sid = rRow!.id;
      const userId = rRow!.studentId;
      const ids: [string, string][] = [["User ID (lower case)", userId.toLowerCase()], ["email (upper case)", rEmail.toUpperCase()], ["mobile 10 digits", rDigits], ["mobile +91 spaced", `+91 ${rDigits}`]];
      for (const [label, id] of ids) {
        ident(id);
        const r = await pwLogin(id, PW, insR);
        check(`password login via ${label} → 200 same student`, r.status === 200 && r.body.student?.id === sid && r.body.isNewStudent === false && !!r.body.tokens?.accessToken, r.body);
      }
      const pwAct = await prisma.studentActivity.findFirst({ where: { studentId: sid, activity: "LOGIN" }, orderBy: { createdAt: "desc" } });
      const pwAtt = await prisma.studentLoginAttempt.findFirst({ where: { studentId: sid, method: "PASSWORD", success: true } });
      const lastLogin = (await prisma.student.findUnique({ where: { id: sid }, select: { lastLoginAt: true } }))?.lastLoginAt;
      check("password login: website records (LOGIN activity method password, PASSWORD attempt, lastLoginAt), one live MOBILE session",
        (pwAct?.metadata as Json)?.method === "password" && (pwAct?.metadata as Json)?.client === "mobile" && !!pwAtt && !!lastLogin && (await prisma.studentSession.count({ where: { studentId: sid, revokedAt: null, method: "MOBILE" } })) === 1);
      const wrongPw = await pwLogin(userId, "wrong-password", insR);
      const unknownId = await pwLogin(ident(`nobody-${RUN}@example.test`), PW, insR);
      check("password login: wrong password → 401 INVALID_CREDENTIALS", wrongPw.status === 401 && wrongPw.body.error?.code === "INVALID_CREDENTIALS", wrongPw.body);
      check("password login: unknown account → same 401 + same message (no enumeration)", unknownId.status === 401 && unknownId.body.error?.code === "INVALID_CREDENTIALS" && unknownId.body.error?.message === wrongPw.body.error?.message, unknownId.body);
      const noPwStudent = await otpLogin(install()); // OTP account: no password set
      const noPw = await pwLogin(noPwStudent.digits, PW, install());
      check("password login: account without a password → same 401", noPw.status === 401 && noPw.body.error?.code === "INVALID_CREDENTIALS", noPw.body);

      // Rate limits: website per-identifier cap (10 failures / 15 min, any IP) and the app's per-install cap.
      const rlEmail = ident(`verify-rl-${RUN}@example.test`);
      const rlStudent = await prisma.student.create({ data: { studentId: `VFR${RUN}${Math.floor(Math.random() * 1000)}`, name: "Verify RL", email: rlEmail, passwordHash: await argon2.hash(PW), authProvider: "CREDENTIALS" } });
      createdStudents.push(rlStudent.id);
      const rlFails: number[] = [];
      for (let k = 0; k < 10; k++) rlFails.push((await pwLogin(rlEmail, "wrong-password", install())).status);
      const rlRight = await pwLogin(rlEmail, PW, install());
      check("password rate limit: 10 failures for one identifier → right password now 429 RATE_LIMITED", rlFails.every((st) => st === 401) && rlRight.status === 429 && rlRight.body.error?.code === "RATE_LIMITED", { rlFails, rlRight: rlRight.body });
      const insRl = install();
      for (let k = 0; k < 10; k++) await pwLogin(ident(`verify-rl-x${k}-${RUN}@example.test`), "wrong-password", insRl);
      const rlInstall = await pwLogin(ident(`verify-rl-y-${RUN}@example.test`), "wrong-password", insRl);
      check("password rate limit: 10 failures from one install → 429 RATE_LIMITED", rlInstall.status === 429 && rlInstall.body.error?.code === "RATE_LIMITED", rlInstall.body);

      // Duplicate prevention: registered (unverified email) then Google with the same email → never a second account.
      const gReg1 = await call(R.google.POST, "POST", "/auth/google", { body: { idToken: await gToken(good.privateKey, { sub: `g-${RUN}-reg`, email: rEmail.toLowerCase(), email_verified: true }), device: device(insR) } });
      check("register then Google (same email, account email not yet verified) → 409 GOOGLE_LINK_UNVERIFIED, still one account",
        gReg1.status === 409 && gReg1.body.error?.code === "GOOGLE_LINK_UNVERIFIED" && (await prisma.student.count({ where: { email: rEmail.toLowerCase() } })) === 1, gReg1.body);
      await prisma.student.update({ where: { id: sid }, data: { emailVerifiedAt: new Date() } }); // as after the email-verification flow
      const gReg2 = await call(R.google.POST, "POST", "/auth/google", { body: { idToken: await gToken(good.privateKey, { sub: `g-${RUN}-reg`, email: rEmail.toLowerCase(), email_verified: true }), device: device(insR) } });
      check("register then Google after email verified → links SAME student, no new row",
        gReg2.status === 200 && gReg2.body.student?.id === sid && gReg2.body.isNewStudent === false && (await prisma.student.count({ where: { email: rEmail.toLowerCase() } })) === 1, gReg2.body);

      // Several Android client ids (EAS key + Play App Signing key): all accepted, config shows the first.
      {
        const { clearMobileConfigCache, getMobileConfig } = await import("@/lib/mobile/config");
        const prevIds = process.env.MOBILE_GOOGLE_CLIENT_IDS;
        process.env.MOBILE_GOOGLE_CLIENT_IDS = JSON.stringify({ android: ["verify-android.apps.googleusercontent.com", "verify-play.apps.googleusercontent.com"] });
        clearMobileConfigCache();
        const cfg2 = await call(R.config.GET, "GET", "/config");
        const gPlay = await call(R.google.POST, "POST", "/auth/google", { body: { idToken: await gToken(good.privateKey, { sub: `g-${RUN}-reg`, email: rEmail.toLowerCase(), email_verified: true, azp: "verify-play.apps.googleusercontent.com" }, "verify-play.apps.googleusercontent.com"), device: device(insR) } });
        const gOther = await call(R.google.POST, "POST", "/auth/google", { body: { idToken: await gToken(good.privateKey, { sub: `g-${RUN}-reg`, email: rEmail.toLowerCase(), email_verified: true }, "verify-other.apps.googleusercontent.com"), device: device(install()) } });
        check("google: 2nd Android client id (array) accepted as aud+azp; config android = first; unknown aud still 401",
          cfg2.body.googleClientIds?.android === "verify-android.apps.googleusercontent.com" && gPlay.status === 200 && gPlay.body.student?.id === sid && gOther.status === 401, { cfg: cfg2.body.googleClientIds, gPlay: gPlay.body, gOther: gOther.body });
        process.env.MOBILE_GOOGLE_CLIENT_IDS = JSON.stringify({ android: " a.apps.googleusercontent.com , b.apps.googleusercontent.com ," });
        clearMobileConfigCache();
        const c3 = await getMobileConfig();
        check("google: comma-separated Android ids parsed", c3.googleClientIds.android === "a.apps.googleusercontent.com" && JSON.stringify(c3.googleAndroidClientIds) === JSON.stringify(["a.apps.googleusercontent.com", "b.apps.googleusercontent.com"]), c3);
        process.env.MOBILE_GOOGLE_CLIENT_IDS = prevIds;
        clearMobileConfigCache();
      }

      // Forgot Password: no enumeration on send; verify → token; complete ends every session.
      const sendKnown = await call(R.resetSend.POST, "POST", "/auth/password-reset/send", { installId: install(), body: { identifier: ident(userId) } });
      const sendUnknown = await call(R.resetSend.POST, "POST", "/auth/password-reset/send", { installId: install(), body: { identifier: ident(`nobody-${RUN}@example.test`) } });
      const strip = (b: Json) => JSON.stringify({ ...b, serverNow: undefined });
      check("reset send: known and unknown account → identical 200 {sent:true} (no enumeration, no devCode)",
        sendKnown.status === 200 && sendUnknown.status === 200 && sendKnown.body.sent === true && strip(sendKnown.body) === strip(sendUnknown.body) && !("devCode" in sendKnown.body), { sendKnown: sendKnown.body, sendUnknown: sendUnknown.body });
      await prisma.otpRequest.updateMany({ where: { mobile: `+91${rDigits}`, purpose: "RESET_PASSWORD", consumedAt: null }, data: { consumedAt: new Date() } });
      const resetCode = await regCode(rDigits, "RESET_PASSWORD");
      const vWrong = await call(R.resetVerify.POST, "POST", "/auth/password-reset/verify", { installId: install(), body: { identifier: userId, code: "000000" } });
      const vUnknown = await call(R.resetVerify.POST, "POST", "/auth/password-reset/verify", { installId: install(), body: { identifier: `nobody-${RUN}@example.test`, code: "123456" } });
      check("reset verify: wrong code and unknown account → same 400 OTP_INVALID message", vWrong.status === 400 && vWrong.body.error?.code === "OTP_INVALID" && vUnknown.status === 400 && vUnknown.body.error?.message === vWrong.body.error?.message, { vWrong: vWrong.body, vUnknown: vUnknown.body });
      // Two live sessions before the reset: this install + another device.
      const insR2 = install();
      const before1 = await pwLogin(rEmail, PW, insR);
      const before2 = await pwLogin(userId, PW, insR2);
      const vOk = await call(R.resetVerify.POST, "POST", "/auth/password-reset/verify", { installId: install(), body: { identifier: `+91${rDigits}`, code: resetCode } });
      check("reset verify: right code (mobile identifier) → resetToken", vOk.status === 200 && typeof vOk.body.resetToken === "string" && vOk.body.resetToken.length > 20, vOk.body);
      const NEWPW = `Verify-${RUN}-new2`;
      const cMismatch = await call(R.resetComplete.POST, "POST", "/auth/password-reset/complete", { body: { resetToken: vOk.body.resetToken, newPassword: NEWPW, confirmPassword: `${NEWPW}x` } });
      check("reset complete: passwords differ → 400 VALIDATION", cMismatch.status === 400 && cMismatch.body.error?.code === "VALIDATION", cMismatch.body);
      const cShort = await call(R.resetComplete.POST, "POST", "/auth/password-reset/complete", { body: { resetToken: vOk.body.resetToken, newPassword: "short", confirmPassword: "short" } });
      check("reset complete: < 8 chars → 400 VALIDATION", cShort.status === 400 && cShort.body.error?.code === "VALIDATION", cShort.body);
      const cOk = await call(R.resetComplete.POST, "POST", "/auth/password-reset/complete", { body: { resetToken: vOk.body.resetToken, newPassword: NEWPW, confirmPassword: NEWPW } });
      check("reset complete → 200 ok", cOk.status === 200 && cOk.body.ok === true, cOk.body);
      const after1 = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: before1.body.tokens?.refreshToken, installId: insR } });
      const after2 = await call(R.refresh.POST, "POST", "/auth/refresh", { body: { refreshToken: before2.body.tokens?.refreshToken, installId: insR2 } });
      const afterMe = await call(R.me.GET as Handler, "GET", "/me", { token: before1.body.tokens?.accessToken, installId: insR });
      check("reset complete: every mobile refresh token and access token ends (401)", before1.status === 200 && before2.status === 200 && after1.status === 401 && after2.status === 401 && afterMe.status === 401,
        { after1: after1.body, after2: after2.body, afterMe: afterMe.body });
      check("reset complete: no live session left for the student", (await prisma.studentSession.count({ where: { studentId: sid, revokedAt: null } })) === 0);
      const reuse = await call(R.resetComplete.POST, "POST", "/auth/password-reset/complete", { body: { resetToken: vOk.body.resetToken, newPassword: NEWPW, confirmPassword: NEWPW } });
      check("reset complete: token is single use → 400 OTP_EXPIRED", reuse.status === 400 && reuse.body.error?.code === "OTP_EXPIRED", reuse.body);
      const oldPw = await pwLogin(userId, PW, insR);
      const newPw = await pwLogin(userId, NEWPW, insR);
      check("after reset: old password 401, new password 200", oldPw.status === 401 && newPw.status === 200 && newPw.body.student?.id === sid, { oldPw: oldPw.body, newPw: newPw.body });

      // Toggles + Platform Controls, the website's answers.
      const prevProv = await prisma.setting.findUnique({ where: { key: "auth.providers" } });
      const { bumpProviderConfigEpoch } = await import("@/lib/auth-provider-config");
      const pc = await import("@/lib/platform-controls");
      try {
        const off = { ...((prevProv?.value as Json) ?? {}), toggles: { ...(((prevProv?.value as Json) ?? {}).toggles ?? {}), passwordEnabled: false } };
        await prisma.setting.upsert({ where: { key: "auth.providers" }, update: { value: off }, create: { key: "auth.providers", value: off } });
        bumpProviderConfigEpoch();
        const cOff = await call(R.config.GET, "GET", "/config");
        const pOff = await pwLogin(userId, NEWPW, insR);
        const rOff = await reg({ ...base, email: ident(`verify-off-${RUN}@example.test`) });
        const sOff = await call(R.resetSend.POST, "POST", "/auth/password-reset/send", { installId: install(), body: { identifier: userId } });
        check("passwordEnabled off: config passwordLogin=false; password/register/reset send → 403 FORBIDDEN",
          cOff.body.features?.passwordLogin === false && pOff.status === 403 && rOff.status === 403 && sOff.status === 403 && [pOff, rOff, sOff].every((x) => x.body.error?.code === "FORBIDDEN"),
          { c: cOff.body.features, p: pOff.body, r: rOff.body, s: sOff.body });
      } finally {
        if (prevProv) await prisma.setting.update({ where: { key: "auth.providers" }, data: { value: prevProv.value as object } });
        else await prisma.setting.delete({ where: { key: "auth.providers" } }).catch(() => {});
        bumpProviderConfigEpoch();
      }
      const prevPc = await prisma.setting.findUnique({ where: { key: pc.PLATFORM_CONTROLS_KEY } });
      try {
        const st = pc.defaultPlatformControls();
        st.lockdown = { ...st.lockdown, on: true, until: null };
        const value = JSON.parse(JSON.stringify(st));
        await prisma.setting.upsert({ where: { key: pc.PLATFORM_CONTROLS_KEY }, update: { value }, create: { key: pc.PLATFORM_CONTROLS_KEY, value } });
        pc.bumpPlatformControlsCache();
        const pLock = await pwLogin(userId, NEWPW, insR);
        const rLock = await reg({ ...base, email: ident(`verify-lock-${RUN}@example.test`) });
        check("lockdown: password sign-in and registration → 503 NOT_AVAILABLE", pLock.status === 503 && rLock.status === 503 && pLock.body.error?.code === "NOT_AVAILABLE", { pLock: pLock.body, rLock: rLock.body });
      } finally {
        if (prevPc) await prisma.setting.update({ where: { key: pc.PLATFORM_CONTROLS_KEY }, data: { value: prevPc.value as object } });
        else await prisma.setting.delete({ where: { key: pc.PLATFORM_CONTROLS_KEY } }).catch(() => {});
        pc.bumpPlatformControlsCache();
      }
    }
    setGoogleKeySetForTests(null);

    // ── Premium / store / push ───────────────────────────────────────────
    const ent = await call(R.entitlements.GET as Handler, "GET", "/entitlements", { token: tokE.accessToken, installId: insE });
    check("entitlements: 200, no full access", ent.status === 200 && ent.body.hasFullAccess === false && Array.isArray(ent.body.plans), ent.body);
    const plans = await call(R.plans.GET as Handler, "GET", "/plans", { token: tokE.accessToken, installId: insE });
    check("plans: 200, store ids null when unmapped", plans.status === 200 && plans.body.plans?.every((x: Json) => x.storeProductIds?.apple === null && x.storeProductIds?.google === null), plans.body);
    const buy = await call(R.purchase.POST as Handler, "POST", "/purchases/verify", {
      token: tokE.accessToken,
      installId: insE,
      body: { platform: "google", productId: PRODUCT, transactionId: "GPA.verify", receipt: "token-verify" },
    });
    check("store verify disabled → 403 FORBIDDEN", buy.status === 403 && buy.body.error?.code === "FORBIDDEN", buy.body);
    const push = await call(R.push.POST as Handler, "POST", "/push-tokens", { token: tokE.accessToken, installId: insE, body: { token: `ExponentPushToken[verify${RUN}abcdef]`, platform: "android", installId: insE } });
    const pushDel = await call(R.push.DELETE as Handler, "DELETE", "/push-tokens", { token: tokE.accessToken, installId: insE, body: {} });
    check("push token register + delete", push.status === 200 && pushDel.status === 200, { push: push.body, pushDel: pushDel.body });
    const notes = await call(R.notifications.GET as Handler, "GET", "/notifications", { token: tokE.accessToken, installId: insE });
    check("notifications: 200", notes.status === 200 && Array.isArray(notes.body.notifications), notes.body);

    // ── M4 push pipeline (Expo HTTP endpoint stubbed: no real network send) ──
    {
      const push = await import("@/lib/mobile/push");
      const { runPushWorker } = await import("@/lib/mobile/push-triggers");
      const realFetch = globalThis.fetch;
      const prevFlag = process.env.MOBILE_PUSH_ENABLED;
      const prevExpo = process.env.EXPO_ACCESS_TOKEN;
      const prevHook = process.env.MOBILE_PUSH_ANNOUNCEMENT_HOOK;
      const { PUSH_WATERMARK_KEY, notifyAnnouncementPublished } = await import("@/lib/mobile/push-triggers");
      const prevMark = await prisma.setting.findUnique({ where: { key: PUSH_WATERMARK_KEY } });
      let annId: string | null = null;
      process.env.EXPO_ACCESS_TOKEN = "verify-expo-access-token";
      delete process.env.MOBILE_PUSH_ANNOUNCEMENT_HOOK;
      const startedAt = new Date();
      type Sent = { url: string; body: any; auth: string | null };
      const sent: Sent[] = [];
      let sendReply: (msgs: any[]) => { status: number; body: unknown } = (msgs) => ({ status: 200, body: { data: msgs.map((_, k) => ({ status: "ok", id: `tk_${RUN}_${sent.length}_${k}_${randomBytes(3).toString("hex")}` })) } });
      let receiptReply: (ids: string[]) => unknown = () => ({ data: {} });
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (!url.startsWith("https://exp.host/")) throw new Error(`unexpected network call in verify: ${url}`);
        const body = JSON.parse(String(init?.body ?? "null"));
        sent.push({ url, body, auth: new Headers(init?.headers).get("authorization") });
        if (url === push.EXPO_RECEIPTS_URL) return new Response(JSON.stringify(receiptReply(body.ids)), { status: 200 });
        const r = sendReply(body);
        return new Response(JSON.stringify(r.body), { status: r.status });
      }) as typeof fetch;
      try {
        const insP = install();
        const p = await otpLogin(insP);
        const asP = { token: p.body.tokens.accessToken as string, installId: insP };
        const sid = p.body.student.id as string;

        // Preferences (server-side, per student).
        const g0 = await call(R.pushPrefs.GET as Handler, "GET", "/notifications/preferences", asP);
        check("push prefs: default all on", g0.status === 200 && g0.body.examAnnouncements && g0.body.testReminders && g0.body.results && g0.body.premiumAccess, g0.body);
        const put = await call(R.pushPrefs.PUT as Handler, "PUT", "/notifications/preferences", { ...asP, body: { results: false } });
        check("push prefs: PUT partial → saved, others unchanged", put.status === 200 && put.body.results === false && put.body.testReminders === true, put.body);
        const bad = await call(R.pushPrefs.PUT as Handler, "PUT", "/notifications/preferences", { ...asP, body: { marketing: true } });
        check("push prefs: unknown category → 400", bad.status === 400, bad.body);
        const noAuth = await call(R.pushPrefs.GET as Handler, "GET", "/notifications/preferences", {});
        check("push prefs: unauthenticated → 401", noAuth.status === 401, noAuth.body);

        // Register / one token per install / unregister.
        const t1 = `ExponentPushToken[p1${RUN}abcdefgh]`;
        const t2 = `ExponentPushToken[p2${RUN}abcdefgh]`;
        await call(R.push.POST as Handler, "POST", "/push-tokens", { ...asP, body: { token: t1, platform: "android", installId: insP } });
        const r2 = await call(R.push.POST as Handler, "POST", "/push-tokens", { ...asP, body: { token: t2, platform: "android", installId: insP } });
        const live = await prisma.mobilePushToken.findMany({ where: { studentId: sid, revokedAt: null }, select: { token: true } });
        check("push register: token refresh supersedes the install's old token (one live per install)", r2.status === 200 && live.length === 1 && live[0].token === t2, live);
        const wrongInst = await call(R.push.POST as Handler, "POST", "/push-tokens", { ...asP, body: { token: t1, platform: "android", installId: install() } });
        check("push register: another installId → 403", wrongInst.status === 403, wrongInst.body);
        const badTok = await call(R.push.POST as Handler, "POST", "/push-tokens", { ...asP, body: { token: "fcm-raw-token", platform: "android", installId: insP } });
        check("push register: non-Expo token → 400", badTok.status === 400, badTok.body);
        await call(R.push.DELETE as Handler, "DELETE", "/push-tokens", { ...asP, body: {} });
        check("push unregister: install token revoked", (await prisma.mobilePushToken.count({ where: { studentId: sid, revokedAt: null } })) === 0);
        await call(R.push.POST as Handler, "POST", "/push-tokens", { ...asP, body: { token: t2, platform: "android", installId: insP } });
        check("push re-register after unregister: live again", (await prisma.mobilePushToken.count({ where: { token: t2, revokedAt: null } })) === 1);

        // Flag OFF → nothing queued, no network.
        delete process.env.MOBILE_PUSH_ENABLED;
        const off = await push.enqueuePush([{ studentId: sid, eventKey: `v:${RUN}:off`, category: "testReminders", title: "x", body: "y" }]);
        check("push disabled (MOBILE_PUSH_ENABLED unset): no row, no send", off === 0 && sent.length === 0 && (await prisma.mobilePushDelivery.count({ where: { studentId: sid } })) === 0);
        process.env.MOBILE_PUSH_ENABLED = "1";

        // Send + dedupe.
        const ev = { studentId: sid, eventKey: `v:${RUN}:remind`, category: "testReminders" as const, title: "Live test starts soon", body: "Verify mock starts in 30 min.", link: "/test/LIVE/x" };
        const n1 = await push.enqueuePush([ev]);
        const d1 = await prisma.mobilePushDelivery.findUnique({ where: { studentId_eventKey: { studentId: sid, eventKey: ev.eventKey } }, include: { tickets: true } });
        const msg = sent[0]?.body?.[0];
        check("push send: 1 request to Expo, message to the live token with link data, delivery SENT + OK ticket",
          n1 === 1 && sent.length === 1 && sent[0].url === push.EXPO_SEND_URL && msg?.to === t2 && msg?.data?.link === "/test/LIVE/x" && msg?.data?.notificationId === d1?.id && sent[0].auth === "Bearer verify-expo-access-token" && d1?.status === "SENT" && d1.tickets.length === 1 && d1.tickets[0].status === "OK",
          { n1, sent: sent.length, d1 });
        const n2 = await push.enqueuePush([ev, ev]);
        const again = await push.dispatchDue();
        check("push dedupe: same event+student never queued or sent twice", n2 === 0 && sent.length === 1 && again.claimed === 0 && (await prisma.mobilePushDelivery.count({ where: { studentId: sid, eventKey: ev.eventKey } })) === 1, { n2, sent: sent.length, again });

        // No EXPO_ACCESS_TOKEN → refuse to send (row waits as PENDING), sends once configured.
        delete process.env.EXPO_ACCESS_TOKEN;
        await push.enqueuePush([{ studentId: sid, eventKey: `v:${RUN}:noauth`, category: "testReminders", title: "t", body: "b" }]);
        const dNoAuth = await prisma.mobilePushDelivery.findFirst({ where: { studentId: sid, eventKey: `v:${RUN}:noauth` } });
        const rcNoAuth = await push.checkReceipts({ olderThanMs: 0 });
        check("push without EXPO_ACCESS_TOKEN: nothing sent (send + receipts), row stays PENDING", sent.length === 1 && dNoAuth?.status === "PENDING" && dNoAuth.attempts === 0 && rcNoAuth.checked === 0, { dNoAuth, sent: sent.length });
        process.env.EXPO_ACCESS_TOKEN = "verify-expo-access-token";
        await push.dispatchDue();
        check("push after EXPO_ACCESS_TOKEN set: pending row sent", (await prisma.mobilePushDelivery.findUnique({ where: { id: dNoAuth!.id } }))?.status === "SENT" && sent.length === 2);

        // Expiry: stale queued pushes are EXPIRED, never sent; messages carry Expo `expiration`.
        const remindAt = Date.now() + 20 * 60_000;
        const sentE = sent.length;
        await push.enqueuePush([{ studentId: sid, eventKey: `remind:v${RUN}:${remindAt}`, category: "testReminders", title: "t", body: "b" }]);
        const expMsg = sent.slice(sentE).flatMap((x) => x.body)[0];
        check("push expiration: reminder message expires at the test start (Expo `expiration`)", expMsg?.expiration === Math.floor(remindAt / 1000), expMsg);
        await prisma.mobilePushDelivery.createMany({
          data: [
            { studentId: sid, eventKey: `remind:v${RUN}old:${Date.now() - 60_000}`, category: "testReminders", title: "late", body: "b" },
            { studentId: sid, eventKey: `v:${RUN}:stale`, category: "premiumAccess", title: "stale", body: "b", createdAt: new Date(Date.now() - 25 * 3_600_000) },
            { studentId: sid, eventKey: `v:${RUN}:stale-lease`, category: "results", title: "stale", body: "b", status: "SENDING", nextAttemptAt: new Date(Date.now() - 1000), createdAt: new Date(Date.now() - 25 * 3_600_000) },
          ],
        });
        const sentX = sent.length;
        const dx = await push.dispatchDue();
        const expRows = await prisma.mobilePushDelivery.findMany({ where: { studentId: sid, OR: [{ eventKey: { startsWith: `remind:v${RUN}old:` } }, { eventKey: { in: [`v:${RUN}:stale`, `v:${RUN}:stale-lease`] } }] }, select: { status: true } });
        check("push expiry: reminder after test start + 24 h-old items (incl. a lapsed SENDING lease) → EXPIRED, nothing sent",
          sent.length === sentX && dx.expired === 3 && expRows.length === 3 && expRows.every((r) => r.status === "EXPIRED"), { dx, expRows });

        // Preference filtering at send time (results is OFF for this student).
        const sentPref = sent.length;
        await push.enqueuePush([{ studentId: sid, eventKey: `v:${RUN}:result`, category: "results", title: "Result published", body: "Your result is out.", link: "/results/x" }]);
        const dr = await prisma.mobilePushDelivery.findFirst({ where: { studentId: sid, eventKey: `v:${RUN}:result` } });
        check("push prefs enforced: results OFF → SKIPPED PREFERENCE_OFF, no request", dr?.status === "SKIPPED" && dr.skipReason === "PREFERENCE_OFF" && sent.length === sentPref, dr);

        // Website announcement hook: its own flag (MOBILE_PUSH_ANNOUNCEMENT_HOOK), default off.
        annId = (await prisma.announcement.create({ data: { title: `Verify ann ${RUN}`, message: "Verify announcement", status: "PUBLISHED", audience: "ALL_STUDENTS" } })).id;
        const annKey = `ann:${annId}`;
        notifyAnnouncementPublished(annId);
        await new Promise((r) => setTimeout(r, 1500));
        check("announcement hook: MOBILE_PUSH_ANNOUNCEMENT_HOOK unset → nothing (even with push enabled)", (await prisma.mobilePushDelivery.count({ where: { eventKey: annKey } })) === 0);
        process.env.MOBILE_PUSH_ANNOUNCEMENT_HOOK = "1";
        notifyAnnouncementPublished(annId);
        let annRow = null;
        for (let k = 0; k < 40 && !(annRow = await prisma.mobilePushDelivery.findFirst({ where: { studentId: sid, eventKey: annKey, status: "SENT" } })); k++) await new Promise((r) => setTimeout(r, 250));
        const annMsg = sent.flatMap((x) => (Array.isArray(x.body) ? x.body : [])).find((m: Json) => m.data?.notificationId === annId);
        check("announcement hook ON: pushed once, tap marks the announcement itself (notificationId = announcement id)", !!annRow && !!annMsg && annMsg.data.link === "/notifications", { annRow, annMsg });
        await prisma.announcement.update({ where: { id: annId }, data: { message: "Edited" } });
        const sentAnn = sent.length;
        notifyAnnouncementPublished(annId);
        await new Promise((r) => setTimeout(r, 1500));
        check("announcement edit + re-publish: deduped on announcement id (no re-send)", sent.length === sentAnn && (await prisma.mobilePushDelivery.count({ where: { studentId: sid, eventKey: annKey } })) === 1);
        delete process.env.MOBILE_PUSH_ANNOUNCEMENT_HOOK;

        // In-app list = delivery log (+ announcements); mark read.
        const list = await call(R.notifications.GET as Handler, "GET", "/notifications", asP);
        const item = list.body.notifications?.find((x: Json) => x.id === d1?.id);
        check("alerts list: delivery-log items listed (even push-skipped) with link, unread", !!item && item.link === "/test/LIVE/x" && item.read === false && list.body.notifications.some((x: Json) => x.id === dr?.id), list.body);
        const rd = await call(R.notificationsRead.POST as Handler, "POST", "/notifications/read", { ...asP, body: { ids: [d1!.id] } });
        check("alerts mark read: delivery item read", rd.status === 200 && rd.body.notifications.find((x: Json) => x.id === d1?.id)?.read === true, rd.body);

        // Retryable error (HTTP 429) → backoff, then sent on the next run.
        sendReply = (msgs) => ({ status: 429, body: { errors: [{ code: "TOO_MANY_REQUESTS" }] } });
        await push.enqueuePush([{ studentId: sid, eventKey: `v:${RUN}:retry`, category: "testReminders", title: "t", body: "b" }]);
        const dRetry = await prisma.mobilePushDelivery.findFirst({ where: { studentId: sid, eventKey: `v:${RUN}:retry` } });
        check("push retry: 429 → PENDING with backoff (attempts=1, nextAttemptAt in future)", dRetry?.status === "PENDING" && dRetry.attempts === 1 && dRetry.nextAttemptAt > new Date(), dRetry);
        const notDue = await push.dispatchDue();
        check("push retry: not re-sent before the backoff elapses", notDue.claimed === 0, notDue);
        sendReply = (msgs) => ({ status: 200, body: { data: msgs.map((_, k) => ({ status: "ok", id: `tk_${RUN}_r${k}_${randomBytes(3).toString("hex")}` })) } });
        await prisma.mobilePushDelivery.update({ where: { id: dRetry!.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
        await push.dispatchDue();
        const dRetry2 = await prisma.mobilePushDelivery.findUnique({ where: { id: dRetry!.id } });
        check("push retry: after backoff → SENT (attempts=2)", dRetry2?.status === "SENT" && dRetry2.attempts === 2, dRetry2);

        // Batching: 150 events → 2 requests (100 + 50).
        const before = sent.length;
        await push.enqueuePush(Array.from({ length: 150 }, (_, k) => ({ studentId: sid, eventKey: `v:${RUN}:batch:${k}`, category: "premiumAccess" as const, title: "t", body: "b" })));
        const sizes = sent.slice(before).map((x) => x.body.length);
        check("push batching: 150 messages → requests of 100 + 50", JSON.stringify(sizes) === "[100,50]", sizes);

        // Receipts: DeviceNotRegistered → token revoked, ticket ERROR.
        const okTickets = await prisma.mobilePushTicket.findMany({ where: { delivery: { studentId: sid }, status: "OK" }, select: { ticketId: true } });
        receiptReply = (ids) => ({ data: Object.fromEntries(ids.map((id, k) => [id, k === 0 ? { status: "error", details: { error: "DeviceNotRegistered" } } : { status: "ok" }])) });
        const rc = await push.checkReceipts({ olderThanMs: 0 });
        const receiptCalls = sent.filter((x) => x.url === push.EXPO_RECEIPTS_URL);
        check("push receipts: polled in one request (≤1000 ids), DeviceNotRegistered → token revoked",
          receiptCalls.length === 1 && receiptCalls[0].body.ids.length === okTickets.length && rc.errors === 1 && rc.delivered === okTickets.length - 1 && (await prisma.mobilePushToken.count({ where: { token: t2, revokedAt: null } })) === 0,
          { rc, n: okTickets.length });

        // Ticket-level DeviceNotRegistered → token revoked, delivery FAILED; later events skip (NO_TOKEN).
        await call(R.push.POST as Handler, "POST", "/push-tokens", { ...asP, body: { token: t1, platform: "android", installId: insP } });
        sendReply = (msgs) => ({ status: 200, body: { data: msgs.map(() => ({ status: "error", message: "not registered", details: { error: "DeviceNotRegistered" } })) } });
        await push.enqueuePush([{ studentId: sid, eventKey: `v:${RUN}:dnr`, category: "testReminders", title: "t", body: "b" }]);
        const dDnr = await prisma.mobilePushDelivery.findFirst({ where: { studentId: sid, eventKey: `v:${RUN}:dnr` } });
        const t1Live = await prisma.mobilePushToken.count({ where: { token: t1, revokedAt: null } });
        const sentBefore = sent.length;
        await push.enqueuePush([{ studentId: sid, eventKey: `v:${RUN}:after-dnr`, category: "testReminders", title: "t", body: "b" }]);
        const dAfter = await prisma.mobilePushDelivery.findFirst({ where: { studentId: sid, eventKey: `v:${RUN}:after-dnr` } });
        check("push DeviceNotRegistered ticket → token deactivated, delivery FAILED, next event NO_TOKEN without a request",
          dDnr?.status === "FAILED" && t1Live === 0 && dAfter?.status === "SKIPPED" && dAfter.skipReason === "NO_TOKEN" && sent.length === sentBefore, { dDnr, t1Live, dAfter });
        sendReply = (msgs) => ({ status: 200, body: { data: msgs.map((_, k) => ({ status: "ok", id: `tk_${RUN}_z${k}_${randomBytes(3).toString("hex")}` })) } });

        // Revocation: logout-all (website) and logout (mobile) stop pushes to that install.
        await call(R.push.POST as Handler, "POST", "/push-tokens", { ...asP, body: { token: t1, platform: "android", installId: insP } });
        const { logoutAllStudentSessions } = await import("@/lib/student-devices");
        await logoutAllStudentSessions(sid, { studentId: sid });
        const sentB = sent.length;
        await push.enqueuePush([{ studentId: sid, eventKey: `v:${RUN}:after-logout-all`, category: "testReminders", title: "t", body: "b" }]);
        check("push after logout-all: token revoked at send time, nothing sent", sent.length === sentB && (await prisma.mobilePushToken.count({ where: { token: t1, revokedAt: null } })) === 0);
        const p2 = await otpLogin(insP, p.digits);
        const asP2 = { token: p2.body.tokens.accessToken as string, installId: insP };
        await call(R.push.POST as Handler, "POST", "/push-tokens", { ...asP2, body: { token: t1, platform: "android", installId: insP } });
        await call(R.logout.POST as Handler, "POST", "/auth/logout", { body: { refreshToken: p2.body.tokens.refreshToken } });
        check("push after mobile logout: install token revoked", (await prisma.mobilePushToken.count({ where: { token: t1, revokedAt: null } })) === 0);

        // Worker triggers: watermark (no back-fill before enable), premium access granted → one event, idempotent.
        const p3 = await otpLogin(insP, p.digits);
        const asP3 = { token: p3.body.tokens.accessToken as string, installId: insP };
        await call(R.push.POST as Handler, "POST", "/push-tokens", { ...asP3, body: { token: t1, platform: "android", installId: insP } });
        // Watermark: a run with push OFF clears it; the next enabled run sets it to that moment.
        await prisma.setting.upsert({ where: { key: PUSH_WATERMARK_KEY }, update: { value: "2020-01-01T00:00:00.000Z" }, create: { key: PUSH_WATERMARK_KEY, value: "2020-01-01T00:00:00.000Z" } });
        delete process.env.MOBILE_PUSH_ENABLED;
        const wOff = await runPushWorker();
        const markOff = await prisma.setting.findUnique({ where: { key: PUSH_WATERMARK_KEY } });
        process.env.MOBILE_PUSH_ENABLED = "1";
        const beforeOn = Date.now();
        await runPushWorker();
        const markOn = await prisma.setting.findUnique({ where: { key: PUSH_WATERMARK_KEY } });
        check("watermark: worker with push OFF clears it; re-enable starts from the new enable time", "skipped" in wOff && markOff === null && new Date(String(markOn?.value)).getTime() >= beforeOn - 1000, { wOff, markOff, markOn });

        const entOld = await prisma.studentEntitlement.create({ data: { studentId: sid, productId: PRODUCT, source: "ADMIN_GRANT", status: "ACTIVE", startsAt: new Date(), createdAt: new Date(Date.now() - 60_000) } });
        await prisma.setting.upsert({ where: { key: PUSH_WATERMARK_KEY }, update: { value: new Date(Date.now() - 30_000).toISOString() }, create: { key: PUSH_WATERMARK_KEY, value: new Date(Date.now() - 30_000).toISOString() } });
        const entRow = await prisma.studentEntitlement.create({ data: { studentId: sid, productId: PRODUCT, source: "ADMIN_GRANT", status: "ACTIVE", startsAt: new Date() } });
        const w1 = await runPushWorker();
        const w2 = await runPushWorker();
        const accessRows = await prisma.mobilePushDelivery.findMany({ where: { studentId: sid, eventKey: `access:${entRow.id}:granted` } });
        check("worker: grant before the enable watermark is not back-filled", (await prisma.mobilePushDelivery.count({ where: { eventKey: `access:${entOld.id}:granted` } })) === 0);
        check("worker: premium grant → one access event (SENT), second run adds nothing", accessRows.length === 1 && accessRows[0].status === "SENT" && accessRows[0].link === "/premium" && "access" in w2 && w2.access === 0, { accessRows, w1, w2 });

        // Token hijack: a token bound to another live device is not moved (403); after that device logs out it moves.
        const insQ = install();
        const q = await otpLogin(insQ);
        const asQ = { token: q.body.tokens.accessToken as string, installId: insQ };
        const steal = await call(R.push.POST as Handler, "POST", "/push-tokens", { ...asQ, body: { token: t1, platform: "android", installId: insQ } });
        check("push register: token live on another signed-in device → 403, binding unchanged", steal.status === 403 && (await prisma.mobilePushToken.findUnique({ where: { token: t1 } }))?.studentId === sid, steal.body);
        await call(R.logout.POST as Handler, "POST", "/auth/logout", { body: { refreshToken: p3.body.tokens.refreshToken } });
        const move = await call(R.push.POST as Handler, "POST", "/push-tokens", { ...asQ, body: { token: t1, platform: "android", installId: insQ } });
        check("push register: after the old device logs out the token binds to the requesting install", move.status === 200 && (await prisma.mobilePushToken.findUnique({ where: { token: t1 } }))?.studentId === q.body.student.id, move.body);
        const unv = await call(R.pushPrefs.GET as Handler, "GET", "/notifications/preferences", asQ);
        check("push prefs: same auth gate as /push-tokens (200 for a signed-in install)", unv.status === 200, unv.body);
      } catch (error) {
        check("push pipeline block threw", false, error instanceof Error ? `${error.name}: ${error.message}` : String(error));
      } finally {
        globalThis.fetch = realFetch;
        for (const [k, v] of [["EXPO_ACCESS_TOKEN", prevExpo], ["MOBILE_PUSH_ANNOUNCEMENT_HOOK", prevHook]] as const) if (v === undefined) delete process.env[k];
        else process.env[k] = v;
        if (annId) await prisma.announcement.delete({ where: { id: annId } }).catch(() => {});
        if (prevMark) await prisma.setting.update({ where: { key: PUSH_WATERMARK_KEY }, data: { value: prevMark.value as object } }).catch(() => {});
        else await prisma.setting.delete({ where: { key: PUSH_WATERMARK_KEY } }).catch(() => {});
        if (prevFlag === undefined) delete process.env.MOBILE_PUSH_ENABLED;
        else process.env.MOBILE_PUSH_ENABLED = prevFlag;
        // Rows the worker may have made for pre-existing synthetic students (created students cascade).
        await prisma.mobilePushDelivery.deleteMany({ where: { createdAt: { gte: startedAt } } }).catch(() => {});
      }
    }

    // Upgrade gate.
    const up = await R.me.GET(new Request("http://localhost/api/mobile/v1/me", { headers: { "x-app-version": "0.0.1" } }), { params: Promise.resolve({}) } as never);
    check("old app version → 426 UPGRADE_REQUIRED", up.status === 426 && ((await up.json()) as Json).error?.code === "UPGRADE_REQUIRED");

    // Web-started attempt is resumed by mobile (one attempt, both clients).
    const insF = install();
    const f = await otpLogin(insF);
    const webAttempt = await startMockTestAttempt(f.body.student.id, FREE_MOCK);
    const mob = await call(R.attempts.POST as Handler, "POST", "/attempts", { token: f.body.tokens.accessToken, installId: insF, body: { kind: "MOCK", testId: FREE_MOCK } });
    check("web-started attempt resumed by mobile start", mob.body.attemptId === webAttempt.id && mob.body.resumed === true, mob.body);
    // QA4-3: an old app version (below minSupportedVersion 1.0.0) can finish an existing attempt, not start one.
    {
      const old = { token: f.body.tokens.accessToken, installId: insF, version: "0.0.1", params: { id: webAttempt.id } };
      const p = `/attempts/${webAttempt.id}`;
      const og = await call(R.attempt.GET as Handler, "GET", p, old);
      check("old app: GET existing attempt → 200 (no 426)", og.status === 200, og.body);
      const exempt = await Promise.all([
        call(R.heartbeat.POST as Handler, "POST", `${p}/heartbeat`, old),
        call(R.answers.POST as Handler, "POST", `${p}/answers`, { ...old, body: {} }),
        call(R.submit.POST as Handler, "POST", `${p}/submit`, { ...old, body: {} }),
        call(R.result.GET as Handler, "GET", `${p}/result`, old),
        call(R.review.GET as Handler, "GET", `${p}/review`, old),
      ]);
      check("old app: heartbeat/answers/submit/result/review are not 426", exempt.every((r) => r.status !== 426), exempt.map((r) => r.status));
      const oldStart = await call(R.attempts.POST as Handler, "POST", "/attempts", { ...old, params: {}, body: { kind: "MOCK", testId: FREE_MOCK } });
      check("old app: starting an attempt → 426 UPGRADE_REQUIRED", oldStart.status === 426 && oldStart.body.error?.code === "UPGRADE_REQUIRED", oldStart.body);
      const oldTests = await call(R.tests.GET as Handler, "GET", "/tests", { ...old, params: {} });
      check("old app: other endpoints (/tests) still 426", oldTests.status === 426, oldTests.status);
      const oldRefresh = await call(R.refresh.POST, "POST", "/auth/refresh", { version: "0.0.1", body: { refreshToken: f.body.tokens.refreshToken, installId: insF } });
      check("old app: refresh not 426 (keeps an in-progress exam signed in)", oldRefresh.status === 200, oldRefresh.body);
    }
    await submitAttempt(webAttempt.id, f.body.student.id);
    const mobGet = await call(R.attempt.GET as Handler, "GET", `/attempts/${webAttempt.id}`, { token: f.body.tokens.accessToken, installId: insF, params: { id: webAttempt.id } });
    check("web submit visible to mobile (SUBMITTED, no questions)", mobGet.body.status === "SUBMITTED" && mobGet.body.questions?.length === 0, mobGet.body);
    const stray = await call(R.attempt.GET as Handler, "GET", `/attempts/${pd.id}`, { token: f.body.tokens.accessToken, installId: insF, params: pd });
    check("another student's attempt → 404", stray.status === 404, stray.body);
    // ═══ M3: B dashboard/profile/exams · C tests · E results/review/leaderboard · G Ask AI ═══
    {
      const insX = install();
      const x = await otpLogin(insX);
      const tokX = x.body.tokens;
      const sx = x.body.student?.id as string;
      const as = { token: tokX.accessToken, installId: insX };
      const BOGUS = `cm${RUN}notanexam0000000`;

      // ── B. /me, /exams, /exams/active, /dashboard ──────────────────────
      for (const [name, h, path] of [["/me", R.me.GET, "/me"], ["/exams", R.exams.GET, "/exams"], ["/dashboard", R.dashboard.GET, "/dashboard"], ["/tests", R.tests.GET, "/tests"]] as const) {
        const u = await call(h as Handler, "GET", path);
        check(`B/C: unauthenticated ${name} → 401`, u.status === 401 && u.body.error?.code === "UNAUTHENTICATED", u.body);
      }
      const meX = await call(R.me.GET as Handler, "GET", "/me", as);
      check("B: /me → own id, name, mobile", meX.status === 200 && meX.body.student?.id === sx && meX.body.student?.name === `Verify ${RUN}` && meX.body.student?.mobile?.endsWith(x.digits), meX.body);
      const exX = await call(R.exams.GET as Handler, "GET", "/exams", as);
      const exRow = exX.body.exams?.find((e: Json) => e.id === EXAM);
      check("B: /exams lists the exam enrolled + active", exX.status === 200 && exRow?.enrolled === true && exX.body.activeExamId === EXAM && typeof exRow.slug === "string", exX.body);
      const actBad = await call(R.examsActive.PUT as Handler, "PUT", "/exams/active", { ...as, body: { examId: BOGUS } });
      check("B: set active exam not enrolled → 403 FORBIDDEN", actBad.status === 403 && actBad.body.error?.code === "FORBIDDEN", actBad.body);
      const actEmpty = await call(R.examsActive.PUT as Handler, "PUT", "/exams/active", { ...as, body: {} });
      check("B: set active exam without examId → 400", actEmpty.status === 400, actEmpty.body);
      const actOk = await call(R.examsActive.PUT as Handler, "PUT", "/exams/active", { ...as, body: { examId: EXAM } });
      const prof = await prisma.studentProfile.findUnique({ where: { studentId: sx }, select: { targetExamId: true } });
      check("B: set active exam (enrolled) → 200 + saved as web targetExamId", actOk.status === 200 && actOk.body.activeExamId === EXAM && prof?.targetExamId === EXAM, actOk.body);
      const dBad = await call(R.dashboard.GET as Handler, "GET", `/dashboard?examId=${BOGUS}`, as);
      check("B: dashboard for a non-enrolled exam → 403", dBad.status === 403 && dBad.body.error?.code === "FORBIDDEN", dBad.body);
      const d0 = await call(R.dashboard.GET as Handler, "GET", `/dashboard?examId=${EXAM}`, as);
      check(
        "B: fresh dashboard → 0 tests, null accuracy/avg, no recent, countdown + premium present",
        d0.status === 200 && d0.body.stats?.testsCompleted === 0 && d0.body.stats.accuracyPercent === null && d0.body.stats.averageScorePercent === null && d0.body.recent?.length === 0 && !!d0.body.countdown?.status && typeof d0.body.premium?.hasFullAccess === "boolean",
        d0.body
      );

      // ── C. /tests list + detail ────────────────────────────────────────
      const tBad = await call(R.tests.GET as Handler, "GET", `/tests?examId=${BOGUS}&kind=MOCK`, as);
      check("C: tests for a non-enrolled exam → 403 FORBIDDEN", tBad.status === 403 && tBad.body.error?.code === "FORBIDDEN", tBad.body);
      const tKind = await call(R.tests.GET as Handler, "GET", `/tests?examId=${EXAM}&kind=NOPE`, as);
      check("C: tests with an unknown kind → 400", tKind.status === 400, tKind.body);
      const tMock = await call(R.tests.GET as Handler, "GET", `/tests?examId=${EXAM}&kind=MOCK`, as);
      const mockCards = (tMock.body.tests ?? []) as Json[];
      const upcoming = mockCards.find((c) => c.availableFrom && Date.parse(c.availableFrom) > Date.now());
      check("C: kind=MOCK returns only MOCK cards", tMock.status === 200 && mockCards.length >= 2 && mockCards.every((c) => c.kind === "MOCK"), mockCards.map((c) => c.kind));
      check("C: upcoming mock carries its future availableFrom", !!upcoming, mockCards.map((c) => [c.title, c.availableFrom]));
      check("C: unattempted cards have no in-progress/last attempt", mockCards.every((c) => c.inProgressAttemptId === null && c.lastAttemptId === null), mockCards);
      const tAll = await call(R.tests.GET as Handler, "GET", "/tests", as);
      const kinds = new Set(((tAll.body.tests ?? []) as Json[]).map((c) => c.kind));
      check("C: no kind/examId → active exam, MOCK + SUBJECT cards", tAll.status === 200 && kinds.has("MOCK") && kinds.has("SUBJECT"), [...kinds]);
      const subj = ((tAll.body.tests ?? []) as Json[]).filter((c) => c.kind === "SUBJECT");
      check("C: subject cards are untimed with a question count", subj.length > 0 && subj.every((c) => c.durationMinutes === null && typeof c.questionCount === "number"), subj);
      const dPaid = await call(R.testDetail.GET as Handler, "GET", `/tests/MOCK/${PAID_MOCK}`, { ...as, params: { kind: "MOCK", id: PAID_MOCK } });
      check("C: paid mock detail → LOCKED for a free student", dPaid.status === 200 && dPaid.body.test?.access === "LOCKED", dPaid.body);
      const dFree = await call(R.testDetail.GET as Handler, "GET", `/tests/MOCK/${FREE_MOCK}`, { ...as, params: { kind: "MOCK", id: FREE_MOCK } });
      check("C: free mock detail → FREE + instructions array", dFree.status === 200 && dFree.body.test?.access === "FREE" && Array.isArray(dFree.body.instructions), dFree.body);
      const dLive = await call(R.testDetail.GET as Handler, "GET", `/tests/LIVE/${FREE_MOCK}`, { ...as, params: { kind: "LIVE", id: FREE_MOCK } });
      check("C: non-live mock asked as LIVE → 404", dLive.status === 404, dLive.body);
      const dNone = await call(R.testDetail.GET as Handler, "GET", `/tests/MOCK/${BOGUS}`, { ...as, params: { kind: "MOCK", id: BOGUS } });
      check("C: unknown test → 404", dNone.status === 404, dNone.body);

      // Availability window (restored with freeMockBefore in finally).
      await prisma.mockTest.update({ where: { id: FREE_MOCK }, data: { availableFrom: new Date(Date.now() + 24 * 60 * 60_000), availableUntil: null } });
      const wCards = await call(R.tests.GET as Handler, "GET", `/tests?examId=${EXAM}&kind=MOCK`, as);
      const wCard = (wCards.body.tests as Json[] | undefined)?.find((c) => c.id === FREE_MOCK);
      check("C: window not open yet → card availableFrom in the future (or hidden)", !wCard || Date.parse(wCard.availableFrom) > Date.now(), wCard);
      const wStart = await call(R.attempts.POST as Handler, "POST", "/attempts", { ...as, body: { kind: "MOCK", testId: FREE_MOCK } });
      check("C: start before the window opens → refused 4xx, no attempt", wStart.status >= 400 && wStart.status < 500 && !wStart.body.attemptId, wStart.body);
      await prisma.mockTest.update({ where: { id: FREE_MOCK }, data: { availableFrom: null, availableUntil: new Date(Date.now() - 60_000) } });
      const cStart = await call(R.attempts.POST as Handler, "POST", "/attempts", { ...as, body: { kind: "MOCK", testId: FREE_MOCK } });
      check("C: start after the window closed → refused 4xx, no attempt", cStart.status >= 400 && cStart.status < 500 && !cStart.body.attemptId, cStart.body);
      await prisma.mockTest.update({ where: { id: FREE_MOCK }, data: { availableFrom: freeMockBefore.availableFrom, availableUntil: freeMockBefore.availableUntil, resultReleaseMode: "IMMEDIATE", resultReleaseAt: null } });

      // ── E. attempt on the free mock, compared with the web's own reads ─
      const stX = await call(R.attempts.POST as Handler, "POST", "/attempts", { ...as, body: { kind: "MOCK", testId: FREE_MOCK, config: { answerMode: "EXAM" } } });
      const ax = stX.body.attemptId as string;
      const px = { id: ax };
      const gx = await call(R.attempt.GET as Handler, "GET", `/attempts/${ax}`, { ...as, params: px });
      const qx = (gx.body.questions ?? []) as Json[];
      const resIP = await call(R.result.GET as Handler, "GET", `/attempts/${ax}/result`, { ...as, params: px });
      check("E: result of an in-progress attempt → 409 NOT_AVAILABLE", resIP.status === 409 && resIP.body.error?.code === "NOT_AVAILABLE", resIP.body);
      const revIP = await call(R.review.GET as Handler, "GET", `/attempts/${ax}/review`, { ...as, params: px });
      check("E: review of an in-progress attempt → 409 (no answer key before submit)", revIP.status === 409 && !revIP.body.questions, revIP.body);

      // ── G (part 1): Ask AI gates before submit. AI is paused for the whole G block → no provider call can happen. ──
      const pc = await import("@/lib/platform-controls");
      const prevPc = await prisma.setting.findUnique({ where: { key: pc.PLATFORM_CONTROLS_KEY } });
      const st0 = prevPc ? (prevPc.value as unknown as ReturnType<typeof pc.defaultPlatformControls>) : pc.defaultPlatformControls();
      const paused = JSON.parse(JSON.stringify({ ...st0, ai: { ...st0.ai, open: false } }));
      await prisma.setting.upsert({ where: { key: pc.PLATFORM_CONTROLS_KEY }, update: { value: paused }, create: { key: pc.PLATFORM_CONTROLS_KEY, value: paused } });
      pc.bumpPlatformControlsCache();
      const createdExplanations: string[] = [];
      try {
        const aiUnauth = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { body: { attemptId: ax, questionId: qx[0]?.questionId } });
        check("G: Ask AI unauthenticated → 401", aiUnauth.status === 401, aiUnauth.body);
        const aiBadBody = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { ...as, body: { attemptId: ax } });
        check("G: Ask AI without questionId → 400", aiBadBody.status === 400, aiBadBody.body);
        const aiIP = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { ...as, body: { attemptId: ax, questionId: qx[0].questionId } });
        check("G: Ask AI during an in-progress EXAM attempt → 403 FORBIDDEN (answer not revealed)", aiIP.status === 403 && aiIP.body.error?.code === "FORBIDDEN", aiIP.body);
        const paidQ = await prisma.mockTestQuestion.findFirst({ where: { mockTestId: PAID_MOCK, questionId: { notIn: qx.map((q) => q.questionId) } }, select: { questionId: true } });
        if (paidQ) {
          const aiPaid = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { ...as, body: { attemptId: ax, questionId: paidQ.questionId } });
          check("G: Ask AI on a premium question never attempted → 403 (PREMIUM_REQUIRED/FORBIDDEN)", aiPaid.status === 403 && ["PREMIUM_REQUIRED", "FORBIDDEN"].includes(aiPaid.body.error?.code), aiPaid.body);
        }
        const aiRows0 = await prisma.aIExplanation.count({ where: { questionId: { in: qx.map((q) => q.questionId) } } });
        const aiAct0 = await prisma.studentActivity.count({ where: { studentId: sx, activity: { in: ["AI_EXPLANATION_VIEWED", "AI_EXPLANATION_GENERATED"] } } });
        check("G: refused asks wrote nothing (no explanation row, no usage logged)", aiRows0 === 0 && aiAct0 === 0, { aiRows0, aiAct0 });

        // Answer: q0..q5 option A (some right, some wrong), q6..q9 left blank.
        const changes = qx.slice(0, 6).map((q, i) => ({ questionId: q.questionId, selected: q.options[i % 2].label, marked: false, seq: Date.now() + i, clientTs: "x" }));
        const subX = await call(R.submit.POST as Handler, "POST", `/attempts/${ax}/submit`, { ...as, params: px, body: { submissionId: `sub-${RUN}-x`, changes } });
        check("E: submit seeded attempt → SUBMITTED, result available", subX.status === 200 && subX.body.resultAvailable === true, subX.body);

        const res = await call(R.result.GET as Handler, "GET", `/attempts/${ax}/result`, { ...as, params: px });
        const web = (await getOwnedAttempt(ax, sx))!;
        const r = res.body;
        check(
          "E: result score/max/correct/incorrect/unanswered/time = web attempt row",
          res.status === 200 && r.score === web.score && r.maxScore === web.maxScore && r.correct === (web.correctCount ?? 0) && r.incorrect === (web.incorrectCount ?? 0) && r.unattempted === web.unansweredCount && r.timeTakenSeconds === web.timeTakenSeconds,
          { mobile: [r.score, r.maxScore, r.correct, r.incorrect, r.unattempted, r.timeTakenSeconds], web: [web.score, web.maxScore, web.correctCount, web.incorrectCount, web.unansweredCount, web.timeTakenSeconds] }
        );
        check("E: correct + incorrect + unanswered = 10 questions, 6 attempted", r.correct + r.incorrect + r.unattempted === 10 && r.correct + r.incorrect === 6, r);
        const c = web.correctCount ?? 0;
        const i = web.incorrectCount ?? 0;
        check("E: accuracy = correct / attempted (1 dp)", r.accuracyPercent === (c + i ? Math.round((c / (c + i)) * 1000) / 10 : null), { mobile: r.accuracyPercent, c, i });

        // Web Result page subject breakdown (app/student/attempt/[attemptId]/result/page.tsx buildPerformanceBreakdown — module-private, mirrored here).
        const meta = await prisma.question.findMany({ where: { id: { in: web.questions.map((q) => q.questionId) } }, select: { id: true, subject: { select: { name: true } } } });
        const subjName = new Map(meta.map((m) => [m.id, m.subject?.name ?? "Uncategorized"]));
        const webSubj = new Map<string, { correct: number; incorrect: number; unanswered: number; attempted: number }>();
        for (const q of web.questions) {
          if ((q.questionSnapshot as { withdrawn?: boolean } | null)?.withdrawn) continue;
          const n = subjName.get(q.questionId)!;
          const row = webSubj.get(n) ?? { correct: 0, incorrect: 0, unanswered: 0, attempted: 0 };
          const attempted = q.answer?.selectedOptionLabel != null || (q.answer?.selectedLabels?.length ?? 0) > 0;
          if (attempted) row.attempted++;
          else row.unanswered++;
          if (q.answer?.isCorrect === true) row.correct++;
          else if (q.answer?.isCorrect === false) row.incorrect++;
          webSubj.set(n, row);
        }
        const subjDiff = [...webSubj.entries()].filter(([n, w]) => {
          const m = (r.subjects as Json[]).find((s) => s.name === n);
          const webAcc = w.attempted > 0 ? Math.round((w.correct / w.attempted) * 1000) / 10 : 0;
          return !m || m.correct !== w.correct || m.incorrect !== w.incorrect || m.unattempted !== w.unanswered || (m.accuracyPercent ?? 0) !== webAcc;
        });
        check("E: subject-wise correct/incorrect/unanswered/accuracy = web Result page", webSubj.size >= 2 && r.subjects.length === webSubj.size && subjDiff.length === 0, { mobile: r.subjects, web: [...webSubj] });

        const { getAttemptRanking, getLeaderboard } = await import("@/lib/leaderboard");
        const webRank = await getAttemptRanking(web, { pageSize: 3 });
        const ws = webRank?.board?.self ?? null;
        check("E: result rank = web getAttemptRanking", ws ? r.rank?.rank === ws.rank && r.rank?.total === webRank!.board!.totalParticipants : r.rank === null, { mobile: r.rank, web: ws && { rank: ws.rank, total: webRank?.board?.totalParticipants } });

        const rev = await call(R.review.GET as Handler, "GET", `/attempts/${ax}/review`, { ...as, params: px });
        const rq = (rev.body.questions ?? []) as Json[];
        const by = (s: string) => rq.filter((q) => q.status === s).length;
        check("E: review statuses match result counts", rev.status === 200 && by("CORRECT") === r.correct && by("INCORRECT") === r.incorrect && by("UNATTEMPTED") === r.unattempted, { C: by("CORRECT"), I: by("INCORRECT"), U: by("UNATTEMPTED"), r });
        const keyDiff = rq.filter((q) => {
          const w = web.questions.find((x) => x.questionId === q.questionId);
          return (w?.questionSnapshot as { correctLabel?: string } | null)?.correctLabel !== q.correctLabel || (w?.answer?.selectedOptionLabel ?? null) !== q.selected;
        });
        check("E: review correctLabel/selected = web frozen snapshot + answer", rq.length === 10 && keyDiff.length === 0, keyDiff.map((q) => q.questionId));
        check("E: review explanation is string|null on every question (after release)", rq.every((q) => q.explanation === null || typeof q.explanation === "string"));

        // Leaderboard = web lib.
        const lb = await call(R.leaderboard.GET as Handler, "GET", `/leaderboard?testKind=MOCK&testId=${FREE_MOCK}`, as);
        const wlb = await getLeaderboard({ kind: "MOCK_TEST", id: FREE_MOCK }, sx, { pageSize: 50 });
        check(
          "E: leaderboard entries/me/total = web getLeaderboard",
          lb.status === 200 &&
            lb.body.total === wlb.totalParticipants &&
            JSON.stringify(lb.body.entries) === JSON.stringify(wlb.rows.map((x) => ({ rank: x.rank, name: x.displayName, score: x.score, isMe: x.isSelf }))) &&
            (wlb.self ? lb.body.me?.rank === wlb.self.rank && lb.body.me?.score === wlb.self.score : lb.body.me === null),
          { mobile: lb.body, webTotal: wlb.totalParticipants, webSelf: wlb.self }
        );
        check("E: leaderboard marks at most one row as me", ((lb.body.entries ?? []) as Json[]).filter((e) => e.isMe).length <= 1, lb.body);
        const lbMissing = await call(R.leaderboard.GET as Handler, "GET", "/leaderboard?testKind=MOCK", as);
        check("E: leaderboard without testId → 400", lbMissing.status === 400, lbMissing.body);
        const lbSubj = await call(R.leaderboard.GET as Handler, "GET", `/leaderboard?testKind=SUBJECT&testId=${FREE_MOCK}`, as);
        check("E: leaderboard for a subject test → 400", lbSubj.status === 400, lbSubj.body);
        const lbNot = await call(R.leaderboard.GET as Handler, "GET", `/leaderboard?testKind=MOCK&testId=${PAID_MOCK}`, as);
        check("E: leaderboard without own submission → 409 NOT_AVAILABLE", lbNot.status === 409 && lbNot.body.error?.code === "NOT_AVAILABLE", lbNot.body);

        // Dashboard after one released attempt: every number = the web dashboard / analytics libs for this same student.
        const d1 = await call(R.dashboard.GET as Handler, "GET", "/dashboard", as);
        const sd = await import("@/lib/student-data");
        const [wg, we, wa] = await Promise.all([sd.getDashboardMetrics(sx), sd.getExamScopedDashboardMetrics(sx, EXAM), sd.getStudentAnalytics(sx)]);
        const st = d1.body.stats ?? {};
        check(
          "B: dashboard numbers = web libs (streak, tests, MCQs today, attempted, avg score, accuracy, weak topics)",
          d1.status === 200 &&
            st.streakDays === wg.studyStreak &&
            st.testsCompleted === we.testsCompleted && we.testsCompleted === 1 &&
            st.mcqSolvedToday === we.mcqSolvedToday &&
            st.questionsAttempted === we.questionsAttempted &&
            st.averageScore === we.averageScore &&
            st.accuracyPercent === (wa.accuracy === null ? null : Math.round(wa.accuracy * 10) / 10) &&
            st.averageScorePercent === null &&
            JSON.stringify(((d1.body.weakTopics ?? []) as Json[]).map(({ topicId, name, incorrectCount }) => ({ topicId, name, incorrectCount }))) === JSON.stringify(we.weakTopics),
          { mobile: d1.body.stats, weakTopics: d1.body.weakTopics, web: { streak: wg.studyStreak, ...we, inProgress: undefined, accuracy: wa.accuracy } }
        );
        const wt = (d1.body.weakTopics ?? []) as Json[];
        const topicRows = await prisma.topic.findMany({ where: { id: { in: wt.map((w) => w.topicId) } }, select: { id: true, subjectId: true } });
        check("B: dashboard weak topics carry their real subjectId", wt.every((w) => topicRows.find((x) => x.id === w.topicId)?.subjectId === w.subjectId), wt);
        check("B: dashboard recent lists the submitted attempt", d1.body.recent?.[0]?.attemptId === ax, d1.body.recent);

        // Another student's attempt is not theirs to see.
        const insY = install();
        const y = await otpLogin(insY);
        const asY = { token: y.body.tokens.accessToken, installId: insY };
        const resY = await call(R.result.GET as Handler, "GET", `/attempts/${ax}/result`, { ...asY, params: px });
        const revY = await call(R.review.GET as Handler, "GET", `/attempts/${ax}/review`, { ...asY, params: px });
        check("E: another student's result/review → 404", resY.status === 404 && revY.status === 404, { resY: resY.body, revY: revY.body });
        const lbY = await call(R.leaderboard.GET as Handler, "GET", `/leaderboard?testKind=MOCK&testId=${FREE_MOCK}`, asY);
        check("E: leaderboard for a student who did not submit → 409", lbY.status === 409, lbY.body);

        // ── G (part 2): after release ───────────────────────────────────
        const aiY = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { ...asY, body: { attemptId: ax, questionId: qx[0].questionId } });
        check("G: Ask AI on another student's attempt → 403", aiY.status === 403, aiY.body);
        const aiPaused = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { ...as, body: { attemptId: ax, questionId: qx[1].questionId } });
        check("G: reviewable question, no cache, AI paused → 503 NOT_AVAILABLE (engine refuses, no provider)", aiPaused.status === 503 && aiPaused.body.error?.code === "NOT_AVAILABLE", aiPaused.body);
        const content = { concept: `Verify concept ${RUN}`, optionAnalysis: { A: "a" }, pointsToRemember: ["p1"], memoryTrick: "trick", examinerTraps: [], trapWords: [], examinerVariation: "" };
        const cachedQ = qx[0].questionId as string;
        await prisma.aIExplanation.create({ data: { questionId: cachedQ, content, model: "verify-cache", provider: "verify", status: "COMPLETED", generatedAt: new Date() } });
        createdExplanations.push(cachedQ);
        const { getAiSettings } = await import("@/lib/ai-settings");
        const lim = (await getAiSettings()).freeDailyLimit;
        const ok1 = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { ...as, body: { attemptId: ax, questionId: cachedQ } });
        check("G: cached explanation → 200, served without provider, one credit used", ok1.status === 200 && ok1.body.answer?.includes(`Verify concept ${RUN}`) && ok1.body.content?.concept === content.concept && ok1.body.remainingToday === lim - 1, ok1.body);
        const ok2 = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { ...as, body: { attemptId: ax, questionId: cachedQ } });
        check("G: re-opening the same question is free (remaining unchanged)", ok2.status === 200 && ok2.body.remainingToday === lim - 1, ok2.body);

        // New-generation rate limit (30/hour) → 429 retryable before the engine is reached.
        await prisma.studentActivity.createMany({ data: Array.from({ length: 30 }, () => ({ studentId: sx, activity: "AI_EXPLANATION_GENERATED", metadata: { questionId: "verify-seed" } })) });
        const rl = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { ...as, body: { attemptId: ax, questionId: qx[2].questionId } });
        check("G: 30 new generations in the hour → 429 RATE_LIMITED retryable", rl.status === 429 && rl.body.error?.code === "RATE_LIMITED" && rl.body.error?.retryable === true, rl.body);
        const rlCached = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { ...as, body: { attemptId: ax, questionId: cachedQ } });
        check("G: a cache hit is never generation-rate-limited", rlCached.status === 200, rlCached.body);

        // Daily quota (distinct questions) → 429 not retryable; an already-viewed question stays free.
        await prisma.studentActivity.createMany({ data: Array.from({ length: lim }, (_, k) => ({ studentId: sx, activity: "AI_EXPLANATION_VIEWED", metadata: { questionId: `verify-q-${k}` } })) });
        const q2 = qx[3].questionId as string;
        await prisma.aIExplanation.create({ data: { questionId: q2, content, model: "verify-cache", provider: "verify", status: "COMPLETED", generatedAt: new Date() } });
        createdExplanations.push(q2);
        const quota = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { ...as, body: { attemptId: ax, questionId: q2 } });
        check("G: daily AI limit reached → 429 RATE_LIMITED (even for a cached answer)", quota.status === 429 && quota.body.error?.code === "RATE_LIMITED" && quota.body.error?.retryable === false, quota.body);
        const quotaSeen = await call(R.aiExplain.POST as Handler, "POST", "/ai/explain", { ...as, body: { attemptId: ax, questionId: cachedQ } });
        check("G: already-viewed question still opens at the limit", quotaSeen.status === 200 && quotaSeen.body.remainingToday === 0, quotaSeen.body);
        const genRows = await prisma.aIExplanation.count({ where: { questionId: { in: qx.map((q) => q.questionId) }, NOT: { provider: "verify" } } });
        check("G: no explanation was generated by a provider during the run", genRows === 0, genRows);
      } finally {
        await prisma.aIExplanation.deleteMany({ where: { questionId: { in: createdExplanations }, provider: "verify" } }).catch(() => {});
        if (prevPc) await prisma.setting.update({ where: { key: pc.PLATFORM_CONTROLS_KEY }, data: { value: prevPc.value as object } });
        else await prisma.setting.delete({ where: { key: pc.PLATFORM_CONTROLS_KEY } }).catch(() => {});
        pc.bumpPlatformControlsCache();
      }
    }
  } catch (error) {
    failCount++;
    console.log(`FAIL unexpected exception :: ${error instanceof Error ? `${error.name}: ${error.message}\n${error.stack}` : String(error)}`);
  } finally {
    await prisma.mockTest.update({ where: { id: FREE_MOCK }, data: freeMockBefore }).catch(() => {});
    if (createdStudents.length) await prisma.student.deleteMany({ where: { id: { in: createdStudents } } }).catch((e) => console.log(`cleanup students failed: ${e}`));
    await prisma.otpRequest.deleteMany({ where: { mobile: { in: mobiles } } }).catch(() => {});
    await prisma.studentLoginAttempt.deleteMany({ where: { identifier: { in: [...mobiles, "unknown"] }, studentId: null } }).catch(() => {});
    await prisma.studentLoginAttempt.deleteMany({ where: { identifier: { in: extraIdentifiers } } }).catch(() => {});
    await prisma.mobileRateEvent.deleteMany({}).catch(() => {});
    console.log(`\nverify-mobile-api: ${pass} PASS, ${failCount} FAIL (run ${RUN}, ${randomUUID().slice(0, 4)})`);
    await prisma.$disconnect().catch(() => {});
    process.exit(failCount ? 1 : 0);
  }
}

void main();
