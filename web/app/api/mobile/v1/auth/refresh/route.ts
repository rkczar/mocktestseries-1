import { mobileRoute, readJson } from "@/lib/mobile/http";
import { refreshSchema } from "@/lib/mobile/schemas";
import { refreshTokens } from "@/lib/mobile/auth";

export const POST = mobileRoute(async (request) => {
  const body = await readJson(request, refreshSchema);
  return { tokens: await refreshTokens(request, body.refreshToken, body.installId) };
});
