import { mobileRoute, readJson } from "@/lib/mobile/http";
import { pushTokenDeleteSchema, pushTokenSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { deletePushToken, registerPushToken } from "@/lib/mobile/push";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request, { allowUnverified: true });
  const body = await readJson(request, pushTokenSchema);
  return registerPushToken(student, body.token, body.platform, body.installId);
});

/** Body {token?}: that token, or every token of this install when omitted. */
export const DELETE = mobileRoute(async (request) => {
  // Unregister stays open when push is off, so logout can still drop the token.
  const student = await authenticate(request, { allowUnverified: true });
  return deletePushToken(student, (await readJson(request, pushTokenDeleteSchema)).token);
});
