import { mobileRoute, readJson } from "@/lib/mobile/http";
import { mobileVerifySendSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { sendVerifyOtp } from "@/lib/mobile/account";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request, { allowUnverified: true });
  return sendVerifyOtp(request, student, (await readJson(request, mobileVerifySendSchema)).mobile);
});
