import { mobileRoute, readJson } from "@/lib/mobile/http";
import { submitSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { submit } from "@/lib/mobile/cbt";

// No 426 here: a student mid-exam on an old app version must be able to finish (QA4-3).
export const POST = mobileRoute<{ id: string }>(async (request, { id }) => {
  const student = await authenticate(request);
  const body = await readJson(request, submitSchema);
  return submit(student, id, body.submissionId, body.changes);
}, { skipVersionGate: true });
