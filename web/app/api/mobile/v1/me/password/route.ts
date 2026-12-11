import { mobileRoute, readJson } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { changePassword } from "@/lib/mobile/account-security";
import { changePasswordSchema } from "@/lib/mobile/account-schemas";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return changePassword(student, await readJson(request, changePasswordSchema));
});
