import { mobileRoute, readJson } from "@/lib/mobile/http";
import { restorePurchasesSchema } from "@/lib/mobile/purchases-schemas";
import { authenticate } from "@/lib/mobile/auth";
import { restorePurchases } from "@/lib/mobile/store";

/** Disabled (403 FORBIDDEN) unless MOBILE_STORE_PURCHASES_ENABLED=1 and store credentials exist. */
export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return restorePurchases(student, (await readJson(request, restorePurchasesSchema)).purchases);
});
