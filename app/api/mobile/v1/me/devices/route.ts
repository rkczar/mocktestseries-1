import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { listDevices } from "@/lib/mobile/catalog";

export const GET = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return listDevices(student.id, student.deviceId);
});
