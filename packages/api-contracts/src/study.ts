/**
 * Study features (website parity): saved questions, question reports, PYQ year grouping +
 * paper PDF link, result performance breakdown and the Analytics screen.
 * Added fields on existing contract types are declared by module augmentation so index.ts
 * stays append-only; every added field is optional for older servers/apps.
 */
import type { ExplanationRich, MatchLists, RichQuestion } from './index';

declare module './index' {
  interface CbtQuestion {
    /** Frozen snapshot difficulty (EASY / MEDIUM / HARD), "" when unknown. Same as the web player. */
    difficulty?: string;
    /** The student has bookmarked this question (web SavedQuestion). */
    saved?: boolean;
  }
  interface TestCard {
    /** PYQ only: paper year, for year-wise grouping (web orders year desc). */
    year?: number | null;
  }
  interface TestDetailResponse {
    /**
     * PYQ only: typeset paper PDFs the website offers. `path` is the website's own download page,
     * which repeats every check (login, paid access, rate limit); open it in the browser.
     */
    paperPdfs?: { lang: "BILINGUAL" | "ENGLISH" | "HINDI"; label: string; path: string }[];
  }
  interface ResultResponse {
    /** Web Topic Insights "Strong topics" (accuracy >= 70%), Mock Tests only, like weakTopics. */
    strongTopics?: { name: string; accuracyPercent: number }[];
  }
  interface DashboardResponse {
    /** Web dashboard Overall Rank block; null/absent = no Overall-Ranking Mock Test in this exam yet. */
    overallRank?: OverallRank | null;
  }
}

export interface OverallRank {
  examId: string; examName: string;
  /** null until the student has `required` ranked Overall-Ranking tests. */
  rank: number | null; total: number; topPercent: number | null; rankedTests: number; required: number;
}

// ─── Saved questions ────────────────────────────────────────────────────────
/** PUT /questions/:id/saved {saved} — idempotent; saving needs the question in one of your own attempts. */
export interface SetSavedRequest { saved: boolean }
export interface SetSavedResponse { saved: boolean }

/** One web Saved Questions row. Answer key (isCorrect, explanation) only when answerRevealed. */
export interface SavedQuestionItem {
  id: string; code: string; text: string; imageUrl: string | null;
  examName: string; subjectName: string | null; topicName: string | null;
  answerRevealed: boolean;
  /** PREMIUM_LOCKED = text/options withheld too. */
  lockReason: "IN_PROGRESS" | "RESULT_HELD" | "PREMIUM_LOCKED" | "NO_ACCESS" | null;
  options: { label: string; text: string; imageUrl: string | null; isCorrect?: boolean }[];
  rich?: RichQuestion;
  explanation?: ExplanationRich;
  questionType?: "MULTIPLE_CORRECT" | "MATCH_THE_FOLLOWING";
  match?: MatchLists;
}
/** GET /saved?examId= (examId filters only when enrolled in more than one exam, like the web). */
export interface SavedQuestionsResponse { questions: SavedQuestionItem[] }

// ─── Report a question ──────────────────────────────────────────────────────
export type ReportType = "WRONG_ANSWER" | "WRONG_QUESTION" | "INCORRECT_EXPLANATION" | "IMAGE_ISSUE" | "OTHER";
/** POST /questions/:id/report — attemptId when reported from the player/review. */
export interface ReportQuestionRequest { reportType: ReportType; message?: string; attemptId?: string }
export interface ReportQuestionResponse { reported: true }

// ─── Analytics (web /student/analytics) ─────────────────────────────────────
/** GET /analytics?examId= — ranking scoped to examId / active exam; the rest across all exams (as the web page). */
export interface AnalyticsResponse {
  attempted: number; unattempted: number; correct: number; incorrect: number;
  accuracyPercent: number | null;
  examPerformance: { examId: string; name: string; attempts: number; averageScore: number | null }[];
  subjectPerformance: { subjectId: string; name: string; attempts: number; averageScore: number | null }[];
  weakTopics: { topicId: string; name: string; incorrectCount: number }[];
  /** Oldest first, most recent 100. */
  performanceOverTime: { date: string | null; score: number | null; maxScore: number | null; percentage: number | null; testType: string }[];
  savedQuestionsCount: number;
  ranking: {
    examId: string; examName: string; overallRank: OverallRank | null;
    rankedTests: { kind: "MOCK_TEST" | "PREVIOUS_YEAR_PAPER"; title: string; attemptId: string; submittedAt: string | null; score: number; maxScore: number | null; accuracyPercent: number; rank: number; total: number; percentile: number; topPercent: number; countsTowardOverall: boolean }[];
  } | null;
}
