import { mobileRoute, readJson } from "@/lib/mobile/http";
import { mobileVerifyConfirmSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { confirmVerifyOtp } from "@/lib/mobile/account";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request, { allowUnverified: true });
  const body = await readJson(request, mobileVerifyConfirmSchema);
  return confirmVerifyOtp(request, student, body.mobile, body.code);
});
