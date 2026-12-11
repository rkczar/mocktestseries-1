import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getAccountSecurity } from "@/lib/mobile/account-security";

export const GET = mobileRoute(async (request) => getAccountSecurity(await authenticate(request)));
