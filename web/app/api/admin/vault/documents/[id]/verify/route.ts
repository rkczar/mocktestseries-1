import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { verifyDocument } from "@/lib/ai-import/vault-documents";
import { vaultApiError } from "@/app/api/admin/vault/documents/errors";

/** Re-hashes the stored file and compares it with the SHA-256 recorded at upload. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission(PERMISSIONS.AI_IMPORTER_VIEW);
    return NextResponse.json(await verifyDocument((await params).id));
  } catch (error) {
    return vaultApiError(error, "verify the file");
  }
}
