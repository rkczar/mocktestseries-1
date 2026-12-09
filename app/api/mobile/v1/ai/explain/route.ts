import { mobileRoute, readJson } from "@/lib/mobile/http";
import { askAiSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { askAi } from "@/lib/mobile/account";

/** Only after an authorised reveal; same quota/rate limits and OpenRouter engine as the web Ask AI. */
export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request);
  const body = await readJson(request, askAiSchema);
  return askAi(student, body.attemptId, body.questionId);
});
