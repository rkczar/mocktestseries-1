import { mobileRoute } from "@/lib/mobile/http";
import { buildConfigResponse } from "@/lib/mobile/config";

export const dynamic = "force-dynamic";

/** GET /api/mobile/v1/config — no auth, never version-gated (it is how the app learns it must update). */
export const GET = mobileRoute(async () => buildConfigResponse(), { skipVersionGate: true });
