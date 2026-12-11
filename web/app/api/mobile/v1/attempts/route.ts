import { mobileRoute, readJson } from "@/lib/mobile/http";
import { startAttemptSchema } from "@/lib/mobile/schemas";
import { authenticate } from "@/lib/mobile/auth";
import { listAttempts, startAttempt } from "@/lib/mobile/cbt";

export const GET = mobileRoute(async (request) => {
  const student = await authenticate(request);
  const q = new URL(request.url).searchParams;
  return listAttempts(student.id, { examId: q.get("examId") ?? undefined, cursor: q.get("cursor") ?? undefined });
});

/** Start (or resume) — every gate runs inside lib/test-attempt.ts exactly as for the web Start. */
export const POST = mobileRoute(async (request) => {
  const student = await authenticate(request);
  const body = await readJson(request, startAttemptSchema);
  return startAttempt(student, body);
});
