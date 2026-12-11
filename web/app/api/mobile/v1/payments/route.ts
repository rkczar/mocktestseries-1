import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { paymentHistory } from "@/lib/mobile/dashboard-parity";

export const GET = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return paymentHistory(student.id);
});
