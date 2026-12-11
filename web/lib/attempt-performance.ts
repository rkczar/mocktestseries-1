import "server-only";
import { prisma } from "@/lib/prisma";

/**
 * Result page Subject-wise Performance + Topic Insights (moved verbatim from
 * app/student/attempt/[attemptId]/result/page.tsx so the mobile API uses the
 * same rules). Callers decide when to show it (web: full Mock Tests only).
 */
type AttemptQuestionRow = {
  questionId: string;
  questionSnapshot?: unknown;
  answer: { isCorrect: boolean | null; selectedOptionLabel: string | null; selectedLabels?: string[] | null } | null;
};

type QuestionMeta = {
  id: string;
  subject: { name: string } | null;
  topic: { name: string } | null;
};

export interface SubjectRow {
  subjectName: string;
  questions: number;
  attempted: number;
  correct: number;
  incorrect: number;
  unanswered: number;
  marks: number;
  maxMarks: number;
  accuracy: number;
}

export interface TopicRow {
  topicName: string;
  accuracy: number;
  attempted: number;
}

/**
 * Groups by the LIVE Question -> Subject/Topic relation (taxonomy labels
 * only) but scores strictly from the frozen per-attempt Answer.isCorrect —
 * never from the live Question's current correct answer. Taxonomy
 * (subject/topic assignment) is not part of what TestAttemptQuestion.
 * questionSnapshot freezes, and re-categorizing a submitted paper if an
 * admin later fixes a question's subject/topic is the desired behavior;
 * re-scoring it against a live, possibly-edited correct answer would not be
 * — that's exactly what the frozen snapshot prevents.
 */
export function buildPerformanceBreakdown(questions: AttemptQuestionRow[], meta: QuestionMeta[]) {
  const metaById = new Map(meta.map((m) => [m.id, m]));

  const bySubject = new Map<string, SubjectRow>();
  const byTopic = new Map<string, { correct: number; attempted: number }>();

  for (const q of questions) {
    if ((q.questionSnapshot as { withdrawn?: boolean } | undefined)?.withdrawn) continue; // never scored, never counted
    const m = metaById.get(q.questionId);
    const subjectName = m?.subject?.name ?? "Uncategorized";
    // MULTIPLE_CORRECT (NEET Phase 4) answers live in selectedLabels; selectedOptionLabel stays null for them.
    const attempted = q.answer?.selectedOptionLabel != null || (q.answer?.selectedLabels?.length ?? 0) > 0;
    const correct = q.answer?.isCorrect === true;
    const incorrect = q.answer?.isCorrect === false;

    if (!bySubject.has(subjectName)) {
      bySubject.set(subjectName, {
        subjectName,
        questions: 0,
        attempted: 0,
        correct: 0,
        incorrect: 0,
        unanswered: 0,
        marks: 0,
        maxMarks: 0,
        accuracy: 0,
      });
    }
    const row = bySubject.get(subjectName)!;
    row.questions += 1;
    row.maxMarks += 1;
    if (attempted) row.attempted += 1;
    else row.unanswered += 1;
    if (correct) {
      row.correct += 1;
      row.marks += 1;
    } else if (incorrect) {
      row.incorrect += 1;
    }

    if (m?.topic?.name) {
      const topicName = m.topic.name;
      if (!byTopic.has(topicName)) byTopic.set(topicName, { correct: 0, attempted: 0 });
      const t = byTopic.get(topicName)!;
      if (attempted) t.attempted += 1;
      if (correct) t.correct += 1;
    }
  }

  const subjects = Array.from(bySubject.values()).map((row) => ({
    ...row,
    accuracy: row.attempted > 0 ? row.correct / row.attempted : 0,
  }));

  const topics: TopicRow[] = Array.from(byTopic.entries())
    .filter(([, t]) => t.attempted > 0)
    .map(([topicName, t]) => ({ topicName, accuracy: t.correct / t.attempted, attempted: t.attempted }));

  const strongTopics = topics.filter((t) => t.accuracy >= 0.7).sort((a, b) => b.accuracy - a.accuracy).slice(0, 5);
  const needsImprovementTopics = topics.filter((t) => t.accuracy < 0.5).sort((a, b) => a.accuracy - b.accuracy).slice(0, 5);

  return { subjects, strongTopics, needsImprovementTopics };
}


export type AttemptPerformance = ReturnType<typeof buildPerformanceBreakdown>;

/** Loads the live subject/topic labels for the attempt's questions and builds the breakdown. */
export async function getAttemptPerformance(questions: AttemptQuestionRow[]): Promise<AttemptPerformance> {
  const meta = await prisma.question.findMany({
    where: { id: { in: questions.map((q) => q.questionId) } },
    select: { id: true, subject: { select: { name: true } }, topic: { select: { name: true } } },
  });
  return buildPerformanceBreakdown(questions, meta);
}
