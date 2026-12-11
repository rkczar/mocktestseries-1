import { mobileRoute, readJson } from "@/lib/mobile/http";
import { startTrialSchema } from "@/lib/mobile/parity-schemas";
import { authenticate } from "@/lib/mobile/auth";
import { startTrial } from "@/lib/mobile/dashboard-parity";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return startTrial(student.id, (await readJson(request, startTrialSchema)).examId);
});
