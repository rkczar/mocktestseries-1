import "server-only";
import { prisma } from "@/lib/prisma";
import { getPaymentMode, getPaymentModeForStudent, type PaymentMode } from "@/lib/payments/settings";
import { computeProductPrice, describeAccessDuration, type ProductPrice } from "@/lib/payments/pricing";
import { canStudentAccessProduct, evaluateContentAccess, loadAccessContext, policyFor, type AccessContext } from "@/lib/payments/access";
import { getExamPolicyRuntimes, getPolicyForExam, getPremiumPolicyRuntime } from "@/lib/premium-policy";
import { deriveMockTestAvailability, type MockTestAvailability } from "@/lib/mock-test-schedule";
import { getAiSettings } from "@/lib/ai-settings";
import { formatInr } from "@/lib/payments/money";
import { applyOfferDisplay, DEFAULT_OFFER_DISPLAY, type OfferDisplayConfig, type OfferDisplayRow, type PlanRow } from "@/lib/payments/offer-display-shared";
import { getOfferDisplay } from "@/lib/payments/offer-display";

/**
 * The ONE source of truth for an exam's Mock Test Series as the public site
 * sees it: which Test Series is canonical, how many mocks are planned vs
 * published vs available, what each covers, which Product sells it, and at
 * what (server-computed) price. Homepage, Exam Hub, the Mock Test Series
 * landing page, cross-links on PYQ/Syllabus/Pattern/Question Bank, and the
 * Free-vs-Complete comparison all read from here, so changing a price, sale,
 * schedule, or publication in Admin updates every surface at once.
 *
 * Public-safe by construction: never selects question payloads, only counts
 * and titles of PUBLISHED tests in a PUBLISHED series.
 */

export const MOCK_SERIES_SEGMENT = "mock-test-series";

export function mockSeriesPath(examPublicSlug: string): string {
  return `/exams/${examPublicSlug}/${MOCK_SERIES_SEGMENT}`;
}

export interface PublicSeriesTest {
  id: string;
  testNumber: number;
  title: string;
  description: string | null;
  coverageLabel: string;
  coverageItems: string[];
  questionCount: number;
  durationMinutes: number;
  negativeMarking: number;
  availableFrom: Date | null;
  /** Fixed Window end; null when the test never closes. */
  availableUntil: Date | null;
  availability: MockTestAvailability;
  accessType: "FREE" | "PAID";
}

export interface ExamMockSeries {
  series: { id: string; name: string; description: string | null; instructions: string | null; examId: string };
  planned: number;
  published: number;
  available: number;
  upcoming: number;
  freeAvailable: number;
  tests: PublicSeriesTest[];
}

const COVERAGE_LABEL = { FULL_SYLLABUS: "Full Syllabus", PARTIAL_SYLLABUS: "Partial Syllabus", SUBJECT_WISE: "Subject Mock" } as const;

