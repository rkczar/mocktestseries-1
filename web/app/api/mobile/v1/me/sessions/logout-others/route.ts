import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { logoutOthers } from "@/lib/mobile/account-security";

/** Website logoutOtherSessionsAction: every other web + app session ends; this one stays. */
export const POST = mobileRoute(async (request) => logoutOthers(await authenticate(request)));
