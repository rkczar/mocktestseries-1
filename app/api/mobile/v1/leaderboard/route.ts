import { MobileApiError, mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getTestLeaderboard } from "@/lib/mobile/catalog";

export const GET = mobileRoute(async (request) => {
  const student = await authenticate(request);
  const q = new URL(request.url).searchParams;
  const kind = q.get("testKind");
  const id = q.get("testId");
  if (!kind || !id) throw new MobileApiError("VALIDATION", "testKind and testId are required.", 400);
  return getTestLeaderboard(student.id, kind.toUpperCase(), id);
});
