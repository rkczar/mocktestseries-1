import { mobileRoute, readJson } from "@/lib/mobile/http";
import { logoutSchema } from "@/lib/mobile/schemas";
import { logoutByRefreshToken } from "@/lib/mobile/auth";

/** Works without a valid access token: the refresh token is the proof. Idempotent. */
export const POST = mobileRoute(async (request) => {
  await logoutByRefreshToken((await readJson(request, logoutSchema)).refreshToken);
  return { loggedOut: true };
}, { skipVersionGate: true });
