import { z } from "zod";

// Same id/exam-id shape rule the website trial action applies (trial-actions.ts examArg).
export const dismissNotificationSchema = z.object({ id: z.string().min(1).max(64) });
export const startTrialSchema = z.object({ examId: z.string().regex(/^[a-z0-9]{1,40}$/i).optional() });
