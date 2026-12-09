import { mobileRoute, readJson } from "@/lib/mobile/http";
import { updateMeSchema } from "@/lib/mobile/schemas";
import { authenticate, loadStudentMe } from "@/lib/mobile/auth";
import { updateName } from "@/lib/mobile/account";

export const GET = mobileRoute(async (request) => {
  const student = await authenticate(request, { allowUnverified: true });
  return { student: await loadStudentMe(student.id) };
});

export const PATCH = mobileRoute(async (request) => {
  const student = await authenticate(request, { allowUnverified: true });
  return updateName(student, (await readJson(request, updateMeSchema)).name);
});
