/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- verify script: loose JSON bodies, discarded clone fields */
/**
 * MOBILE API v1 — account parity checks (WhatsApp OTP fallback, change
 * password, email verification, duplicate-number recovery, log out all other
 * devices) against the SYNTHETIC scratch DB, calling the real route handlers.
 *
 * No network: globalThis.fetch is replaced for the whole run; MSG91 and Resend
 * calls are answered locally with a fake key (nothing is ever sent), any other
 * URL fails the run. Creates its own students and removes them at the end;
 * the auth.providers / email.otp settings it flips are restored.
 *
 *   . /root/mts-scratch/mobile-env.sh
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-mobile-account.ts
 */
import { randomBytes } from "node:crypto";
import argon2 from "argon2";

if (!/\/mts_mobile_flows(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL must be the synthetic scratch DB mts_mobile_flows.");
  process.exit(2);
}
for (const k of Object.keys(process.env)) if (/^(MSG91_|SMS_|RESEND_|EMAIL_|MOBILE_STORE_|OPENROUTER|ANTHROPIC|OPENAI|GEMINI|GOOGLE_AI|OLLAMA)/.test(k)) delete process.env[k];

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

// ── No network: MSG91 / Resend answered locally, everything else refused ──
const msg91Calls: { path: string; body: Json }[] = [];
const emails: { to: string; text: string }[] = [];
let msg91Identifier = "";
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const body = JSON.parse(String(init?.body ?? "{}"));
  const reply = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
  if (url.startsWith("https://api.msg91.com/api/v5/widget/")) {
    const path = url.split("/").pop()!;
    msg91Calls.push({ path, body });
    if (path === "retryOtp") return reply({ type: "success", message: `req_${RUN}_retry_${msg91Calls.length}` });
    if (path === "verifyOtp") return reply(body.otp === "424242" ? { type: "success", message: "access-token" } : { type: "error", message: "invalid" });
    if (path === "verifyAccessToken") return reply({ type: "success", message: msg91Identifier });
    return reply({ type: "error", message: "unexpected" });
  }
  if (url === "https://api.resend.com/emails") {
    emails.push({ to: body.to?.[0], text: String(body.text ?? "") });
    return reply({ id: `em_${RUN}_${emails.length}` });
  }
  throw new Error(`unexpected network call in verify: ${url}`);
}) as typeof fetch;

