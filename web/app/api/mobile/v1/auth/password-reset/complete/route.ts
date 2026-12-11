import { mobileRoute, readJson } from "@/lib/mobile/http";
import { passwordResetCompleteSchema } from "@/lib/mobile/schemas";
import { completePasswordReset } from "@/lib/mobile/auth";

export const POST = mobileRoute(async (request) => completePasswordReset(await readJson(request, passwordResetCompleteSchema)));
