import { mobileRoute, readJson } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { recoveryConfirmEmailProof } from "@/lib/mobile/account-security";
import { recoveryConfirmSchema } from "@/lib/mobile/account-schemas";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request, { allowUnverified: true });
  const body = await readJson(request, recoveryConfirmSchema);
  return recoveryConfirmEmailProof(student, body.requestId, body.code);
});
