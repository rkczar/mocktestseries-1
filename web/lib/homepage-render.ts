import { prisma } from "@/lib/prisma";
import { LIVE_MOCK_TEST_WHERE } from "@/lib/mock-test-schedule";

// Featured Tests: a published mock of an inactive (private / pre-launch) exam is never advertised.
const FEATURED_MOCK_WHERE = { ...LIVE_MOCK_TEST_WHERE, exam: { isActive: true } };
import type { HomepageConfig, HomepageSection, Exam, PreviousYearPaper, TestSeries, MockTest } from "@prisma/client";
import {
  normalizeStatMetrics,
  normalizeUpcomingExams,
  normalizeHeroPanel,
  type StatMetric,
  type UpcomingExamConfig,
  type HeroPanelConfig,
} from "@/lib/homepage-field-codec";
import { getHomepageStatistics } from "@/lib/homepage-statistics";
import { formatStatNumber, parseManualNumber, withSuffix, type StatFormat } from "@/lib/homepage-stat-format";
import { BRAND_NAME } from "@/lib/brand";
import {
  getExamMockSeriesSummary,
  getSeriesComparison,
  getSeriesCta,
  type ExamMockSeriesSummary,
  type SeriesComparison,
  type SeriesCta,
} from "@/lib/mock-series";
import { paidBenefits, type OfferDisplayRow } from "@/lib/payments/offer-display-shared";
import { getAiSettings } from "@/lib/ai-settings";
import { displayExamName } from "@/lib/exam-display";
import { examShortName, examStatusNote, isExamDateTentative } from "@/lib/exam-editorial-facts";
import { getExamPyqInsights } from "@/lib/exam-pyq-insights";
import { AI_RATE_LIMIT_MAX_NEW_GENERATIONS } from "@/lib/student-data";
import { EXAM_INSIGHT_PAGES, hasPyqAnalysis } from "@/lib/exam-pyq-analysis";

export interface ResolvedStatValue {
  label: string;
  value: string;
  description?: string;
  icon?: string;
  badge?: string;
  link?: string;
  mode: StatMetric["mode"];
  /** Underlying count when the value is numeric — drives the client count-up. */
  numeric?: number;
  format?: StatFormat;
  suffix?: string;
}

export interface ResolvedExamStats {
  mockTests: number;
  previousYearPapers: number;
  questionBank: number;
  aiExplanations: number;
}

export interface ResolvedHeroPanel {
  config: HeroPanelConfig;
  /** Real platform aggregates shown when the panel is in LIVE mode. */
  live: { questionsAnswered: number; mockTestsAttempted: number; aiExplanations: number; activeExams: number };
  /** Zero iff there is no live data to show yet. */
  liveCount: number;
}

export interface ResolvedFeaturedTest {
  id: string;
  title: string;
  durationMinutes: number;
  negativeMarking: number;
  questionCount: number;
  status: MockTest["status"];
  examId: string;
  examName: string;
  route: string;
}

/** One "Start for free" card — only ever built from a resource the access engine says is free. */
export interface ResolvedFreeCard {
  key: string;
  title: string;
  value: string;
  detail: string;
  href: string;
}

/** A public page of the featured exam, for descriptive internal links. */
export interface ResolvedExamLink {
  label: string;
  description: string;
  href: string;
}

/** Real facts about the featured exam for the hero card and exam sections. */
export interface ResolvedExamSummary {
  name: string;
  hubHref: string | null;
  examDate: Date | null;
  /** The date is not officially confirmed yet: show it as "tentative". */
  examDateTentative: boolean;
  /** Official status (e.g. postponed) shown instead of the date; null = none. */
  statusNote: string | null;
  daysLeft: number | null;
  plannedMocks: number;
  publishedMocks: number;
  availableMocks: number;
  freeMocks: number;
  freeMocksAvailable: number;
  papers: number;
  paperYears: number;
  questions: number;
  subjects: number;
  links: ResolvedExamLink[];
  /** Other active exams with a public hub, linked from the featured exam card. */
  otherExams?: { label: string; href: string }[];
}

export interface ResolvedOffer {
  cta: SeriesCta;
  benefits: OfferDisplayRow[];
  accessDuration: string | null;
  productName: string | null;
  compareHref: string | null;
}

export interface ResolvedUpcomingExam {
  exam: Exam;
  config: UpcomingExamConfig;
  daysLeft: number | null;
}

