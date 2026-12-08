/**
 * Writes the General Multi-Exam Homepage into the homepage DRAFT (Admin → Website → Homepage).
 * It NEVER publishes and never touches the PUBLISHED or ARCHIVED versions: publishing stays the
 * owner's click in Admin (which archives the current version, so "Restore" rolls it back).
 *
 * Safety:
 * - Scratch only (database name starts with "mts_") unless HOMEPAGE_DRAFT_TARGET=production is set
 *   explicitly; production use needs separate owner approval.
 * - Refuses when the DRAFT differs from the PUBLISHED version (someone has unpublished edits),
 *   unless FORCE=1.
 * - BACKUP_FILE (required): the DRAFT's current sections + SEO are written there first.
 * - One transaction; prints a before/after summary.
 *
 *   DATABASE_URL=<mts_*> PG_POOL_MAX=3 BACKUP_FILE=/path/draft-before.json \
 *     NODE_OPTIONS=--conditions=react-server npx tsx scripts/homepage-general-draft.ts
 */
import { writeFileSync } from "node:fs";
import type { HomepageSectionKey, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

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

export const SEO = {
  title: "Mock Test Series – RUHS MO, UPSC CMS & Medical Exam Mock Tests",
  metaDescription:
    "Online mock tests and previous year papers for medical exams: RUHS MO, UPSC CMS 2027 and Rajasthan FSO. Real exam pattern, AI explanations. Start free.",
};

/** Content patches merged over each section's current content; `enabled`/`order` set the section's state. */
type Patch = { order: number; enabled: boolean; content?: Record<string, unknown> };

export const PATCHES: Partial<Record<HomepageSectionKey, Patch>> = {
  HEADER: {
    order: 0,
    enabled: true,
    content: {
      navItems: [
        ["Exams", "/exams"],
        ["Plans & Pricing", "/plans-and-pricing"],
        ["Try AI", "/#try-ai-now"],
      ],
      examsMenu: true,
    },
  },
  HERO: {
    order: 1,
    enabled: true,
    content: {
      eyebrow: "Medical exam preparation · RUHS MO · UPSC CMS · Rajasthan FSO",
      heading: "Mock tests for medical officer exams: RUHS MO, UPSC CMS and more",
      description:
        "Practise for your medical officer exam with exam-pattern mock tests, real previous year papers, subject-wise practice and AI explanations. Each exam has its own page, tests and plan.",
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
    content: {
      allExams: true,
      heading: "Choose your exam",
      description: "Each exam has its own mock tests, previous year papers, syllabus and plan. Pick yours to start.",
      ctaText: "Open",
    },
  },
  BENEFITS: { order: 3, enabled: true },
  AI_USP: {
    order: 4,
    enabled: true,
    content: {
      heading: "Understand your answers with AI",
      description:
        "After you submit a test, Ask AI explains a question: why the correct option is right, why the others are wrong, and a way to remember it. AI explanations are available for single-correct questions. Free accounts get 5 AI explanations a day; Complete Access has no daily limit, and new explanations are limited to 30 an hour for everyone. Explanations are learning aids — confirm key facts with your standard textbooks.",
      features: [
        ["Ask AI after your test", "A step-by-step explanation of the correct answer, and why the other options are wrong."],
        ["Examiner traps and memory tricks", "See the confusions examiners test, and a quick way to remember the answer."],
        ["Explain it your way", "Switch between Simpler, Exam Trick and Step-by-Step explanations."],
        ["Ask AI in practice mode", "In practice mode, check each answer and ask AI right away."],
      ],
    },
  },
  STATISTICS: { order: 5, enabled: true },
  HOW_IT_WORKS: {
    order: 6,
    enabled: true,
    content: {
      steps: [
        ["Create a free account", "Sign up in a minute — no payment needed to start practicing."],
        ["Choose your exam", "Pick RUHS MO, UPSC CMS or Rajasthan FSO. Each exam has its own tests, papers and plan."],
        ["Take a timed test", "Attempt a mock test, previous year paper or subject-wise test, timed like the real exam."],
        ["Review and repeat", "See your score and the correct answers, ask AI about the questions you got wrong, and test yourself again."],
      ],
    },
  },
  FAQ: {
    order: 7,
    enabled: true,
    content: {
      heading: "Frequently asked questions",
      structuredData: true,
      items: [
        [
          "What is Mock Test Series?",
          "Mock Test Series (mocktestseries.in) is an online exam-practice platform for medical exams. You can attempt timed mock tests in the exam pattern, practise previous year papers online, take subject-wise tests and review your answers with AI explanations. It currently covers RUHS Medical Officer, UPSC CMS and Rajasthan Food Safety Officer.",
        ],
        [
          "Which exams can I prepare for?",
          "RUHS Medical Officer (Rajasthan MO), UPSC Combined Medical Services (CMS) and Rajasthan Food Safety Officer (RPSC FSO). Each exam has its own page with its mock tests, previous year papers, syllabus and plan. New exams appear in the Exams menu when they launch.",
        ],
        [
          "Is it free to start?",
          "Yes. Create a free account to use the free tests, free previous year papers and a daily allowance of AI explanations. No payment is needed to start; upgrade only if you want complete access for an exam.",
        ],
        [
          "How does Complete Access work?",
          "Each exam has its own Complete Access plan, and buying one does not unlock another exam. The current price and access period are shown on each exam's Mock Test Series page and on Plans & Pricing. Where a free premium trial is offered, you can use it once per exam.",
        ],
        [
          "How do AI explanations work?",
          "After you submit a test, or after you check an answer in practice mode, tap Ask AI on a question to see why the correct option is right and why the others are wrong. AI explanations are available for single-correct questions. Free accounts get 5 a day; Complete Access has no daily limit. Explanations are generated by AI as a learning aid.",
        ],
        [
          "Can I use Mock Test Series on mobile?",
          "Yes. Mock Test Series works in any modern mobile browser, so you can practice on your phone, tablet or computer without installing an app.",
        ],
        [
          "Is Mock Test Series an official exam website?",
          "No. Mock Test Series is an independent practice platform and is not affiliated with RUHS, UPSC, RPSC or any government department. For official notifications, eligibility and exam dates, always refer to the official website of the exam's conducting body.",
        ],
      ],
    },
  },
  CTA: {
    order: 8,
    enabled: true,
    content: {
      heading: "Start preparing today",
      description: "Create a free account, choose your exam and take your first test. Upgrade only if you need complete access.",
      buttonText: "Start Free Practice",
      buttonHref: "",
      secondaryButtonText: "Browse all exams",
      secondaryButtonHref: "/exams",
    },
  },
  FOOTER: {
    order: 9,
    enabled: true,
    content: {
      examColumns: true,
      hideTelegramCta: true,
      links: [
        ["All Exams", "/exams"],
        ["Plans & Pricing", "/plans-and-pricing"],
        ["Student Login", "/login"],
        ["Contact Us", "/contact"],
        ["Privacy Policy", "/privacy"],
        ["Terms and Conditions", "/terms"],
        ["Refund & Cancellation Policy", "/refund-policy"],
      ],
    },
  },
  CONTACT_INFO: { order: 10, enabled: true },
  // Exam-specific RUHS blocks leave "/" (content kept in the draft, just switched off; it lives on the RUHS pages).
  FREE_START: { order: 11, enabled: false },
  PREVIOUS_YEAR_PAPERS: { order: 12, enabled: false },
  MOCK_TEST_PROMOTION: { order: 13, enabled: false },
  EXAM_GUIDE: { order: 14, enabled: false },
  TEST_SERIES: { order: 15, enabled: false },
  UPCOMING_EXAMS: { order: 16, enabled: false },
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  const [draft, published] = await Promise.all([
    prisma.homepageConfig.findFirst({ where: { status: "DRAFT" }, include: { sections: true } }),
    prisma.homepageConfig.findFirst({ where: { status: "PUBLISHED" }, include: { sections: true }, orderBy: { version: "desc" } }),
  ]);
  if (!draft || !published) throw new Error("Need one DRAFT and one PUBLISHED homepage (open Admin → Website → Homepage once to create the draft).");

  const pubByKey = new Map(published.sections.map((s) => [s.key, s]));
  const unpublishedEdits = draft.sections.filter((s) => {
    const p = pubByKey.get(s.key);
    return !p || !same(p.content, s.content) || !same(p.references, s.references) || p.isEnabled !== s.isEnabled || p.order !== s.order;
  });
  if ((unpublishedEdits.length > 0 || !same(draft.seo, published.seo)) && process.env.FORCE !== "1") {
    throw new Error(`DRAFT v${draft.version} has unpublished edits (${unpublishedEdits.map((s) => s.key).join(", ") || "SEO"}); review them first or set FORCE=1.`);
  }

  writeFileSync(backupFile!, JSON.stringify({ savedAt: new Date().toISOString(), draft }, null, 2));
  console.log(`Backed up DRAFT v${draft.version} (${draft.id}) to ${backupFile}`);

  const missing = (Object.keys(PATCHES) as HomepageSectionKey[]).filter((k) => !draft.sections.some((s) => s.key === k));
  if (missing.length) throw new Error(`DRAFT lacks sections ${missing.join(", ")} (open Admin → Website → Homepage once to add them).`);

  await prisma.$transaction(async (tx) => {
    for (const section of draft.sections) {
      const patch = PATCHES[section.key];
      if (!patch) continue;
      const content = { ...((section.content as Record<string, unknown>) ?? {}), ...(patch.content ?? {}) };
      await tx.homepageSection.update({
        where: { id: section.id },
        data: { order: patch.order, isEnabled: patch.enabled, content: content as Prisma.InputJsonValue },
      });
    }
    await tx.homepageConfig.update({ where: { id: draft.id }, data: { seo: { ...((draft.seo as Record<string, unknown>) ?? {}), ...SEO } } });
  });

  const after = await prisma.homepageConfig.findUniqueOrThrow({ where: { id: draft.id }, include: { sections: { orderBy: { order: "asc" } } } });
  const stillPublished = await prisma.homepageConfig.findUniqueOrThrow({ where: { id: published.id } });
  console.log(`DRAFT v${after.version}: ${after.sections.map((s) => `${s.order}:${s.key}${s.isEnabled ? "" : "(off)"}`).join(" ")}`);
  console.log(`PUBLISHED v${stillPublished.version} status=${stillPublished.status} (unchanged)`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await prisma.$disconnect();
  process.exit(1);
});
