import { mobileRoute, readJson } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { questionIdSchema, setSavedSchema } from "@/lib/mobile/study-schemas";
import { setSaved } from "@/lib/mobile/study";

/** Bookmark / un-bookmark (web toggleSaveQuestionAction), idempotent. Allowed mid-test like the web player. */
export const PUT = mobileRoute<{ id: string }>(
  async (request, { id }) => {
    const student = await authenticate(request);
    const body = await readJson(request, setSavedSchema);
    return setSaved(student.id, questionIdSchema.parse(id), body.saved);
  },
  { skipVersionGate: true }
);
