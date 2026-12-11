import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getDashboard } from "@/lib/mobile/catalog";
import { dashboardLayoutField } from "@/lib/mobile/dashboard-parity";

export const GET = mobileRoute(async (request) => {
  const student = await authenticate(request);
  const [dash, layout] = await Promise.all([getDashboard(student.id, new URL(request.url).searchParams.get("examId")), dashboardLayoutField()]);
  return { ...dash, ...layout };
});
