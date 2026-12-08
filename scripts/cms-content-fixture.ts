/**
 * SYNTHETIC UPSC CMS exam for scripts/verify-cms-hub.ts. Creates exam code "CMS" with the exact
 * content values of data/cms-2027/exam-content.json (the values the reviewed SQL patch would write),
 * two synthetic 2026 papers (Paper I / Paper II, 120 placeholder questions each, 5 subjects each so
 * both clear the year-page threshold in lib/exam-pyq-insights.ts), and switches the exam on
 * (isActive, publicPageEnabled, isUpcoming) — in scratch only; activation in production is a
 * separate owner step. No production data: every question, option and subject name is made up.
 * With only two papers the analysis / weightage pages stay below their 3-paper gate (as at launch).
 *
 * Refuses to run unless the database name starts with "mts_cmsb".
 *
 *   DATABASE_URL=<mts_cmsb_*> PG_POOL_MAX=3 NODE_OPTIONS=--conditions=react-server npx tsx scripts/cms-content-fixture.ts
 */
import { prisma } from "@/lib/prisma";
import content from "../data/cms-2027/exam-content.json";

const dbName = (process.env.DATABASE_URL ?? "").split("/").pop()?.split("?")[0] ?? "";
if (!dbName.startsWith("mts_cmsb")) {
  console.error("Refusing to run: DATABASE_URL is not an mts_cmsb* scratch database.");
  process.exit(2);
}

const PAPERS = [
  {
    code: "CMSB-2026-P1",
    title: "SYNTHETIC CMS 2026 Paper I (General Medicine and Paediatrics)",
    subjects: ["Synthetic Cardiology", "Synthetic Neurology", "Synthetic Respiratory Medicine", "Synthetic Dermatology", "Synthetic Paediatrics"],
  },
  {
    code: "CMSB-2026-P2",
    title: "SYNTHETIC CMS 2026 Paper II (Surgery, Gynaecology & Obstetrics, PSM)",
    subjects: ["Synthetic General Surgery", "Synthetic ENT", "Synthetic Ophthalmology", "Synthetic Obstetrics", "Synthetic Preventive & Social Medicine"],
  },
];
const PER_PAPER = 120;

async function main() {
  if (content.examCode !== "CMS") throw new Error("exam-content.json is not for exam code CMS");
  if (await prisma.exam.findUnique({ where: { code: "CMS" } })) throw new Error("Already seeded (exam CMS exists).");

  const exam = await prisma.exam.create({
    data: {
      ...content.exam,
      code: "CMS",
      name: "UPSC Combined Medical Services 2027",
      year: 2027,
      order: 2,
      isActive: true,
      publicPageEnabled: true,
      isUpcoming: true,
    },
  });

  let n = 0;
  for (const [pi, spec] of PAPERS.entries()) {
    const subjects: { id: string; topicId: string }[] = [];
    for (const [si, name] of spec.subjects.entries()) {
      const key = `cmsb-${pi}-${si}`;
      const s = await prisma.subject.create({ data: { name, nameKey: key, originExamId: exam.id, order: pi * 10 + si } });
      await prisma.examSubject.create({ data: { examId: exam.id, subjectId: s.id, displayOrder: pi * 10 + si } });
      const t = await prisma.topic.create({ data: { subjectId: s.id, name: `${name} Topic 1`, nameKey: `${key}-1` } });
      await prisma.examTopic.create({ data: { examId: exam.id, topicId: t.id, displayOrder: 1 } });
      subjects.push({ id: s.id, topicId: t.id });
    }
    const paper = await prisma.previousYearPaper.create({
      data: { examId: exam.id, year: 2026, title: spec.title, paperCode: spec.code, order: pi, isActive: true },
    });
    for (let i = 0; i < PER_PAPER; i++, n++) {
      const s = subjects[i % subjects.length];
      await prisma.question.create({
        data: {
          code: `CMSB-Q${String(n + 1).padStart(4, "0")}`,
          examId: exam.id,
          subjectId: s.id,
          topicId: s.topicId,
          text: `Synthetic CMS placeholder question ${n + 1}.`,
          status: "PUBLISHED",
          source: "PYQ",
          previousYearPaperId: paper.id,
          paperQuestionNumber: i + 1,
          examYear: 2026,
          explanation: `Synthetic explanation ${n + 1}.`,
          options: { create: ["A", "B", "C", "D"].map((label, j) => ({ label, text: `Option ${label}`, isCorrect: j === n % 4 })) },
        },
      });
    }
  }
  console.log(JSON.stringify({ examId: exam.id, slug: exam.publicSlug, papers: PAPERS.length, questions: n }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
