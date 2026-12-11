import { mobileRoute, readJson } from "@/lib/mobile/http";
import { passwordResetSendSchema } from "@/lib/mobile/schemas";
import { sendPasswordReset } from "@/lib/mobile/auth";

export const POST = mobileRoute(async (request) => {
  return sendPasswordReset(request, await readJson(request, passwordResetSendSchema));
});
