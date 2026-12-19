import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { deleteDocument, renameDocument, uploadStatus } from "@/lib/ai-import/vault-documents";
import { vaultApiError } from "@/app/api/admin/vault/documents/errors";

type Ctx = { params: Promise<{ id: string }> };

/** Upload progress for resuming: which chunks the server already holds (uploader only). */
export async function GET(_request: NextRequest, { params }: Ctx) {
  try {
    const session = await requirePermission(PERMISSIONS.AI_IMPORTER_USE);
    return NextResponse.json(await uploadStatus((await params).id, session.user.id!));
  } catch (error) {
    return vaultApiError(error, "read the upload");
  }
}

/** Renames the display name only; the stored bytes never change. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const session = await requirePermission(PERMISSIONS.AI_IMPORTER_USE);
    const body = (await request.json().catch(() => ({}))) as { displayName?: unknown };
    return NextResponse.json(await renameDocument({ id: (await params).id, actorId: session.user.id!, displayName: body.displayName }));
  } catch (error) {
    return vaultApiError(error, "rename the file");
  }
}

/** Deletes a file (managers only). Shared bytes are kept. */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  try {
    const session = await requirePermission(PERMISSIONS.AI_IMPORTER_MANAGE);
    return NextResponse.json(await deleteDocument({ id: (await params).id, actorId: session.user.id! }));
  } catch (error) {
    return vaultApiError(error, "delete the file");
  }
}
