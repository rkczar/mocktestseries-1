import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getAttempt } from "@/lib/mobile/cbt";

// No 426 here: a student mid-exam on an old app version must be able to finish (QA4-3).
export const GET = mobileRoute<{ id: string }>(async (request, { id }) => getAttempt(await authenticate(request), id), { skipVersionGate: true });
