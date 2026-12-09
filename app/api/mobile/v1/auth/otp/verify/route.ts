import { mobileRoute, readJson } from "@/lib/mobile/http";
import { otpVerifySchema } from "@/lib/mobile/schemas";
import { verifyLoginOtp } from "@/lib/mobile/auth";

export const POST = mobileRoute(async (request) => verifyLoginOtp(request, await readJson(request, otpVerifySchema)));
