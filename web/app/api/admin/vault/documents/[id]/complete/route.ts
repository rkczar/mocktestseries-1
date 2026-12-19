import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { completeUpload } from "@/lib/ai-import/vault-documents";
import { vaultApiError } from "@/app/api/admin/vault/documents/errors";

/** Assembles the chunks on disk, verifies size and type, stores the original and returns its SHA-256. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requirePermission(PERMISSIONS.AI_IMPORTER_USE);
    const result = await completeUpload({ id: (await params).id, actorId: session.user.id! });
    return NextResponse.json(result, { status: result.ok ? 200 : 422 });
  } catch (error) {
    return vaultApiError(error, "finish the upload");
  }
}
