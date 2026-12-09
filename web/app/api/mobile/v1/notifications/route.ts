import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getNotifications } from "@/lib/mobile/catalog";

export const GET = mobileRoute(async (request) => getNotifications((await authenticate(request)).id));
