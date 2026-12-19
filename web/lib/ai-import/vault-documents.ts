import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, stat, statfs, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { AiImportFileStatus, VaultDocumentStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { CHUNK_BYTES } from "@/lib/ai-import/config";
import { VAULT_FILES_LOCK, VAULT_TX } from "@/lib/ai-import/jobs";
import { pdfInfo } from "@/lib/ai-import/pdf";
import { referenceKeysInUse } from "@/lib/ai-import/reference-keys";
import { adoptFile, removeVaultDir, sha256Hex, tmpDir, vaultPath, vaultRoot } from "@/lib/ai-import/vault";

/**
 * Original Paper Vault — general original files (Phase 1 of the bulk PDF work). Any permitted type, uploaded
 * in resumable 8 MB chunks (each checked by SHA-256), assembled on disk (never held in memory), hashed and
 * stored byte-for-byte in the private vault's content-addressed files/ area. Nothing is OCR'd, compressed or
 * rewritten. The row id is the stable reference a later processing job uses (resolveVaultDocument).
 */

export class VaultDocumentError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const envNumber = (name: string, fallback: number, min: number, max: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.min(max, Math.max(min, v)) : fallback;
};

/** Server-side limits (env-configurable). The size columns are 32-bit, so one file stays under 2 GB. */
export function vaultDocumentLimits() {
  return {
    maxFileMb: envNumber("VAULT_MAX_FILE_MB", 1024, 1, 2000),
    /** Uploads are refused when they would leave less than this free on the vault disk. */
    minFreeGb: envNumber("VAULT_MIN_FREE_GB", 5, 1, 500),
    chunkBytes: CHUNK_BYTES,
  };
}

export const VAULT_DOCUMENT_TYPES: Record<string, { mime: string; label: string }> = {
  pdf: { mime: "application/pdf", label: "PDF" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Word" },
  doc: { mime: "application/msword", label: "Word (old)" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", label: "Excel" },
  xls: { mime: "application/vnd.ms-excel", label: "Excel (old)" },
  csv: { mime: "text/csv", label: "CSV" },
  pptx: { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", label: "PowerPoint" },
  ppt: { mime: "application/vnd.ms-powerpoint", label: "PowerPoint (old)" },
  zip: { mime: "application/zip", label: "ZIP" },
  png: { mime: "image/png", label: "PNG" },
  jpg: { mime: "image/jpeg", label: "JPG" },
  jpeg: { mime: "image/jpeg", label: "JPG" },
  txt: { mime: "text/plain", label: "Text" },
  md: { mime: "text/markdown", label: "Markdown" },
};

export function extOf(name: string): string {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name.trim());
  return m ? m[1].toLowerCase() : "";
}

/** Display / file names: 1–200 characters, no control characters or path separators. */
export function checkName(raw: unknown, what = "The file name"): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) throw new VaultDocumentError(`${what} is empty.`);
  if (name.length > 200) throw new VaultDocumentError(`${what} is longer than 200 characters.`);
  if (/[\u0000-\u001f\u007f/\\]/.test(name)) throw new VaultDocumentError(`${what} contains control characters or slashes.`);
  return name;
}

const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** Content check of the first bytes against the declared extension (null = matches). */
export function magicMismatch(ext: string, head: Buffer): string | null {
  const starts = (b: Buffer | string) => head.subarray(0, typeof b === "string" ? b.length : b.length).equals(typeof b === "string" ? Buffer.from(b, "latin1") : b);
  const ok =
    ext === "pdf" ? head.subarray(0, 1024).includes(Buffer.from("%PDF-"))
    : ["docx", "xlsx", "pptx", "zip"].includes(ext) ? starts("PK\x03\x04") || starts("PK\x05\x06")
    : ["doc", "xls", "ppt"].includes(ext) ? starts(OLE)
    : ext === "png" ? starts(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    : ext === "jpg" || ext === "jpeg" ? starts(Buffer.from([0xff, 0xd8, 0xff]))
    : ["csv", "txt", "md"].includes(ext) ? !head.includes(0)
    : false;
  return ok ? null : `The file's content is not a valid .${ext} file.`;
}

/** Free bytes on the vault disk (for the unprivileged app user). */
export async function vaultDisk(): Promise<{ freeBytes: number; totalBytes: number }> {
  await mkdir(vaultRoot(), { recursive: true, mode: 0o700 });
  const s = await statfs(vaultRoot());
  return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
}

/** Refuses when storing `bytes` (twice: chunks + assembled file) would cut into the free-space reserve. */
async function checkSpace(bytes: number) {
  const { minFreeGb } = vaultDocumentLimits();
  const { freeBytes } = await vaultDisk();
  const need = 2 * bytes + minFreeGb * 1024 ** 3;
  if (freeBytes < need) throw new VaultDocumentError(`Not enough free disk space on the server: ${(freeBytes / 1024 ** 3).toFixed(1)} GB free, ${(need / 1024 ** 3).toFixed(1)} GB needed (twice the file plus the ${minFreeGb} GB reserve). Free space in the Storage Manager first.`, 507);
}

const audit = (actorId: string, action: string, id: string, metadata: object) => prisma.auditLog.create({ data: { actorId, action, entityType: "VaultDocument", entityId: id, metadata } });

export async function startUpload(input: { actorId: string; name: unknown; size: unknown }) {
  const name = checkName(input.name);
  const ext = extOf(name);
  if (!VAULT_DOCUMENT_TYPES[ext]) throw new VaultDocumentError(`".${ext || "?"}" files are not accepted. Allowed: ${Object.keys(VAULT_DOCUMENT_TYPES).join(", ")}.`);
  const size = Number(input.size);
  const { maxFileMb } = vaultDocumentLimits();
  if (!Number.isInteger(size) || size <= 0) throw new VaultDocumentError("The file is empty.");
  if (size > maxFileMb * 1024 * 1024) throw new VaultDocumentError(`The file is larger than the ${maxFileMb} MB limit.`, 413);
  await checkSpace(size);
  const doc = await prisma.vaultDocument.create({ data: { originalName: name, displayName: name, ext, declaredBytes: size, uploadedById: input.actorId } });
  await audit(input.actorId, "VAULT_DOCUMENT_UPLOAD_STARTED", doc.id, { name, size });
  return { id: doc.id, chunkBytes: CHUNK_BYTES, chunks: Math.ceil(size / CHUNK_BYTES) };
}

async function ownUpload(id: string, actorId: string) {
  const doc = await prisma.vaultDocument.findUnique({ where: { id } });
  if (!doc || doc.uploadedById !== actorId) throw new VaultDocumentError("Upload not found.", 404);
  if (doc.status !== VaultDocumentStatus.UPLOADING) throw new VaultDocumentError("This upload is no longer in progress.", 409);
  return doc;
}

const chunkCount = (declared: number) => Math.ceil(declared / CHUNK_BYTES);
const chunkSize = (declared: number, i: number) => (i === chunkCount(declared) - 1 ? declared - CHUNK_BYTES * i : CHUNK_BYTES);

/** Indices of the chunks already stored with the right size (what a resumed upload can skip). */
export async function receivedChunks(id: string, declared: number): Promise<number[]> {
  const dir = tmpDir(id);
  const out: number[] = [];
  for (const n of await readdir(dir).catch(() => [] as string[])) {
    const m = /^c(\d+)$/.exec(n);
    if (!m) continue;
    const i = Number(m[1]);
    if (i < chunkCount(declared) && (await stat(path.join(/* turbopackIgnore: true */ dir, n))).size === chunkSize(declared, i)) out.push(i);
  }
  return out.sort((a, b) => a - b);
}

/** Stores one chunk after checking its index, exact size and SHA-256. Idempotent; written atomically. */
export async function putChunk(input: { id: string; actorId: string; index: number; sha256: string | null; bytes: Buffer }) {
  const doc = await ownUpload(input.id, input.actorId);
  if (!Number.isInteger(input.index) || input.index < 0 || input.index >= chunkCount(doc.declaredBytes)) throw new VaultDocumentError("Invalid chunk index.");
  if (input.bytes.length !== chunkSize(doc.declaredBytes, input.index)) throw new VaultDocumentError("Chunk size does not match the declared file size.", 422);
  if (!input.sha256 || !/^[0-9a-f]{64}$/.test(input.sha256)) throw new VaultDocumentError("The chunk checksum is missing.");
  if (sha256Hex(input.bytes) !== input.sha256) throw new VaultDocumentError("The chunk arrived damaged (checksum mismatch). It will be sent again.", 422);
  const dir = tmpDir(doc.id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const target = path.join(/* turbopackIgnore: true */ dir, `c${input.index}`);
  const tmp = `${target}.part-${randomBytes(4).toString("hex")}`;
  await writeFile(tmp, input.bytes, { mode: 0o600 });
  await rename(tmp, target);
}

export async function uploadStatus(id: string, actorId: string) {
  const doc = await prisma.vaultDocument.findUnique({ where: { id } });
  if (!doc || doc.uploadedById !== actorId) throw new VaultDocumentError("Upload not found.", 404);
  return { id: doc.id, status: doc.status, declaredBytes: doc.declaredBytes, chunkBytes: CHUNK_BYTES, chunks: chunkCount(doc.declaredBytes), received: doc.status === VaultDocumentStatus.UPLOADING ? await receivedChunks(doc.id, doc.declaredBytes) : [] };
}

/** Assembles the chunks on disk, verifies size + content type, stores the file and records its SHA-256. */
export async function completeUpload(input: { id: string; actorId: string }) {
  const doc = await ownUpload(input.id, input.actorId);
  const total = chunkCount(doc.declaredBytes);
  const missing = new Set(Array.from({ length: total }, (_, i) => i));
  for (const i of await receivedChunks(doc.id, doc.declaredBytes)) missing.delete(i);
  if (missing.size) throw new VaultDocumentError(`${missing.size} of ${total} parts have not arrived yet.`, 409);
  // One assembler at a time (PM2 runs two workers); a claim older than 15 minutes is a crashed attempt.
  const claimed = await prisma.vaultDocument.updateMany({ where: { id: doc.id, status: VaultDocumentStatus.UPLOADING, OR: [{ assemblingAt: null }, { assemblingAt: { lt: new Date(Date.now() - 15 * 60_000) } }] }, data: { assemblingAt: new Date() } });
  if (!claimed.count) throw new VaultDocumentError("This upload is already being finished.", 409);
  const dir = tmpDir(doc.id);
  const assembled = path.join(/* turbopackIgnore: true */ dir, `assembled-${randomBytes(4).toString("hex")}`);
  const refuse = async (reason: string) => {
    await prisma.vaultDocument.update({ where: { id: doc.id }, data: { status: VaultDocumentStatus.REJECTED, errorMessage: reason, assemblingAt: null } });
    await removeVaultDir("tmp", doc.id).catch(() => undefined);
    await audit(input.actorId, "VAULT_DOCUMENT_REJECTED", doc.id, { reason });
    return { ok: false as const, reason };
  };
  try {
    await checkSpace(doc.declaredBytes / 2); // the chunks are already on disk: only the assembled copy is new
    const out = await open(assembled, "wx", 0o600);
    try {
      for (let i = 0; i < total; i++) await out.write(await readFile(path.join(/* turbopackIgnore: true */ dir, `c${i}`)));
      await out.sync();
    } finally {
      await out.close();
    }
    if ((await stat(assembled)).size !== doc.declaredBytes) return await refuse("The upload is incomplete (size mismatch). Upload it again.");
    const fh = await open(assembled, "r");
    const head = Buffer.alloc(8192);
    const { bytesRead } = await fh.read(head, 0, head.length, 0).finally(() => fh.close());
    const bad = magicMismatch(doc.ext, head.subarray(0, bytesRead));
    if (bad) return await refuse(bad);
    let pageCount: number | null = null;
    if (doc.ext === "pdf") pageCount = await pdfInfo(assembled).then((i) => i.pages || null, () => null); // encrypted/damaged PDFs are still kept as originals
    const stored = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${VAULT_FILES_LOCK}::bigint)`;
      const adopted = await adoptFile(assembled, "files", doc.ext);
      await tx.vaultDocument.update({ where: { id: doc.id }, data: { status: VaultDocumentStatus.UPLOADED, bytes: adopted.bytes, sha256: adopted.sha256, storageKey: adopted.key, mime: VAULT_DOCUMENT_TYPES[doc.ext].mime, pageCount, uploadedAt: new Date(), assemblingAt: null, errorMessage: null } });
      return adopted;
    }, VAULT_TX);
    await removeVaultDir("tmp", doc.id).catch(() => undefined);
    await audit(input.actorId, "VAULT_DOCUMENT_UPLOADED", doc.id, { name: doc.originalName, bytes: stored.bytes, sha256: stored.sha256, pageCount, deduplicated: !stored.created });
    return { ok: true as const, id: doc.id, sha256: stored.sha256, bytes: stored.bytes, pageCount };
  } catch (e) {
    await unlink(assembled).catch(() => undefined);
    await prisma.vaultDocument.updateMany({ where: { id: doc.id, status: VaultDocumentStatus.UPLOADING }, data: { assemblingAt: null } });
    throw e;
  }
}

export async function renameDocument(input: { id: string; actorId: string; displayName: unknown }) {
  const displayName = checkName(input.displayName, "The display name");
  const doc = await prisma.vaultDocument.findUnique({ where: { id: input.id }, select: { displayName: true, status: true } });
  if (!doc || doc.status === VaultDocumentStatus.DELETED) throw new VaultDocumentError("File not found.", 404);
  await prisma.vaultDocument.update({ where: { id: input.id }, data: { displayName } });
  await audit(input.actorId, "VAULT_DOCUMENT_RENAMED", input.id, { from: doc.displayName, to: displayName });
  return { displayName };
}

/**
 * Deletes a file: the row is kept as DELETED (history); the bytes are removed only when no other vault
 * file, importer original or reference paper shares them (content-addressed storage).
 */
export async function deleteDocument(input: { id: string; actorId: string }) {
  let aside: string | null = null;
  let from: string | null = null;
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${VAULT_FILES_LOCK}::bigint)`;
    const doc = await tx.vaultDocument.findUnique({ where: { id: input.id } });
    if (!doc || doc.status === VaultDocumentStatus.DELETED) throw new VaultDocumentError("File not found.", 404);
    if (doc.assemblingAt && doc.assemblingAt > new Date(Date.now() - 15 * 60_000)) throw new VaultDocumentError("This upload is being finished. Try again in a minute.", 409);
    await tx.vaultDocument.update({ where: { id: doc.id }, data: { status: VaultDocumentStatus.DELETED, deletedAt: new Date() } });
    let bytesRemoved = false;
    if (doc.storageKey) {
      const shared = (await tx.aiImportFile.count({ where: { storageKey: doc.storageKey, status: { not: AiImportFileStatus.PURGED } } })) + (await referenceKeysInUse(tx, [doc.storageKey])).size;
      if (!shared) {
        from = vaultPath(doc.storageKey);
        aside = path.join(/* turbopackIgnore: true */ path.dirname(/* turbopackIgnore: true */ from), `.removing-${randomBytes(6).toString("hex")}`);
        await rename(from, aside).catch((e: NodeJS.ErrnoException) => {
          aside = null;
          if (e.code !== "ENOENT") throw e;
        });
        bytesRemoved = true;
      }
    }
    return { doc, bytesRemoved };
  }, VAULT_TX).catch(async (e) => {
    if (aside && from) await rename(aside, from).catch(() => undefined);
    throw e;
  });
  if (aside) await unlink(aside).catch((e) => console.error(`[vault] deleted file bytes left at ${aside}: ${e instanceof Error ? e.message : e}`));
  await removeVaultDir("tmp", result.doc.id).catch(() => undefined);
  await audit(input.actorId, "VAULT_DOCUMENT_DELETED", result.doc.id, { name: result.doc.displayName, sha256: result.doc.sha256, bytesRemoved: result.bytesRemoved });
  return { bytesRemoved: result.bytesRemoved };
}

/** Re-hashes the stored file and compares it with the recorded SHA-256 (streamed). */
export async function verifyDocument(id: string) {
  const doc = await prisma.vaultDocument.findUnique({ where: { id }, select: { storageKey: true, sha256: true, status: true } });
  if (!doc?.storageKey || doc.status !== VaultDocumentStatus.UPLOADED) throw new VaultDocumentError("File not found.", 404);
  const hash = createHash("sha256");
  const { createReadStream } = await import("node:fs");
  for await (const c of createReadStream(vaultPath(doc.storageKey))) hash.update(c as Buffer);
  const actual = hash.digest("hex");
  return { ok: actual === doc.sha256, expected: doc.sha256, actual };
}

/**
 * Stable server-side reference for later processing jobs: the exact original's absolute path + facts.
 * Never send `path` to a browser.
 */
export async function resolveVaultDocument(id: string) {
  const doc = await prisma.vaultDocument.findUnique({ where: { id } });
  if (!doc?.storageKey || doc.status !== VaultDocumentStatus.UPLOADED) return null;
  return { id: doc.id, path: vaultPath(doc.storageKey), sha256: doc.sha256!, bytes: doc.bytes, ext: doc.ext, mime: doc.mime, pageCount: doc.pageCount, displayName: doc.displayName, originalName: doc.originalName };
}
