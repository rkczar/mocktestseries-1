import { NextRequest, NextResponse } from "next/server";
import { requirePermission, UnauthorizedError } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { vaultDownload } from "@/lib/ai-import/vault";

/** Original uploaded file from the private vault — admins only, never cached, never public. Streamed (large files). */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  try {
    await requirePermission(PERMISSIONS.AI_IMPORTER_VIEW);
    const { fileId } = await params;
    const f = await prisma.aiImportFile.findUnique({ where: { id: fileId }, select: { storageKey: true, mime: true, originalName: true, status: true } });
    if (!f?.storageKey || f.status === "PURGED") return NextResponse.json({ error: "Not found" }, { status: 404 });
    return await vaultDownload(f.storageKey, f.mime, f.originalName);
  } catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: error.message }, { status: 403 });
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
