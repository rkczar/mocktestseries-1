import { mobileRoute, readJson } from "@/lib/mobile/http";
import { otpSendSchema } from "@/lib/mobile/schemas";
import { sendLoginOtp } from "@/lib/mobile/auth";

export const POST = mobileRoute(async (request) => {
  const body = await readJson(request, otpSendSchema);
  return sendLoginOtp(request, body.mobile, body.device);
});
