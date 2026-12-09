import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getReview } from "@/lib/mobile/cbt";

export const GET = mobileRoute<{ id: string }>(async (request, { id }) => getReview(await authenticate(request), id));
