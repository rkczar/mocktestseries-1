import { mobileRoute, readJson } from "@/lib/mobile/http";
import { passwordLoginSchema } from "@/lib/mobile/schemas";
import { passwordLogin } from "@/lib/mobile/auth";

export const POST = mobileRoute(async (request) => {
  return passwordLogin(request, await readJson(request, passwordLoginSchema));
});
