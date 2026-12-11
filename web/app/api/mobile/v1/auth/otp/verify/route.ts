import { mobileRoute, readJson } from "@/lib/mobile/http";
import { otpVerifySchema } from "@/lib/mobile/schemas";
import { verifyLoginOtp } from "@/lib/mobile/auth";

export const POST = mobileRoute(async (request) => {
  const body = await readJson(request, otpVerifySchema);
  return verifyLoginOtp(request, body);
});
