import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { recoveryState } from "@/lib/mobile/account-security";

export const dynamic = "force-dynamic";

/** Same restricted session as the website verify-mobile page (unverified students allowed). */
export const GET = mobileRoute(async (request) => recoveryState(await authenticate(request, { allowUnverified: true })));
