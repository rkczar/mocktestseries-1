import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { startUpload } from "@/lib/ai-import/vault-documents";
import { vaultApiError } from "@/app/api/admin/vault/documents/errors";

/** Starts a resumable upload of one original file. Returns its stable id and the chunk plan. */
export async function POST(request: NextRequest) {
  try {
    const session = await requirePermission(PERMISSIONS.AI_IMPORTER_USE);
    const body = (await request.json().catch(() => ({}))) as { name?: unknown; size?: unknown };
    return NextResponse.json(await startUpload({ actorId: session.user.id!, name: body.name, size: body.size }));
  } catch (error) {
    return vaultApiError(error, "start the upload");
  }
}
