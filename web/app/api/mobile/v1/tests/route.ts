import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { listTests } from "@/lib/mobile/catalog";
import { testKindSchema } from "@/lib/mobile/schemas";

export const GET = mobileRoute(async (request) => {
  const student = await authenticate(request);
  const q = new URL(request.url).searchParams;
  const kind = q.get("kind") ? testKindSchema.parse(q.get("kind")) : null;
  return { tests: await listTests(student.id, q.get("examId"), kind) };
});
