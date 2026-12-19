/**
 * Bulk PDF Sorter — create ONE subject's import from a vault book manifest (one subject at a time, owner-approved).
 * The job is an ordinary importer job (analysis only; processing starts after the cost is confirmed; never auto-imported).
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/book-subject-import.ts <manifest.json> "<Subject>" <actorAdminId> [examName=NEET PG]
 *
 * manifest.json: { vaultDocumentId, sha256, subjects: [{ subject, pdfStart, pdfEnd }] } (pages verified against the PDF).
 * Every question gets its own exam / session / year from the book's printed headings; the job's exam only holds the job.
 */
import { readFileSync } from "node:fs";
import { prisma } from "@/lib/prisma";
import { createBookSubjectImport } from "@/lib/ai-import/book";

async function main() {
  const [file, subject, actorId, examName = "NEET PG"] = process.argv.slice(2);
  if (!file || !subject || !actorId) throw new Error('usage: book-subject-import.ts <manifest.json> "<Subject>" <actorAdminId> [examName]');
  const m = JSON.parse(readFileSync(file, "utf8")) as { vaultDocumentId: string; sha256: string; subjects: { subject: string; pdfStart: number; pdfEnd: number }[] };
  const s = m.subjects.find((x) => x.subject.toLowerCase() === subject.toLowerCase());
  if (!s) throw new Error(`"${subject}" is not in the manifest (${m.subjects.map((x) => x.subject).join(", ")}).`);
  const doc = await prisma.vaultDocument.findUnique({ where: { id: m.vaultDocumentId }, select: { sha256: true } });
  if (doc?.sha256 !== m.sha256) throw new Error("The vault file does not match the manifest's checksum.");
  const exam = await prisma.exam.findFirst({ where: { name: examName }, select: { id: true } });
  if (!exam) throw new Error(`Exam "${examName}" not found.`);
  // The subject of the existing taxonomy (never created here): exact name first, then the manifest name as a prefix.
  const links = await prisma.examSubject.findMany({ where: { examId: exam.id }, select: { subject: { select: { id: true, name: true } } } });
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z]/g, "");
  const subj = links.find((l) => norm(l.subject.name) === norm(s.subject)) ?? links.find((l) => norm(l.subject.name).startsWith(norm(s.subject).slice(0, 6)));
  if (!subj) throw new Error(`No subject matching "${s.subject}" is configured for ${examName}. Map it first; nothing was created.`);
  const r = await createBookSubjectImport({ actorId, vaultDocumentId: m.vaultDocumentId, subject: s.subject, pdfStart: s.pdfStart, pdfEnd: s.pdfEnd, examId: exam.id, subjectId: subj.subject.id });
  console.log(JSON.stringify({ ...r, subject: s.subject, taxonomySubject: subj.subject.name, pdfStart: s.pdfStart, pdfEnd: s.pdfEnd }));
  await prisma.$disconnect();
}
main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await prisma.$disconnect();
  process.exit(1);
});
