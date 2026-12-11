/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- verify script: loose JSON bodies, discarded clone fields */
/**
 * MOBILE API v1 — Ask AI parity (structured explanation + AI Question Variants)
 * against the SYNTHETIC scratch DB, calling the real route handlers and the
 * shared core (lib/ai-student-access.ts) the website actions use.
 *
 * No AI spend: every OpenRouter / provider env var is removed and global fetch
 * refuses every URL, so any generation attempt fails closed (NOT_CONFIGURED).
 * Creates its own student + submitted attempt, seeds the variant/explanation
 * rows it needs and removes all of it at the end; the "mobile.app" setting it
 * flips is restored.
 *
 *   . /root/mts-scratch/mobile-env.sh
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-mobile-ai.ts
 */
import { randomBytes } from "node:crypto";
import argon2 from "argon2";

if (!/\/mts_mobile_flows(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL must be the synthetic scratch DB mts_mobile_flows.");
  process.exit(2);
}
for (const k of Object.keys(process.env)) if (/^(MSG91_|SMS_|MOBILE_STORE_|OPENROUTER|ANTHROPIC|OPENAI|GEMINI|GOOGLE_AI|OLLAMA)/.test(k)) delete process.env[k];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  throw new Error(`unexpected network call in verify: ${String(input)}`);
}) as typeof fetch;

