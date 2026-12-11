import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { listSaved } from "@/lib/mobile/study";

/** Web Saved Questions (lib/student-data getSavedQuestions: answer key only when revealable). */
export const GET = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return listSaved(student.id, new URL(request.url).searchParams.get("examId"));
});
