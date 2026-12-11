import { mobileRoute, readJson } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { recoverySubmit } from "@/lib/mobile/account-security";
import { recoverySubmitSchema } from "@/lib/mobile/account-schemas";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request, { allowUnverified: true });
  const body = await readJson(request, recoverySubmitSchema);
  return recoverySubmit(student, body.requestId, body.note);
});
