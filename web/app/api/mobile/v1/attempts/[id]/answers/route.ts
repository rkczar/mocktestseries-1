import { mobileRoute, readJson } from "@/lib/mobile/http";
import { saveAnswersSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { saveAnswers } from "@/lib/mobile/cbt";

// No 426 here: a student mid-exam on an old app version must be able to finish (QA4-3).
export const POST = mobileRoute<{ id: string }>(async (request, { id }) => {
  const student = await authenticate(request);
  return saveAnswers(student, id, (await readJson(request, saveAnswersSchema)).changes);
}, { skipVersionGate: true });
