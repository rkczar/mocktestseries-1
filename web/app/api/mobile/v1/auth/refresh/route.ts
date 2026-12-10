import { mobileRoute, readJson } from "@/lib/mobile/http";
import { refreshSchema } from "@/lib/mobile/schemas";
import { refreshTokens } from "@/lib/mobile/auth";

// No 426 here: attempt endpoints are exempt, and they need a live access token to finish an exam (QA4-3).
export const POST = mobileRoute(async (request) => {
  const body = await readJson(request, refreshSchema);
  return { tokens: await refreshTokens(request, body.refreshToken, body.installId) };
}, { skipVersionGate: true });
