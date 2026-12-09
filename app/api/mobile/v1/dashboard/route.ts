import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getDashboard } from "@/lib/mobile/catalog";

export const GET = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return getDashboard(student.id, new URL(request.url).searchParams.get("examId"));
});
