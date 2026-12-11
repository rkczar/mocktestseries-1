import { z } from "zod";
import { askAiSchema } from "@/lib/mobile/schemas";

const lang = z.enum(["en", "hi"]).optional();

/** POST /ai/explain (AiExplainRequest). */
export const aiExplainSchema = askAiSchema.extend({ lang, variantId: z.string().min(1).max(40).optional() });
/** POST /ai/variants (AiVariantsRequest). */
export const aiVariantsSchema = askAiSchema.pick({ attemptId: true, questionId: true }).extend({ lang });
