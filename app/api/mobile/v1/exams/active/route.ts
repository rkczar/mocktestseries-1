import { mobileRoute, readJson } from "@/lib/mobile/http";
import { activeExamSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { setActiveExam } from "@/lib/mobile/catalog";

export const PUT = mobileRoute(async (request) => {
  const student = await authenticate(request);
  return setActiveExam(student.id, (await readJson(request, activeExamSchema)).examId);
});
