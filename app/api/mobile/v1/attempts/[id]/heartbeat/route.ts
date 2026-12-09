import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { heartbeat } from "@/lib/mobile/cbt";

export const POST = mobileRoute<{ id: string }>(async (request, { id }) => heartbeat(await authenticate(request), id));
