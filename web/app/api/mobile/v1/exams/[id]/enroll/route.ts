import { MobileApiError, mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { listExams } from "@/lib/mobile/catalog";
import { enrollInExam, unenrollFromExam } from "@/lib/student-data";

export const POST = mobileRoute<{ id: string }>(async (request, { id }) => {
  const student = await authenticate(request);
  if (!(await enrollInExam(student.id, id))) throw new MobileApiError("NOT_FOUND", "Exam not found.", 404);
  return listExams(student.id);
});

/** Website unenrollExamAction: same unenrollFromExam (no extra rules; removing a never-enrolled exam is a no-op). */
export const DELETE = mobileRoute<{ id: string }>(async (request, { id }) => {
  const student = await authenticate(request);
  await unenrollFromExam(student.id, id);
  return listExams(student.id);
});
