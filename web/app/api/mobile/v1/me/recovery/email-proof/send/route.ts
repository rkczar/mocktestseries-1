import { mobileRoute, readJson } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { recoverySendEmailProof } from "@/lib/mobile/account-security";
import { recoveryIdSchema } from "@/lib/mobile/account-schemas";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request, { allowUnverified: true });
  return recoverySendEmailProof(request, student, (await readJson(request, recoveryIdSchema)).requestId);
});
