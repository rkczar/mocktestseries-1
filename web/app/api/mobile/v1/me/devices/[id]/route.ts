import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { listDevices } from "@/lib/mobile/catalog";
import { studentRemoveOwnDevice } from "@/lib/student-devices";

/** Same rule as the web profile: only when self-removal is on, never the current device, cooldown applies. */
export const DELETE = mobileRoute<{ id: string }>(async (request, { id }) => {
  const student = await authenticate(request);
  await studentRemoveOwnDevice(student.id, id, student.deviceId);
  return listDevices(student.id, student.deviceId);
});
