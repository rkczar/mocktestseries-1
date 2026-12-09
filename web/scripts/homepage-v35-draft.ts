/**
 * Homepage v35 (owner brief 2026-12-08): medical-exam positioning with RUHS MO and UPSC CMS 2027 as the
 * featured exams. Writes the homepage DRAFT only (Admin → Website → Homepage). It NEVER publishes and
 * never touches the PUBLISHED or ARCHIVED versions; publishing stays the owner's click in Admin.
 *
 * - FSO stays public (Exams menu, /exams, site-wide footer columns, its own pages); it is only left out
 *   of the homepage hero list and exam cards via references.examIds (empty = every public exam).
 * - The subject list is read from the database (published questions of RUHS MO + UPSC CMS), never typed in.
 *
 * Safety (same as scripts/homepage-general-draft.ts):
 * - Scratch only (database name starts with "mts_") unless HOMEPAGE_DRAFT_TARGET=production is set.
 * - Uses getOrCreateDraft() (the admin builder's own path) and refuses when the DRAFT differs from the
 *   PUBLISHED version (unpublished edits), unless FORCE=1.
 * - BACKUP_FILE (required): the DRAFT's sections + SEO are written there first. One transaction.
 *
 *   DATABASE_URL=<mts_*> PG_POOL_MAX=3 BACKUP_FILE=/path/draft-before.json \
 *     NODE_OPTIONS=--conditions=react-server npx tsx scripts/homepage-v35-draft.ts
 */
import { writeFileSync } from "node:fs";
import type { HomepageSectionKey, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getOrCreateDraft } from "@/lib/homepage";

const dbName = (process.env.DATABASE_URL ?? "").split("/").pop()?.split("?")[0] ?? "";
if (!dbName.startsWith("mts_") && process.env.HOMEPAGE_DRAFT_TARGET !== "production") {
  console.error("Refusing to run: not an mts_* scratch database (set HOMEPAGE_DRAFT_TARGET=production only with owner approval).");
  process.exit(2);
}
const backupFile = process.env.BACKUP_FILE;
if (!backupFile) {
  console.error("BACKUP_FILE is required.");
  process.exit(2);
}

/** Featured exams, in this order. */
const FEATURED_CODES = ["RUHSMO", "CMS"] as const;
/** A subject is named on the homepage only with at least this many published questions in the featured exams. */
const MIN_SUBJECT_QUESTIONS = 20;
/** At most this many subject names in the homepage sentence (largest first). */
const MAX_SUBJECTS = 10;
/** Spelling variants of one subject collapse to one name (the larger one wins). */
const subjectKey = (name: string) =>
  name.toLowerCase().replace(/^general (surgery|medicine)$/, "$1").replace(/paed/g, "ped").replace(/preventive (and|&) social medicine|community medicine \/ psm|community medicine/g, "psm").replace(/[^a-z]/g, "");

export const SEO = {
  title: "RUHS MO & UPSC CMS 2027 Mock Tests – Medical Exam Prep",
  metaDescription:
    "Online mock tests for RUHS Medical Officer (Rajasthan MO) and UPSC CMS 2027, with previous year papers, subject-wise practice and AI explanations. Start free.",
};

type Patch = { order: number; enabled: boolean; content?: Record<string, unknown>; examIds?: boolean };