export interface ResolvedHomepage {
  seo: { title?: string; metaDescription?: string; canonicalUrl?: string; ogTitle?: string; ogDescription?: string };
  sections: {
    key: HomepageSection["key"];
    isEnabled: boolean;
    order: number;
    content: Record<string, unknown>;
    resolved: {
      exam?: Exam | null;
      examStats?: ResolvedExamStats | null;
      examRoute?: string | null;
      upcomingExams?: ResolvedUpcomingExam[];
      papers?: PreviousYearPaper[];
      paperExamId?: string | null;
      testSeries?: (TestSeries & { exam: { name: string } })[];
      featuredTests?: ResolvedFeaturedTest[];
      liveMockTestCount?: number;
      /** Canonical Mock Test Series (lib/mock-series.ts) — real counts, product price, landing URL. */
      mockSeries?: (ExamMockSeriesSummary & { examName: string }) | null;
      statValues?: ResolvedStatValue[];
      heroPanel?: ResolvedHeroPanel;
      copyrightLine?: string;
      examSummary?: ResolvedExamSummary | null;
      freeCards?: ResolvedFreeCard[];
      /** Where "start free" buttons go for this visitor (sign-up, or the dashboard when signed in). */
      startFreeHref?: string;
      offer?: ResolvedOffer | null;
      /** HEADER (examsMenu) / FOOTER (examColumns): every public exam with its main page links. */
      examNav?: ResolvedExamNav[];
      /** FEATURED_EXAM (allExams) / HERO (showExamList): one card per public exam. */
      examCards?: ResolvedExamCard[];
    };
  }[];
}

/** A public exam for the site-wide Exams menu and footer columns, in Exam.order. */
export interface ResolvedExamNav {
  examId: string;
  name: string;
  shortName: string;
  hubHref: string;
  links: { label: string; href: string }[];
}

/** One exam card on the general homepage: real counts, links and (only when sold) the live price. */
export interface ResolvedExamCard {
  examId: string;
  summary: ResolvedExamSummary;
  shortName: string;
  authority: string | null;
  price: { pricePaise: number; mrpPaise: number; discountPercent: number } | null;
}

/**
 * Homepage copy may say {aiFreeDaily}, {aiPaidDaily} ("has no daily limit" / "gets N a day") and {aiHourly};
 * they are filled from the same settings the Ask AI limits enforce (Admin → AI settings, lib/student-data.ts),
 * so the published text can't drift from the real limits. Copy without tokens is returned untouched.
 */
async function aiLimitTokenValues(): Promise<Record<string, string>> {
  const s = await getAiSettings();
  return {
    "{aiFreeDaily}": String(s.freeDailyLimit),
    "{aiPaidDaily}": s.paidDailyLimit === null ? "has no daily limit" : `gets ${s.paidDailyLimit} a day`,
    "{aiHourly}": String(AI_RATE_LIMIT_MAX_NEW_GENERATIONS),
  };
}

async function withAiLimits(content: Record<string, unknown>, tokens: () => Promise<Record<string, string>>): Promise<Record<string, unknown>> {
  const json = JSON.stringify(content ?? {});
  if (!json.includes("{ai")) return content;
  const values = await tokens();
  return JSON.parse(Object.entries(values).reduce((text, [token, value]) => text.split(token).join(value), json)) as Record<string, unknown>;
}

/**
 * Optional per-section exam pick (references.examIds), kept in exam order. Empty = every public exam;
 * a pick whose exams are all gone also falls back to every exam rather than an empty block.
 */
function pickExams<T>(items: T[], examIds: unknown, idOf: (item: T) => string): T[] {
  const picked = Array.isArray(examIds) ? examIds.filter((v): v is string => typeof v === "string") : [];
  const kept = items.filter((i) => picked.includes(idOf(i)));
  return kept.length > 0 ? kept : items;
}

/** Every exam with a public page, in admin order (lowest first); a new active exam appears here without code changes. */
async function loadExamNav(): Promise<ResolvedExamNav[]> {
  const exams = await prisma.exam.findMany({
    where: { isActive: true, publicPageEnabled: true, publicSlug: { not: null } },
    orderBy: [{ order: "asc" }, { name: "asc" }],
    select: { id: true, name: true, code: true, publicSlug: true, testSeries: { where: { status: "PUBLISHED" }, select: { id: true }, take: 1 } },
  });
  return exams.map((e) => {
    const name = displayExamName(e.name);
    const shortName = examShortName(e.code, name);
    const hubHref = `/exams/${e.publicSlug}`;
    return {
      examId: e.id,
      name,
      shortName,
      hubHref,
      links: [
        { label: name, href: hubHref },
        ...(e.testSeries.length > 0 ? [{ label: `${shortName} Mock Test Series`, href: `${hubHref}/mock-test-series` }] : []),
        { label: `${shortName} Previous Year Papers`, href: `${hubHref}/previous-year-papers` },
        { label: `${shortName} Syllabus`, href: `${hubHref}/syllabus` },
        { label: `${shortName} Exam Pattern`, href: `${hubHref}/exam-pattern` },
      ],
    };
  });
}

