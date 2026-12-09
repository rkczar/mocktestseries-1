import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getEntitlements, resolveActiveExamId } from "@/lib/mobile/catalog";

export const GET = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return getEntitlements(student.id, await resolveActiveExamId(student.id));
});
