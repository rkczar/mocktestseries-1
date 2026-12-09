import { mobileRoute } from "@/lib/mobile/http";
import { handleAppleNotification } from "@/lib/mobile/store";

/** App Store Server Notifications v2. Disabled (403) until store purchases are enabled. */
export const POST = mobileRoute(async (request) => handleAppleNotification(request), { skipVersionGate: true });
