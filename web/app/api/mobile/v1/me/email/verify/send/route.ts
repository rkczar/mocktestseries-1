import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { sendEmailVerification } from "@/lib/mobile/account-security";

export const POST = mobileRoute(async (request) => sendEmailVerification(request, await authenticate(request)));
