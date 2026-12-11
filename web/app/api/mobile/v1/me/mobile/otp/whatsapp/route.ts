import { mobileRoute, readJson } from "@/lib/mobile/http";
import { mobileVerifySendSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { sendVerifyOtpWhatsApp } from "@/lib/mobile/account-security";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request, { allowUnverified: true });
  return sendVerifyOtpWhatsApp(request, student, (await readJson(request, mobileVerifySendSchema)).mobile);
});
