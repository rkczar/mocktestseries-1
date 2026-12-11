import { mobileRoute, readJson } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { confirmEmailVerification } from "@/lib/mobile/account-security";
import { emailCodeSchema } from "@/lib/mobile/account-schemas";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return confirmEmailVerification(student, (await readJson(request, emailCodeSchema)).code);
});
