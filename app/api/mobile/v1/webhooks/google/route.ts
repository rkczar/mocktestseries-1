import { mobileRoute } from "@/lib/mobile/http";
import { handleGoogleNotification } from "@/lib/mobile/store";

/** Google Play RTDN (Pub/Sub push). Disabled (403) until store purchases are enabled. */
export const POST = mobileRoute(async (request) => handleGoogleNotification(request), { skipVersionGate: true });
