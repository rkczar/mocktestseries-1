import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getAnalytics } from "@/lib/mobile/study";

/** Web /student/analytics (getStudentAnalytics + Ranking & Progress for one enrolled exam). */
export const GET = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return getAnalytics(student.id, new URL(request.url).searchParams.get("examId"));
});