const EXAM = "cmxfhpfrp00003mkzrx2h6gaq";
const FREE_MOCK = "cmxfhpg10008r3mkzjh7l6ob4";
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
  const core = await import("@/lib/ai-student-access");
  const { MOBILE_SETTING_KEY, clearMobileConfigCache } = await import("@/lib/mobile/config");
  const R = {
    otpVerify: await import("@/app/api/mobile/v1/auth/otp/verify/route"),
    enroll: await import("@/app/api/mobile/v1/exams/[id]/enroll/route"),
    attempts: await import("@/app/api/mobile/v1/attempts/route"),
    attempt: await import("@/app/api/mobile/v1/attempts/[id]/route"),
    submit: await import("@/app/api/mobile/v1/attempts/[id]/submit/route"),
    explain: await import("@/app/api/mobile/v1/ai/explain/route"),
    variants: await import("@/app/api/mobile/v1/ai/variants/route"),
  };
  const created: string[] = [];
  const mobiles: string[] = [];
  const variantIds: string[] = [];
  const explanationQs: string[] = [];
  const prevSetting = await prisma.setting.findUnique({ where: { key: MOBILE_SETTING_KEY } });

  async function call(h: Handler, method: string, path: string, opts: { token?: string; installId?: string; body?: unknown; params?: Json } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json", "x-app-version": "1.0.0", "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.3.3` };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.installId) headers["x-install-id"] = opts.installId;
    const res = await h(new Request(`http://localhost/api/mobile/v1${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), { params: Promise.resolve(opts.params ?? {}) });
    return { status: res.status, body: (await res.json()) as Json };
  }
  async function login(tag: string) {
    const digits = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    const e164 = `+91${digits}`;
    mobiles.push(e164);
    const installId = `verify_${RUN}_ai_${tag}`;
    await prisma.otpRequest.create({ data: { mobile: e164, purpose: "REGISTER", otpHash: await argon2.hash("123456"), expiresAt: new Date(Date.now() + 300_000), ipAddress: "10.0.0.1", maxAttempts: 5 } });
    const r = await call(R.otpVerify.POST, "POST", "/auth/otp/verify", { body: { mobile: digits, code: "123456", purpose: "register", name: `Verify ${RUN}`, device: { installId, platform: "android", model: "V", osVersion: "14", appVersion: "1.0.0" } } });
    const id = r.body.student?.id as string;
    if (id) created.push(id);
    return { id, as: { token: r.body.tokens?.accessToken as string, installId } };
  }

  try {
    // ── Routes: auth + body validation ──
    check("explain: unauthenticated → 401", (await call(R.explain.POST as Handler, "POST", "/ai/explain", { body: { attemptId: "x", questionId: "y" } })).status === 401);
    check("variants: unauthenticated → 401", (await call(R.variants.POST as Handler, "POST", "/ai/variants", { body: { attemptId: "x", questionId: "y" } })).status === 401);

    // ── Fixture: own student, submitted attempt on the free mock ──
    const A = await login("a");
    const as = A.as;
    check("fixture: login", !!A.id && !!as.token);
    await call(R.enroll.POST as Handler, "POST", `/exams/${EXAM}/enroll`, { ...as, params: { id: EXAM }, body: {} });
    const st = await call(R.attempts.POST as Handler, "POST", "/attempts", { ...as, body: { kind: "MOCK", testId: FREE_MOCK, config: { answerMode: "EXAM" } } });
    const attemptId = st.body.attemptId as string;
    const g = await call(R.attempt.GET as Handler, "GET", `/attempts/${attemptId}`, { ...as, params: { id: attemptId } });
    const qs = (g.body.questions ?? []) as Json[];
    const single = await prisma.question.findMany({ where: { id: { in: qs.map((q) => q.questionId) }, questionType: "SINGLE_CORRECT" }, select: { id: true } });
    check("fixture: attempt with >= 2 single-correct questions", !!attemptId && single.length >= 2, st.body);
    const [qA, qB] = single.map((q) => q.id);
    const V = (questionId: string, token = as) => call(R.variants.POST as Handler, "POST", "/ai/variants", { ...token, body: { attemptId, questionId } });
    const E = (questionId: string, extra: Json = {}) => call(R.explain.POST as Handler, "POST", "/ai/explain", { ...as, body: { attemptId, questionId, ...extra } });

    check("variants: missing questionId → 400", (await call(R.variants.POST as Handler, "POST", "/ai/variants", { ...as, body: { attemptId } })).status === 400);
    check("explain: lang other than en/hi → 400", (await E(qA, { lang: "fr" })).status === 400);

    // Before submit: website answer-reveal rule refuses (no key before submit).
    const ip = await V(qA);
    check("variants: in-progress attempt → 403 FORBIDDEN (website lock message)", ip.status === 403 && ip.body.error?.code === "FORBIDDEN" && /submitted this test/.test(ip.body.error?.message), ip.body);
    const sub = await call(R.submit.POST as Handler, "POST", `/attempts/${attemptId}/submit`, { ...as, params: { id: attemptId }, body: { submissionId: `sub-${RUN}`, changes: [] } });
    check("fixture: submit", sub.status === 200 && sub.body.status === "SUBMITTED", sub.body);
    const started = new Date();

    // forWeb: website payload is the core result minus `reason`.
    const lockedCore = await core.explainForStudent(A.id, `nope${RUN}`, {});
    const lockedWeb = core.forWeb(lockedCore);
    check("forWeb: website payload = core minus reason", !("reason" in lockedWeb) && lockedCore.reason === "LOCKED" && JSON.stringify(lockedWeb) === JSON.stringify({ ok: false, error: lockedCore.error }), { lockedCore, lockedWeb });

    // Another student: never theirs.
    const B = await login("b");
    const other = await V(qA, B.as);
    check("variants: another student's attempt → 403", other.status === 403, other.body);


    // No stored variants + no provider → fails closed, no rows written.
    if ((await prisma.question.count({ where: { parentQuestionId: qB } })) === 0) {
      const nc = await V(qB);
      check("variants: none stored, AI not configured → 503 NOT_AVAILABLE retryable", nc.status === 503 && nc.body.error?.code === "NOT_AVAILABLE" && nc.body.error?.retryable === true, nc.body);
      check("variants: refused call wrote no variant rows", (await prisma.question.count({ where: { parentQuestionId: qB } })) === 0);
    }

    // Seed one stored variant (clone of the source) + its explanation → served from storage, no provider.
    const src = await prisma.question.findUniqueOrThrow({ where: { id: qA }, include: { options: true } });
    const { id: _id, code: _code, createdAt: _c, updatedAt: _u, options, ...rest } = src as Json;
    const data = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null));
    const used = new Set((await prisma.question.findMany({ where: { parentQuestionId: qA }, select: { aiSlot: true } })).map((r) => r.aiSlot));
    const slot = (["AI01", "AI02", "AI03", "AI04", "AI05"] as const).find((s) => !used.has(s));
    if (!slot) throw new Error("fixture question already has 5 variant slots");
    const v = await prisma.question.create({
      data: {
        ...(data as object),
        code: `VERIFY${RUN} ${slot}`,
        text: `Verify variant ${RUN}`,
        parentQuestionId: qA,
        aiVariantType: "AI_SIMILAR",
        aiSlot: slot,
        aiGenerationStatus: "COMPLETED",
        options: { create: (options as Json[]).map((o) => ({ label: o.label, text: `${o.text} v`, isCorrect: o.isCorrect, order: o.order })) },
      } as never,
    });
    variantIds.push(v.id);
    await prisma.aIExplanation.create({ data: { questionId: v.id, content: { concept: `Variant concept ${RUN}`, optionAnalysis: { B: "b wrong" } }, model: "verify-cache", provider: "verify", status: "COMPLETED", generatedAt: new Date() } });

    const okV = await V(qA);
    const mine = (okV.body.variants as Json[] | undefined)?.find((x) => x.id === v.id);
    check(
      "variants: stored variant served (options + isCorrect + explanation + optionAnalysis; requested = admin target 1..5)",
      okV.status === 200 && mine?.text === `Verify variant ${RUN}` && mine.options.length === options.length && mine.options.some((o: Json) => o.isCorrect) && mine.explanation === `Variant concept ${RUN}` && mine.optionAnalysis.B === "b wrong" && okV.body.requested >= 1 && okV.body.requested <= 5,
      okV.body
    );
    check("variants: remainingToday is a number or null (unlimited)", okV.body.remainingToday === null || typeof okV.body.remainingToday === "number", okV.body.remainingToday);
    const web = core.forWeb(await core.questionVariantsForStudent(A.id, qA, { reviewAttemptId: attemptId }));
    check(
      "parity: mobile variants = website action's variants (same ids/order/requested)",
      web.ok && JSON.stringify(web.variants.map((x) => x.id)) === JSON.stringify((okV.body.variants as Json[]).map((x) => x.id)) && web.requested === okV.body.requested,
      web
    );
    const logged = await prisma.studentActivity.findFirst({ where: { studentId: A.id, createdAt: { gte: started }, activity: "AI_EXPLANATION_VIEWED" }, orderBy: { createdAt: "desc" } });
    check("variants: access logged as QUESTION_VARIANTS (same ledger as the website)", (logged?.metadata as Json | null)?.feature === "QUESTION_VARIANTS", logged?.metadata);

    // Structured explanation (cached) — same content the website renders.
    if (!(await prisma.aIExplanation.findUnique({ where: { questionId: qA } }))) {
      await prisma.aIExplanation.create({ data: { questionId: qA, content: { concept: `C ${RUN}`, optionAnalysis: { A: "a" }, pointsToRemember: ["p"], memoryTrick: "m", examinerTraps: ["t"], trapWords: ["w"], examinerVariation: "ev" }, model: "verify-cache", provider: "verify", status: "COMPLETED", generatedAt: new Date() } });
      explanationQs.push(qA);
    }
    const okE = await E(qA, { lang: "en" });
    const webE = core.forWeb(await core.explainForStudent(A.id, qA, { reviewAttemptId: attemptId }));
    check(
      "explain: structured content = website content; isStale + plain answer present",
      okE.status === 200 && webE.ok && JSON.stringify(okE.body.content) === JSON.stringify(webE.content) && typeof okE.body.isStale === "boolean" && typeof okE.body.answer === "string",
      { okE: okE.body, webE }
    );
    check("explain: response lists the website \"Explain it:\" styles (catalog ids + labels, in order)",
      JSON.stringify(okE.body.styles) === JSON.stringify((await import("@/lib/ai-explanation-variants-catalog")).EXPLANATION_VARIANTS.map((v) => ({ id: v.id, label: v.label }))), okE.body.styles);
    // "Explain it:" style (cached) — the website action and the app get the same stored variant.
    await prisma.aIExplanationVariant.create({ data: { questionId: qA, variantId: "simpler", content: { concept: `S ${RUN}`, optionAnalysis: {}, pointsToRemember: ["sp"], memoryTrick: "", examinerTraps: [], trapWords: [], examinerVariation: "" }, model: "verify-cache", provider: "verify", status: "COMPLETED", generatedAt: new Date() } });
    const okS = await E(qA, { lang: "en", variantId: "simpler" });
    const webS = core.forWeb(await core.explanationVariantForStudent(A.id, qA, "simpler", { reviewAttemptId: attemptId }));
    check("explain style: mobile content = website getExplanationVariantAction content", okS.status === 200 && webS.ok && JSON.stringify(okS.body.content) === JSON.stringify(webS.content) && okS.body.content?.concept === `S ${RUN}`, { okS: okS.body, webS });
    const badS = await E(qA, { variantId: "nope" });
    check("explain style: unknown style → 409 NOT_AVAILABLE (website: 'Unknown AI variant.')", badS.status === 409 && badS.body.error?.code === "NOT_AVAILABLE" && badS.body.error?.message === "Unknown AI variant.", badS.body);
    const lockS = await call(R.explain.POST as Handler, "POST", "/ai/explain", { ...B.as, body: { attemptId, questionId: qA, variantId: "simpler" } });
    check("explain style: another student's attempt → 403 (same lock as the website)", lockS.status === 403, lockS.body);
    const noKeyS = await E(qB, { variantId: "simpler" });
    check("explain style: no cache + AI not configured → 503 retryable", noKeyS.status === 503 && noKeyS.body.error?.retryable === true, noKeyS.body);
    const noKey = await E(qB);
    check("explain: no cache + AI not configured → 503 NOT_AVAILABLE retryable", noKey.status === 503 && noKey.body.error?.retryable === true, noKey.body);
  } finally {
    await prisma.aIExplanation.deleteMany({ where: { questionId: { in: [...variantIds, ...explanationQs] }, provider: "verify" } }).catch(() => {});
    await prisma.aIExplanationVariant.deleteMany({ where: { provider: "verify", model: "verify-cache" } }).catch(() => {});
    await prisma.question.deleteMany({ where: { id: { in: variantIds } } }).catch((e) => console.log(`cleanup failed: ${e}`));
    if (created.length) await prisma.student.deleteMany({ where: { id: { in: created } } }).catch((e) => console.log(`cleanup failed: ${e}`));
    await prisma.otpRequest.deleteMany({ where: { mobile: { in: mobiles } } }).catch(() => {});
    await prisma.mobileRateEvent.deleteMany({}).catch(() => {});
    if (prevSetting) await prisma.setting.update({ where: { key: MOBILE_SETTING_KEY }, data: { value: prevSetting.value as object } });
    else await prisma.setting.delete({ where: { key: MOBILE_SETTING_KEY } }).catch(() => {});
    clearMobileConfigCache();
  }
  console.log(`\n${pass} passed, ${failCount} failed`);
  await prisma.$disconnect();
  process.exit(failCount ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
