import { mobileRoute, readJson } from "@/lib/mobile/http";
import { aiVariantsSchema } from "@/lib/mobile/ai-schemas";
import { authenticate } from "@/lib/mobile/auth";
import { askAiVariants } from "@/lib/mobile/account";

/** Website "AI Question Variant": returns the stored variants and generates only the missing count (same gates/quota/storage). App switch "aiVariants" is checked after the website's gates. */
export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request);
  const body = await readJson(request, aiVariantsSchema);
  return askAiVariants(student, body.attemptId, body.questionId, body.lang);
});
