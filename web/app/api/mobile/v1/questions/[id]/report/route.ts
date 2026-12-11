import { mobileRoute, readJson } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { questionIdSchema, reportQuestionSchema } from "@/lib/mobile/study-schemas";
import { report } from "@/lib/mobile/study";

/** Report a question (web reportAttemptQuestionAction / reportSavedQuestionAction). */
export const POST = mobileRoute<{ id: string }>(
  async (request, { id }) => {
    const student = await authenticate(request);
    const body = await readJson(request, reportQuestionSchema);
    return report(student.id, questionIdSchema.parse(id), body);
  },
  { skipVersionGate: true }
);
