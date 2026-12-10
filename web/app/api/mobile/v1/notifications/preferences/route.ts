import { mobileRoute, readJson } from "@/lib/mobile/http";
import { pushPreferencesSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { getPushPreferences, setPushPreferences } from "@/lib/mobile/push";

export const GET = mobileRoute(async (request) => getPushPreferences((await authenticate(request, { allowUnverified: true })).id));

/** Body: any subset of the four categories; returns the full saved object. */
export const PUT = mobileRoute(async (request) => {
  // Same gate as /push-tokens: whoever can receive pushes can also turn categories off.
  const student = await authenticate(request, { allowUnverified: true });
  return setPushPreferences(student.id, await readJson(request, pushPreferencesSchema));
});
