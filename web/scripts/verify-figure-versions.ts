/**
 * Image versions on a SCRATCH database: enhance → accept → restore → remove, history kept, candidates never attached
 * on their own, explanation pictures never shown with the question; optional one paid AI renewal (RENEW_AI=1).
 *   DATABASE_URL=<mts_* scratch> AI_IMPORT_VAULT_DIR=<scratch vault> npx tsx scripts/verify-figure-versions.ts <questionId> <adminId>
 */
import { prisma } from "@/lib/prisma";
import { decideFigureCandidate, renewFigure, restoreFigure, setFigure } from "@/lib/ai-import/review";
import { studentContent } from "@/lib/ai-import/adapter";
import type { ExtractedQuestion } from "@/lib/ai-import/types";

let fails = 0;
const check = (n: string, ok: boolean, info: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${n}${ok ? "" : ` — ${JSON.stringify(info)}`}`);
};

async function main() {
  const [questionId, actorId] = process.argv.slice(2);
  if (!/\/mts_[a-z0-9_]+(\?|$)/.test(process.env.DATABASE_URL ?? "") || (process.env.AI_IMPORT_VAULT_DIR ?? "/var/").startsWith("/var/")) throw new Error("Refusing: scratch mts_* database and a scratch vault only.");
  const attached = () => prisma.aiImportFigure.findMany({ where: { questionId }, orderBy: { createdAt: "asc" } });
  const before = await attached();
  const f = before.find((x) => x.owner === "STEM" && x.originalKey);
  if (!f) throw new Error("The question needs a STEM image.");

  const { candidateId } = await renewFigure({ figureId: f.id, actorId, mode: "ENHANCE", model: null });
  const cand = await prisma.aiImportFigure.findUniqueOrThrow({ where: { id: candidateId } });
  check("enhance makes a separate CANDIDATE, not attached", cand.mappingStatus === "CANDIDATE" && cand.questionId === null && cand.source === "ENHANCED");
  check("enhanced is larger than the original (2× Lanczos)", cand.width > f.width && cand.height > f.height, { o: [f.width, f.height], c: [cand.width, cand.height] });
  check("question images unchanged while a candidate waits", (await attached()).map((x) => x.id).join() === before.map((x) => x.id).join());

  await decideFigureCandidate(candidateId, actorId, true);
  const orig = await prisma.aiImportFigure.findUniqueOrThrow({ where: { id: f.id } });
  const acc = await prisma.aiImportFigure.findUniqueOrThrow({ where: { id: candidateId } });
  check("accept: candidate takes the original's place", acc.questionId === questionId && acc.owner === f.owner && acc.mappingStatus === "OK");
  check("accept: original kept (REPLACED) with history", orig.questionId === null && orig.mappingStatus === "REPLACED" && (orig.box as { history?: { detachedFrom?: string; replacedBy?: string } }).history?.replacedBy === candidateId && !!orig.originalKey);
  await decideFigureCandidate(candidateId, actorId, false).then(() => check("a decided version cannot be decided twice", false)).catch(() => check("a decided version cannot be decided twice", true));

  await restoreFigure(f.id, actorId);
  const back = await prisma.aiImportFigure.findUniqueOrThrow({ where: { id: f.id } });
  const off = await prisma.aiImportFigure.findUniqueOrThrow({ where: { id: candidateId } });
  check("restore (undo): original back in place", back.questionId === questionId && back.owner === f.owner && back.mappingStatus === "OK");
  check("restore: the replacement is kept in the history", off.questionId === null && off.mappingStatus === "REPLACED");

  await setFigure(f.id, actorId, "REMOVE", null);
  const removed = await prisma.aiImportFigure.findUniqueOrThrow({ where: { id: f.id } });
  check("Remove Image keeps the row and original (DETACHED, restorable)", removed.questionId === null && removed.mappingStatus === "DETACHED" && !!removed.originalKey && (removed.box as { history?: { detachedFrom?: string } }).history?.detachedFrom === questionId);
  await restoreFigure(f.id, actorId);
  check("removed image can be restored", (await prisma.aiImportFigure.findUniqueOrThrow({ where: { id: f.id } })).questionId === questionId);

  const { candidateId: d } = await renewFigure({ figureId: f.id, actorId, mode: "ENHANCE", model: null });
  await decideFigureCandidate(d, actorId, false);
  check("discard keeps the version (DISCARDED, not attached)", (await prisma.aiImportFigure.findUniqueOrThrow({ where: { id: d } })).mappingStatus === "DISCARDED");

  // Explanation pictures are review evidence only.
  const q = await prisma.aiImportQuestion.findUniqueOrThrow({ where: { id: questionId } });
  const fake = { ...f, id: "x-expl", owner: "EXPLANATION", mappingStatus: "OK" };
  const sc = studentContent(q, q.data as unknown as ExtractedQuestion, [fake]);
  check("an EXPLANATION picture is never in the student question", JSON.stringify(sc).indexOf("x-expl") < 0);

  if (process.env.RENEW_AI === "1") {
    const t = Date.now();
    const r = await renewFigure({ figureId: f.id, actorId, mode: "AI", model: process.env.RENEW_MODEL || null }).catch((e: Error) => ({ error: e.message }));
    if ("error" in r) check("AI renewal through OpenRouter", false, r.error);
    else {
      const c = await prisma.aiImportFigure.findUniqueOrThrow({ where: { id: r.candidateId } });
      const meta = (c.box as { candidate?: { model?: string; costUsd?: number | null } }).candidate;
      check(`AI renewal: separate AI_RENEWED candidate (${meta?.model}, $${meta?.costUsd ?? "?"}, ${Date.now() - t} ms, ${c.width}×${c.height})`, c.source === "AI_RENEWED" && c.questionId === null && c.mappingStatus === "CANDIDATE");
      console.log("CANDIDATE_KEY", c.originalKey);
    }
  }
  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  await prisma.$disconnect();
  process.exit(fails ? 1 : 0);
}
main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await prisma.$disconnect();
  process.exit(1);
});
