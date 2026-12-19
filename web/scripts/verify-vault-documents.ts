/**
 * Original Paper Vault — general original files (lib/ai-import/vault-documents.ts).
 * SCRATCH ONLY: needs DATABASE_URL = an mts_* scratch DB and AI_IMPORT_VAULT_DIR = a scratch folder.
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-vault-documents.ts all [bigFixture.pdf]
 *   … phase1 <fixture>   (uploads half, then the process exits = "server restart")
 *   … phase2 <fixture>   (a NEW process resumes from the chunks on disk and finishes)
 */
import { createHash } from "node:crypto";
import { readFileSync, existsSync, writeFileSync, appendFileSync, statSync, openSync, readSync, closeSync } from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { CHUNK_BYTES } from "@/lib/ai-import/config";
import { vaultDownload, vaultPath, vaultRoot } from "@/lib/ai-import/vault";
import { referenceKeysInUse } from "@/lib/ai-import/reference-keys";
import * as V from "@/lib/ai-import/vault-documents";

if (!/\/mts_[a-z0-9_]+(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("Refusing: DATABASE_URL must be an mts_* scratch database.");
if (!process.env.AI_IMPORT_VAULT_DIR || process.env.AI_IMPORT_VAULT_DIR.startsWith("/var/")) throw new Error("Refusing: AI_IMPORT_VAULT_DIR must be a scratch folder.");

let fails = 0;
const check = (name: string, ok: boolean, info: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` — ${JSON.stringify(info)}`}`);
};
const rejects = async (name: string, fn: () => Promise<unknown>, status: number, re?: RegExp) => {
  try {
    await fn();
    check(name, false, "did not throw");
  } catch (e) {
    check(name, e instanceof V.VaultDocumentError && e.status === status && (!re || re.test(e.message)), e instanceof Error ? `${(e as V.VaultDocumentError).status} ${e.message}` : e);
  }
};
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const fileSha = (p: string) => {
  const h = createHash("sha256");
  const fd = openSync(p, "r");
  const buf = Buffer.alloc(CHUNK_BYTES);
  for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0; ) h.update(buf.subarray(0, n));
  closeSync(fd);
  return h.digest("hex");
};
const chunkOf = (p: string, i: number) => {
  const fd = openSync(p, "r");
  const buf = Buffer.alloc(CHUNK_BYTES);
  const n = readSync(fd, buf, 0, CHUNK_BYTES, i * CHUNK_BYTES);
  closeSync(fd);
  return buf.subarray(0, n);
};
async function sendChunks(id: string, actorId: string, p: string, idx: number[]) {
  for (const i of idx) {
    const b = chunkOf(p, i);
    await V.putChunk({ id, actorId, index: i, sha256: sha(b), bytes: b });
  }
}

// A tiny real one-page PDF (pdfinfo reads it; trailing bytes after %%EOF are tolerated).
const MINI_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
  "latin1"
);

async function actor() {
  const a = await prisma.adminUser.findFirst({ where: { username: "vault-verify" } });
  if (a) return a.id;
  const role = (await prisma.role.findFirst()) ?? (await prisma.role.create({ data: { name: "FULL_ADMIN" } }));
  return (await prisma.adminUser.create({ data: { name: "Vault Verify", username: "vault-verify", passwordHash: "x", roleId: role.id } as never })).id;
}

async function uploadAll(actorId: string, name: string, p: string) {
  const s = await V.startUpload({ actorId, name, size: statSync(p).size });
  await sendChunks(s.id, actorId, p, Array.from({ length: s.chunks }, (_, i) => i));
  return { id: s.id, r: await V.completeUpload({ id: s.id, actorId }) };
}

async function main() {
  const [mode, bigArg] = process.argv.slice(2);
  const dir = path.join(vaultRoot(), "..", "fixtures");
  (await import("node:fs")).mkdirSync(dir, { recursive: true });
  const actorId = await actor();
  const stateFile = path.join(dir, "resume-state.json");

  if (mode === "phase1" || mode === "phase2") {
    const fx = bigArg;
    if (mode === "phase1") {
      const s = await V.startUpload({ actorId, name: "resume-test.pdf", size: statSync(fx).size });
      const half = Math.floor(s.chunks / 2);
      await sendChunks(s.id, actorId, fx, Array.from({ length: half }, (_, i) => i));
      writeFileSync(stateFile, JSON.stringify({ id: s.id }));
      check("phase1: half the chunks stored, process exits mid-upload", (await V.uploadStatus(s.id, actorId)).received.length === half);
    } else {
      const { id } = JSON.parse(readFileSync(stateFile, "utf8")) as { id: string };
      const st = await V.uploadStatus(id, actorId);
      check("phase2 (new process): upload still UPLOADING with the earlier chunks", st.status === "UPLOADING" && st.received.length === Math.floor(st.chunks / 2), st);
      const missing = Array.from({ length: st.chunks }, (_, i) => i).filter((i) => !st.received.includes(i));
      await sendChunks(id, actorId, fx, missing);
      const r = await V.completeUpload({ id, actorId });
      check("phase2: resumed upload completes with the right SHA-256", r.ok && r.sha256 === fileSha(fx), r);
    }
    await prisma.$disconnect();
    process.exit(fails ? 1 : 0);
  }

  // 1. Small PDF
  const small = path.join(dir, "small.pdf");
  writeFileSync(small, MINI_PDF);
  const a = await uploadAll(actorId, "Small Paper.pdf", small);
  check("1 small PDF stored", a.r.ok && a.r.sha256 === sha(MINI_PDF) && a.r.pageCount === 1, a.r);
  const docA = await prisma.vaultDocument.findUniqueOrThrow({ where: { id: a.id } });
  check("1 stored bytes identical to upload", sha(readFileSync(vaultPath(docA.storageKey!))) === sha(MINI_PDF) && docA.bytes === MINI_PDF.length);
  check("1 stored outside public folders, mode 600", !vaultPath(docA.storageKey!).includes("/public/") && (statSync(vaultPath(docA.storageKey!)).mode & 0o077) === 0);

  // 2. Large file (memory stays bounded: chunks are ≤ 8 MB, assembly and hashing are streamed)
  const big = bigArg ?? path.join(dir, "big.pdf");
  if (!bigArg && !existsSync(big)) {
    writeFileSync(big, MINI_PDF);
    const block = Buffer.alloc(16 * 1024 * 1024);
    for (let i = 0; i < 25; i++) appendFileSync(big, block.fill(i + 1)); // 400 MB + header
  }
  const rssBefore = process.memoryUsage().rss;
  let peak = rssBefore;
  const t = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 50);
  const t0 = Date.now();
  const b = await uploadAll(actorId, path.basename(big), big);
  clearInterval(t);
  check(`2 large file (${(statSync(big).size / 1024 ** 2).toFixed(0)} MB) stored with matching SHA-256 in ${((Date.now() - t0) / 1000).toFixed(1)} s`, b.r.ok && b.r.sha256 === fileSha(big), b.r);
  check(`2 RSS growth stays far below the file size (peak +${((peak - rssBefore) / 1024 ** 2).toFixed(0)} MB)`, peak - rssBefore < 150 * 1024 ** 2);
  check("2 page count read from the large PDF", b.r.ok && b.r.pageCount === 1, b.r);

  // 4. Invalid / incomplete chunks
  const c = await V.startUpload({ actorId, name: "chunks.pdf", size: CHUNK_BYTES + 10 });
  const c0 = Buffer.alloc(CHUNK_BYTES, 7);
  c0.write("%PDF-1.4");
  await rejects("4 chunk with a wrong checksum rejected", () => V.putChunk({ id: c.id, actorId, index: 0, sha256: "0".repeat(64), bytes: c0 }), 422, /checksum/);
  await rejects("4 chunk without a checksum rejected", () => V.putChunk({ id: c.id, actorId, index: 0, sha256: null, bytes: c0 }), 400);
  await rejects("4 chunk of the wrong size rejected", () => V.putChunk({ id: c.id, actorId, index: 1, sha256: sha(Buffer.alloc(5)), bytes: Buffer.alloc(5) }), 422, /size/);
  await rejects("4 chunk index out of range rejected", () => V.putChunk({ id: c.id, actorId, index: 2, sha256: sha(Buffer.alloc(10)), bytes: Buffer.alloc(10) }), 400);
  await V.putChunk({ id: c.id, actorId, index: 0, sha256: sha(c0), bytes: c0 });
  await rejects("4 complete with a missing part refused", () => V.completeUpload({ id: c.id, actorId }), 409, /not arrived/);
  await V.putChunk({ id: c.id, actorId, index: 0, sha256: sha(c0), bytes: c0 });
  check("4 re-sending a chunk is idempotent", (await V.uploadStatus(c.id, actorId)).received.join() === "0");
  const other = (await prisma.adminUser.create({ data: { name: "Other", username: `vault-other-${Date.now()}`, passwordHash: "x", roleId: (await prisma.adminUser.findUniqueOrThrow({ where: { id: actorId } })).roleId } as never })).id;
  await rejects("8 another admin cannot write into someone's upload", () => V.putChunk({ id: c.id, actorId: other, index: 0, sha256: sha(c0), bytes: c0 }), 404);

  // Type checks by content
  const fake = path.join(dir, "fake.pdf");
  writeFileSync(fake, "not a pdf at all");
  const f = await uploadAll(actorId, "fake.pdf", fake);
  check("content not matching .pdf is rejected and recorded", !f.r.ok && (await prisma.vaultDocument.findUniqueOrThrow({ where: { id: f.id } })).status === "REJECTED", f.r);
  await rejects("disallowed extension (.exe) refused", () => V.startUpload({ actorId, name: "x.exe", size: 10 }), 400);
  await rejects("macro file (.docm) refused", () => V.startUpload({ actorId, name: "x.docm", size: 10 }), 400);
  await rejects("path-like name refused", () => V.startUpload({ actorId, name: "../../etc/passwd.pdf", size: 10 }), 400);
  check("magic: docx(PK) ok, doc(OLE) ok, png ok, csv with NUL rejected", V.magicMismatch("docx", Buffer.from("PK\x03\x04rest", "latin1")) === null && V.magicMismatch("doc", Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0])) === null && V.magicMismatch("png", Buffer.from([0x89, 0x50, 0x4e, 0x47])) === null && V.magicMismatch("csv", Buffer.from([0x61, 0, 0x62])) !== null);

  // 5. SHA-256 integrity
  check("5 verifyDocument: intact file matches", (await V.verifyDocument(a.id)).ok);

  // 6. Rename changes metadata only
  const before = sha(readFileSync(vaultPath(docA.storageKey!)));
  await V.renameDocument({ id: a.id, actorId, displayName: "CMS 2024 Paper I — scanned" });
  const renamed = await prisma.vaultDocument.findUniqueOrThrow({ where: { id: a.id } });
  check("6 rename: display name changed, original name/bytes/sha unchanged", renamed.displayName === "CMS 2024 Paper I — scanned" && renamed.originalName === "Small Paper.pdf" && renamed.storageKey === docA.storageKey && sha(readFileSync(vaultPath(docA.storageKey!))) === before);
  await rejects("6 empty display name refused", () => V.renameDocument({ id: a.id, actorId, displayName: "  " }), 400);

  // 7. Download = exact original bytes, streamed, attachment
  const res = await vaultDownload(renamed.storageKey!, renamed.mime, "CMS 2024 Paper I — scanned.pdf");
  const got = Buffer.from(await res.arrayBuffer());
  check("7 download returns the exact original bytes", sha(got) === sha(MINI_PDF) && res.headers.get("content-length") === String(MINI_PDF.length));
  check("7 download headers: attachment, no-store, nosniff, UTF-8 name", /attachment/.test(res.headers.get("content-disposition") ?? "") && /filename\*=UTF-8''CMS%202024/.test(res.headers.get("content-disposition") ?? "") && res.headers.get("cache-control") === "private, no-store" && res.headers.get("x-content-type-options") === "nosniff");
  const resolved = await V.resolveVaultDocument(a.id);
  check("stable file id resolves to the exact original for later jobs", !!resolved && sha(readFileSync(resolved.path)) === renamed.sha256);

  // 9. Disk space
  process.env.VAULT_MIN_FREE_GB = "500";
  await rejects("9 upload refused when it would cut into the free-space reserve", () => V.startUpload({ actorId, name: "x.pdf", size: 10 }), 507, /free disk space/);
  delete process.env.VAULT_MIN_FREE_GB;
  process.env.VAULT_MAX_FILE_MB = "1";
  await rejects("configurable max size enforced server-side", () => V.startUpload({ actorId, name: "x.pdf", size: 2 * 1024 * 1024 }), 413);
  delete process.env.VAULT_MAX_FILE_MB;

  // Shared bytes: identical content uploaded twice is stored once; delete keeps bytes still in use.
  const twin = await uploadAll(actorId, "twin.pdf", small);
  const twinDoc = await prisma.vaultDocument.findUniqueOrThrow({ where: { id: twin.id } });
  check("identical upload shares one stored file", twinDoc.storageKey === docA.storageKey);
  check("importer deletion paths see vault keys as in use", (await referenceKeysInUse(prisma, [docA.storageKey!])).has(docA.storageKey!));
  const d1 = await V.deleteDocument({ id: twin.id, actorId });
  check("delete of one copy keeps the shared bytes", !d1.bytesRemoved && existsSync(vaultPath(docA.storageKey!)));
  const d2 = await V.deleteDocument({ id: a.id, actorId });
  check("delete of the last copy removes the bytes, keeps the row as DELETED", d2.bytesRemoved && !existsSync(vaultPath(docA.storageKey!)) && (await prisma.vaultDocument.findUniqueOrThrow({ where: { id: a.id } })).status === "DELETED");
  await rejects("deleted file cannot be renamed", () => V.renameDocument({ id: a.id, actorId, displayName: "x" }), 404);
  check("history is recorded in the audit log", (await prisma.auditLog.count({ where: { entityType: "VaultDocument", entityId: a.id } })) >= 4);

  // 5b. Corruption on disk is detected
  const bigDoc = await prisma.vaultDocument.findUniqueOrThrow({ where: { id: b.id } });
  const fd = openSync(vaultPath(bigDoc.storageKey!), "r+");
  (await import("node:fs")).writeSync(fd, Buffer.from("X"), 0, 1, 100);
  closeSync(fd);
  check("5 verifyDocument detects a corrupted stored file", !(await V.verifyDocument(b.id)).ok);

  await prisma.$disconnect();
  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  process.exit(fails ? 1 : 0);
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
