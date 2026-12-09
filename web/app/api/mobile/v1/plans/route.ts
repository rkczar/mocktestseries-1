import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getPlans } from "@/lib/mobile/catalog";

export const GET = mobileRoute(async (request) => {
  await authenticate(request);
  return getPlans();
});
