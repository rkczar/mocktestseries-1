import { mobileRoute } from "@/lib/mobile/http";
import { authenticate } from "@/lib/mobile/auth";
import { getTestDetail } from "@/lib/mobile/catalog";
import { testKindSchema } from "@/lib/mobile/schemas";

export const GET = mobileRoute<{ kind: string; id: string }>(async (request, { kind, id }) => {
  const student = await authenticate(request);
  return getTestDetail(student.id, testKindSchema.parse(kind.toUpperCase()), id);
});
