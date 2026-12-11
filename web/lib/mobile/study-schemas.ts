import { z } from "zod";

/** zod for the study endpoints (shapes = packages/api-contracts/src/study.ts). */
export const setSavedSchema = z.object({ saved: z.boolean() });
export const reportQuestionSchema = z.object({
  reportType: z.enum(["WRONG_ANSWER", "WRONG_QUESTION", "INCORRECT_EXPLANATION", "IMAGE_ISSUE", "OTHER"]),
  message: z.string().max(2000).optional(),
  attemptId: z.string().min(1).max(64).optional(),
});
export const questionIdSchema = z.string().min(1).max(64);
