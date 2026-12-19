import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { CHUNK_BYTES } from "@/lib/ai-import/config";
import { putChunk } from "@/lib/ai-import/vault-documents";
import { vaultApiError } from "@/app/api/admin/vault/documents/errors";

/** Receives one ≤ 8 MB part with its SHA-256 (header x-chunk-sha256). Idempotent per index: safe to retry. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string; index: string }> }) {
  try {
    const session = await requirePermission(PERMISSIONS.AI_IMPORTER_USE);
    const { id, index } = await params;
    if (Number(request.headers.get("content-length") ?? "0") > CHUNK_BYTES) return NextResponse.json({ error: "Chunk too large." }, { status: 413 });
    const bytes = Buffer.from(await request.arrayBuffer());
    if (bytes.length > CHUNK_BYTES) return NextResponse.json({ error: "Chunk too large." }, { status: 413 });
    await putChunk({ id, actorId: session.user.id!, index: Number(index), sha256: request.headers.get("x-chunk-sha256"), bytes });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return vaultApiError(error, "store the chunk");
  }
}