/** Who is looking — drives "start free" vs "dashboard" and buy vs open CTAs. Null studentId = anonymous. */
export interface HomepageViewer {
  studentId: string | null;
}

export const STUDENT_HOME = "/student/dashboard";
export const FREE_SIGNUP_HREF = `/login?tab=register&callbackUrl=${encodeURIComponent(STUDENT_HOME)}`;

/**
 * Resolves one card to its public display value. LIVE reads the cached
 * aggregate snapshot and applies the card's format/suffix. CUSTOM (stored as
 * MANUAL) is a presentation setting only: the sanitized value is shown
 * exactly as the admin typed it ("100+", "2.8K+", "5000") and never touches
 * the underlying statistics. DEMO keeps its legacy formatting. Only the
 * aggregate number leaves the server.
 */
function resolveStatValue(
  metric: StatMetric,
  stats: Awaited<ReturnType<typeof getHomepageStatistics>>
): Pick<ResolvedStatValue, "value" | "numeric" | "format" | "suffix"> {
  if (metric.mode === "MANUAL") return { value: metric.manualValue?.trim() ?? "" };
  const format = metric.format ?? "EXACT";
  const suffix = metric.suffix || undefined;
  const raw = metric.mode === "DEMO" ? metric.demoValue : undefined;
  const numeric = metric.mode === "LIVE" ? (metric.dynamicKey ? (stats.values[metric.dynamicKey] ?? 0) : 0) : parseManualNumber(raw);
  if (numeric === null) return { value: withSuffix(raw ?? "", raw ? suffix : undefined) };
  return { value: withSuffix(formatStatNumber(numeric, format), suffix), numeric, format, suffix };
}

/** Visible STATISTICS cards, in admin order, resolved to public display values. */
export function resolveStatisticsCards(
  content: Record<string, unknown>,
  stats: Awaited<ReturnType<typeof getHomepageStatistics>>
): ResolvedStatValue[] {
  const values: ResolvedStatValue[] = normalizeStatMetrics(content.metrics)
    .filter((m) => m.enabled)
    .map((m) => ({
      label: m.label,
      ...resolveStatValue(m, stats),
      description: m.description,
      icon: m.icon,
      badge: m.badge,
      link: m.link,
      mode: m.mode,
    }));
  // A CUSTOM card without a value has nothing to show; drop it rather than render an empty number.
  const shown = values.filter((v) => v.value !== "");
  return content.hideZeroLive === true ? shown.filter((v) => !(v.mode === "LIVE" && v.numeric === 0)) : shown;
}