function patches(subjects: string[]): Partial<Record<HomepageSectionKey, Patch>> {
  const subjectLine =
    subjects.length > 0
      ? `The question bank for RUHS MO and UPSC CMS includes ${subjects.slice(0, -1).join(", ")}${subjects.length > 1 ? " and " : ""}${subjects[subjects.length - 1]}.`
      : "The question bank is organised by subject and topic for each exam.";
  return {
    HEADER: { order: 0, enabled: true },
    HERO: {
      order: 1,
      enabled: true,
      examIds: true,
      content: {
        eyebrow: "RUHS Medical Officer · UPSC CMS 2027",
        heading: "Medical Exam Mock Tests and Online Preparation Platform",
        description:
          "Prepare for the RUHS Medical Officer (Rajasthan MO) exam and UPSC CMS 2027 with timed online mock tests, previous year question papers, subject-wise practice and AI-powered question explanations. Start free and track your progress test by test.",
        primaryCtaText: "Start Free Practice",
        primaryCtaHref: "",
        secondaryCtaText: "Choose your exam",
        secondaryCtaHref: "/#exams",
        showExamCard: false,
        showExamList: true,
      },
    },
    FEATURED_EXAM: {
      order: 2,
      enabled: true,
      examIds: true,
      content: {
        allExams: true,
        heading: "Featured exams: RUHS MO and UPSC CMS 2027",
        description:
          "Each exam has its own page with its mock test series, previous year papers, syllabus and exam pattern. The status and counts on these cards come straight from the platform.",
        ctaText: "Open",
      },
    },
    EXAM_GUIDE: {
      order: 3,
      enabled: true,
      content: {
        eyebrow: "How the platform helps",
        heading: "Medical exam preparation, one step at a time",
        intro: "What each part of Mock Test Series is for, and how RUHS MO and UPSC CMS aspirants use it.",
        blocks: [
          [
            "Medical Officer mock test preparation",
            "Rajasthan Medical Officer (RUHS MO) mock tests follow the exam pattern: the question count, time limit and negative marking are shown before you start. RUHS has postponed the MO 2026 exam until further orders, so the extra time is best spent on full-length timed practice and a steady review of weak subjects.",
          ],
          [
            "UPSC CMS 2027 mock tests",
            "The UPSC CMS 2027 mock test series is planned as full-length mocks released on a schedule. Its page shows how many mocks are published and available today; until the first one is released, previous year papers and subject-wise tests are the way to practise.",
          ],
          [
            "Timed online tests",
            "Every test runs in the browser with a timer, a question palette and mark-for-review, and is scored as soon as you submit. Practice mode is untimed and shows the answer right after each question.",
          ],
          [
            "Previous year question papers",
            "Past papers show what examiners actually ask. RUHS MO and UPSC CMS papers can be attempted online in the exam format, year by year, with a subject-wise breakdown of each paper. Only papers available to us are listed, so some years are missing; each exam's Previous Year Papers page shows exactly which ones you can attempt.",
          ],
          [
            "Subject-wise practice",
            `${subjectLine} Pick a subject, or a topic inside it, and take a short timed test or an untimed practice set.`,
          ],
          [
            "Performance tracking and test review",
            "Your test history keeps every attempt with its score, accuracy and time, so you can see which subjects are improving. After each test, review every question against the correct answer, save questions to revisit and ask AI about the ones you got wrong.",
          ],
        ],
        disclaimer:
          "Mock Test Series is an independent practice platform and is not affiliated with RUHS or UPSC. Check exam dates and eligibility on the official websites.",
      },
    },
    AI_USP: {
      order: 4,
      enabled: true,
      content: {
        heading: "AI-powered question explanations",
        description:
          "After you submit a test, or after you answer in practice mode, Ask AI explains a question: why the correct option is right and why the others are wrong. AI explanations are available for single-correct questions, and in Hindi for questions that have Hindi text. Free accounts get {aiFreeDaily} AI explanations a day; Complete Access {aiPaidDaily}, and new explanations are limited to {aiHourly} an hour for everyone. AI explains individual questions; it is not a chat tutor, so confirm key facts with your standard textbooks.",
        features: [
          ["Simpler explanation", "The same answer explained in plain, simpler language."],
          ["Step-by-step breakdown", "The reasoning laid out one step at a time."],
          ["Exam trick and memory aid", "The confusion examiners test, and a quick way to remember the answer."],
          ["Ask AI in practice mode", "Answer a question, see the correct option and ask AI right away."],
        ],
      },
    },
    BENEFITS: {
      order: 5,
      enabled: true,
      content: {
        heading: "Everything you need to practise, in one place",
        description: "The same tools work for every exam on the platform.",
        features: [
          ["Online mock tests", "Full-length tests in each exam's pattern, timed and scored instantly."],
          ["Previous year papers", "Past RUHS MO and UPSC CMS papers to attempt online, year by year."],
          ["Subject-wise practice", "Question-bank tests by subject and topic, timed or in practice mode."],
          ["Student dashboard", "Your exams, upcoming tests and recent results in one place."],
          ["Test history and analysis", "Every attempt saved, with score, accuracy and subject-wise performance."],
          ["Install as an app", "Add Mock Test Series to your phone's home screen on supported browsers."],
        ],
      },
    },
    STATISTICS: { order: 6, enabled: true },
    HOW_IT_WORKS: {
      order: 7,
      enabled: true,
      content: {
        steps: [
          ["Create a free account", "Sign up in a minute. No payment is needed to start practising."],
          ["Choose your exam", "Pick RUHS MO or UPSC CMS 2027, or any exam from the Exams menu. Each exam has its own tests, papers and plan."],
          ["Take a timed test", "Attempt a mock test, a previous year paper or a subject-wise test, timed like the real exam."],
          ["Review and repeat", "See your score and the correct answers, ask AI about the questions you got wrong, then test yourself again."],
        ],
      },
    },
    FAQ: {
      order: 8,
      enabled: true,
      content: {
        heading: "Frequently asked questions",
        structuredData: true,
        items: [
          [
            "What does Mock Test Series offer for medical exams?",
            "Mock Test Series is an online preparation platform for medical competitive exams, built around RUHS Medical Officer and UPSC CMS 2027. It offers timed mock tests in the exam pattern, previous year papers to attempt online, subject-wise practice and AI explanations of individual questions. Other exams are listed in the Exams menu.",
          ],
          [
            "Can I take RUHS MO mock tests while the exam is postponed?",
            "Yes. RUHS has postponed the Medical Officer 2026 exam until further orders (notice dated 04-12-2026), and no new date has been announced. The RUHS MO mock tests, previous year papers and subject-wise practice stay open, and the RUHS MO page will show the new date once RUHS publishes it.",
          ],
          [
            "When will UPSC CMS 2027 mock tests be available?",
            "The UPSC CMS 2027 mock test series is planned as full-length mocks released on a schedule, and its page shows how many are published and available right now. UPSC's annual calendar lists 18 July 2027 as the tentative exam date; the official notification has not been published yet.",
          ],
          [
            "Which previous year papers can I attempt?",
            "Each exam's Previous Year Papers page lists every paper you can attempt online, by year, with its question count and subject breakdown. Papers that are not available to us are not listed, so some years are missing.",
          ],
          [
            "How does subject-wise practice work?",
            "Choose a subject, or a topic inside it, from your exam's question bank and take a short test: timed like the exam, or untimed in practice mode with the answer shown after each question.",
          ],
          [
            "How many AI explanations do I get?",
            "Free accounts get {aiFreeDaily} AI explanations a day. Complete Access {aiPaidDaily}; for everyone, new AI explanations are limited to {aiHourly} an hour. AI explains individual questions after a test or in practice mode; it is not an AI chat or tutoring service.",
          ],
          [
            "How do I register and start a test?",
            "Create a free account from the Login page, choose your exam and start a free test from your dashboard. No payment is needed to start; buy Complete Access for an exam only when you want all of its tests.",
          ],
          [
            "Is Mock Test Series linked to RUHS or UPSC?",
            "No. Mock Test Series is an independent practice platform and is not affiliated with RUHS, UPSC or any government body. For official notifications, eligibility and exam dates, always check the conducting body's official website.",
          ],
        ],
      },
    },
    CTA: {
      order: 9,
      enabled: true,
      content: {
        heading: "Start preparing today",
        description: "Create a free account, choose RUHS MO or UPSC CMS 2027 and take your first timed test. Upgrade only when you need complete access.",
        buttonText: "Start Free Practice",
        buttonHref: "",
        secondaryButtonText: "Browse all exams",
        secondaryButtonHref: "/exams",
      },
    },
    FOOTER: { order: 10, enabled: true, examIds: true },
    CONTACT_INFO: { order: 11, enabled: true },
    FREE_START: { order: 12, enabled: false },
    PREVIOUS_YEAR_PAPERS: { order: 13, enabled: false },
    MOCK_TEST_PROMOTION: { order: 14, enabled: false },
    TEST_SERIES: { order: 15, enabled: false },
    UPCOMING_EXAMS: { order: 16, enabled: false },
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  const exams = await prisma.exam.findMany({
    where: { code: { in: [...FEATURED_CODES] }, isActive: true, publicPageEnabled: true },
    select: { id: true, code: true },
  });
  const examIds = FEATURED_CODES.map((code) => exams.find((e) => e.code === code)?.id);
  if (examIds.some((id) => !id)) throw new Error(`Featured exams missing or not public: ${FEATURED_CODES.join(", ")}`);

  const counts = await prisma.question.groupBy({
    by: ["subjectId"],
    where: { examId: { in: examIds as string[] }, status: "PUBLISHED" },
    _count: { _all: true },
  });
  const subjectRows = await prisma.subject.findMany({ where: { id: { in: counts.map((c) => c.subjectId) } }, select: { id: true, name: true } });
  const nameById = new Map(subjectRows.map((s) => [s.id, s.name]));
  const totals = new Map<string, number>();
  for (const c of counts) {
    const name = nameById.get(c.subjectId);
    if (name) totals.set(name, (totals.get(name) ?? 0) + c._count._all);
  }
  const seen = new Set<string>();
  const subjects = [...totals]
    .filter(([, n]) => n >= MIN_SUBJECT_QUESTIONS)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name]) => name)
    .filter((name) => !seen.has(subjectKey(name)) && seen.add(subjectKey(name)))
    .slice(0, MAX_SUBJECTS);

  const published = await prisma.homepageConfig.findFirst({ where: { status: "PUBLISHED" }, include: { sections: true }, orderBy: { version: "desc" } });
  if (!published) throw new Error("No PUBLISHED homepage.");
  const draft = await getOrCreateDraft();

  const pubByKey = new Map(published.sections.map((s) => [s.key, s]));
  const unpublishedEdits = draft.sections.filter((s) => {
    const p = pubByKey.get(s.key);
    // Sections that exist only in the draft were appended disabled by getOrCreateDraft (not an edit).
    if (!p) return s.isEnabled;
    return !same(p.content, s.content) || !same(p.references, s.references) || p.isEnabled !== s.isEnabled || p.order !== s.order;
  });
  if ((unpublishedEdits.length > 0 || !same(draft.seo, published.seo)) && process.env.FORCE !== "1") {
    throw new Error(`DRAFT v${draft.version} has unpublished edits (${unpublishedEdits.map((s) => s.key).join(", ") || "SEO"}); review them first or set FORCE=1.`);
  }

  writeFileSync(backupFile!, JSON.stringify({ savedAt: new Date().toISOString(), publishedVersion: published.version, draft }, null, 2));
  console.log(`Backed up DRAFT v${draft.version} (${draft.id}) to ${backupFile}`);

  const PATCHES = patches(subjects);
  const missing = (Object.keys(PATCHES) as HomepageSectionKey[]).filter((k) => !draft.sections.some((s) => s.key === k));
  if (missing.length) throw new Error(`DRAFT lacks sections ${missing.join(", ")}.`);

  await prisma.$transaction(async (tx) => {
    for (const section of draft.sections) {
      const patch = PATCHES[section.key];
      if (!patch) continue;
      const content = { ...((section.content as Record<string, unknown>) ?? {}), ...(patch.content ?? {}) };
      const references = patch.examIds ? { ...((section.references as Record<string, unknown>) ?? {}), examIds } : undefined;
      await tx.homepageSection.update({
        where: { id: section.id },
        data: {
          order: patch.order,
          isEnabled: patch.enabled,
          content: content as Prisma.InputJsonValue,
          ...(references ? { references: references as Prisma.InputJsonValue } : {}),
        },
      });
    }
    await tx.homepageConfig.update({ where: { id: draft.id }, data: { seo: { ...((draft.seo as Record<string, unknown>) ?? {}), ...SEO } } });
  });

  const after = await prisma.homepageConfig.findUniqueOrThrow({ where: { id: draft.id }, include: { sections: { orderBy: { order: "asc" } } } });
  const stillPublished = await prisma.homepageConfig.findUniqueOrThrow({ where: { id: published.id } });
  console.log(`Subjects named (${subjects.length}, >= ${MIN_SUBJECT_QUESTIONS} published Qs): ${subjects.join("; ")}`);
  console.log(`DRAFT v${after.version} status=${after.status}: ${after.sections.map((s) => `${s.order}:${s.key}${s.isEnabled ? "" : "(off)"}`).join(" ")}`);
  console.log(`PUBLISHED v${stillPublished.version} status=${stillPublished.status} (unchanged)`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await prisma.$disconnect();
  process.exit(1);
});
