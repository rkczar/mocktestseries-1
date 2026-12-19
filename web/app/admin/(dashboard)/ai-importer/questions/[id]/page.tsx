import Link from "next/link";
import { classificationSuggestion } from "@/lib/ai-import/taxonomy-suggest";
import { LANGUAGE_OUTCOME_LABELS, hindiFieldChecks } from "@/lib/ai-import/bilingual";
import { structureOnlyText } from "@/lib/ai-import/script-text";
import { notFound } from "next/navigation";
import { RestrictedCard } from "@/components/admin/restricted-card";
import { getAdminSession, hasPermission } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getExamTaxonomy } from "@/lib/exam-taxonomy";
import { renderText } from "@/lib/rich-content";
import { RichText } from "@/components/content/rich-text";
import { QuestionMedia } from "@/components/content/question-media";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ANSWER_STATUS_LABELS, ISSUE_DEFS, QUESTION_STATUS_LABELS } from "@/lib/ai-import/config";
import { getImporterSettings } from "@/lib/ai-import/settings";
import { importBlocker, publishBlocker, studentPreviewOf } from "@/lib/ai-import/adapter";
import { QuestionPreviewBody } from "@/components/content/question-preview-body";
import { effective, textOnlyConfirmed } from "@/lib/ai-import/post";
import { statusVariant } from "@/lib/ai-import/config";
import { QuestionReview, ReviewDirtyProvider, ReviewNav, type RescanCompareView, type VersionView } from "./question-review";
import { SourcePageViewer, SplitWorkspace } from "@/components/admin/ai-importer/verify-workspace";
import { PaperMapping } from "@/components/admin/ai-importer/paper-mapping";
import { jobMapping } from "@/lib/ai-import/job-view";
import { compareVersions, snapshotFigures, type FigureSnapshot } from "@/lib/ai-import/versions";
import { planOf } from "@/lib/ai-import/select";
import { ocrAvailable } from "@/lib/ai-import/ocr";
import { OCR_RESCAN_BILINGUAL, OCR_RESCAN_HINDI, OCR_RESCAN_MISSING } from "@/lib/ai-import/review";
import { formatIst } from "@/lib/ist-time";
import { imageCandidates } from "@/lib/ai-engine/router";
import type { ExtractedQuestion } from "@/lib/ai-import/types";
import { fingerprintOf } from "@/lib/ai-import/paper-verify";
import { V1_DISPLAY, v2Display, verifyState } from "@/lib/ai-import/verify-core";
import { approvalOutdatedBy, issueKind, reviewStatus, utc } from "@/lib/ai-import/checks";
import { holdNoteNames } from "@/lib/ai-import/review";
import { listReferences } from "@/lib/ai-import/reference";
import { fieldBoard, v2TaxonomyChecks } from "@/lib/ai-import/field-checks";
import { FieldVerification } from "@/components/admin/ai-importer/field-verification";
import { ForcePublishCard } from "./force-publish-card";
import { bypassedBlockers } from "@/lib/ai-import/force-publish";

export const metadata = { title: "Review Question — AI Question Importer" };
export const dynamic = "force-dynamic";

/**
 * One extracted question beside its source page(s): the preview uses the
 * production text renderer (KaTeX / mhchem) and the original figure bytes,
 * laid out like the test player (stem figures above the options, option
 * figures inside their option).
 */