async function resolveExamStats(examId: string): Promise<ResolvedExamStats> {
  const [exam, aiExplanations] = await Promise.all([
    prisma.exam.findUnique({
      where: { id: examId },
      include: {
        _count: {
          select: {
            mockTests: { where: { status: "PUBLISHED" } },
            previousYearPapers: { where: { isActive: true } },
            questions: { where: { status: "PUBLISHED" } },
          },
        },
      },
    }),
    prisma.aIExplanation.count({ where: { question: { examId } } }),
  ]);

  return {
    mockTests: exam?._count.mockTests ?? 0,
    previousYearPapers: exam?._count.previousYearPapers ?? 0,
    questionBank: exam?._count.questions ?? 0,
    aiExplanations,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function daysUntil(date: Date): number {
  return Math.ceil((date.getTime() - Date.now()) / DAY_MS);
}

const EXAM_PAGE_LINKS: { segment: string; label: (exam: string) => string; description: string }[] = [
  { segment: "mock-test-series", label: (e) => `${e} Mock Test Series`, description: "Every mock with its syllabus coverage and release date" },
  { segment: "previous-year-papers", label: (e) => `${e} Previous Year Papers`, description: "Real past papers to attempt online" },
  { segment: "syllabus", label: (e) => `${e} Syllabus`, description: "Subjects and topics to cover" },
  { segment: "exam-pattern", label: (e) => `${e} Exam Pattern`, description: "Questions, marks, duration and mode" },
  { segment: "question-bank", label: (e) => `${e} Question Bank`, description: "Subject-wise questions for practice" },
];

/** Shown only when the exam has enough past papers for its analysis pages (hasPyqAnalysis). */
const EXAM_INSIGHT_LINKS: { segment: string; label: (exam: string) => string; description: string }[] = [
  { segment: EXAM_INSIGHT_PAGES.weightage, label: (e) => `${e} Subject-wise Weightage`, description: "Each subject's share of past-paper questions" },
  { segment: EXAM_INSIGHT_PAGES.analysis, label: (e) => `${e} Previous Year Paper Analysis`, description: "How the paper changed year by year" },
  { segment: EXAM_INSIGHT_PAGES.strategy, label: (e) => `${e} Preparation Strategy`, description: "A study plan built from the past papers" },
];

/** Rows of the live comparison whose FREE column is really available ("—" means not free). */
function isFreeValue(value: string | undefined): value is string {
  return Boolean(value) && value !== "—" && value !== "Sample mocks when released";
}

export async function resolveHomepage(
  config: HomepageConfig & { sections: HomepageSection[] },
  viewer: HomepageViewer = { studentId: null }
): Promise<ResolvedHomepage> {
  // Single shared live-stats snapshot for every section that needs platform
  // totals (statistics cards, hero panel LIVE mode, hero supporting stats).
  // A statistics failure only hides the numbers — it never takes the page down.
  const platformStats = getHomepageStatistics().catch((error) => {
    console.error("[homepage] statistics unavailable", error);
    return null;
  });
  const startFreeHref = viewer.studentId ? STUDENT_HOME : FREE_SIGNUP_HREF;
  let aiLimitPromise: Promise<Record<string, string>> | null = null;
  const aiLimitTokens = () => (aiLimitPromise ??= aiLimitTokenValues());
  const liveMockTestCountPromise = prisma.mockTest.count({ where: LIVE_MOCK_TEST_WHERE });
  // One lazily-resolved canonical series per exam, shared by every section
  // that promotes it (Featured Exam, Mock Test Promotion, Test Series).
  const seriesByExam = new Map<string, Promise<(ExamMockSeriesSummary & { examName: string }) | null>>();
  const seriesFor = (examId: string) => {
    if (!seriesByExam.has(examId)) {
      seriesByExam.set(
        examId,
        prisma.exam.findUnique({ where: { id: examId } }).then(async (exam) => {
          if (!exam || !exam.isActive) return null;
          const summary = await getExamMockSeriesSummary(exam);
          return summary.mockSeries ? { ...summary, examName: exam.name } : null;
        })
      );
    }
    return seriesByExam.get(examId)!;
  };
  // Default promoted series when a section has no exam reference: the
  // featured exam's, else the first public exam that has a published series.
  const featuredExamRef = config.sections.find((s) => s.key === "FEATURED_EXAM")?.references as Record<string, unknown> | null;
  const primarySeries = async () => {
    if (typeof featuredExamRef?.examId === "string") {
      const hit = await seriesFor(featuredExamRef.examId);
      if (hit) return hit;
    }
    const first = await prisma.testSeries.findFirst({
      where: { status: "PUBLISHED", exam: { isActive: true, publicPageEnabled: true } },
      orderBy: [{ exam: { order: "asc" } }, { order: "asc" }, { createdAt: "asc" }],
      select: { examId: true },
    });
    return first ? seriesFor(first.examId) : null;
  };

  // Exam used by sections that don't pick their own: the Featured Exam's.
  const featuredExamId = typeof featuredExamRef?.examId === "string" ? featuredExamRef.examId : null;
  const comparisonByExam = new Map<string, Promise<SeriesComparison | null>>();
  const comparisonFor = (examId: string) => {
    if (!comparisonByExam.has(examId)) {
      comparisonByExam.set(
        examId,
        seriesFor(examId).then((series) => (series ? getSeriesComparison(examId, series.mockSeries, series.offer) : null))
      );
    }
    return comparisonByExam.get(examId)!;
  };
  const summaryByExam = new Map<string, Promise<ResolvedExamSummary | null>>();
  const examSummaryFor = (examId: string) => {
    if (!summaryByExam.has(examId)) summaryByExam.set(examId, buildExamSummary(examId, seriesFor));
    return summaryByExam.get(examId)!;
  };
  let examNavPromise: Promise<ResolvedExamNav[]> | null = null;
  const examNav = () => (examNavPromise ??= loadExamNav());
  let examCardsPromise: Promise<ResolvedExamCard[]> | null = null;
  const examCards = () =>
    (examCardsPromise ??= prisma.exam
      .findMany({
        where: { isActive: true, publicPageEnabled: true, publicSlug: { not: null } },
        orderBy: [{ order: "asc" }, { name: "asc" }],
        select: { id: true, name: true, code: true, conductingAuthority: true },
      })
      .then((exams) =>
        Promise.all(
          exams.map(async (e): Promise<ResolvedExamCard | null> => {
            const [summary, series] = await Promise.all([examSummaryFor(e.id), seriesFor(e.id)]);
            if (!summary) return null;
            const offer = series?.offer;
            return {
              examId: e.id,
              summary,
              shortName: examShortName(e.code, displayExamName(e.name)),
              authority: e.conductingAuthority,
              price:
                offer && offer.showPrice && !offer.price.isFree
                  ? { pricePaise: offer.price.pricePaise, mrpPaise: offer.price.mrpPaise, discountPercent: offer.price.discountPercent }
                  : null,
            };
          })
        )
      )
      .then((cards) => cards.filter((c): c is ResolvedExamCard => c !== null)));

  const sections = await Promise.all(
    config.sections
      .sort((a, b) => a.order - b.order)
      .map(async (section) => {
        const content = await withAiLimits(section.content as Record<string, unknown>, aiLimitTokens);
        const references = (section.references as Record<string, unknown>) ?? {};
        const resolved: ResolvedHomepage["sections"][number]["resolved"] = {};

        if (section.key === "HEADER" && content.examsMenu === true) resolved.examNav = await examNav();
        if (section.key === "FOOTER" && content.examColumns === true) resolved.examNav = pickExams(await examNav(), references.examIds, (e) => e.examId);
        if ((section.key === "FEATURED_EXAM" && content.allExams === true) || (section.key === "HERO" && content.showExamList === true)) {
          resolved.examCards = pickExams(await examCards(), references.examIds, (c) => c.examId);
        }

        if (section.key === "FEATURED_EXAM" && typeof references.examId === "string") {
          const exam = await prisma.exam.findUnique({ where: { id: references.examId } });
          resolved.exam = exam && exam.isActive ? exam : null;
          if (resolved.exam) {
            resolved.examStats = await resolveExamStats(resolved.exam.id);
            // Prefer the public landing page once an exam has one — it's the
            // right destination for an anonymous homepage visitor. Exams
            // without a built/enabled public page (e.g. not yet launched)
            // fall back to the student workspace, same as before.
            resolved.examRoute =
              resolved.exam.publicPageEnabled && resolved.exam.publicSlug
                ? `/exams/${resolved.exam.publicSlug}`
                : `/student/exams/${resolved.exam.id}`;
            resolved.mockSeries = await seriesFor(resolved.exam.id);
            resolved.examSummary = await examSummaryFor(resolved.exam.id);
          }
        }

        if (section.key === "HERO") {
          const panel = normalizeHeroPanel(content.panel);
          let live = { questionsAnswered: 0, mockTestsAttempted: 0, aiExplanations: 0, activeExams: 0 };
          const heroStats = await platformStats;
          if (panel.mode === "LIVE" && heroStats) {
            live = {
              questionsAnswered: heroStats.values.questionsAnswered,
              mockTestsAttempted: heroStats.values.mockTestsAttempted,
              aiExplanations: heroStats.values.aiExplanations,
              activeExams: heroStats.values.examsActive,
            };
          }
          const liveCount = Object.values(live).reduce((sum, n) => sum + (n || 0), 0);
          resolved.heroPanel = { config: panel, live, liveCount };

          // Supporting statistics under the analytics panel (real numbers only).
          const heroStatValues: ResolvedStatValue[] = heroStats
            ? [
                { label: "Published Tests", value: String(await liveMockTestCountPromise), mode: "LIVE" },
                { label: "Questions", value: String(heroStats.values.questionBank), mode: "LIVE" },
                { label: "Active Exams", value: String(heroStats.values.examsActive), mode: "LIVE" },
              ]
            : [];
          resolved.statValues = heroStatValues.filter((s) => s.value !== "0");
          resolved.startFreeHref = startFreeHref;
          if (content.showExamCard !== false && featuredExamId) resolved.examSummary = await examSummaryFor(featuredExamId);
        }

        if (section.key === "FREE_START") {
          const examId = typeof references.examId === "string" ? references.examId : featuredExamId;
          resolved.startFreeHref = startFreeHref;
          if (examId) {
            const [summary, comparison, ai] = await Promise.all([examSummaryFor(examId), comparisonFor(examId), getAiSettings()]);
            resolved.examSummary = summary;
            resolved.freeCards = buildFreeCards(summary, comparison, ai.freeDailyLimit, startFreeHref);
          }
        }

        if (section.key === "EXAM_GUIDE") {
          const examId = typeof references.examId === "string" ? references.examId : featuredExamId;
          if (examId) resolved.examSummary = await examSummaryFor(examId);
        }

        if (section.key === "MOCK_TEST_PROMOTION") {
          resolved.liveMockTestCount = await liveMockTestCountPromise;
          resolved.mockSeries = await primarySeries();
          const series = resolved.mockSeries;
          if (series?.mockSeries) {
            const [cta, comparison] = await Promise.all([
              getSeriesCta(viewer.studentId, series.offer),
              comparisonFor(series.mockSeries.series.examId),
            ]);
            resolved.offer = {
              cta,
              benefits: comparison ? paidBenefits(comparison.rows) : [],
              accessDuration: series.offer?.showPrice ? series.offer.product.accessDuration : null,
              productName: series.offer?.product.name ?? null,
              compareHref: series.href ? `${series.href}#plans` : null,
            };
          }
        }

        if (section.key === "UPCOMING_EXAMS") {
          const configs = normalizeUpcomingExams(content.exams, references.examIds).filter((c) => c.enabled);
          if (configs.length > 0) {
            const exams = await prisma.exam.findMany({
              where: { id: { in: configs.map((c) => c.examId) }, isActive: true },
            });
            const examById = new Map(exams.map((e) => [e.id, e]));
            resolved.upcomingExams = configs
              .map((config) => {
                const exam = examById.get(config.examId);
                return exam ? { exam, config, daysLeft: exam.upcomingDate ? daysUntil(exam.upcomingDate) : null } : null;
              })
              .filter((entry): entry is ResolvedUpcomingExam => entry !== null);
          }
        }

        if (section.key === "PREVIOUS_YEAR_PAPERS") {
          const explicitIds = Array.isArray(references.paperIds) ? (references.paperIds as string[]) : [];
          const examId = typeof references.examId === "string" ? references.examId : undefined;
          const maxCardsRaw = typeof content.maxCards === "string" ? content.maxCards.trim() : "";
          const maxCards = Number.isFinite(Number(maxCardsRaw)) && Number(maxCardsRaw) > 0 ? Number(maxCardsRaw) : undefined;

          if (explicitIds.length > 0) {
            // Papers of an inactive (private / pre-launch) exam never render, even when listed by id.
            resolved.papers = await prisma.previousYearPaper.findMany({
              where: { id: { in: explicitIds }, isActive: true, exam: { isActive: true } },
              orderBy: { year: "desc" },
            });
          } else if (examId) {
            resolved.papers = await prisma.previousYearPaper.findMany({
              where: { examId, isActive: true, exam: { isActive: true } },
              orderBy: [{ year: "desc" }, { order: "asc" }],
              take: maxCards,
            });
          }
          resolved.paperExamId = examId ?? null;
        }

        if (section.key === "TEST_SERIES") {
          resolved.mockSeries = await primarySeries();
        }

        if (section.key === "TEST_SERIES" && Array.isArray(references.testSeriesIds)) {
          resolved.testSeries = await prisma.testSeries.findMany({
            where: { id: { in: references.testSeriesIds as string[] }, isActive: true, status: "PUBLISHED" },
            orderBy: { order: "asc" },
            include: { exam: { select: { name: true } } },
          });
        }

        if (section.key === "TEST_SERIES") {
          const explicitTestIds = Array.isArray(references.featuredTestIds) ? (references.featuredTestIds as string[]) : [];
          const showLiveTests = content.showLiveTests !== false;
          const maxTestsRaw = typeof content.maxTests === "string" ? content.maxTests.trim() : "";
          const maxTests = Number.isFinite(Number(maxTestsRaw)) && Number(maxTestsRaw) > 0 ? Number(maxTestsRaw) : 6;

          const rows: { mockTest: MockTest; questionCount: number; examName: string }[] = [];
          if (showLiveTests) {
            const baseQuery = {
              where: FEATURED_MOCK_WHERE,
              include: { _count: { select: { questions: true } }, exam: { select: { id: true, name: true } } },
              orderBy: { createdAt: "desc" as const },
              take: Math.max(maxTests, explicitTestIds.length),
            };
            if (explicitTestIds.length > 0) {
              const explicit = await prisma.mockTest.findMany({ ...baseQuery, where: { id: { in: explicitTestIds }, ...FEATURED_MOCK_WHERE } });
              const byId = new Map(explicit.map((t) => [t.id, t]));
              explicitTestIds.forEach((id) => {
                const t = byId.get(id);
                if (t) rows.push({ mockTest: t, questionCount: t._count.questions, examName: t.exam.name });
              });
              // Top up with the newest tests if fewer explicit ones exist than the limit.
              const remaining = maxTests - rows.length;
              if (remaining > 0) {
                const extra = await prisma.mockTest.findMany({
                  where: { ...FEATURED_MOCK_WHERE, id: { notIn: explicitTestIds } },
                  include: { _count: { select: { questions: true } }, exam: { select: { id: true, name: true } } },
                  orderBy: { createdAt: "desc" },
                  take: remaining,
                });
                extra.forEach((t) => rows.push({ mockTest: t, questionCount: t._count.questions, examName: t.exam.name }));
              }
            } else {
              const auto = await prisma.mockTest.findMany({ ...baseQuery, take: maxTests });
              auto.forEach((t) => rows.push({ mockTest: t, questionCount: t._count.questions, examName: t.exam.name }));
            }
          }

          resolved.featuredTests = rows.map(({ mockTest, questionCount, examName }) => ({
            id: mockTest.id,
            title: mockTest.title,
            durationMinutes: mockTest.durationMinutes,
            negativeMarking: mockTest.negativeMarking,
            questionCount,
            status: mockTest.status,
            examId: mockTest.examId,
            examName,
            route: `/student/exams/${mockTest.examId}`,
          }));
        }

        if (section.key === "STATISTICS" && Array.isArray(content.metrics)) {
          const stats = await platformStats;
          resolved.statValues = stats ? resolveStatisticsCards(content, stats) : [];
        }

        if (section.key === "CTA") resolved.startFreeHref = startFreeHref;

        if (section.key === "FOOTER") {
          const year = new Date().getFullYear();
          const override = typeof content.copyrightOverride === "string" ? content.copyrightOverride : "";
          resolved.copyrightLine = override || `© ${year} ${BRAND_NAME}`;
        }

        return { key: section.key, isEnabled: section.isEnabled, order: section.order, content, resolved };
      })
  );

  return { seo: (config.seo as ResolvedHomepage["seo"]) ?? {}, sections };
}
/**
 * Real, public-safe facts about one exam: dates, mock/PYQ/question counts and
 * its public pages. Counts reuse the canonical series (lib/mock-series.ts)
 * so the homepage can never disagree with the Exam Hub.
 */
async function buildExamSummary(
  examId: string,
  seriesFor: (examId: string) => Promise<(ExamMockSeriesSummary & { examName: string }) | null>
): Promise<ResolvedExamSummary | null> {
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    select: {
      name: true,
      code: true,
      isActive: true,
      publicSlug: true,
      publicPageEnabled: true,
      examDate: true,
      upcomingDate: true,
      _count: { select: { questions: { where: { status: "PUBLISHED" } }, examSubjects: true } },
    },
  });
  if (!exam || !exam.isActive) return null;
  const [series, papers, insights, others] = await Promise.all([
    seriesFor(examId),
    prisma.previousYearPaper.findMany({ where: { examId, isActive: true }, select: { year: true } }),
    getExamPyqInsights(examId),
    prisma.exam.findMany({
      where: { id: { not: examId }, isActive: true, publicPageEnabled: true, publicSlug: { not: null } },
      select: { name: true, publicSlug: true },
      orderBy: [{ order: "asc" }, { name: "asc" }],
    }),
  ]);
  const ms = series?.mockSeries ?? null;
  const freeMocks = ms ? ms.tests.filter((t) => t.accessType === "FREE").length : 0;
  const examDate = exam.examDate ?? exam.upcomingDate ?? null;
  const daysLeft = examDate ? daysUntil(examDate) : null;
  const hubHref = exam.publicPageEnabled && exam.publicSlug ? `/exams/${exam.publicSlug}` : null;
  const shortName = displayExamName(exam.name);
  return {
    name: exam.name,
    hubHref,
    examDate: daysLeft !== null && daysLeft >= 0 ? examDate : null,
    examDateTentative: isExamDateTentative(exam.code),
    statusNote: examStatusNote(exam.code),
    daysLeft: daysLeft !== null && daysLeft >= 0 ? daysLeft : null,
    plannedMocks: ms?.planned ?? 0,
    publishedMocks: ms?.published ?? 0,
    availableMocks: ms?.available ?? 0,
    freeMocks,
    freeMocksAvailable: ms?.freeAvailable ?? 0,
    papers: papers.length,
    paperYears: new Set(papers.map((p) => p.year)).size,
    questions: exam._count.questions,
    subjects: exam._count.examSubjects,
    links: hubHref
      ? [...EXAM_PAGE_LINKS.filter((l) => l.segment !== "mock-test-series" || ms), ...(hasPyqAnalysis(insights) ? EXAM_INSIGHT_LINKS : [])].map((l) => ({
          label: l.label(shortName),
          description: l.description,
          href: `${hubHref}/${l.segment}`,
        }))
      : [],
    otherExams: others.map((o) => ({ label: displayExamName(o.name), href: `/exams/${o.publicSlug}` })),
  };
}

