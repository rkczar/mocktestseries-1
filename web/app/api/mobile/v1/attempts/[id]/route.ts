import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getAttempt } from "@/lib/mobile/cbt";

export const GET = mobileRoute<{ id: string }>(async (request, { id }) => getAttempt(await authenticate(request), id));
