import { mobileRoute, readJson } from "@/lib/mobile/http";
import { saveAnswersSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { saveAnswers } from "@/lib/mobile/cbt";

export const POST = mobileRoute<{ id: string }>(async (request, { id }) => {
  const student = await authenticate(request);
  return saveAnswers(student, id, (await readJson(request, saveAnswersSchema)).changes);
});
