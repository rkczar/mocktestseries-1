import { mobileRoute, readJson } from "@/lib/mobile/http";
import { googleLoginSchema } from "@/lib/mobile/schemas";
import { googleLogin } from "@/lib/mobile/auth";

export const POST = mobileRoute(async (request) => {
  const body = await readJson(request, googleLoginSchema);
  return googleLogin(request, body.idToken, body.device);
});