async function main() {
  const { prisma } = await import("@/lib/prisma");
  const { bumpProviderConfigEpoch } = await import("@/lib/auth-provider-config");
  const { admitStudentSignIn } = await import("@/lib/student-devices");
  const { WHATSAPP_UNAVAILABLE } = await import("@/lib/otp");
  const R = {
    config: await import("@/app/api/mobile/v1/config/route"),
    otpVerify: await import("@/app/api/mobile/v1/auth/otp/verify/route"),
    otpWhatsApp: await import("@/app/api/mobile/v1/auth/otp/whatsapp/route"),
    password: await import("@/app/api/mobile/v1/auth/password/route"),
    refresh: await import("@/app/api/mobile/v1/auth/refresh/route"),
    me: await import("@/app/api/mobile/v1/me/route"),
    verifyMobileWhatsApp: await import("@/app/api/mobile/v1/me/mobile/otp/whatsapp/route"),
    verifyMobile: await import("@/app/api/mobile/v1/me/mobile/otp/verify/route"),
    security: await import("@/app/api/mobile/v1/me/security/route"),
    changePassword: await import("@/app/api/mobile/v1/me/password/route"),
    emailSend: await import("@/app/api/mobile/v1/me/email/verify/send/route"),
    emailConfirm: await import("@/app/api/mobile/v1/me/email/verify/confirm/route"),
    logoutOthers: await import("@/app/api/mobile/v1/me/sessions/logout-others/route"),
    recovery: await import("@/app/api/mobile/v1/me/recovery/route"),
    recSend: await import("@/app/api/mobile/v1/me/recovery/email-proof/send/route"),
    recConfirm: await import("@/app/api/mobile/v1/me/recovery/email-proof/confirm/route"),
    recSubmit: await import("@/app/api/mobile/v1/me/recovery/submit/route"),
    recCancel: await import("@/app/api/mobile/v1/me/recovery/cancel/route"),
  };

  const createdStudents: string[] = [];
  const mobiles: string[] = [];
  const installs: string[] = [];
  const prevProviders = await prisma.setting.findUnique({ where: { key: "auth.providers" } });
  const prevEmailOtp = await prisma.setting.findUnique({ where: { key: "email.otp" } });

  const ipFor = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  const install = () => {
    const id = `vacct_${RUN}_${randomBytes(8).toString("hex")}`;
    installs.push(id);
    return id;
  };
  const device = (installId: string) => ({ installId, platform: "android", model: "Verify Phone", osVersion: "14", appVersion: "1.0.0" });
  const newDigits = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

  async function call(h: Handler, method: string, path: string, opts: { token?: string; installId?: string; body?: unknown } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json", "x-app-version": "1.0.0", "x-forwarded-for": ipFor() };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.installId) headers["x-install-id"] = opts.installId;
    const req = new Request(`http://localhost/api/mobile/v1${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
    const res = await h(req, { params: Promise.resolve({}) });
    return { status: res.status, body: (await res.json()) as Json };
  }

  /** Console-provider OTP row (as lib/otp.ts makes it) + sign-in; a new number creates the account. */
  async function otpLogin(installId: string, digits = newDigits()) {
    const e164 = `+91${digits}`;
    if (!mobiles.includes(e164)) mobiles.push(e164);
    const code = String(Math.floor(100000 + Math.random() * 899999));
    const register = (await prisma.student.count({ where: { mobile: e164 } })) === 0;
    await prisma.otpRequest.create({
      data: { mobile: e164, purpose: register ? "REGISTER" : "LOGIN", otpHash: await argon2.hash(code), expiresAt: new Date(Date.now() + 5 * 60_000), ipAddress: "10.0.0.1", maxAttempts: 5, lastSentAt: new Date(Date.now() - 120_000) },
    });
    const r = await call(R.otpVerify.POST as Handler, "POST", "/auth/otp/verify", { body: { mobile: digits, code, device: device(installId), purpose: register ? "register" : "login", name: `Verify Account ${RUN}` } });
    if (r.body.student?.id && !createdStudents.includes(r.body.student.id)) createdStudents.push(r.body.student.id);
    return { ...r, digits, e164, as: { token: r.body.tokens?.accessToken as string, installId }, refreshToken: r.body.tokens?.refreshToken as string, id: r.body.student?.id as string };
  }

  /** A website sign-in for the same student (tracked web session on its own device). */
  const webSession = async (studentId: string) =>
    (await admitStudentSignIn(studentId, "PASSWORD", { deviceIdRaw: `web-${RUN}-${randomBytes(4).toString("hex")}`, signals: { userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120", ip: "10.1.1.1" } })).sessionRowId;
  const sessionLive = async (id: string | null) => !!id && !!(await prisma.studentSession.findFirst({ where: { id, revokedAt: null } }));
  const setProviders = async (msg91: Json | null) => {
    const base = ((prevProviders?.value ?? {}) as Json) ?? {};
    const value = msg91 ? { ...base, msg91: { ...(base.msg91 ?? {}), ...msg91 } } : base;
    await prisma.setting.upsert({ where: { key: "auth.providers" }, update: { value }, create: { key: "auth.providers", value } });
    bumpProviderConfigEpoch();
  };
  const pendingWidgetRow = (e164: string, purpose: "LOGIN" | "REGISTER" | "VERIFY_MOBILE") =>
    prisma.otpRequest.create({
      data: { mobile: e164, purpose, otpHash: "unused", providerRef: `req_${RUN}_${randomBytes(4).toString("hex")}`, expiresAt: new Date(Date.now() + 5 * 60_000), ipAddress: "10.0.0.1", maxAttempts: 5, lastSentAt: new Date(Date.now() - 120_000) },
    });

  try {
    // ══ 1. WhatsApp OTP fallback ════════════════════════════════════════
    {
      await setProviders({ enabled: false, whatsappRetryEnabled: false });
      const off = await call(R.config.GET as Handler, "GET", "/config");
      check("whatsapp: config features.whatsappOtp=false while the switch is off", off.status === 200 && off.body.features?.whatsappOtp === false, off.body.features);
      const digits = newDigits();
      mobiles.push(`+91${digits}`);
      const ins = install();
      const refused = await call(R.otpWhatsApp.POST as Handler, "POST", "/auth/otp/whatsapp", { body: { mobile: digits, device: device(ins), purpose: "login" } });
      check("whatsapp: off → refused with the website message", refused.status >= 400 && refused.body.error?.message === WHATSAPP_UNAVAILABLE, refused.body);

      process.env.MSG91_AUTH_KEY = `verify-fake-${RUN}`;
      await setProviders({ enabled: true, whatsappRetryEnabled: true, widgetId: `verify-widget-${RUN}` });
      const on = await call(R.config.GET as Handler, "GET", "/config");
      check("whatsapp: config features.whatsappOtp=true (MSG91 on + switch + widget)", on.body.features?.whatsappOtp === true, on.body.features);

      const noPending = await call(R.otpWhatsApp.POST as Handler, "POST", "/auth/otp/whatsapp", { body: { mobile: digits, device: device(ins), purpose: "login" } });
      check("whatsapp: no pending SMS code → 400 (request a new code first)", noPending.status === 400 && /request a new code first/i.test(noPending.body.error?.message ?? ""), noPending.body);

      // Login: existing account, pending widget code → re-delivered on WhatsApp, then the same verify path signs in.
      const ins2 = install();
      const acc = await otpLogin(ins2);
      const pending = await pendingWidgetRow(acc.e164, "LOGIN");
      msg91Calls.length = 0;
      const sent = await call(R.otpWhatsApp.POST as Handler, "POST", "/auth/otp/whatsapp", { body: { mobile: acc.digits, device: device(ins2), purpose: "login" } });
      const retry = msg91Calls.find((c) => c.path === "retryOtp");
      check("whatsapp login: 200 channel WHATSAPP", sent.status === 200 && sent.body.channel === "WHATSAPP" && sent.body.sent === true, sent.body);
      check("whatsapp login: MSG91 retryOtp on channel 12 with the pending reqId", retry?.body.retryChannel === 12 && retry?.body.reqId === pending.providerRef, msg91Calls);
      const rows = await prisma.otpRequest.findMany({ where: { mobile: acc.e164, purpose: "LOGIN", providerRef: { not: null } }, orderBy: { createdAt: "asc" } });
      check("whatsapp login: old row superseded, new open row channel WHATSAPP", rows.length === 2 && !!rows[0].consumedAt && rows[1].channel === "WHATSAPP" && !rows[1].consumedAt, rows.map((r) => [r.channel, !!r.consumedAt]));
      const again = await call(R.otpWhatsApp.POST as Handler, "POST", "/auth/otp/whatsapp", { body: { mobile: acc.digits, device: device(ins2), purpose: "login" } });
      check("whatsapp login: second request inside the cooldown → 429", again.status === 429, again.body);
      msg91Identifier = acc.e164.replace(/\D/g, "");
      const signIn = await call(R.otpVerify.POST as Handler, "POST", "/auth/otp/verify", { body: { mobile: acc.digits, code: "424242", device: device(ins2), purpose: "login" } });
      check("whatsapp login: the WhatsApp code signs in through /auth/otp/verify", signIn.status === 200 && signIn.body.student?.id === acc.id, signIn.body);

      // Register: name gate first (website sendRegisterOtpWhatsAppAction), then re-delivery.
      const regDigits = newDigits();
      const regE164 = `+91${regDigits}`;
      mobiles.push(regE164);
      const ins3 = install();
      const noName = await call(R.otpWhatsApp.POST as Handler, "POST", "/auth/otp/whatsapp", { body: { mobile: regDigits, device: device(ins3), purpose: "register" } });
      check("whatsapp register: missing name → 400 VALIDATION", noName.status === 400 && noName.body.error?.code === "VALIDATION", noName.body);
      await pendingWidgetRow(regE164, "REGISTER");
      const reg = await call(R.otpWhatsApp.POST as Handler, "POST", "/auth/otp/whatsapp", { body: { mobile: regDigits, device: device(ins3), purpose: "register", name: "Verify Register Name" } });
      check("whatsapp register: 200 channel WHATSAPP", reg.status === 200 && reg.body.channel === "WHATSAPP", reg.body);

      // In-app mobile verification (website sendVerifyMobileOtpWhatsAppAction).
      const ins4 = install();
      const u = await otpLogin(ins4);
      await prisma.student.update({ where: { id: u.id }, data: { mobile: null, mobileVerifiedAt: null } });
      const vDigits = newDigits();
      const vE164 = `+91${vDigits}`;
      mobiles.push(vE164);
      await pendingWidgetRow(vE164, "VERIFY_MOBILE");
      const vm = await call(R.verifyMobileWhatsApp.POST as Handler, "POST", "/me/mobile/otp/whatsapp", { ...u.as, body: { mobile: vDigits } });
      check("whatsapp verify-mobile: 200 channel WHATSAPP", vm.status === 200 && vm.body.channel === "WHATSAPP", vm.body);
      const vmAnon = await call(R.verifyMobileWhatsApp.POST as Handler, "POST", "/me/mobile/otp/whatsapp", { body: { mobile: vDigits } });
      check("whatsapp verify-mobile: unauthenticated → 401", vmAnon.status === 401, vmAnon.body);

      delete process.env.MSG91_AUTH_KEY;
      await setProviders(null);
    }

    // ══ 2. Change password ═════════════════════════════════════════════
    {
      const insA = install();
      const insB = install();
      const a = await otpLogin(insA);
      const oldPw = `Old-pass-${RUN}`;
      await prisma.student.update({ where: { id: a.id }, data: { passwordHash: await argon2.hash(oldPw), authProvider: "CREDENTIALS" } });
      const b = await otpLogin(insB, a.digits); // same student, second phone (device limit is 2)
      // Website session: a second password student (phone + browser).
      const insW = install();
      const w = await otpLogin(insW);
      await prisma.student.update({ where: { id: w.id }, data: { passwordHash: await argon2.hash(oldPw), authProvider: "CREDENTIALS" } });
      const web = await webSession(w.id);
      const sec = await call(R.security.GET as Handler, "GET", "/me/security", a.as);
      check("password: /me/security canChangePassword=true for a password account", sec.status === 200 && sec.body.canChangePassword === true, sec.body);
      const short = await call(R.changePassword.POST as Handler, "POST", "/me/password", { ...a.as, body: { currentPassword: oldPw, newPassword: "short", confirmPassword: "short" } });
      check("password: < 8 chars → website message", short.status === 400 && short.body.error?.message === "New password must be at least 8 characters.", short.body);
      const mismatch = await call(R.changePassword.POST as Handler, "POST", "/me/password", { ...a.as, body: { currentPassword: oldPw, newPassword: "abcdefgh1", confirmPassword: "abcdefgh2" } });
      check("password: mismatch → website message", mismatch.body.error?.message === "New passwords do not match.", mismatch.body);
      const wrong = await call(R.changePassword.POST as Handler, "POST", "/me/password", { ...a.as, body: { currentPassword: "wrong-password", newPassword: "abcdefgh1", confirmPassword: "abcdefgh1" } });
      check("password: wrong current → website message", wrong.body.error?.message === "Current password is incorrect.", wrong.body);
      check("password: failures sign nobody out", (await sessionLive(web)) && (await call(R.me.GET as Handler, "GET", "/me", b.as)).status === 200);
      const newPw = `New-pass-${RUN}`;
      const ok = await call(R.changePassword.POST as Handler, "POST", "/me/password", { ...a.as, body: { currentPassword: oldPw, newPassword: newPw, confirmPassword: newPw } });
      check("password: changed → website success message", ok.status === 200 && ok.body.message === "Password changed. Your other devices have been signed out." && ok.body.otherSessionsSignedOut === true, ok.body);
      const row = await prisma.student.findUniqueOrThrow({ where: { id: a.id }, select: { passwordHash: true, sessionsValidAfter: true } });
      check("password: stored as argon2 of the new password", !!row.passwordHash && (await argon2.verify(row.passwordHash, newPw)) && !(await argon2.verify(row.passwordHash, oldPw)));
      check("password: this phone stays signed in", (await call(R.me.GET as Handler, "GET", "/me", a.as)).status === 200);
      const aRefresh = await call(R.refresh.POST as Handler, "POST", "/auth/refresh", { body: { refreshToken: a.refreshToken, installId: insA } });
      check("password: this phone can still refresh", aRefresh.status === 200, aRefresh.body);
      check("password: other phone access token refused", (await call(R.me.GET as Handler, "GET", "/me", b.as)).status === 401);
      const bRefresh = await call(R.refresh.POST as Handler, "POST", "/auth/refresh", { body: { refreshToken: b.refreshToken, installId: insB } });
      check("password: other phone refresh refused", bRefresh.status === 401, bRefresh.body);
      const okW = await call(R.changePassword.POST as Handler, "POST", "/me/password", { ...w.as, body: { currentPassword: oldPw, newPassword: newPw, confirmPassword: newPw } });
      const rowW = await prisma.student.findUniqueOrThrow({ where: { id: w.id }, select: { sessionsValidAfter: true } });
      check("password: changed from the app → website session revoked (PASSWORD_CHANGED) + untracked cut-off stamped, app stays in",
        okW.status === 200 && !(await sessionLive(web)) && !!rowW.sessionsValidAfter && (await prisma.studentSession.findUnique({ where: { id: web! } }))?.revokeReason === "PASSWORD_CHANGED" && (await call(R.me.GET as Handler, "GET", "/me", w.as)).status === 200);
      check("password: other-phone sessions revoked with PASSWORD_CHANGED, untracked cut-off stamped", !!row.sessionsValidAfter && (await prisma.studentSession.findFirst({ where: { studentId: a.id, revokeReason: "PASSWORD_CHANGED" } })) !== null);
      const login = await call(R.password.POST as Handler, "POST", "/auth/password", { body: { identifier: a.e164, password: newPw, device: device(insA) } });
      check("password: new password signs in", login.status === 200, login.body);

      const insC = install();
      const c = await otpLogin(insC);
      const secC = await call(R.security.GET as Handler, "GET", "/me/security", c.as);
      check("password: OTP-only account → canChangePassword=false", secC.body.canChangePassword === false, secC.body);
      const noPw = await call(R.changePassword.POST as Handler, "POST", "/me/password", { ...c.as, body: { currentPassword: "x", newPassword: "abcdefgh1", confirmPassword: "abcdefgh1" } });
      check("password: OTP-only account → website refusal", noPw.status === 400 && noPw.body.error?.message === "Password change is not available for this account type.", noPw.body);
      const anon = await call(R.changePassword.POST as Handler, "POST", "/me/password", { body: { currentPassword: "x", newPassword: "abcdefgh1", confirmPassword: "abcdefgh1" } });
      check("password: unauthenticated → 401", anon.status === 401, anon.body);
    }

    // ══ 3. Log out all other devices ═══════════════════════════════════
    {
      const insA = install();
      const insB = install();
      const a = await otpLogin(insA);
      const b = await otpLogin(insB, a.digits);
      const r = await call(R.logoutOthers.POST as Handler, "POST", "/me/sessions/logout-others", a.as);
      check("logout-others: 200, other phone signed out, website message", r.status === 200 && r.body.sessionsRevoked === 1 && r.body.message === "All other devices have been signed out.", r.body);
      check("logout-others: this phone stays signed in", (await call(R.me.GET as Handler, "GET", "/me", a.as)).status === 200);
      const ar = await call(R.refresh.POST as Handler, "POST", "/auth/refresh", { body: { refreshToken: a.refreshToken, installId: insA } });
      check("logout-others: this phone can still refresh", ar.status === 200, ar.body);
      check("logout-others: other phone access refused", (await call(R.me.GET as Handler, "GET", "/me", b.as)).status === 401);
      const br = await call(R.refresh.POST as Handler, "POST", "/auth/refresh", { body: { refreshToken: b.refreshToken, installId: insB } });
      check("logout-others: other phone refresh refused", br.status === 401, br.body);
      // Website session (separate student: device limit 2): phone + browser.
      const insW = install();
      const w = await otpLogin(insW);
      const web = await webSession(w.id);
      const rw = await call(R.logoutOthers.POST as Handler, "POST", "/me/sessions/logout-others", w.as);
      const webRow = await prisma.studentSession.findUnique({ where: { id: web! } });
      const st = await prisma.student.findUniqueOrThrow({ where: { id: w.id }, select: { sessionsValidAfter: true } });
      check("logout-others: website session revoked STUDENT_LOGOUT_OTHERS + untracked cut-off (same as website)", rw.body.sessionsRevoked === 1 && !!webRow?.revokedAt && webRow.revokeReason === "STUDENT_LOGOUT_OTHERS" && !!st.sessionsValidAfter);
      check("logout-others: the phone that asked stays signed in after the cut-off", (await call(R.me.GET as Handler, "GET", "/me", w.as)).status === 200);
      const ev = await prisma.deviceSecurityEvent.findFirst({ where: { studentId: a.id, eventType: "LOGOUT_ALL" }, orderBy: { createdAt: "desc" } });
      check("logout-others: LOGOUT_ALL security event kept the current session", (ev?.metadata as Json)?.keptCurrentSession === true && (ev?.metadata as Json)?.reason === "STUDENT_LOGOUT_OTHERS", ev?.metadata);
      const r2 = await call(R.logoutOthers.POST as Handler, "POST", "/me/sessions/logout-others", { token: ar.body.tokens.accessToken, installId: insA });
      check("logout-others: nothing left → website 'No other device' message", r2.status === 200 && r2.body.sessionsRevoked === 0 && r2.body.message === "No other device was signed in.", r2.body);
    }

    // ══ 4. Email verification ══════════════════════════════════════════
    {
      const ins = install();
      const a = await otpLogin(ins);
      const email = `verify-acct-${RUN}@example.invalid`;
      await prisma.student.update({ where: { id: a.id }, data: { email, emailVerifiedAt: null } });
      const sec = await call(R.security.GET as Handler, "GET", "/me/security", a.as);
      check("email: provider not configured → emailVerificationAvailable=false", sec.body.emailVerificationAvailable === false, sec.body);
      const off = await call(R.emailSend.POST as Handler, "POST", "/me/email/verify/send", a.as);
      check("email: unavailable → 503 NOT_AVAILABLE (website message)", off.status === 503 && off.body.error?.code === "NOT_AVAILABLE", off.body);

      process.env.RESEND_API_KEY = `re_verify_fake_${RUN}`;
      const emailOtpValue = { ...(((prevEmailOtp?.value ?? {}) as Json) ?? {}), enabled: true };
      await prisma.setting.upsert({ where: { key: "email.otp" }, update: { value: emailOtpValue }, create: { key: "email.otp", value: emailOtpValue } });
      const sec2 = await call(R.security.GET as Handler, "GET", "/me/security", a.as);
      check("email: switch on + provider → emailVerificationAvailable=true", sec2.body.emailVerificationAvailable === true, sec2.body);
      const sent = await call(R.emailSend.POST as Handler, "POST", "/me/email/verify/send", a.as);
      check("email: send → 200 masked address, code went to the account email only", sent.status === 200 && sent.body.maskedEmail?.startsWith("v***") && emails.at(-1)?.to === email, sent.body);
      const code = /\b(\d{6})\b/.exec(emails.at(-1)?.text ?? "")?.[1] ?? "";
      const again = await call(R.emailSend.POST as Handler, "POST", "/me/email/verify/send", a.as);
      check("email: resend inside cooldown → 429", again.status === 429, again.body);
      const bad = await call(R.emailConfirm.POST as Handler, "POST", "/me/email/verify/confirm", { ...a.as, body: { code: code === "000000" ? "111111" : "000000" } });
      check("email: wrong code → OTP_INVALID", bad.status === 400 && bad.body.error?.code === "OTP_INVALID", bad.body);
      const ok = await call(R.emailConfirm.POST as Handler, "POST", "/me/email/verify/confirm", { ...a.as, body: { code } });
      check("email: right code → student.emailVerified=true", ok.status === 200 && ok.body.student?.emailVerified === true, ok.body);
      const done = await call(R.emailSend.POST as Handler, "POST", "/me/email/verify/send", a.as);
      check("email: already verified → website message", done.status === 400 && done.body.error?.message === "Your email is already verified.", done.body);
      const ins2 = install();
      const n = await otpLogin(ins2);
      await prisma.student.update({ where: { id: n.id }, data: { email: null } });
      const none = await call(R.emailSend.POST as Handler, "POST", "/me/email/verify/send", n.as);
      check("email: no email on account → website message", none.status === 400 && none.body.error?.message === "There is no email address on your account.", none.body);

      // ══ 5. Duplicate-number recovery (email OTP stays on for the holder proof) ══
      const insH = install();
      const holder = await otpLogin(insH);
      await prisma.student.update({ where: { id: holder.id }, data: { email: `holder-${RUN}@example.invalid` } });
      const insR = install();
      const req = await otpLogin(insR);
      await prisma.student.update({ where: { id: req.id }, data: { mobile: null, mobileVerifiedAt: null } });
      const empty = await call(R.recovery.GET as Handler, "GET", "/me/recovery", req.as);
      check("recovery: no request → recovery null", empty.status === 200 && empty.body.recovery === null, empty.body);
      const vcode = "135790";
      await prisma.otpRequest.create({ data: { mobile: holder.e164, purpose: "VERIFY_MOBILE", otpHash: await argon2.hash(vcode), expiresAt: new Date(Date.now() + 5 * 60_000), ipAddress: "10.0.0.1", maxAttempts: 5 } });
      const conflict = await call(R.verifyMobile.POST as Handler, "POST", "/me/mobile/otp/verify", { ...req.as, body: { mobile: holder.digits, code: vcode } });
      check("recovery: proving a number held by another account → 400 (request recorded)", conflict.status === 400, conflict.body);
      const st = await call(R.recovery.GET as Handler, "GET", "/me/recovery", req.as);
      const rec = st.body.recovery;
      check("recovery: DRAFT with masked holder email + email proof available", rec?.status === "DRAFT" && rec.mobile === holder.e164 && rec.holderEmailMasked?.startsWith("h***") && rec.emailProofAvailable === true && rec.holderEmailProved === false, st.body);
      const ps = await call(R.recSend.POST as Handler, "POST", "/me/recovery/email-proof/send", { ...req.as, body: { requestId: rec.id } });
      check("recovery: email proof sent to the HOLDER email, website notice", ps.status === 200 && ps.body.notice === `We sent a 6-digit code to ${rec.holderEmailMasked}.` && emails.at(-1)?.to === `holder-${RUN}@example.invalid`, ps.body);
      const pcode = /\b(\d{6})\b/.exec(emails.at(-1)?.text ?? "")?.[1] ?? "";
      const pc = await call(R.recConfirm.POST as Handler, "POST", "/me/recovery/email-proof/confirm", { ...req.as, body: { requestId: rec.id, code: pcode } });
      check("recovery: email proof confirmed", pc.status === 200 && pc.body.notice === "Email confirmed." && pc.body.recovery?.holderEmailProved === true, pc.body);

      const insO = install();
      const other = await otpLogin(insO);
      const foreign = await call(R.recCancel.POST as Handler, "POST", "/me/recovery/cancel", { ...other.as, body: { requestId: rec.id } });
      check("recovery: another student cannot touch the request", foreign.status === 409 && foreign.body.error?.code === "VALIDATION", foreign.body);
      check("recovery: another student sees no request", (await call(R.recovery.GET as Handler, "GET", "/me/recovery", other.as)).body.recovery === null);

      const sub = await call(R.recSubmit.POST as Handler, "POST", "/me/recovery/submit", { ...req.as, body: { requestId: rec.id, note: `  verify note ${RUN}  ` } });
      check("recovery: submitted → PENDING with trimmed note", sub.status === 200 && sub.body.recovery?.status === "PENDING" && sub.body.recovery?.studentNote === `verify note ${RUN}` && !!sub.body.recovery?.submittedAt, sub.body);
      const sub2 = await call(R.recSubmit.POST as Handler, "POST", "/me/recovery/submit", { ...req.as, body: { requestId: rec.id } });
      check("recovery: second submit → 409 website message", sub2.status === 409 && /no longer open/i.test(sub2.body.error?.message ?? ""), sub2.body);
      const cancel = await call(R.recCancel.POST as Handler, "POST", "/me/recovery/cancel", { ...req.as, body: { requestId: rec.id } });
      check("recovery: cancel → 'Request cancelled.' and no open request", cancel.status === 200 && cancel.body.notice === "Request cancelled." && cancel.body.recovery === null, cancel.body);
      check("recovery: row CANCELLED, holder untouched", (await prisma.accountRecoveryRequest.findUnique({ where: { id: rec.id } }))?.status === "CANCELLED" && (await prisma.student.findUnique({ where: { id: holder.id } }))?.mobile === holder.e164);
      await prisma.accountRecoveryRequest.deleteMany({ where: { requesterId: req.id } });
      delete process.env.RESEND_API_KEY;
    }
  } catch (error) {
    failCount++;
    console.log(`FAIL unexpected exception :: ${error instanceof Error ? `${error.name}: ${error.message}\n${error.stack}` : String(error)}`);
  } finally {
    if (prevProviders) await prisma.setting.update({ where: { key: "auth.providers" }, data: { value: prevProviders.value as object } }).catch(() => {});
    else await prisma.setting.delete({ where: { key: "auth.providers" } }).catch(() => {});
    if (prevEmailOtp) await prisma.setting.update({ where: { key: "email.otp" }, data: { value: prevEmailOtp.value as object } }).catch(() => {});
    else await prisma.setting.delete({ where: { key: "email.otp" } }).catch(() => {});
    if (createdStudents.length) {
      await prisma.accountRecoveryRequest.deleteMany({ where: { requesterId: { in: createdStudents } } }).catch(() => {});
      await prisma.emailOtpRequest.deleteMany({ where: { studentId: { in: createdStudents } } }).catch(() => {});
      await prisma.student.deleteMany({ where: { id: { in: createdStudents } } }).catch((e) => console.log(`cleanup students failed: ${e}`));
    }
    await prisma.otpRequest.deleteMany({ where: { mobile: { in: mobiles } } }).catch(() => {});
    await prisma.studentLoginAttempt.deleteMany({ where: { identifier: { in: mobiles }, studentId: null } }).catch(() => {});
    await prisma.mobileRateEvent.deleteMany({ where: { key: { in: [...installs, ...mobiles] } } }).catch(() => {});
    console.log(`\nverify-mobile-account: ${pass} PASS, ${failCount} FAIL (run ${RUN}); network calls stubbed: msg91=${msg91Calls.length}, resend=${emails.length}`);
    await prisma.$disconnect().catch(() => {});
    process.exit(failCount ? 1 : 0);
  }
}

void main();