/**
 * "Start for free" cards, derived from the live Free vs Complete comparison
 * (the same access engine that gates attempts). A resource appears only when
 * its FREE column is genuinely available.
 */
export function buildFreeCards(
  summary: ResolvedExamSummary | null,
  comparison: SeriesComparison | null,
  aiFreeDailyLimit: number,
  // The viewer's "start" destination: the Student Dashboard when signed in,
  // never the Create Account tab (that sent signed-in students to /login).
  startHref: string = FREE_SIGNUP_HREF
): ResolvedFreeCard[] {
  if (!summary) return [];
  const free = new Map((comparison?.derivedRows ?? []).map((r) => [r.key, r.free]));
  const hub = summary.hubHref;
  const cards: ResolvedFreeCard[] = [];
  const freeMocks = comparison?.freeMocks ?? 0;
  if (freeMocks > 0) {
    const later = Math.max(0, freeMocks - summary.freeMocksAvailable);
    cards.push({
      key: "free-mocks",
      title: "Free Mock Tests",
      value: String(freeMocks),
      detail:
        later > 0
          ? `${summary.freeMocksAvailable} open now, ${later} more on the release schedule — exam-pattern, timed, with results.`
          : "Exam-pattern, timed mock tests with results and review.",
      href: hub ? `${hub}/mock-test-series` : startHref,
    });
  }
  // Premium Access Enforcement: same cards, same layout — the wording says exactly what is free.
  const policy = comparison?.policyFree ?? null;
  if (policy && summary.papers > 0 && policy.papers.length > 0) {
    cards.push({
      key: "pyq",
      title: "Previous Year Papers",
      value: `${policy.papers.length} free`,
      detail: `${policy.papers.join(", ")} free to attempt online, with results and review. All ${summary.papers} papers with Premium.`,
      href: hub ? `${hub}/previous-year-papers` : startHref,
    });
  } else if (!policy && summary.papers > 0 && isFreeValue(free.get("pyq-practice"))) {
    cards.push({
      key: "pyq",
      title: "Previous Year Papers",
      value: String(summary.papers),
      detail: `${summary.paperYears} year${summary.paperYears === 1 ? "" : "s"} of real papers to attempt online, with results and review.`,
      href: hub ? `${hub}/previous-year-papers` : startHref,
    });
  }
  if (policy && summary.questions > 0 && policy.subjectMock) {
    cards.push({
      key: "subject-practice",
      title: "Subject-wise Practice",
      value: "1 free test",
      detail: `${policy.subjectMock} free to attempt. Subject-wise practice from the full question bank with Premium.`,
      href: hub ? `${hub}/question-bank` : startHref,
    });
  } else if (!policy && summary.questions > 0 && isFreeValue(free.get("subject-practice"))) {
    cards.push({
      key: "subject-practice",
      title: "Subject-wise Practice",
      value: summary.subjects > 0 ? `${summary.subjects} subjects` : "All subjects",
      detail: "Build practice tests by subject and topic from the question bank.",
      href: hub ? `${hub}/question-bank` : startHref,
    });
  }
  if (aiFreeDailyLimit > 0 && isFreeValue(free.get("ai-explanations"))) {
    cards.push({
      key: "ai",
      title: "AI Explanations",
      value: `${aiFreeDailyLimit} / day`,
      detail: "Ask why an answer is right — and why the other options are wrong.",
      href: "/#try-ai-now",
    });
  }
  if (isFreeValue(free.get("analytics"))) {
    cards.push({
      key: "analysis",
      title: "Results & Analysis",
      value: "Every test",
      detail: "Score, question-by-question review and subject-wise performance.",
      href: startHref,
    });
  }
  return cards;
}