/** The page box of a figure (its stored JSON also carries the crop provenance and the mapping reason). */
function figureBox(v: unknown): { x: number; y: number; w: number; h: number } | null {
  const b = v as { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | null;
  return b && [b.x, b.y, b.w, b.h].every((n) => typeof n === "number") ? { x: b.x as number, y: b.y as number, w: b.w as number, h: b.h as number } : null;
}

/** Book jobs: neighbours are named by printed number + session, not the internal section/label id. */
function bookNavLabel<T extends { sourceLabel: string; data: unknown } | null>(r: T): T {
  const d = r?.data as { number?: number | null; book?: { session: string | null } } | undefined;
  return r && d?.book ? { ...r, sourceLabel: `${d.number ?? "?"} · ${d.book.session ?? "session?"}` } : r;
}

export default async function ImportQuestionPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await hasPermission(PERMISSIONS.AI_IMPORTER_VIEW))) return <RestrictedCard title="Review Question" />;
  const { id } = await params;
  const q = await prisma.aiImportQuestion.findUnique({ where: { id }, include: { figures: { orderBy: { createdAt: "asc" } }, checks: { orderBy: [{ stage: "asc" }, { createdAt: "asc" }] }, job: true } });
  if (!q) notFound();
  const figurePages = [...new Set(q.figures.map((f) => f.pageNumber))];
  // Image versions of this question: renewed / enhanced candidates and earlier images (detached, replaced) — never deleted.
  const [figureVersionRows, renewModels] = await Promise.all([
    prisma.aiImportFigure.findMany({ where: { jobId: q.jobId, questionId: null, OR: [{ box: { path: ["candidate", "forQuestion"], equals: q.id } }, { box: { path: ["history", "detachedFrom"], equals: q.id } }] }, orderBy: { createdAt: "desc" }, take: 40 }),
    imageCandidates("importer_image_renew").then((c) => c.filter((x) => x.model.inputModalities.includes("image")).map((x) => ({ id: x.model.id, label: `${x.model.name || x.model.id} (≤ $${x.maxUsd.toFixed(3)})` }))).catch(() => []),
  ]);
  const figureVersions = figureVersionRows.map((f) => {
    const b = (f.box ?? {}) as { candidate?: { of?: string; at?: string; model?: string; method?: string }; history?: { at?: string; replacedBy?: string | null } };
    return { id: f.id, status: f.mappingStatus, source: f.source, of: b.candidate?.of ?? null, at: b.candidate?.at ?? b.history?.at ?? f.createdAt.toISOString(), model: b.candidate?.model ?? null, method: b.candidate?.method ?? null, width: f.width, height: f.height };
  });
  const [canUse, settings, taxonomy, pages, keyEntries, mapping, versions] = await Promise.all([
    hasPermission(PERMISSIONS.AI_IMPORTER_USE),
    getImporterSettings(),
    getExamTaxonomy(prisma, q.job.examId),
    prisma.aiImportPage.findMany({ where: { fileId: q.fileId, pageNumber: { in: [...new Set([...q.pages, ...figurePages])] } }, orderBy: { pageNumber: "asc" }, select: { id: true, pageNumber: true, kind: true, model: true, errorMessage: true, status: true, rawOutput: true, renderWidth: true, renderHeight: true } }),
    prisma.aiImportKeyEntry.findMany({ where: { matchedQuestionId: q.id }, select: { id: true, rawValue: true, page: true, status: true, box: true } }),
    jobMapping(q.jobId),
    prisma.aiImportQuestionVersion.findMany({ where: { questionId: q.id }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  // Previous / next question of the same import, in paper order (orderIndex, then id for ties).
  const sameJob = { jobId: q.jobId, id: { not: q.id } };
  const [prevQ, nextQ] = await Promise.all([
    prisma.aiImportQuestion.findFirst({ where: { ...sameJob, OR: [{ orderIndex: { lt: q.orderIndex } }, { orderIndex: q.orderIndex, id: { lt: q.id } }] }, orderBy: [{ orderIndex: "desc" }, { id: "desc" }], select: { id: true, sourceLabel: true, data: true } }).then(bookNavLabel),
    prisma.aiImportQuestion.findFirst({ where: { ...sameJob, OR: [{ orderIndex: { gt: q.orderIndex } }, { orderIndex: q.orderIndex, id: { gt: q.id } }] }, orderBy: [{ orderIndex: "asc" }, { id: "asc" }], select: { id: true, sourceLabel: true, data: true } }).then(bookNavLabel),
  ]);
  const nav = { prev: prevQ, next: nextQ };
  const file = await prisma.aiImportFile.findUnique({ where: { id: q.fileId }, select: { originalName: true, detected: true, status: true, storageKey: true, pageCount: true } });
  const actorIds = [...new Set([...versions.map((v) => v.actorId), q.approvedById].filter((x): x is string => !!x))];
  const actors = new Map((await prisma.adminUser.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } })).map((a) => [a.id, a.name || a.email]));
  // questionId has no FK (the import record outlives the question): don't link a deleted one.
  const savedExists = q.questionId ? !!(await prisma.question.findUnique({ where: { id: q.questionId }, select: { id: true } })) : false;
  const e = effective(q);
  const languageMode = (await prisma.exam.findUnique({ where: { id: q.job.examId }, select: { languageMode: true } }))?.languageMode ?? null;
  const bilingual = languageMode === "BILINGUAL";
  const kind = (file?.detected as { kind?: string } | null)?.kind;
  const hasPageImages = (kind === "pdf" || kind === "png" || kind === "jpeg") && file?.status !== "PURGED";
  const stemFigures = q.figures.filter((f) => f.owner !== "OPTION");
  // Every page of the source file, for the full-page viewer; it opens on the question's own page when mapped.
  const allPages = hasPageImages ? await prisma.aiImportPage.findMany({ where: { fileId: q.fileId }, orderBy: { pageNumber: "asc" }, select: { id: true, pageNumber: true } }) : [];
  const mappedPage = (e.pages?.length ? e.pages : q.pages).find((n) => allPages.some((p) => p.pageNumber === n)) ?? null;
  const pendingRescan = versions.find((v) => v.kind === "RESCAN" && v.status === "PENDING") ?? null;
  const compare: RescanCompareView | null = pendingRescan
    ? {
        versionId: pendingRescan.id,
        model: pendingRescan.model,
        createdAt: formatIst(pendingRescan.createdAt),
        rows: compareVersions(effective(q), snapshotFigures(q.figures), pendingRescan.data as unknown as ExtractedQuestion, (pendingRescan.figures as unknown as FigureSnapshot[] | null) ?? []),
        placeholder: e.method === "ADMIN" && !e.stem.trim() && e.options.every((o) => !o.text.trim()) && !q.figures.length,
        approved: !!q.approvedById,
      }
    : null;
  const history: VersionView[] = versions.map((v) => ({
    id: v.id,
    kind: v.kind,
    status: v.status,
    createdAt: formatIst(v.createdAt),
    model: v.model,
    actor: v.actorId ? actors.get(v.actorId) ?? "an administrator" : null,
    note: v.note,
    changes: Array.isArray(v.changes) ? (v.changes as { field: string; before: string; after: string }[]) : [],
  }));
  const rescanBlocked =
    q.job.status === "CANCELLED"
      ? "This import was cancelled."
      : ["ANALYZING", "QUEUED", "PROCESSING", "IMPORTING"].includes(q.job.status)
        ? "The import is running — re-scan when it has finished."
        : !q.job.confirmedAt
          ? "This import was never processed."
          : kind === "docx" || kind === "xlsx" || kind === "csv"
            ? "Word and spreadsheet files are read exactly, without AI — correct the question by hand."
            : file?.status === "PURGED" || !file?.storageKey
              ? "The original file is no longer stored (retention), so its pages cannot be re-scanned. Correct the question by hand."
              : !settings.aiEnabled
                ? "Paid AI is switched off in Import Settings, so pages cannot be read again. Correct the question by hand."
                : !planOf(q.job.config)?.tasks.extract.model
                  ? "This import's model plan has no page-reading model (use Reconfigure Models on the job)."
                  : null;
  const ocrRescanBlocked = rescanBlocked ?? (!ocrAvailable() ? OCR_RESCAN_MISSING : bilingual ? OCR_RESCAN_BILINGUAL : languageMode !== "ENGLISH" ? OCR_RESCAN_HINDI : null);
  const pageIdOf = new Map(pages.map((p) => [p.pageNumber, p.id]));
  const verification = (q.data as unknown as ExtractedQuestion).verification ?? null;
  const fmt = e.contentFormat;
  // Reference comparison (Verify 1, current or not): the prepared file, the reference's reading and the official key
  // side by side for every difference or unreadable reference — evidence for the administrator, never applied.
  const refEntries = ((q.data as unknown as ExtractedQuestion).paperVerify?.v1?.references ?? []).filter((r) => r.conflicts.length || /unreadable/.test(r.note ?? ""));
  const refPapers = refEntries.length ? await listReferences(q.jobId) : [];
  const refSides = refEntries.map((r) => {
    const paper = refPapers.find((p) => p.refId === r.refId);
    const twin = paper?.questions.find((x) => `${x.section ? `${x.section} ` : ""}Q${x.number ?? "?"}` === r.matched) ?? null;
    return { ...r, twin, ocr: !!paper?.ocr };
  });
  const v1Stale = !!refEntries.length && verifyState(q.data, fingerprintOf(q)).v1 === "stale";
  // Field-by-field verification: only results that still describe this exact question count.
  const vsNow = verifyState(q.data, fingerprintOf(q));
  const taxNames = new Map([...taxonomy.map((s) => [s.id, s.name] as const), ...taxonomy.flatMap((s) => s.topics.map((t) => [t.id, t.name] as const))]);
  const v2Class = vsNow.pv?.v2?.classification;
  const v2ClassCurrent = !!v2Class && v2Class.stored.subjectId === q.subjectId && v2Class.stored.topicId === q.topicId && v2Class.stored.subTopicId === q.subTopicId;
  const board = fieldBoard(
    vsNow.v1 === "passed" || vsNow.v1 === "problems" ? vsNow.pv?.v1?.fieldChecks : null,
    vsNow.v2 === "verified" || vsNow.v2 === "disagree" || vsNow.v2 === "not_found" ? vsNow.pv?.v2?.fieldChecks : null,
    v2ClassCurrent ? v2TaxonomyChecks(v2Class, (x) => (x ? (taxNames.get(x) ?? null) : null)) : null,
  );
  const boardStale = vsNow.v1 === "stale" || vsNow.v2 === "stale" ? `The question changed after ${vsNow.v1 === "stale" && vsNow.v2 === "stale" ? "Verify 1 and Verify 2" : vsNow.v1 === "stale" ? "Verify 1" : "Verify 2"} ran — run it again; out-of-date results are not shown.` : null;
  // Subject / topic suggestion (evidence only; applied only by "Use suggestion") and per-field language checks.
  const sameTax = (c: { stored: { subjectId: string | null; topicId: string | null; subTopicId: string | null } } | null | undefined) => !!c && c.stored.subjectId === q.subjectId && c.stored.topicId === q.topicId && c.stored.subTopicId === q.subTopicId;
  const v1Class = vsNow.v1 === "passed" || vsNow.v1 === "problems" ? vsNow.pv?.v1?.classification : null;
  const suggestion = classificationSuggestion({
    current: { subjectId: q.subjectId, topicId: q.topicId, subTopicId: q.subTopicId },
    adminDecided: !!q.taxonomySource?.startsWith("admin"),
    record: (q.data as unknown as ExtractedQuestion).classification,
    v1: sameTax(v1Class) ? v1Class : null,
    v2: v2ClassCurrent && vsNow.v2 !== "stale" && vsNow.v2 !== "none" ? v2Class : null,
    tree: taxonomy,
    name: (x) => (x ? (taxNames.get(x) ?? null) : null),
  });
  const optionImages = new Set(q.figures.filter((f) => f.owner === "OPTION" && f.optionLabel && f.mappingStatus !== "MISSING").map((f) => f.optionLabel!));
  const languageChecks = bilingual ? hindiFieldChecks(e, optionImages) : null;
  const structureOptions = e.options.filter((o) => optionImages.has(o.label) && structureOnlyText(o.text)).map((o) => o.label);
  // Academic-review hold: the stored reason, the classifier evidence, and whether this account may decide (Master Admin).
  const holdRec = (q.data as unknown as ExtractedQuestion).classification;
  const academicHold = q.academicReview
    ? {
        label: `Q${q.sourceLabel} · page ${q.pages.join(", ") || "—"}`,
        status: q.academicReview,
        note: q.academicReviewNote ? holdNoteNames(q.academicReviewNote, taxonomy) : null,
        current: `${(q.subjectId && taxNames.get(q.subjectId)) || "no subject"} › ${(q.topicId && taxNames.get(q.topicId)) || "no topic"}${q.taxonomySource ? ` (${q.taxonomySource})` : ""}`,
        evidence: [
          ...(holdRec?.reason ? [`Classifier: ${holdRec.reason}`] : []),
          ...(holdRec?.local?.reason ? [`Local classifier: ${holdRec.local.reason}`] : []),
          ...(holdRec?.local?.candidates ?? []).slice(0, 3).filter((c) => c.subjectId).map((c, i) => `Candidate ${i + 1}: ${taxNames.get(c.subjectId!) ?? "?"} › ${(c.topicId && taxNames.get(c.topicId)) || "no topic"} (score ${c.score})`),
        ].slice(0, 6),
        canDecide: canUse && (await getAdminSession())?.user.role === "MASTER_ADMIN",
      }
    : null;
  const blockerImport = importBlocker(q, settings);
  // An ADMIN "Approved" row is current only for the approval in force now; earlier ones were withdrawn by a later change.
  const approvalCurrent = (c: { name: string; method: string; createdAt: Date }) => !(c.method === "ADMIN" && c.name === "Approved") || (!!q.approvedAt && c.createdAt.getTime() >= q.approvedAt.getTime());
  // Every Verify 1 / Verify 2 result: the stored ones (current or out of date) and the earlier ones (historical).
  const verifyRuns = [
    ...(vsNow.pv?.history ?? []).map((h) => ({ key: `h-${h.kind}-${h.at}`, kind: h.kind, at: h.at, model: h.model, versionId: h.versionId, outcome: h.outcome, summary: h.summary, label: `historical (replaced ${utc(h.supersededAt)})` })),
    ...(vsNow.pv?.v1 ? [{ key: "v1", kind: "v1" as const, at: vsNow.pv.v1.at, model: null, versionId: vsNow.pv.v1.versionId ?? null, outcome: vsNow.pv.v1.passed ? "PASSED" : "PROBLEMS", summary: vsNow.pv.v1.problems.map((p) => p.detail).join(" · ").slice(0, 300), label: vsNow.v1 === "stale" ? "historical (the question changed after it)" : "current" }] : []),
    ...(vsNow.pv?.v2 ? [{ key: "v2", kind: "v2" as const, at: vsNow.pv.v2.at, model: vsNow.pv.v2.model, versionId: vsNow.pv.v2.versionId ?? null, outcome: vsNow.pv.v2.status, summary: vsNow.pv.v2.detail.slice(0, 300), label: vsNow.v2 === "stale" ? (["VERIFIED", "DISAGREE", "NOT_FOUND"].includes(vsNow.pv.v2.status) ? "re-verification needed (the question changed after it)" : "historical (the question changed after it)") : "current" }] : []),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const strip = reviewStatus(q, vsNow, ISSUE_DEFS);
  // "verified" covers two different things: the official key, or an administrator's own choice — never call both "Verified".
  const ANSWER_SOURCE: Record<string, { label: string; color: string }> = {
    verified: q.answerConfirmedById ? { label: "Chosen by an administrator (not the official key)", color: "text-[var(--color-warning)]" } : { label: "Matches the official key", color: "text-[var(--color-success)]" },
    provisional: { label: "Provisional", color: "text-[var(--color-warning)]" },
    conflict: { label: "Conflict", color: "text-[var(--color-error)]" },
    missing: { label: "Missing", color: "text-[var(--color-error)]" },
  };
  // Question crop: the stored question box on its first page, clipped from the page image with CSS (no new render).
  const dataIssues = q.issueCodes.filter((c) => issueKind(c, ISSUE_DEFS) === "data");
  const cosmeticIssues = q.issueCodes.filter((c) => issueKind(c, ISSUE_DEFS) === "cosmetic");
  const blockerPublish = q.questionId ? publishBlocker(q, settings) : blockerImport ?? publishBlocker(q, settings);
  // Complete figure at its stored aspect ratio (never cropped to a box), tap to zoom.
  const figureImg = (f: (typeof q.figures)[number]) =>
    f.originalKey ? (
      <div data-testid="preview-figure">
        <QuestionMedia size={f.owner === "OPTION" ? "option" : "question"} assets={[{ role: f.owner === "OPTION" ? "OPTION" : "QUESTION", optionLabel: f.optionLabel, order: 0, url: `/api/admin/ai-importer/figures/${f.id}/image`, alt: f.description ?? "Figure", caption: null, width: f.width, height: f.height, darkBacking: true }]} />
      </div>
    ) : (
      <span className="text-xs text-[var(--color-error)]">Figure missing{f.description ? ` — ${f.description}` : ""}</span>
    );
  let student: ReturnType<typeof studentPreviewOf> | null = null;
  let studentError: string | null = null;
  try {
    student = studentPreviewOf(q, e, q.figures, { pyq: !!q.job.previousYearPaperId, pageText: null });
  } catch (err) {
    studentError = err instanceof Error ? err.message : "the question cannot be shown as stored";
  }
  const approval = !q.approvedById ? { label: "Not approved", variant: "neutral" as const } : approvalOutdatedBy(q.approvedAt, vsNow) ? { label: "Out of date", variant: "warning" as const } : { label: "Approved", variant: "success" as const };
  return (
    <ReviewDirtyProvider>
    <div className="flex flex-col gap-4">
      {mapping && <PaperMapping m={mapping} compact />}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-[var(--color-foreground)]">
            {e.book ? `${e.number != null ? `Question ${e.number}` : "Unnumbered question"} · ${e.book.session ?? "Session not found"} · PDF p.${e.book.masterPages.join(", ")}` : `${e.section ? `${e.section} · ` : ""}Question ${q.sourceLabel}`}
          </h1>
          {e.book && <p className="text-xs text-[var(--color-muted-foreground)]">Internal id (technical): {e.book.internalId ?? `${e.section ?? ""}#${q.sourceLabel}`}{e.book.originalOrder != null ? ` · extraction order ${e.book.originalOrder + 1}` : ""}</p>}
          <p className="text-sm text-[var(--color-muted-foreground)]">
            <Link className="underline" href={`/admin/ai-importer/jobs/${q.jobId}`}>
              {q.job.title}
            </Link>{" "}
            · {file?.originalName} · page {q.pages.join(", ")} · read by {e.method.replace(/_/g, " ").toLowerCase()}
            {e.model ? ` (${e.model})` : ""}
          </p>
          <p className="text-xs" data-testid="q-verification" data-agree={verification ? String(verification.agree) : "none"}>
            {verification ? (
              <span className={verification.agree ? "text-[var(--color-success)]" : "text-[var(--color-warning)]"}>
                Independent read by {verification.model}: {verification.agree ? "every compared field matched" : verification.detail}
              </span>
            ) : (
              <span className="text-[var(--color-muted-foreground)]">Not independently verified (no second read for this page).</span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant={statusVariant(q.status)} data-testid="q-status">
            Question verification: {QUESTION_STATUS_LABELS[q.status]}
          </Badge>
          <Badge variant={statusVariant(q.answerStatus)} data-testid="q-answer-status">
            Answer key: {ANSWER_STATUS_LABELS[q.answerStatus]}
          </Badge>
          <Badge variant={approval.variant} data-testid="q-approval-status">
            Admin approval: {approval.label}
          </Badge>
          {q.questionId &&
            (savedExists ? (
              <Link className="text-sm underline" href={`/admin/questions/preview/${q.questionId}`} data-testid="open-saved">
                Open saved question
              </Link>
            ) : (
              <span className="text-sm text-[var(--color-muted-foreground)]" data-testid="saved-deleted">
                Saved question deleted
              </span>
            ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 rounded border border-[var(--color-border)] p-2 text-xs" data-testid="q-status-strip" data-answer-source={strip.answerSource}>
        <span>
          Answer: <span className={`font-medium ${ANSWER_SOURCE[strip.answerSource].color}`}>{ANSWER_SOURCE[strip.answerSource].label}</span> ({strip.answerFrom}
          {strip.keyPage ? `, key page ${strip.keyPage}` : ""})
        </span>
        <span>Verify 1: {V1_DISPLAY[strip.v1]}</span>
        <span>
          Verify 2: {v2Display(strip.v2, null)}
          {strip.independence ? ` · ${strip.independence === "SOURCE" ? "independent (page images)" : "same text (not independent)"}` : ""}
        </span>
        <span>Confidence: {strip.confidence === null ? "—" : `${strip.confidence}%`}</span>
        <span>Page {strip.pages.join(", ") || "—"}</span>
        <span className={strip.flag ? "text-[var(--color-error)]" : "text-[var(--color-success)]"} data-testid="q-status-flag">
          {strip.flag ? `Flag: ${strip.flag.label}${strip.flag.reason ? ` — ${strip.flag.reason}` : ""}` : "No data-error flag"}
        </span>
      </div>
      {/* A. top navigation · B. preview | full original page · C. Previous / Answer Key / Next · D. editing ·
          E. publishing · F. checks · G. bottom navigation — all three rows share the same prev / next and unsaved state. */}
      <ReviewNav prev={nav.prev} next={nav.next} location="top" />
      <SplitWorkspace
        left={
          <Card data-testid="student-preview">
            <CardHeader>
              <CardTitle>Question preview — student view</CardTitle>
              <CardDescription>As the test player shows it (same renderer), without the answer. Use Answer Key below to check the answer.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="text-sm font-semibold" data-testid="preview-qno">
                Question {q.sourceLabel}
              </p>
              {student ? <QuestionPreviewBody q={student.q} assets={student.assets} hideAnswer /> : <p className="text-sm text-[var(--color-error)]" data-testid="student-preview-error">Cannot be shown as students would see it: {studentError}.</p>}
            </CardContent>
          </Card>
        }
        right={
          <Card data-testid="source-original">
            <CardHeader>
              <CardTitle>Original scanned paper</CardTitle>
              <CardDescription>The full original page — never a crop or OCR text.</CardDescription>
            </CardHeader>
            <CardContent>
              <SourcePageViewer
                pages={allPages}
                mappedPage={mappedPage}
                label={hasPageImages ? "No page images are available for this file yet." : file?.status === "PURGED" ? "The original file was removed after its retention period." : "Word and spreadsheet files have no page images; the text was read exactly."}
              />
            </CardContent>
          </Card>
        }
      />
      <ReviewNav
        prev={nav.prev}
        next={nav.next}
        location="middle"
        answerKey={
          <div className="flex flex-col gap-2" data-testid="answer-key">
            <p>
              Saved answer: <span className="font-semibold" data-testid="answer-key-final">{q.finalAnswer.join(", ") || "— (not set)"}</span> · {ANSWER_STATUS_LABELS[q.answerStatus]}
            </p>
            <div className="text-xs text-[var(--color-muted-foreground)]">
                Official key: {q.officialAnswerRaw ?? "—"}
                {q.officialKeyPage ? ` (key page ${q.officialKeyPage})` : ""} · printed in paper: {q.sourceAnswer.join(", ") || "—"} · AI opinion: {q.aiAnswer.length ? `${q.aiAnswer.join(", ")} (${q.aiAnswerModel})` : "—"}
                {q.answerConfirmedById ? " · answer chosen by an administrator" : ""}
                {keyEntries.length > 1 ? ` · key lists it ${keyEntries.length}×` : ""}
              </div>
              {keyEntries.filter((k) => k.box).map((k) => (
                <figure key={k.id} className="flex flex-col gap-1" data-testid="key-crop">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/admin/ai-importer/key-entries/${k.id}/image`} alt={`Answer key entry ${k.rawValue}`} className="max-h-24 w-auto self-start rounded border border-[var(--color-border)] bg-white" loading="lazy" />
                  <figcaption className="text-xs text-[var(--color-muted-foreground)]">Answer key as printed: {k.rawValue}{k.page ? ` (key page ${k.page})` : ""}</figcaption>
                </figure>
              ))}
            {e.hints?.explanation ? (
              <div data-testid="answer-key-explanation">
                <p className="text-xs font-medium">Explanation</p>
                <div className="whitespace-pre-line">
                  <RichText content={renderText(fmt, e.hints.explanation)} />
                </div>
              </div>
            ) : (
              <p className="text-xs text-[var(--color-muted-foreground)]">No explanation.</p>
            )}
          </div>
        }
      />
      {canUse && q.status !== "IMPORTED" && q.status !== "PUBLISHED" && (
        <QuestionReview
          // Remount when the stored question changes outside this form (e.g. a suggestion taken in Field verification),
          // so the editor never holds — and could save back — the text from before that change.
          key={q.updatedAt.toISOString()}
          q={{
            id: q.id,
            textOnly: (() => {
              const pointer = q.issueCodes.includes("IMAGE_MISSING") || q.issueCodes.includes("IMAGE_REFERENCE_UNCERTAIN");
              const failed = q.figures.some((f) => f.mappingStatus === "MISSING");
              return { confirmed: textOnlyConfirmed(q, e), offer: pointer && !failed && !q.figures.length, refusal: pointer && failed ? "An image of this question failed to extract — restore or crop it (it cannot be confirmed as text-only)." : null };
            })(),
            status: q.status,
            type: e.type,
            contentFormat: fmt,
            number: e.number,
            section: e.section ?? "",
            instructions: e.instructions ?? "",
            passage: e.passage ?? "",
            stem: e.stem,
            options: e.options.map((o) => ({ label: o.label, text: o.text })),
            hi: bilingual ? { stem: e.hi?.stem ?? "", options: e.hi?.options.map((o) => o.text) ?? [], confirmed: !!e.hi?.confirmedById } : null,
            explanation: e.hints?.explanation ?? "",
            pages: e.pages?.length ? e.pages : q.pages,
            pageCount: file?.pageCount ?? Math.max(1, ...q.pages),
            finalAnswer: q.finalAnswer,
            subjectId: q.subjectId,
            topicId: q.topicId,
            subTopicId: q.subTopicId,
            classification: (() => {
              const rec = (q.data as unknown as ExtractedQuestion).classification;
              const vs = verifyState(q.data, fingerprintOf(q));
              const v1 = vs.v1 === "passed" || vs.v1 === "problems" ? vs.pv?.v1?.classification : null;
              const v2 = vs.v2 !== "stale" && vs.v2 !== "none" ? vs.pv?.v2?.classification : null;
              const KIND: Record<string, string> = { ok: "", uncertain: "Uncertain — not forced", missing_taxonomy: "Missing taxonomy configuration", engine_failure: "Classifier failure (no answer)", text_incomplete: "Text incomplete (extraction problem)", admin: "Set by an administrator" };
              return { source: q.taxonomySource, confidence: q.taxonomyConfidence, kind: rec ? KIND[rec.kind] || null : null, reason: rec?.reason ?? null, v1: v1 ? `${v1.status.replace(/_/g, " ").toLowerCase()} — ${v1.findings.join(" · ")}`.slice(0, 400) : null, v2: v2 ? `${v2.status.replace(/_/g, " ").toLowerCase()} (${v2.method}${v2.comparedWithV1 === "AGREES" ? ", agrees with Verify 1" : v2.comparedWithV1 === "DIFFERS" ? ", differs from Verify 1" : ""}) — ${v2.findings.join(" · ")}`.slice(0, 400) : null };
            })(),
            allowDuplicate: q.allowDuplicate,
            duplicate: q.duplicateKind,
            v2Disagrees: q.issueCodes.includes("VERIFY2_DISAGREES"),
            approved: !!q.approvedById,
            approvedBy: q.approvedById ? actors.get(q.approvedById) ?? "an administrator" : null,
            approvalOutdated: q.approvedById ? approvalOutdatedBy(q.approvedAt, vsNow) : null,
            figures: q.figures.map((f) => ({ id: f.id, owner: f.owner, optionLabel: f.optionLabel, mappingStatus: f.mappingStatus, source: f.source, confirmed: !!f.confirmedById, page: f.pageNumber, pageId: hasPageImages ? pageIdOf.get(f.pageNumber) ?? null : null, width: f.width, height: f.height, description: f.description, box: figureBox(f.box), reason: (f.box as { reason?: string; book?: { reason?: string } } | null)?.book?.reason ?? (f.box as { reason?: string } | null)?.reason ?? null, confidence: f.confidence })),
            figureVersions,
            renewModels,
            pageImages: hasPageImages ? (e.pages?.length ? e.pages : q.pages).filter((n) => pageIdOf.has(n)).map((n) => ({ page: n, pageId: pageIdOf.get(n)! })) : [],
            rescanAllowed: { ok: !rescanBlocked, reason: rescanBlocked },
            ocrRescanAllowed: { ok: !ocrRescanBlocked, reason: ocrRescanBlocked },
            suggestion,
            languageChecks: languageChecks?.map((c) => ({ ...c, label: LANGUAGE_OUTCOME_LABELS[c.outcome] })) ?? null,
            structureOptions,
            academicHold,
          }}
          taxonomy={taxonomy.map((s) => ({ id: s.id, name: s.name, topics: s.topics.map((t) => ({ id: t.id, name: t.name, subTopics: t.subTopics.map((st) => ({ id: st.id, name: st.name })) })) }))}
          compare={compare}
          history={history}
          nav={nav}
        />
      )}
      <Card data-testid="field-verification-card">
        <CardHeader>
          <CardTitle>Field verification</CardTitle>
          <CardDescription>Verify 1, Verify 2 and confirmed paper memory, field by field. Suggestions are never applied automatically.</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldVerification questionId={q.id} rows={board} canUse={canUse && !q.questionId} stale={boardStale} />
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Source</CardTitle>
            <CardDescription>{hasPageImages ? "Reading status of the page(s) this question was read from (the full pages are in the viewer above)." : file?.status === "PURGED" ? "The original file was removed after its retention period." : "Word and spreadsheet files have no page images; the text was read exactly."}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {(() => {
              // The original as read (from the extraction, never an edited copy): the exact Markdown block, or the OCR
              // reading with its line breaks — beside the extracted fields, so differences are visible at a glance.
              const orig = q.data as unknown as { sourceText?: string | null; ocr?: { text?: string; engine?: string } | null };
              const text = orig.sourceText ?? orig.ocr?.text ?? null;
              if (!text) return null;
              return (
                <figure className="flex flex-col gap-1" data-testid="source-text">
                  <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded border border-[var(--color-border)] bg-[var(--color-muted)] p-2 text-xs">{text}</pre>
                  <figcaption className="text-xs text-[var(--color-muted-foreground)]">{orig.sourceText ? "Original text exactly as in the file (Markdown)" : `OCR reading as read (${orig.ocr?.engine ?? "OCR"}), before cleaning`}</figcaption>
                </figure>
              );
            })()}
            {hasPageImages &&
              pages.filter((p) => q.pages.includes(p.pageNumber)).map((p) => (
                <figure key={p.id} className="flex flex-col gap-1" data-testid="source-page-status">
                  <figcaption className="text-xs text-[var(--color-muted-foreground)]">
                    Page {p.pageNumber} · {p.kind?.toLowerCase().replace(/_/g, " ")} · {p.model ?? "—"} · {p.status === "PENDING" && (p.rawOutput as { rescan?: unknown } | null)?.rescan ? "re-scan queued" : p.status.toLowerCase()}
                    {p.errorMessage ? ` · ${p.errorMessage}` : ""}
                  </figcaption>
                </figure>
              ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Extracted question (details)</CardTitle>
            <CardDescription>{e.type.replace(/_/g, " ").toLowerCase()} · {e.options.length} option(s) · {fmt === "RICH_V1" ? "formulas rendered" : "plain text"} · confidence {Math.round((q.confidence ?? 0) * 100)}%</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm" data-testid="q-preview">
            {(e.instructions || e.passage) && <div className="whitespace-pre-line rounded border border-[var(--color-border)] p-2 text-xs">{[e.instructions, e.passage].filter(Boolean).join("\n\n")}</div>}
            <div className="whitespace-pre-line text-base">
              <RichText content={renderText(fmt, e.stem)} />
            </div>
            {e.listI && e.listII && (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <ul>
                  {e.listI.map((x) => (
                    <li key={x.key}>
                      {x.key}. <RichText content={renderText(fmt, x.text)} />
                    </li>
                  ))}
                </ul>
                <ul>
                  {e.listII.map((x) => (
                    <li key={x.key}>
                      {x.key}. <RichText content={renderText(fmt, x.text)} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {stemFigures.length > 0 && <div className="flex flex-col gap-2">{stemFigures.map((f) => <div key={f.id}>{figureImg(f)}</div>)}</div>}
            <ol className="flex flex-col gap-2">
              {e.options.map((o) => (
                <li key={o.label} className={`rounded border p-2 ${q.finalAnswer.includes(o.label) ? "border-[var(--color-success)]" : "border-[var(--color-border)]"}`} data-testid="preview-option">
                  <span className="mr-2 font-semibold">{o.label}.</span>
                  <RichText content={renderText(fmt, o.text)} />
                  {q.figures.filter((f) => f.owner === "OPTION" && f.optionLabel === o.label).map((f) => (
                    <div key={f.id} className="mt-1" data-testid={`option-figure-${o.label}`}>
                      {figureImg(f)}
                    </div>
                  ))}
                  {q.finalAnswer.includes(o.label) && <span className="ml-2 text-xs text-[var(--color-success)]">answer</span>}
                </li>
              ))}
            </ol>
            {e.hi && (
              <div lang="hi" className="flex flex-col gap-2 rounded border border-[var(--color-border)] p-2" data-testid="q-preview-hi">
                <div className="text-xs font-semibold">
                  हिंदी (Hindi version){e.hi.confirmedById ? " · checked by an administrator" : ` · reader confidence ${Math.round(e.hi.confidence * 100)}%${typeof e.hi.secondReadAgreement === "number" ? ` · second read ${Math.round(e.hi.secondReadAgreement * 100)}%` : ""}`}
                </div>
                <div className="whitespace-pre-line text-base">
                  <RichText content={renderText(fmt, e.hi.stem)} />
                </div>
                <ol className="flex flex-col gap-1">
                  {e.hi.options.map((o) => (
                    <li key={o.label} data-testid="preview-option-hi">
                      <span className="mr-2 font-semibold">{o.label}.</span>
                      <RichText content={renderText(fmt, o.text)} />
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <div className="text-xs">
              <span className={blockerImport ? "text-[var(--color-error)]" : "text-[var(--color-success)]"}>Import: {blockerImport ? `blocked — ${blockerImport}` : q.questionId ? "imported" : "ready"}</span>
              {" · "}
              <span className={blockerPublish ? "text-[var(--color-warning)]" : "text-[var(--color-success)]"}>Publish: {blockerPublish ? `not eligible — ${blockerPublish}` : "eligible"}</span>
            </div>
            {q.academicReview || q.excludeFromPractice ? (
              <div className="text-xs" data-testid="taxonomy-practice-status">
                {q.academicReview ? <span className="text-[var(--color-warning)]">Taxonomy: {q.academicReview}{q.academicReviewNote ? ` — ${holdNoteNames(q.academicReviewNote, taxonomy)}` : ""}</span> : null}
                {q.academicReview && q.excludeFromPractice ? " · " : null}
                {q.excludeFromPractice ? <span>Practice: excluded from automatic practice{q.excludeFromPracticeReason ? ` (${q.excludeFromPracticeReason})` : ""}</span> : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
      {refSides.length > 0 && (
        <Card data-testid="reference-compare">
          <CardHeader>
            <CardTitle>Reference comparison</CardTitle>
            <CardDescription>Evidence only: the reference never changes this question, its answer, subject or images. Decide each difference yourself.{v1Stale ? " (From an earlier Verify 1 — run it again after changes.)" : ""}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {refSides.map((r) => (
              <div key={r.refId} className="grid grid-cols-1 gap-3 text-sm md:grid-cols-3" data-testid="reference-side-by-side">
                <div>
                  <p className="text-xs font-medium text-[var(--color-muted-foreground)]">Prepared file ({file?.originalName})</p>
                  <p className="whitespace-pre-wrap" data-testid="ref-prepared">{e.stem}</p>
                  <ol className="mt-1 text-xs">
                    {e.options.map((o) => (
                      <li key={o.label}>({o.label.toLowerCase()}) {o.text}</li>
                    ))}
                  </ol>
                </div>
                <div>
                  <p className="text-xs font-medium text-[var(--color-muted-foreground)]">Reference “{r.name}”{r.matched ? ` · ${r.matched}` : ""}{r.ocr ? " · OCR" : ""}</p>
                  {r.twin && !r.twin.unreadable ? (
                    <>
                      <p className="whitespace-pre-wrap" data-testid="ref-reference">{r.twin.stem}</p>
                      <ol className="mt-1 text-xs">
                        {r.twin.options.map((t, i) => (
                          <li key={i}>({String.fromCharCode(97 + i)}) {t}</li>
                        ))}
                      </ol>
                      {r.twin.confidence !== undefined && <p className="text-xs text-[var(--color-muted-foreground)]">OCR confidence {Math.round(r.twin.confidence * 100)}%</p>}
                    </>
                  ) : (
                    <p className="text-[var(--color-warning)]" data-testid="ref-unreadable">Reference unreadable{r.twin?.confidence !== undefined ? ` (OCR confidence ${Math.round(r.twin.confidence * 100)}%)` : ""} — not used as evidence.</p>
                  )}
                </div>
                <div>
                  <p className="text-xs font-medium text-[var(--color-muted-foreground)]">Official answer key</p>
                  <p data-testid="ref-key">{q.officialAnswerRaw ?? "—"}{q.officialKeyPage ? ` (key page ${q.officialKeyPage})` : ""}</p>
                  <p className="text-xs">This question&apos;s answer: {q.finalAnswer.join(", ") || "—"} · reference: {r.twin && !r.twin.unreadable && r.twin.answer.length ? r.twin.answer.join(", ") : "—"}</p>
                  {r.conflicts.length > 0 && (
                    <ul className="mt-1 list-disc pl-4 text-xs text-[var(--color-warning)]">
                      {r.conflicts.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {/* Not a rejected extraction artifact. Once stored, the same card stays mounted and shows the stored state, so the
          result message of FORCE TO PUBLISH survives the page refresh the action triggers. */}
      {canUse && q.status !== "REJECTED" && (
        <ForcePublishCard
          questionId={q.id}
          label={`Q${q.sourceLabel}`}
          stored={q.questionId ? await prisma.question.findUnique({ where: { id: q.questionId }, select: { code: true, status: true } }) : null}
          normalBlocker={importBlocker(q, settings, { ignoreApproval: true })}
          bypassed={bypassedBlockers(q, settings)}
          canForce={(await getAdminSession())?.user.role === "MASTER_ADMIN"}
          withdrawnInKey={q.answerStatus === "WITHDRAWN" && !q.questionId}
        />
      )}
      <Card>
        <CardHeader>
          <CardTitle>Checks</CardTitle>
          <CardDescription>Stage 1 source · 2 structure &amp; subject · 3 answer key · 4 final audit. Deterministic checks unless marked AI.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-1 text-xs" data-testid="q-checks">
            {q.checks.map((c) =>
              approvalCurrent(c) ? (
                <li key={c.id}>
                  <Badge variant={c.passed ? "success" : c.severity === "ERROR" ? "error" : "warning"}>Stage {c.stage}</Badge> <span className="font-medium">{c.name}</span> — {c.detail}
                  {c.method !== "DETERMINISTIC" ? ` [${c.method}${c.model ? ` · ${c.model}` : ""}]` : ""} <span className="text-[var(--color-muted-foreground)]">· {formatIst(c.createdAt)}</span>
                </li>
              ) : (
                <li key={c.id} className="text-[var(--color-muted-foreground)]" data-testid="q-check-historical">
                  <Badge variant="neutral">Historical</Badge> <span className="font-medium">{c.name}</span> (withdrawn by a later change) — {c.detail} [{c.method}] · {formatIst(c.createdAt)}
                </li>
              ),
            )}
          </ul>
          {verifyRuns.length > 0 && (
            <div className="mt-3" data-testid="q-verify-history">
              <p className="text-xs font-medium">Verification history</p>
              <ul className="flex flex-col gap-0.5 text-xs">
                {verifyRuns.map((r) => (
                  <li key={r.key} className={r.label === "current" ? "" : "text-[var(--color-muted-foreground)]"} data-current={r.label === "current" ? "true" : "false"}>
                    {r.kind === "v1" ? "Verify 1" : `Verify 2${r.model ? ` (${r.model})` : ""}`} · {utc(r.at)} · {r.outcome.toLowerCase().replace(/_/g, " ")} · checked version {r.versionId ? (r.versionId === "original" ? "original" : r.versionId.slice(-8)) : "not recorded"} · <span className="font-medium">{r.label}</span>
                    {r.summary ? ` — ${r.summary}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {q.issueCodes.length > 0 && (
            <div className="mt-3 flex flex-col gap-2 text-xs" data-testid="q-issues">
              {[
                { title: "Data errors", codes: dataIssues, testid: "q-issues-data" },
                { title: "Cosmetic (never blocks)", codes: cosmeticIssues, testid: "q-issues-cosmetic" },
              ].filter((g) => g.codes.length).map((g) => (
                <div key={g.testid} data-testid={g.testid}>
                  <p className="font-medium">{g.title}</p>
                  <ul className="flex flex-col gap-0.5">
                    {g.codes.map((c) => (
                      <li key={c} className={ISSUE_DEFS[c]?.blocking ? "text-[var(--color-error)]" : g.codes === cosmeticIssues ? "text-[var(--color-muted-foreground)]" : "text-[var(--color-warning)]"}>
                        {ISSUE_DEFS[c]?.label ?? c}: {(q.issues as Record<string, string> | null)?.[c] ?? ""}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      <ReviewNav prev={nav.prev} next={nav.next} location="bottom" />
    </div>
    </ReviewDirtyProvider>
  );
}