/** Canonical series for an exam: the first PUBLISHED Test Series by admin order (a slugged one wins ties). */
export async function getCanonicalSeriesRow(examId: string) {
  return prisma.testSeries.findFirst({
    where: { examId, status: "PUBLISHED" },
    orderBy: [{ order: "asc" }, { slug: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
  });
}

export async function getExamMockSeries(examId: string, now: Date = new Date()): Promise<ExamMockSeries | null> {
  const series = await getCanonicalSeriesRow(examId);
  if (!series) return null;
  // Premium Access Enforcement: a test's displayed access is the policy's (only the
  // selected free tests are Free), never the legacy per-test flag. FREE payment mode
  // keeps the flags as before.
  const primary = await getPremiumPolicyRuntime();
  const policy = primary?.examId === examId ? primary : ((await getExamPolicyRuntimes(primary)).get(examId) ?? null);
  const policyFree = policy && (await getPaymentMode()) !== "FREE" ? policy.freeMockTestIds : null;

  const mocks = await prisma.mockTest.findMany({
    where: { testSeriesId: series.id, status: "PUBLISHED" },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      order: true,
      title: true,
      description: true,
      durationMinutes: true,
      negativeMarking: true,
      availableFrom: true,
      availableUntil: true,
      accessType: true,
      status: true,
      coverageType: true,
      coverageSubjectIds: true,
      coverageTopicIds: true,
      _count: { select: { questions: { where: { excludedAt: null, question: { status: "PUBLISHED" } } } } },
    },
  });

  const subjectIds = [...new Set(mocks.flatMap((m) => m.coverageSubjectIds))];
  const topicIds = [...new Set(mocks.flatMap((m) => m.coverageTopicIds))];
  const [subjects, topics] = await Promise.all([
    subjectIds.length ? prisma.subject.findMany({ where: { id: { in: subjectIds } }, select: { id: true, name: true } }) : [],
    topicIds.length ? prisma.topic.findMany({ where: { id: { in: topicIds } }, select: { id: true, name: true } }) : [],
  ]);
  const subjectName = new Map(subjects.map((s) => [s.id, s.name]));
  const topicName = new Map(topics.map((t) => [t.id, t.name]));

  const tests: PublicSeriesTest[] = mocks.map((m) => {
    const items =
      m.coverageType === "FULL_SYLLABUS"
        ? []
        : [
            ...m.coverageSubjectIds.map((id) => subjectName.get(id)).filter((n): n is string => Boolean(n)),
            ...m.coverageTopicIds.map((id) => topicName.get(id)).filter((n): n is string => Boolean(n)),
          ];
    return {
      id: m.id,
      testNumber: m.order,
      title: m.title,
      description: m.description,
      coverageLabel: COVERAGE_LABEL[m.coverageType],
      coverageItems: items,
      questionCount: m._count.questions,
      durationMinutes: m.durationMinutes,
      negativeMarking: m.negativeMarking,
      availableFrom: m.availableFrom,
      availableUntil: m.availableUntil,
      availability: deriveMockTestAvailability(m, now),
      accessType: policyFree ? (policyFree.has(m.id) ? "FREE" : "PAID") : m.accessType,
    };
  });

  const isOpen = (t: PublicSeriesTest) => t.availability === "AVAILABLE" || t.availability === "LIVE_NOW";
  const available = tests.filter(isOpen).length;
  return {
    series: { id: series.id, name: series.name, description: series.description, instructions: series.instructions, examId: series.examId },
    // Never report fewer planned than actually published.
    planned: Math.max(series.testCount, tests.length),
    published: tests.length,
    available,
    upcoming: tests.filter((t) => t.availability === "UPCOMING").length,
    freeAvailable: tests.filter((t) => isOpen(t) && t.accessType === "FREE").length,
    tests,
  };
}

// ---------------------------------------------------------------------------
// Offer — the canonical sellable product + its server-computed price.
// ---------------------------------------------------------------------------

export interface SeriesOffer {
  mode: PaymentMode;
  product: { id: string; code: string; name: string; description: string | null; accessDuration: string; productType: string };
  price: ProductPrice;
  /** True only when a real, purchasable price should be displayed (PAID/MAINTENANCE mode, PAID product). */
  showPrice: boolean;
  /** Purchases currently possible (PAID mode + purchase enabled). */
  purchasable: boolean;
}

/**
 * The product that sells an exam's mock series: a TEST_SERIES product bound
 * to the canonical series wins; otherwise an EXAM_ACCESS product for the exam
 * (which also unlocks the series). Only active + visible products count.
 *
 * `studentId` (internal Student.id) makes the mode that student's effective
 * mode, so a payment verification account sees the PAID offer while the site
 * is FREE. Public / anonymous callers omit it and follow the global mode.
 */
export async function getSeriesOffer(
  examId: string,
  seriesId: string | null,
  now: Date = new Date(),
  studentId?: string | null
): Promise<SeriesOffer | null> {
  const [mode, candidates] = await Promise.all([
    studentId ? getPaymentModeForStudent(studentId) : getPaymentMode(),
    prisma.product.findMany({
      where: {
        isActive: true,
        isVisible: true,
        OR: [...(seriesId ? [{ productType: "TEST_SERIES" as const, testSeriesId: seriesId }] : []), { productType: "EXAM_ACCESS" as const, examId }],
      },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    }),
  ]);
  const product = candidates.find((p) => p.productType === "TEST_SERIES") ?? candidates[0];
  if (!product) return null;
  const price = computeProductPrice(product, now);
  const paidProduct = product.accessType === "PAID" && !price.isFree;
  return {
    mode,
    product: {
      id: product.id,
      code: product.code,
      name: product.name,
      description: product.description,
      accessDuration: describeAccessDuration(product),
      productType: product.productType,
    },
    price,
    showPrice: mode !== "FREE" && paidProduct,
    purchasable: mode === "PAID" && paidProduct && product.purchaseEnabled,
  };
}

export interface ExamMockSeriesSummary {
  mockSeries: ExamMockSeries | null;
  offer: SeriesOffer | null;
  href: string | null;
}

export async function getExamMockSeriesSummary(exam: { id: string; publicSlug: string | null; publicPageEnabled?: boolean }): Promise<ExamMockSeriesSummary> {
  const mockSeries = await getExamMockSeries(exam.id);
  const offer = await getSeriesOffer(exam.id, mockSeries?.series.id ?? null);
  const href = exam.publicSlug && exam.publicPageEnabled !== false ? mockSeriesPath(exam.publicSlug) : null;
  return { mockSeries, offer, href };
}

// ---------------------------------------------------------------------------
// Primary CTA — depends on who is looking.
// ---------------------------------------------------------------------------

export interface SeriesCta {
  kind: "OPEN" | "BUY" | "LOGIN_TO_BUY" | "START_FREE" | "UNAVAILABLE";
  label: string;
  href: string | null;
}

export async function getSeriesCta(studentId: string | null, offer: SeriesOffer | null): Promise<SeriesCta> {
  const open = "/student/test-series";
  if (!offer || !offer.showPrice) {
    // FREE mode / free product: everything unlocks after sign-in.
    return studentId ? { kind: "OPEN", label: "Open Test Series", href: open } : { kind: "START_FREE", label: "Start Free", href: `/login?callbackUrl=${encodeURIComponent(open)}` };
  }
  const checkout = `/student/checkout/${encodeURIComponent(offer.product.code)}`;
  if (!studentId) return { kind: "LOGIN_TO_BUY", label: "Unlock Complete Series", href: `/login?callbackUrl=${encodeURIComponent(checkout)}` };
  const access = await canStudentAccessProduct(studentId, offer.product.id);
  if (access.allowed) return { kind: "OPEN", label: "Open Test Series", href: open };
  if (!offer.purchasable) return { kind: "UNAVAILABLE", label: "Purchases paused", href: null };
  return { kind: "BUY", label: access.status === "EXPIRED" ? "Renew Complete Series" : "Unlock Complete Series", href: checkout };
}

// ---------------------------------------------------------------------------
// Free vs Complete comparison — derived from the real access engine + AI
// settings, so marketing can never promise what the backend doesn't enforce.
// ---------------------------------------------------------------------------

export type { PlanRow } from "@/lib/payments/offer-display-shared";

export async function getPlanComparison(
  examId: string,
  mockSeries: ExamMockSeries | null,
  offer: SeriesOffer | null
): Promise<{ rows: PlanRow[]; everythingFreeNow: boolean; freeMocks: number; publishedMocks: number; policyFree: PolicyFreeTitles | null }> {
  const [ai, papers, omrCount, pdfCount] = await Promise.all([
    getAiSettings(),
    prisma.previousYearPaper.findMany({ where: { examId, isActive: true }, select: { id: true, year: true } }),
    prisma.testResource.count({
      where: {
        type: "OMR_TEMPLATE",
        isActive: true,
        OR: [
          { examId, mockTestId: null },
          ...(mockSeries ? [{ testSeriesId: mockSeries.series.id }] : []),
          { examId: null, testSeriesId: null, mockTestId: null },
        ],
      },
    }),
    mockSeries
      ? prisma.testResource.count({ where: { type: { in: ["PAPER_PDF", "SOLUTION_PDF"] }, isActive: true, mockTest: { testSeriesId: mockSeries.series.id } } })
      : 0,
  ]);

  // Evaluate what a student WITHOUT any entitlement gets under the product
  // rules as configured (PAID mode), using the same engine the start-attempt
  // gate uses. In FREE mode the gate lets everyone in — flagged separately.
  const base = await loadAccessContext("__anonymous__");
  const products =
    base.mode === "FREE"
      ? await prisma.product.findMany({
          where: { isActive: true },
          select: { id: true, code: true, name: true, productType: true, examId: true, testSeriesId: true, mockTestId: true, grandTestId: true, liveTestId: true, accessType: true, isActive: true, isVisible: true, purchaseEnabled: true, accessDurationType: true, accessExpiresAt: true },
        })
      : base.products;
  // Premium Access Enforcement applies to this public summary too (no trial: a visitor has none).
  const primaryPolicy = base.policy ?? (await getPremiumPolicyRuntime());
  const ctx: AccessContext = {
    mode: "PAID",
    products,
    entitlements: [],
    now: new Date(),
    policy: primaryPolicy,
    examPolicies: base.examPolicies ?? (await getExamPolicyRuntimes(primaryPolicy)),
    trials: null,
  };
  const freeFor = (c: Parameters<typeof evaluateContentAccess>[1]) => evaluateContentAccess(ctx, c).allowed;

  // Premium Access Enforcement: exactly the admin-selected free paper is free (if any).
  const underPolicy = Boolean(policyFor(ctx, examId));
  const freePaperRows = underPolicy ? papers.filter((p) => freeFor({ kind: "PREVIOUS_YEAR_PAPER", id: p.id, examId })) : [];
  const freePapers = underPolicy ? freePaperRows.length : null;
  // Titles for accurate "free" wording (homepage cards): the free paper(s) and the fixed free Subject Mock.
  const policyFree = underPolicy ? await getPolicyFreeTitles(freePaperRows.map((p) => p.id), examId) : null;
  const pyqFree = underPolicy ? freePapers! > 0 : papers.length === 0 ? true : freeFor({ kind: "PREVIOUS_YEAR_PAPER", id: papers[0].id, examId });
  const subjectFree = freeFor({ kind: "SUBJECT_TEST", id: null, examId });
  const tests = mockSeries?.tests ?? [];
  const freeMocks = tests.filter((t) => freeFor({ kind: "MOCK_TEST", id: t.id, examId, testSeriesId: mockSeries!.series.id, accessType: t.accessType })).length;
  const planned = mockSeries?.planned ?? 0;
  const years = new Set(papers.map((p) => p.year)).size;
  const aiFree = `${ai.freeDailyLimit} per day`;
  const aiPaid = ai.paidDailyLimit === null ? "Unlimited" : `${ai.paidDailyLimit} per day`;
  const yes = "Yes";
  const pyqLabel = years > 0 ? `${years} year${years === 1 ? "" : "s"}` : "—";

  const rows: PlanRow[] = [
    {
      key: "price",
      feature: "Price",
      free: "₹0",
      paid: offer?.showPrice ? formatPriceShort(offer.price) : offer ? "Free right now" : "—",
    },
    {
      key: "mock-tests",
      feature: "Mock Tests",
      free: freeMocks > 0 ? `${freeMocks} free mock${freeMocks === 1 ? "" : "s"}` : "Sample mocks when released",
      paid: planned > 0 ? `All ${planned} planned mocks (${tests.length} published so far)` : "All mocks in the series",
    },
    { key: "scheduled-mocks", feature: "Scheduled mock access", free: freeMocks > 0 ? "Free mocks, as they release" : "—", paid: "Every mock, as it releases" },
    {
      key: "pyq-papers",
      feature: "Previous Year Papers",
      free: freePapers !== null ? (freePapers > 0 ? `${freePapers} free paper${freePapers === 1 ? "" : "s"}` : "—") : pyqFree ? pyqLabel : "—",
      paid: pyqLabel,
    },
    {
      key: "pyq-practice",
      feature: "PYQ practice (attempt online)",
      // Under Premium Access Enforcement only the selected paper is free — say exactly that.
      free: freePapers !== null ? (freePapers > 0 ? `${freePapers} selected paper${freePapers === 1 ? "" : "s"}` : "—") : years > 0 && pyqFree ? yes : "—",
      paid: years > 0 ? yes : "—",
    },
    { key: "practice-omr", feature: "Downloadable Practice OMR", free: yes, paid: yes, note: omrCount > 0 ? undefined : "OMR sheets are published by the admin" },
    { key: "ai-explanations", feature: "AI Explanations (Ask AI)", free: aiFree, paid: aiPaid },
    { key: "ai-traps", feature: "Examiner Traps & AI Trap Questions", free: `${aiFree} (shared with Ask AI)`, paid: ai.paidDailyLimit === null ? "Unlimited" : `${aiPaid} (shared with Ask AI)` },
    { key: "result-score", feature: "Result & Score", free: yes, paid: yes },
    { key: "question-review", feature: "Question-by-question Review", free: yes, paid: yes },
    { key: "answer-review", feature: "Correct Answer Review", free: yes, paid: yes },
    { key: "analytics", feature: "Performance Analytics", free: yes, paid: yes },
    {
      key: "subject-practice",
      feature: "Subject-wise practice",
      free: policyFree ? (policyFree.subjectMock ? "1 selected subject test" : "—") : subjectFree ? yes : "—",
      paid: yes,
    },
    { key: "bookmarks", feature: "Bookmarks / Saved Questions", free: yes, paid: yes },
    ...(pdfCount > 0 ? [{ key: "paper-pdfs", feature: "Mock paper / solution PDFs", free: "With the mocks you can attempt", paid: "With every mock" }] : []),
    { key: "syllabus-coverage", feature: "Syllabus coverage per mock", free: yes, paid: yes },
    { key: "mobile-practice", feature: "Mobile practice", free: yes, paid: yes },
  ];
  return { rows, everythingFreeNow: base.mode === "FREE", freeMocks, publishedMocks: tests.length, policyFree };
}

/** Free-forever titles under Premium Access Enforcement (from the DB; nothing invented). */
export interface PolicyFreeTitles {
  papers: string[];
  subjectMock: string | null;
}

async function getPolicyFreeTitles(paperIds: string[], examId: string): Promise<PolicyFreeTitles> {
  const policy = await getPolicyForExam(examId);
  const [papers, subject] = await Promise.all([
    paperIds.length ? prisma.previousYearPaper.findMany({ where: { id: { in: paperIds } }, select: { title: true } }) : [],
    policy.freeSubjectMockTestId
      ? prisma.mockTest.findFirst({ where: { id: policy.freeSubjectMockTestId, examId, status: "PUBLISHED" }, select: { title: true } })
      : null,
  ]);
  return { papers: papers.map((p) => p.title.trim()), subjectMock: subject?.title.trim() ?? null };
}

export interface SeriesComparison {
  rows: OfferDisplayRow[];
  /** The live rows before admin display overrides (Admin editor baseline). */
  derivedRows: PlanRow[];
  display: OfferDisplayConfig;
  everythingFreeNow: boolean;
  freeMocks: number;
  publishedMocks: number;
  /** Premium Access Enforcement in force for this exam: the free-forever titles. Null = legacy rules. */
  policyFree: PolicyFreeTitles | null;
}

/**
 * The canonical Free vs Complete comparison every surface renders (public
 * series page, Student Dashboard, Test Series page): live rows from
 * getPlanComparison with the series' admin display config applied.
 */
export async function getSeriesComparison(examId: string, mockSeries: ExamMockSeries | null, offer: SeriesOffer | null): Promise<SeriesComparison> {
  const [base, display] = await Promise.all([
    getPlanComparison(examId, mockSeries, offer),
    mockSeries ? getOfferDisplay(mockSeries.series.id) : Promise.resolve(null),
  ]);
  const cfg = display ?? DEFAULT_OFFER_DISPLAY;
  return {
    rows: applyOfferDisplay(base.rows, cfg),
    derivedRows: base.rows,
    display: cfg,
    everythingFreeNow: base.everythingFreeNow,
    freeMocks: base.freeMocks,
    publishedMocks: base.publishedMocks,
    policyFree: base.policyFree,
  };
}

function formatPriceShort(p: ProductPrice): string {
  return p.mrpPaise > p.pricePaise ? `${formatInr(p.pricePaise)} (MRP ${formatInr(p.mrpPaise)}, ${p.discountPercent}% off)` : formatInr(p.pricePaise);
}
