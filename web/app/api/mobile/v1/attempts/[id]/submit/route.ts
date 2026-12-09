import { mobileRoute, readJson } from "@/lib/mobile/http";
import { submitSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { submit } from "@/lib/mobile/cbt";

export const POST = mobileRoute<{ id: string }>(async (request, { id }) => {
  const student = await authenticate(request);
  const body = await readJson(request, submitSchema);
  return submit(student, id, body.submissionId, body.changes);
});
