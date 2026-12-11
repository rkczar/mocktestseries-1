import type { AnswerRevealStatus } from "@/lib/student-data";

/** Ask AI lock copy: the single source for the website (app/student/ai-actions.ts) and the mobile API (lib/mobile/account.ts). */
export const AI_LOCKED_MESSAGES: Record<Exclude<AnswerRevealStatus, "REVEALABLE">, string> = {
  IN_PROGRESS: "Ask AI is available once you've submitted this test.",
  RESULT_HELD: "Ask AI unlocks when this test's result is released.",
  PREMIUM_LOCKED: "Ask AI for this question needs Premium access. Upgrade to Premium to continue.",
  NO_ACCESS: "Ask AI is available for questions from your submitted tests.",
};
