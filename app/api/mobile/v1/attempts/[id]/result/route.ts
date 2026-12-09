import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getResult } from "@/lib/mobile/cbt";

export const GET = mobileRoute<{ id: string }>(async (request, { id }) => getResult(await authenticate(request), id));
