import { NextRequest } from "next/server";
import { requirePermission } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { vaultDownload } from "@/lib/ai-import/vault";
import { VaultDocumentError } from "@/lib/ai-import/vault-documents";
import { vaultApiError } from "@/app/api/admin/vault/documents/errors";

/** The exact original bytes (streamed), named after the display name. Admins only, never cached. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission(PERMISSIONS.AI_IMPORTER_VIEW);
    const d = await prisma.vaultDocument.findUnique({ where: { id: (await params).id }, select: { storageKey: true, status: true, mime: true, displayName: true, ext: true } });
    if (!d?.storageKey || d.status !== "UPLOADED") throw new VaultDocumentError("Not found", 404);
    const name = d.displayName.toLowerCase().endsWith(`.${d.ext}`) ? d.displayName : `${d.displayName}.${d.ext}`;
    return await vaultDownload(d.storageKey, d.mime, name);
  } catch (error) {
    return vaultApiError(error, "download the file");
  }
}
