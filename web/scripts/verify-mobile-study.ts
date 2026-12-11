/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- verify script: loose JSON bodies, discarded clone fields */
/**
 * MOBILE parity (study): saved questions, report question, player/review difficulty + saved,
 * result performance (same lib as the web Result page), PYQ year + paper PDFs, Analytics, Overall Rank.
 * Synthetic scratch DB only; creates its own student and removes it at the end.
 *   . /root/mts-scratch/mobile-env.sh
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-mobile-study.ts
 */
import { randomBytes } from "node:crypto";
import argon2 from "argon2";

if (!/\/mts_mobile_flows(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL must be the synthetic scratch DB mts_mobile_flows.");
  process.exit(2);
}
for (const k of Object.keys(process.env)) if (/^(MSG91_|SMS_|MOBILE_STORE_|OPENROUTER|ANTHROPIC|OPENAI|GEMINI|OLLAMA)/.test(k)) delete process.env[k];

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
  const { prisma } = await import("@/lib/prisma");
  const { getStudentAnalytics } = await import("@/lib/student-data");
  const { getAttemptPerformance } = await import("@/lib/attempt-performance");
  const R = {
    otpVerify: await import("@/app/api/mobile/v1/auth/otp/verify/route"),
    enroll: await import("@/app/api/mobile/v1/exams/[id]/enroll/route"),
    tests: await import("@/app/api/mobile/v1/tests/route"),
    testDetail: await import("@/app/api/mobile/v1/tests/[kind]/[id]/route"),
    attempts: await import("@/app/api/mobile/v1/attempts/route"),
    attempt: await import("@/app/api/mobile/v1/attempts/[id]/route"),
    submit: await import("@/app/api/mobile/v1/attempts/[id]/submit/route"),
    result: await import("@/app/api/mobile/v1/attempts/[id]/result/route"),
    review: await import("@/app/api/mobile/v1/attempts/[id]/review/route"),
    dashboard: await import("@/app/api/mobile/v1/dashboard/route"),
    saved: await import("@/app/api/mobile/v1/saved/route"),
    setSaved: await import("@/app/api/mobile/v1/questions/[id]/saved/route"),
    report: await import("@/app/api/mobile/v1/questions/[id]/report/route"),
    analytics: await import("@/app/api/mobile/v1/analytics/route"),
  };
  const created: string[] = [];
  const mobiles: string[] = [];

  async function call(h: Handler, method: string, path: string, opts: { token?: string; installId?: string; body?: unknown; params?: Json } = {}) {
    const headers: Record<string, string> = { "content-type": "application/json", "x-app-version": "1.0.0", "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.2.2` };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.installId) headers["x-install-id"] = opts.installId;
    const res = await h(new Request(`http://localhost/api/mobile/v1${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), { params: Promise.resolve(opts.params ?? {}) });
    return { status: res.status, body: (await res.json()) as Json };
  }
  async function login(tag: string) {
    const digits = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    const e164 = `+91${digits}`;
    mobiles.push(e164);
    const installId = `verify_${RUN}_study_${tag}`;
    await prisma.otpRequest.create({ data: { mobile: e164, purpose: "REGISTER", otpHash: await argon2.hash("123456"), expiresAt: new Date(Date.now() + 300_000), ipAddress: "10.0.0.1", maxAttempts: 5 } });
    const r = await call(R.otpVerify.POST, "POST", "/auth/otp/verify", { body: { mobile: digits, code: "123456", purpose: "register", name: `Verify ${RUN}`, device: { installId, platform: "android", model: "V", osVersion: "14", appVersion: "1.0.0" } } });
    const id = r.body.student?.id as string;
    if (id) created.push(id);
    return { id, as: { token: r.body.tokens?.accessToken as string, installId } };
  }

  try {
    const A = await login("a");
    const as = A.as;
    check("login ok", !!A.id && !!as.token);
    const en = await call(R.enroll.POST as Handler, "POST", `/exams/${EXAM}/enroll`, { ...as, params: { id: EXAM }, body: {} });
    check("enroll exam", en.status === 200, en.body);

    // 5. player fields: difficulty + saved, never the key in EXAM mode
    const st = await call(R.attempts.POST as Handler, "POST", "/attempts", { ...as, body: { kind: "MOCK", testId: FREE_MOCK, config: { answerMode: "EXAM" } } });
    const attemptId = st.body.attemptId as string;
    const p = { id: attemptId };
    const g = await call(R.attempt.GET as Handler, "GET", `/attempts/${attemptId}`, { ...as, params: p });
    const qs = (g.body.questions ?? []) as Json[];
    check("player: every question has difficulty (string) + saved=false", qs.length > 0 && qs.every((q) => typeof q.difficulty === "string" && q.saved === false), qs.map((q) => [q.difficulty, q.saved]));
    check("player: difficulty equals the frozen snapshot", qs.length > 0 && (await prisma.testAttemptQuestion.findMany({ where: { attemptId }, select: { questionId: true, questionSnapshot: true } })).every((r) => (r.questionSnapshot as Json).difficulty === qs.find((q) => q.questionId === r.questionId)?.difficulty));
    check("player: still no answer key in EXAM mode", qs.every((q) => q.reveal === null && !("correctLabel" in q) && !("explanation" in q)));
    const q0 = qs[0].questionId as string;
    const pq = { id: q0 };

    // 1. save (idempotent), refuse foreign question
    const s1 = await call(R.setSaved.PUT as Handler, "PUT", `/questions/${q0}/saved`, { ...as, params: pq, body: { saved: true } });
    const s2 = await call(R.setSaved.PUT as Handler, "PUT", `/questions/${q0}/saved`, { ...as, params: pq, body: { saved: true } });
    const rows = await prisma.savedQuestion.count({ where: { studentId: A.id, questionId: q0 } });
    check("save: saved=true, repeat stays saved, one SavedQuestion row", s1.status === 200 && s1.body.saved === true && s2.body.saved === true && rows === 1, { s1: s1.body, s2: s2.body, rows });
    const act = await prisma.studentActivity.count({ where: { studentId: A.id, activity: "QUESTION_SAVED" } });
    check("save: logs QUESTION_SAVED once (same lib as web)", act === 1, act);
    const foreign = await prisma.question.findFirst({ where: { NOT: { id: { in: qs.map((q) => q.questionId) } } }, select: { id: true } });
    if (foreign) {
      const sf = await call(R.setSaved.PUT as Handler, "PUT", `/questions/${foreign.id}/saved`, { ...as, params: { id: foreign.id }, body: { saved: true } });
      check("save: question outside own attempts → 403", sf.status === 403, sf.body);
    }
    const bad = await call(R.setSaved.PUT as Handler, "PUT", `/questions/${q0}/saved`, { ...as, params: pq, body: { saved: "yes" } });
    check("save: invalid body → 400", bad.status === 400, bad.body);
    const g2 = await call(R.attempt.GET as Handler, "GET", `/attempts/${attemptId}`, { ...as, params: p });
    check("player: saved=true after save", g2.body.questions?.find((q: Json) => q.questionId === q0)?.saved === true);

    const sv = await call(R.saved.GET as Handler, "GET", "/saved", as);
    const item = sv.body.questions?.find((q: Json) => q.id === q0);
    check("saved list: question present, key locked IN_PROGRESS, no isCorrect/explanation", sv.status === 200 && item && item.answerRevealed === false && item.lockReason === "IN_PROGRESS" && item.options.every((o: Json) => !("isCorrect" in o)) && !item.explanation, item);

    // 2. report
    const rp = await call(R.report.POST as Handler, "POST", `/questions/${q0}/report`, { ...as, params: pq, body: { reportType: "WRONG_ANSWER", message: "  verify  ", attemptId } });
    const rrow = await prisma.reportedQuestion.findFirst({ where: { studentId: A.id, questionId: q0 } });
    check("report: 200 + ReportedQuestion row (type, trimmed message, attemptId, OPEN)", rp.status === 200 && rp.body.reported === true && rrow?.reportType === "WRONG_ANSWER" && rrow.message === "verify" && rrow.attemptId === attemptId && rrow.status === "OPEN", { rp: rp.body, rrow });
    const rbad = await call(R.report.POST as Handler, "POST", `/questions/${q0}/report`, { ...as, params: pq, body: { reportType: "SPAM" } });
    check("report: unknown type → 400", rbad.status === 400, rbad.body);
    const rlong = await call(R.report.POST as Handler, "POST", `/questions/${q0}/report`, { ...as, params: pq, body: { reportType: "OTHER", message: "x".repeat(2001) } });
    check("report: message > 2000 → 400", rlong.status === 400, rlong.body);
    if (foreign) {
      const rf = await call(R.report.POST as Handler, "POST", `/questions/${foreign.id}/report`, { ...as, params: { id: foreign.id }, body: { reportType: "OTHER" } });
      check("report: question outside own attempts → 404", rf.status === 404, rf.body);
    }
    const B = await login("b");
    const rx = await call(R.report.POST as Handler, "POST", `/questions/${q0}/report`, { ...B.as, params: pq, body: { reportType: "OTHER", attemptId } });
    check("report: another student's attempt → 404", rx.status === 404, rx.body);

    // submit, then the key unlocks in Saved; review carries saved + difficulty
    const sub = await call(R.submit.POST as Handler, "POST", `/attempts/${attemptId}/submit`, { ...as, params: p, body: { submissionId: `sub-${RUN}`, changes: [{ questionId: q0, selected: qs[0].options[0].label, marked: false, seq: Date.now(), clientTs: "x" }] } });
    check("submit ok", sub.status === 200 && sub.body.status === "SUBMITTED", sub.body);
    const sv2 = await call(R.saved.GET as Handler, "GET", "/saved", as);
    const item2 = sv2.body.questions?.find((q: Json) => q.id === q0);
    check("saved list after submit: answerRevealed + isCorrect on options", item2?.answerRevealed === true && item2.options.some((o: Json) => o.isCorrect === true), item2);
    const rv = await call(R.review.GET as Handler, "GET", `/attempts/${attemptId}/review`, { ...as, params: p });
    const rq = rv.body.questions ?? [];
    check("review: saved + difficulty per question", rv.status === 200 && rq.find((q: Json) => q.questionId === q0)?.saved === true && rq.every((q: Json) => typeof q.difficulty === "string"), rq.map((q: Json) => [q.saved, q.difficulty]));

    // 4. result breakdown = shared lib (lib/attempt-performance.ts)
    const res = await call(R.result.GET as Handler, "GET", `/attempts/${attemptId}/result`, { ...as, params: p });
    const owned = await prisma.testAttempt.findUniqueOrThrow({ where: { id: attemptId }, include: { questions: { include: { answer: true }, orderBy: { order: "asc" } } } });
    const perf = await getAttemptPerformance(owned.questions);
    check(
      "result: subjects/weak/strong topics = getAttemptPerformance (web Result page)",
      res.status === 200 &&
        JSON.stringify(res.body.subjects.map((s: Json) => [s.name, s.correct, s.incorrect, s.unattempted])) === JSON.stringify(perf.subjects.map((s) => [s.subjectName, s.correct, s.incorrect, s.unanswered])) &&
        JSON.stringify(res.body.weakTopics.map((x: Json) => x.name)) === JSON.stringify(perf.needsImprovementTopics.map((x) => x.topicName)) &&
        JSON.stringify(res.body.strongTopics.map((x: Json) => x.name)) === JSON.stringify(perf.strongTopics.map((x) => x.topicName)) &&
        res.body.subjects.length > 0,
      { body: res.body, perf }
    );

    // 3. PYQ year + paper PDFs
    const py = await call(R.tests.GET as Handler, "GET", `/tests?examId=${EXAM}&kind=PYQ`, as);
    const dbPapers = await prisma.previousYearPaper.findMany({ where: { examId: EXAM, isActive: true }, select: { id: true, year: true } });
    check("PYQ cards carry the paper year", py.status === 200 && py.body.tests.length > 0 && py.body.tests.every((c: Json) => c.year === dbPapers.find((x) => x.id === c.id)?.year), py.body.tests);
    const pid = py.body.tests[0]?.id;
    const pd = await call(R.testDetail.GET as Handler, "GET", `/tests/PYQ/${pid}`, { ...as, params: { kind: "PYQ", id: pid } });
    check("PYQ detail: year + paperPdfs list (website offer list)", pd.status === 200 && pd.body.test?.year != null && Array.isArray(pd.body.paperPdfs) && pd.body.paperPdfs.every((x: Json) => x.path.startsWith("/student/papers/download?paperId=")), pd.body);

    // 4. analytics + overall rank
    const an = await call(R.analytics.GET as Handler, "GET", "/analytics", as);
    const web = await getStudentAnalytics(A.id);
    check(
      "analytics = getStudentAnalytics (web analytics page)",
      an.status === 200 && an.body.attempted === web.attempted && an.body.correct === web.correct && an.body.incorrect === web.incorrect && an.body.performanceOverTime.length === web.performanceOverTime.length && an.body.subjectPerformance.length === web.subjectPerformance.length,
      { an: an.body, web: { attempted: web.attempted, correct: web.correct } }
    );
    check("analytics: ranking scoped to the enrolled exam, savedQuestionsCount", an.body.ranking?.examId === EXAM && Array.isArray(an.body.ranking.rankedTests) && an.body.savedQuestionsCount === 1, an.body.ranking);
    const anForeign = await call(R.analytics.GET as Handler, "GET", "/analytics?examId=not-mine", as);
    check("analytics: unknown examId ignored (web), never trusted", anForeign.status === 200 && anForeign.body.ranking?.examId === EXAM);
    const d = await call(R.dashboard.GET as Handler, "GET", "/dashboard", as);
    check("dashboard: overallRank key present (null until a counted Mock exists)", d.status === 200 && "overallRank" in d.body, Object.keys(d.body));

    // unsave
    const un = await call(R.setSaved.PUT as Handler, "PUT", `/questions/${q0}/saved`, { ...as, params: pq, body: { saved: false } });
    const un2 = await call(R.setSaved.PUT as Handler, "PUT", `/questions/${q0}/saved`, { ...as, params: pq, body: { saved: false } });
    const sv3 = await call(R.saved.GET as Handler, "GET", "/saved", as);
    check("unsave: idempotent, list empty", un.body.saved === false && un2.body.saved === false && sv3.body.questions.length === 0, sv3.body);
    const unauth = await call(R.saved.GET as Handler, "GET", "/saved");
    check("saved: unauthenticated → 401", unauth.status === 401);
  } finally {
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
