import { mobileRoute, readJson } from "@/lib/mobile/http";
import { otpSendSchema } from "@/lib/mobile/schemas";
import { sendLoginOtp } from "@/lib/mobile/auth";

/** Website sendMobileOtpWhatsAppAction / sendRegisterOtpWhatsAppAction: same gates as /auth/otp/send, WhatsApp re-delivery. */
export const POST = mobileRoute(async (request) => {
  const body = await readJson(request, otpSendSchema);
  return sendLoginOtp(request, body, "WHATSAPP");
});
