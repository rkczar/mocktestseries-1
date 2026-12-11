import { mobileRoute, readJson } from "@/lib/mobile/http";
import { passwordResetVerifySchema } from "@/lib/mobile/schemas";
import { verifyPasswordReset } from "@/lib/mobile/auth";

export const POST = mobileRoute(async (request) => verifyPasswordReset(request, await readJson(request, passwordResetVerifySchema)));
