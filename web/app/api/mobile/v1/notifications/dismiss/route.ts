import { mobileRoute, readJson } from "@/lib/mobile/http";
import { dismissNotificationSchema } from "@/lib/mobile/parity-schemas";
import { authenticate } from "@/lib/mobile/auth";
import { dismissNotification } from "@/lib/mobile/dashboard-parity";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return dismissNotification(student.id, (await readJson(request, dismissNotificationSchema)).id);
});
