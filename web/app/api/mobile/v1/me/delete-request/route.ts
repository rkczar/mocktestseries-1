import { mobileRoute, readJson } from "@/lib/mobile/http";
import { deleteRequestSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { requestDeletion } from "@/lib/mobile/account";

export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request, { allowUnverified: true });
  return requestDeletion(student, (await readJson(request, deleteRequestSchema)).reason);
});
