/**
 * Student OTP sign-in / Create Account checks for the mobile API (lib/student-signin.ts, shared
 * with the website). Adopted from the QA19 probe (QA19-F3) and extended for AUTH-OTP-NAMELESS,
 * AUTH-OTP-SIGNUP and QA19-F1. Scratch DB mts_* only; restores the settings it touches and deletes
 * its students / OTP rows / attempt rows / rate events.
 *   cd web && . /root/mts-scratch/mobile-env.sh && NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-student-signin.ts
 */
import { randomBytes } from "node:crypto";
import argon2 from "argon2";

if (!/\/mts_[a-z0-9_]+(\?|$)/.test(process.env.DATABASE_URL ?? "") || /\/mocktestseries(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  console.error("refusing: DATABASE_URL must be a scratch mts_* database");
  process.exit(2);
}
for (const k of Object.keys(process.env)) if (/^(MSG91_|OPENROUTER|ANTHROPIC|OPENAI|GEMINI|SMS_|TWILIO)/.test(k)) delete process.env[k];

let fails = 0;
let passes = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : "  → " + JSON.stringify(detail).slice(0, 400)}`);
  if (ok) passes++;
  else fails++;
}
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

async function main() {
  const { prisma } = await import("@/lib/prisma");
  const apc = await import("@/lib/auth-provider-config");
  const pc = await import("@/lib/platform-controls");
  const verifyRoute = await import("@/app/api/mobile/v1/auth/otp/verify/route");
  const sendRoute = await import("@/app/api/mobile/v1/auth/otp/send/route");
  const configRoute = await import("@/app/api/mobile/v1/config/route");
  const RUN = randomBytes(3).toString("hex");
  const mobiles: string[] = [];
  const studentIds: string[] = [];
  const rateKeys: string[] = []; // installs + numbers whose rate events are deleted at the end

  const prevProviders = await prisma.setting.findUnique({ where: { key: "auth.providers" } });
  const prevPc = await prisma.setting.findUnique({ where: { key: pc.PLATFORM_CONTROLS_KEY } });

  async function setToggles(t: { otpEnabled?: boolean; registerEnabled?: boolean }) {
    const raw = ((await prisma.setting.findUnique({ where: { key: "auth.providers" } }))?.value as Json) ?? {};
    raw.toggles = { passwordEnabled: true, otpEnabled: true, registerEnabled: true, mobileVerificationRequired: false, ...(raw.toggles ?? {}), ...t };
    delete raw.msg91; // no real SMS: stored MSG91 credentials are removed for this run (restored in finally)
    await prisma.setting.upsert({ where: { key: "auth.providers" }, update: { value: raw }, create: { key: "auth.providers", value: raw } });
    apc.bumpProviderConfigEpoch();
  }
  async function setPaused(ctrl: "login" | "registrations" | null) {
    const st = pc.defaultPlatformControls() as Json;
    if (ctrl) st[ctrl] = { ...st[ctrl], open: false };
    const value = JSON.parse(JSON.stringify(st));
    await prisma.setting.upsert({ where: { key: pc.PLATFORM_CONTROLS_KEY }, update: { value }, create: { key: pc.PLATFORM_CONTROLS_KEY, value } });
    pc.bumpPlatformControlsCache();
  }
  const newDigits = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
  const device = () => {
    const installId = `vss_${RUN}_${randomBytes(6).toString("hex")}`;
    rateKeys.push(installId);
    return { installId, platform: "android", model: "VSS", osVersion: "15", appVersion: "1.0.0" };
  };
  const call = async (route: Json, path: string, body: Json) => {
    const req = new Request(`http://localhost/api/mobile/v1${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-app-version": "1.0.0", "x-forwarded-for": `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, "x-install-id": body.device.installId },
      body: JSON.stringify(body),
    });
    const res = await route.POST(req, { params: Promise.resolve({}) });
    return { status: res.status as number, body: (await res.json()) as Json };
  };
  async function issueCode(e164: string, purpose: "LOGIN" | "REGISTER") {
    const code = String(Math.floor(100000 + Math.random() * 899999));
    const row = await prisma.otpRequest.create({
      data: { mobile: e164, purpose, otpHash: await argon2.hash(code), expiresAt: new Date(Date.now() + 5 * 60_000), ipAddress: "10.0.0.1", maxAttempts: 5 },
    });
    return { code, id: row.id };
  }
  /** Verify with a fresh code of the right purpose. opts.dev lets a test reuse one install (rate limits). */
  async function verify(digits: string, opts: { purpose?: "login" | "register"; name?: string; badCode?: boolean; dev?: Json } = {}) {
    const e164 = `+91${digits}`;
    if (!mobiles.includes(e164)) mobiles.push(e164);
    rateKeys.push(e164);
    const { code, id } = await issueCode(e164, opts.purpose === "register" ? "REGISTER" : "LOGIN");
    const body: Json = { mobile: digits, code: opts.badCode ? "000000" : code, device: opts.dev ?? device() };
    if (opts.purpose) body.purpose = opts.purpose;
    if (opts.name !== undefined) body.name = opts.name;
    const r = await call(verifyRoute, "/auth/otp/verify", body);
    if (r.body.student?.id && !studentIds.includes(r.body.student.id)) studentIds.push(r.body.student.id);
    const consumed = (await prisma.otpRequest.findUnique({ where: { id } }))?.consumedAt != null;
    return { ...r, consumed, e164 };
  }
  async function send(digits: string, body: Json = {}) {
    const e164 = `+91${digits}`;
    if (!mobiles.includes(e164)) mobiles.push(e164);
    // Codes issued directly by verify() count toward the 60 s resend limit; start each send clean.
    await prisma.otpRequest.deleteMany({ where: { mobile: e164 } });
    const r = await call(sendRoute, "/auth/otp/send", { mobile: digits, device: device(), ...body });
    const rows = await prisma.otpRequest.findMany({ where: { mobile: e164 } });
    return { ...r, rows };
  }
  const attempts = (e164: string) => prisma.studentLoginAttempt.findMany({ where: { identifier: e164 }, orderBy: { createdAt: "asc" } });
  const countStudents = (e164: string) => prisma.student.count({ where: { mobile: e164 } });
  const config = async () => {
    const res = await (configRoute.GET as Json)(new Request("http://localhost/api/mobile/v1/config", { headers: { "x-app-version": "1.0.0" } }), { params: Promise.resolve({}) });
    return (await res.json()) as Json;
  };

  try {
    await setToggles({ otpEnabled: true, registerEnabled: true });
    if ((await apc.getMsg91Credentials()).authKey || (await apc.getSmsProviderName()) !== "console") throw new Error("refusing: a real SMS provider is configured");
    await setPaused(null);

    // ── AUTH-OTP-NAMELESS: sign-in never creates an account; Create Account needs a name. ──
    {
      const r = await verify(newDigits());
      check("NAMELESS: sign-in, unknown number → 404 NOT_FOUND 'No account…', no student created",
        r.status === 404 && r.body.error?.code === "NOT_FOUND" && /No account is linked/.test(r.body.error?.message) && (await countStudents(r.e164)) === 0, r);
      const at = await attempts(r.e164);
      check("… one failed PHONE_OTP attempt, no studentId", at.length === 1 && !at[0].success && at[0].method === "PHONE_OTP" && at[0].studentId === null, at);
    }
    {
      const d = newDigits();
      const s1 = await send(d, { purpose: "register" });
      check("NAMELESS: send register without a name → 400 VALIDATION, no OTP created", s1.status === 400 && s1.body.error?.code === "VALIDATION" && s1.rows.length === 0, s1);
      const s2 = await send(d, { purpose: "register", name: " A " });
      check("NAMELESS: send register with a 1-char name → 400, no OTP created", s2.status === 400 && s2.rows.length === 0, s2);
      const s3 = await send(d, { purpose: "register", name: "x".repeat(81) });
      check("NAMELESS: send register with an 81-char name → 400, no OTP created", s3.status === 400 && s3.rows.length === 0, s3);
      const r = await verify(d, { purpose: "register", name: "" });
      check("NAMELESS: verify register without a name → 400 VALIDATION, code NOT consumed, no student",
        r.status === 400 && r.body.error?.code === "VALIDATION" && !r.consumed && (await countStudents(r.e164)) === 0, r);
      // QA20-F2: control / invisible characters never reach the database, and never cause a 500.
      for (const [label, bad] of [["two NULs", "\u0000\u0000"], ["zero-width only", "\u200b\u200b\u200b"], ["RTL override + 1 letter", "\u202eA\u202e"], ["digits only", "12345"]] as const) {
        const sb = await send(d, { purpose: "register", name: bad });
        const vb = await verify(d, { purpose: "register", name: bad });
        check(`F2: name ${label} → send 400 + verify 400, code NOT consumed, no student`,
          sb.status === 400 && sb.rows.length === 0 && vb.status === 400 && !vb.consumed && (await countStudents(vb.e164)) === 0, { sb: sb.body, vb });
      }
      const s4 = await send(d, { purpose: "register", name: "Asha Verma" });
      check("send register with a valid name → 200, one REGISTER OTP row", s4.status === 200 && s4.rows.length === 1 && s4.rows[0].purpose === "REGISTER", s4);
    }
    {
      const r = await verify(newDigits(), { purpose: "register", name: "  Qa   Signin  " });
      const s = r.body.student?.id ? await prisma.student.findUnique({ where: { id: r.body.student.id } }) : null;
      check("Create Account → 200 new student, name normalised, needsProfile=false, verified OTP account",
        r.status === 200 && r.body.isNewStudent === true && r.body.needsProfile === false && s?.name === "Qa Signin" && s?.authProvider === "OTP" && !!s?.mobileVerifiedAt, { r: r.body, s });
      const act = s ? await prisma.studentActivity.findFirst({ where: { studentId: s.id, activity: "REGISTERED" } }) : null;
      check("… REGISTERED activity {method:otp, client:mobile}", (act?.metadata as Json)?.method === "otp" && (act?.metadata as Json)?.client === "mobile", act?.metadata);
      const at = await attempts(r.e164);
      check("… one CREATE_ACCOUNT success attempt + StudentProfile", at.length === 1 && at[0].method === "CREATE_ACCOUNT" && at[0].success && (s ? await prisma.studentProfile.count({ where: { studentId: s.id } }) : 0) === 1, at);
      const r2 = await verify(r.e164.slice(3));
      check("sign-in with that number → 200 same student, isNewStudent=false", r2.status === 200 && r2.body.student?.id === s?.id && r2.body.isNewStudent === false, r2.body);
      const r3 = await verify(r.e164.slice(3), { purpose: "register", name: "Second Try" });
      check("Create Account again with the same number → 409 'already exists', still one student",
        r3.status === 409 && /already exists/.test(r3.body.error?.message) && (await countStudents(r.e164)) === 1, r3);
    }
    {
      const r = await verify(newDigits(), { purpose: "register", name: "\u202eRavi\u200b \u0007Kumar\u0000" });
      check("F2: hidden characters stripped from a valid name → stored 'Ravi Kumar'", r.status === 200 && r.body.student?.name === "Ravi Kumar", r.body);
    }
    {
      // QA21-F1: ZWJ/ZWNJ stay inside Indic names; other format characters are deleted without splitting words.
      const { normalizeStudentName } = await import("@/lib/student-name");
      const cases: [string, string | null][] = [
        ["सूर्\u200dय प्रकाश", "सूर्\u200dय प्रकाश"],
        ["लक्\u200cष्मी", "लक्\u200cष्मी"],
        ["র\u200c্যাব", "র\u200c্যাব"],
        ["Ra\u200bvi Kumar", "Ravi Kumar"],
        ["Dr. A. K. Sharma", "Dr. A. K. Sharma"],
        ["O\u2019Brien-Rao", "O\u2019Brien-Rao"],
        ["\u200d\u200d", null],
        // QA22-N1: stray joiners deleted; Malayalam old-style chillu (virama + ZWJ at word end) kept.
        ["\u200dRavi\u200d \u200d", "Ravi"],
        ["A\u200dB Kumar", "A\u200dB Kumar"],
        ["Ravi\u200c\u200d Kumar", "Ravi Kumar"],
        ["അന്\u200dവര്\u200d സാദത്ത്", "അന്\u200dവര്\u200d സാദത്ത്"],
        ["അൻവർ", "അൻവർ"],
        ["রবীন্দ্রনাথ ঠাকুর", "রবীন্দ্রনাথ ঠাকুর"],
        // QA22-N2: lone surrogates and Hangul fillers refused, not stored as U+FFFD.
        ["Rahul\uD800", null],
        ["\uDC00Asha", null],
        ["Asha\u3164", null],
        // QA22-N3: NFD and NFC spellings store the same NFC bytes; length counts code points.
        ["Jose\u0301 Go\u0301mez", "Jos\u00e9 G\u00f3mez"],
        ["\u{20000}".repeat(41), "\u{20000}".repeat(41)],
        ["\u{20000}".repeat(81), null],
      ];
      for (const [input, want] of cases) check(`QA21-F1: name ${JSON.stringify(input)} → ${JSON.stringify(want)}`, normalizeStudentName(input) === want, normalizeStudentName(input));
      // QA23-F5: the single-pass joiner rule equals the old repeat-until-stable loop on every string of up to
      // 5 symbols over {Latin letter, Devanagari letter, virama, Malayalam chillu, ZWJ, ZWNJ, space}, with valid prefixes.
      const looped = (raw: string) => {
        let t = raw.normalize("NFC").replace(/\p{Cc}/gu, " ").replace(/(?![\u200c\u200d])\p{Cf}/gu, ""), prev;
        do { prev = t; t = t.replace(/(?<![\p{L}\p{M}])[\u200c\u200d]|(?<=\p{L})[\u200c\u200d](?![\p{L}\p{M}])/gu, ""); } while (t !== prev);
        t = t.replace(/\s+/g, " ").trim();
        const n = [...t].length;
        return n < 2 || n > 80 || (t.match(/\p{L}/gu)?.length ?? 0) < 2 ? null : t;
      };
      const alphabet = ["A", "\u0915", "\u094d", "\u0d7b", "\u200d", "\u200c", " "];
      let all = [""], tried = 0, diff: string | null = null;
      for (let len = 1; len <= 5 && !diff; len++) {
        all = all.flatMap((p) => alphabet.map((a) => p + a));
        for (const body of all) for (const w of [body, `Ravi ${body}`, `${body} Kumar`]) {
          tried++;
          if (normalizeStudentName(w) !== looped(w)) { diff = w; break; }
        }
      }
      check(`QA23-F5: single-pass joiner rule == looped rule on ${tried} strings`, diff === null, diff && JSON.stringify(diff));
    }
    {
      const c = await config();
      check("config: features.otpSignUp=true when sign-up open", c.features?.otpSignUp === true, c.features);
    }

    // ── AUTH-OTP-SIGNUP: sign-up gates checked before a code is sent or consumed; existing students unaffected. ──
    {
      const exDev = device(); // one install for this student: each new install is a new device (device limit)
      const existing = await verify(newDigits(), { purpose: "register", name: "Existing Student", dev: exDev });
      await setToggles({ registerEnabled: false });
      const d = newDigits();
      const s = await send(d, { purpose: "register", name: "New Student" });
      check("SIGNUP: registerEnabled=false, send register → 403 'New account creation…', no OTP created",
        s.status === 403 && /New account creation is currently disabled/.test(s.body.error?.message) && s.rows.length === 0, s);
      const r = await verify(d, { purpose: "register", name: "New Student" });
      check("SIGNUP: registerEnabled=false, verify register → 403, code NOT consumed, no student", r.status === 403 && !r.consumed && (await countStudents(r.e164)) === 0, r);
      const r2 = await verify(existing.e164.slice(3), { dev: exDev });
      check("SIGNUP: registerEnabled=false, existing student signs in → 200", r2.status === 200 && r2.body.student?.id === existing.body.student?.id, r2.body);
      const sl = await send(existing.e164.slice(3));
      check("SIGNUP: registerEnabled=false, sign-in code still sent → 200", sl.status === 200, sl.body);
      check("config: features.otpSignUp=false when registerEnabled=false", (await config()).features?.otpSignUp === false);
      await setToggles({ registerEnabled: true });

      await setPaused("registrations");
      const d2 = newDigits();
      const s2 = await send(d2, { purpose: "register", name: "New Student" });
      check("SIGNUP: registrations paused, send register → 503 NOT_AVAILABLE, no OTP created", s2.status === 503 && s2.body.error?.code === "NOT_AVAILABLE" && s2.rows.length === 0, s2);
      const r3 = await verify(d2, { purpose: "register", name: "New Student" });
      check("SIGNUP: registrations paused, verify register → 503, code NOT consumed, no student", r3.status === 503 && !r3.consumed && (await countStudents(r3.e164)) === 0, r3);
      const r4 = await verify(existing.e164.slice(3), { dev: exDev });
      check("SIGNUP: registrations paused, existing student signs in → 200", r4.status === 200, r4.body);
      check("config: features.otpSignUp=false when registrations paused", (await config()).features?.otpSignUp === false);
      await setPaused(null);
    }

    // ── Toggles and login pause: refused before the code is consumed. ──
    {
      const existing = await verify(newDigits(), { purpose: "register", name: "Otp Off Student" });
      await setToggles({ otpEnabled: false });
      const r = await verify(existing.e164.slice(3));
      check("OTP sign-in off → 403 'Mobile OTP login is currently disabled.', code NOT consumed",
        r.status === 403 && r.body.error?.message === "Mobile OTP login is currently disabled." && !r.consumed, r);
      const s = await send(existing.e164.slice(3));
      check("OTP sign-in off → send login 403, no new OTP", s.status === 403, s.body);
      const r2 = await verify(newDigits(), { purpose: "register", name: "Signup While Otp Off" });
      check("OTP sign-in off, sign-up on → Create Account still works (website rule)", r2.status === 200 && r2.body.isNewStudent === true, r2.body);
      await setToggles({ otpEnabled: true });
      await setPaused("login");
      const r3 = await verify(existing.e164.slice(3));
      check("login paused → 503 NOT_AVAILABLE, code NOT consumed", r3.status === 503 && r3.body.error?.code === "NOT_AVAILABLE" && !r3.consumed, r3);
      await setPaused(null);
    }

    // ── QA19-F1: the app's per-install fail limit answers after the toggles / Platform Controls. ──
    {
      const dev = device();
      const d = newDigits();
      rateKeys.push(`+91${d}`);
      const { rateKey } = await import("@/lib/mobile/rate-limit");
      await prisma.mobileRateEvent.createMany({ data: Array.from({ length: 10 }, () => ({ bucket: "otp_verify_fail_install", key: rateKey(dev.installId) })) });
      await setToggles({ otpEnabled: false });
      const r = await verify(d, { dev });
      check("F1: install over its fail limit, OTP off → 403 (not 429), code NOT consumed", r.status === 403 && !r.consumed, r);
      await setToggles({ otpEnabled: true });
      await setPaused("login");
      const r2 = await verify(d, { dev });
      check("F1: install over its fail limit, login paused → 503 (not 429)", r2.status === 503, r2);
      await setPaused(null);
      const r3 = await verify(d, { dev });
      check("F1: install over its fail limit, all open → 429 RATE_LIMITED, code NOT consumed", r3.status === 429 && r3.body.error?.code === "RATE_LIMITED" && !r3.consumed, r3);
    }

    // ── Number typed on a password account (not verified) → MOBILE_UNVERIFIED. ──
    {
      const digits = newDigits();
      const pw = await prisma.student.create({ data: { studentId: `VSS${RUN}A`, name: "Qa Password", mobile: `+91${digits}`, email: `vss-${RUN}-a@example.invalid`, authProvider: "CREDENTIALS" } as Json });
      studentIds.push(pw.id);
      const r = await verify(digits);
      const at = await attempts(`+91${digits}`);
      check("typed (unverified) number on a PASSWORD account → 403, app message mentions Google", r.status === 403 && /sign in with Google \(or your password on the website\)/.test(r.body.error?.message), r);
      check("… failed PHONE_OTP attempt carries that studentId", at.length === 1 && !at[0].success && at[0].studentId === pw.id, at);
      const r2 = await verify(digits, { purpose: "register", name: "Duplicate Try" });
      check("Create Account with that number → 409, no duplicate account", r2.status === 409 && (await countStudents(`+91${digits}`)) === 1, r2);
    }

    // ── Suspended account holding the number: no new account. ──
    {
      const digits = newDigits();
      const sus = await prisma.student.create({ data: { studentId: `VSS${RUN}B`, name: "Qa Suspended", mobile: `+91${digits}`, mobileVerifiedAt: new Date(), email: `vss-${RUN}-b@example.invalid`, authProvider: "OTP", status: "SUSPENDED" } as Json });
      studentIds.push(sus.id);
      const r = await verify(digits, { purpose: "register", name: "Qa Again" });
      const at = await attempts(`+91${digits}`);
      check("Create Account on a SUSPENDED account's number → 409 'already exists', no new student", r.status === 409 && /already exists/.test(r.body.error?.message) && (await countStudents(`+91${digits}`)) === 1, r);
      check("… failed CREATE_ACCOUNT attempt with that studentId (same as website)", at.length === 1 && !at[0].success && at[0].method === "CREATE_ACCOUNT" && at[0].studentId === sus.id, at);
      const r2 = await verify(digits);
      check("sign-in on a SUSPENDED account → refused (4xx), no session", r2.status >= 400 && r2.status < 500 && !r2.body.tokens, r2);
    }

    // ── OTP sign-up account with a legacy spelling, not yet verified → upgraded on sign-in. ──
    {
      const digits = newDigits();
      const legacy = await prisma.student.create({ data: { studentId: `VSS${RUN}C`, name: "Qa Legacy", mobile: digits, email: `vss-${RUN}-c@example.invalid`, authProvider: "OTP" } as Json });
      studentIds.push(legacy.id);
      const r = await verify(digits);
      const after = await prisma.student.findUnique({ where: { id: legacy.id } });
      check("unverified OTP-provider account → same student; mobile → E.164 + verified", r.status === 200 && r.body.student?.id === legacy.id && after?.mobile === `+91${digits}` && !!after?.mobileVerifiedAt, { r: r.body, after });
    }

    // ── Wrong and expired codes. ──
    {
      const digits = newDigits();
      const r = await verify(digits, { badCode: true });
      const at = await attempts(`+91${digits}`);
      const ev = await prisma.mobileRateEvent.count({ where: { bucket: { in: ["otp_verify_fail_install", "otp_verify_fail_mobile"] }, createdAt: { gte: new Date(Date.now() - 60_000) } } });
      check("wrong code → 4xx, one failed attempt, no student", r.status >= 400 && r.status < 500 && at.length === 1 && !at[0].success && (await countStudents(`+91${digits}`)) === 0, { r: r.body, at });
      check("… per-install + per-mobile fail events recorded", ev >= 2, ev);
      const e164 = `+91${newDigits()}`;
      mobiles.push(e164);
      const code = "123456";
      await prisma.otpRequest.create({ data: { mobile: e164, purpose: "REGISTER", otpHash: await argon2.hash(code), expiresAt: new Date(Date.now() - 1000), ipAddress: "10.0.0.1", maxAttempts: 5 } });
      const ex = await call(verifyRoute, "/auth/otp/verify", { mobile: e164.slice(3), code, device: device(), purpose: "register", name: "Expired Code" });
      check("expired code → 4xx 'expired', no student", ex.status >= 400 && ex.status < 500 && /expired/i.test(ex.body.error?.message) && (await countStudents(e164)) === 0, ex);
    }
  } finally {
    if (prevProviders) await prisma.setting.update({ where: { key: "auth.providers" }, data: { value: prevProviders.value as object } });
    else await prisma.setting.delete({ where: { key: "auth.providers" } }).catch(() => {});
    if (prevPc) await prisma.setting.update({ where: { key: pc.PLATFORM_CONTROLS_KEY }, data: { value: prevPc.value as object } });
    else await prisma.setting.delete({ where: { key: pc.PLATFORM_CONTROLS_KEY } }).catch(() => {});
    apc.bumpProviderConfigEpoch();
    pc.bumpPlatformControlsCache();
    await prisma.student.deleteMany({ where: { id: { in: studentIds } } }).catch((e: unknown) => console.log(`cleanup students failed: ${e}`));
    await prisma.otpRequest.deleteMany({ where: { mobile: { in: mobiles } } }).catch(() => {});
    await prisma.studentLoginAttempt.deleteMany({ where: { identifier: { in: mobiles } } }).catch(() => {});
    const { rateKey } = await import("@/lib/mobile/rate-limit");
    await prisma.mobileRateEvent.deleteMany({ where: { key: { in: rateKeys.map(rateKey) } } }).catch(() => {});
    console.log(`\nverify-student-signin: ${passes} PASS, ${fails} FAIL`);
    await prisma.$disconnect();
  }
  process.exit(fails ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
