import { MobileApiError, mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { enrollInMockTest } from "@/lib/live-cbt";

/** Live CBT enrollment (lib/live-cbt.ts — same window/access rules as web). Never starts an attempt. */
export const POST = mobileRoute<{ kind: string; id: string }>(async (request, { kind, id }) => {
  const student = await authenticate(request);
  if (kind.toUpperCase() !== "LIVE") throw new MobileApiError("VALIDATION", "Only Live CBTs take enrollment.", 400);
  return { status: await enrollInMockTest(student.id, id) };
});
