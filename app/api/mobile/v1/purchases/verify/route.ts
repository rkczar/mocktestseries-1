import { mobileRoute, readJson } from "@/lib/mobile/http";
import { verifyPurchaseSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { verifyPurchase } from "@/lib/mobile/store";

/** Disabled (403 FORBIDDEN) unless MOBILE_STORE_PURCHASES_ENABLED=1 and store credentials exist. */
export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return verifyPurchase(student, await readJson(request, verifyPurchaseSchema));
});
