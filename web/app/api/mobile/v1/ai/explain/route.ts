import { mobileRoute, readJson } from "@/lib/mobile/http";
import { aiExplainSchema } from "@/lib/mobile/ai-schemas";
import { authenticate } from "@/lib/mobile/auth";
import { askAi } from "@/lib/mobile/account";

/** Only after an authorised reveal; same quota/rate limits and OpenRouter engine as the web Ask AI. Optional variantId = the web "Explain it:" styles. */
export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request);
  const body = await readJson(request, aiExplainSchema);
  return askAi(student, body.attemptId, body.questionId, body.lang, body.variantId);
});
