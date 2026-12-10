import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { heartbeat } from "@/lib/mobile/cbt";

// No 426 here: a student mid-exam on an old app version must be able to finish (QA4-3).
export const POST = mobileRoute<{ id: string }>(async (request, { id }) => heartbeat(await authenticate(request), id), { skipVersionGate: true });
