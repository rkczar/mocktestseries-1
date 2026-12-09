import { mobileRoute, readJson } from "@/lib/mobile/http";
import { notificationsReadSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { markNotificationsRead } from "@/lib/mobile/catalog";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return markNotificationsRead(student.id, (await readJson(request, notificationsReadSchema)).ids);
});
