"use client";

import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectNative } from "@/components/ui/select-native";
import { Textarea } from "@/components/ui/textarea";
import { QuestionMedia } from "@/components/content/question-media";
import {
  allowDuplicateAction,
  resolveVerify2DisagreementAction,
  applyRescanAction,
  approveQuestionsAction,
  discardRescanAction,
  editQuestionAction,
  cropFigureAction,
  renewFigureAction,
  decideFigureCandidateAction,
  restoreFigureAction,
  markFigureUncertainAction,
  markImageMissingAction,
  confirmTextOnlyAction,
  reclassifyQuestionsAction,
  rejectQuestionsAction,
  rescanQuestionsAction,
  restoreQuestionAction,
  reverifyAnswerKeyAction,
  setAnswerAction,
  setFigureAction,
  setTaxonomyAction,
  unapproveQuestionsAction,
  keepTaxonomyAction,
  clearAcademicReviewAction,
} from "../../actions";
import type { TaxSuggestion } from "@/lib/ai-import/taxonomy-suggest";
import { callImporter } from "@/components/admin/ai-importer/call-importer";
import { CropEditor } from "@/components/admin/ai-importer/crop-editor";

export interface ReviewFigure {
  id: string;
  owner: string;
  optionLabel: string | null;
  mappingStatus: string;
  source: string;
  confirmed: boolean;
  page: number;
  pageId: string | null;
  width: number;
  height: number;
  description: string | null;
  box: { x: number; y: number; w: number; h: number } | null;
  /** Why the placement is (not) trusted — from the deterministic mapping check or the administrator. */
  reason: string | null;
  confidence: number | null;
}

export interface FigureVersion {
  id: string;
  /** CANDIDATE (waiting for a decision) | DISCARDED | REPLACED | DETACHED */
  status: string;
  /** AI_RENEWED | ENHANCED | CROP | EMBEDDED | ADMIN_UPLOAD … */
  source: string;
  /** For a candidate: the figure it is a version of. */
  of: string | null;
  at: string;
  model: string | null;
  method: string | null;
  width: number;
  height: number;
}

const SOURCE_LABEL: Record<string, string> = { CROP: "cropped from the page", EMBEDDED: "original embedded image", ADMIN_UPLOAD: "uploaded by an administrator", AI_RENEWED: "AI-generated (renewed)", ENHANCED: "enhanced, no AI", PAGE: "whole page image", MISSING: "missing" };
const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s.toLowerCase();
/** Smallest side under 300 px: too small to read fine labels when shown larger. */
const lowResolution = (w: number, h: number) => Math.min(w, h) > 0 && Math.min(w, h) < 300;
const UPLOAD_TYPES = ["image/png", "image/jpeg", "image/webp"];

export interface ReviewQ {
  id: string;
  /** "Confirm text-only, no image needed": confirmed (on this content), and whether it can be offered now. */
  textOnly?: { confirmed: boolean; offer: boolean; refusal: string | null };
  status: string;
  type: string;
  contentFormat: "PLAIN" | "RICH_V1";
  number: number | null;
  section: string;
  /** Text printed before the question and its shared passage (both prefixed to the question text in the Question Bank). */
  instructions: string;
  passage: string;
  stem: string;
  options: { label: string; text: string }[];
  /** Bilingual exams: the Hindi version (option texts in the English option order); null for other exams. */
  hi: { stem: string; options: string[]; confirmed: boolean } | null;
  explanation: string;
  pages: number[];
  pageCount: number;
  finalAnswer: string[];
  subjectId: string | null;
  topicId: string | null;
  subTopicId: string | null;
  /** Why this subject / topic (or why none), how sure, and what Verify 1 / Verify 2 found. */
  classification: { source: string | null; confidence: number | null; kind: string | null; reason: string | null; v1: string | null; v2: string | null } | null;
  allowDuplicate: boolean;
  duplicate: string | null;
  /** An open Verify 2 disagreement: approval cannot clear it; it is resolved on its own (audited). */
  v2Disagrees?: boolean;
  approved: boolean;
  approvedBy: string | null;
  /** The approval is older than a current failing Verify 1 / Verify 2 result (why), so it is not current; null = it is. */
  approvalOutdated: string | null;
  figures: ReviewFigure[];
  /** Pages of this question that have a page image to crop from. */
  pageImages: { page: number; pageId: string }[];
  /** Renewed / enhanced candidates and earlier images of this question (kept, never deleted). */
  figureVersions: FigureVersion[];
  /** Approved image models that accept an input image (Renew Image). */
  renewModels: { id: string; label: string }[];
  rescanAllowed: { ok: boolean; reason: string | null };
  ocrRescanAllowed: { ok: boolean; reason: string | null };
  /** Subject / topic suggestion from stored evidence (never applied by itself); null when none differs or the admin decided. */
  suggestion: TaxSuggestion | null;
  /** Bilingual exams: per-field language result of the Hindi version; null for other exams. */
  languageChecks: { field: string; outcome: string; label: string; detail: string }[] | null;
  /** Options shown to students as their original cropped image (the AI formula is alt text only). */
  structureOptions: string[];
  /** Taxonomy academic-review hold (null = none): why it is held, the evidence, and whether this administrator may decide. */
  academicHold: { label: string; status: string; note: string | null; current: string; evidence: string[]; canDecide: boolean } | null;
}

export interface RescanCompareView {
  versionId: string;
  model: string | null;
  createdAt: string;
  rows: { field: string; label: string; current: string; rescan: string; same: boolean }[];
  /** The question is an empty placeholder for a missing number: every field the re-scan found is pre-ticked. */
  placeholder: boolean;
  approved: boolean;
}

export interface VersionView {
  id: string;
  kind: string;
  status: string | null;
  createdAt: string;
  model: string | null;
  actor: string | null;
  note: string | null;
  changes: { field: string; before: string; after: string }[];
}

type NavQ = { id: string; sourceLabel: string };

/** Whether the editor holds unsaved edits — shared so every Previous / Next row on the page asks before leaving. */
const ReviewDirty = createContext<{ dirty: boolean; setDirty: (d: boolean) => void }>({ dirty: false, setDirty: () => {} });

export function ReviewDirtyProvider({ children }: { children: ReactNode }) {
  const [dirty, setDirty] = useState(false);
  return <ReviewDirty.Provider value={{ dirty, setDirty }}>{children}</ReviewDirty.Provider>;
}

/** Previous / Next question of the same import; unsaved edits are never dropped without asking. All rows on the page
 *  get the same prev/next from the server, so they always move to the same question. */
export function ReviewNav({ prev, next, dirty = false, location = "top", answerKey }: { prev: NavQ | null; next: NavQ | null; dirty?: boolean; location?: "top" | "middle" | "bottom"; answerKey?: ReactNode }) {
  const router = useRouter();
  const shared = useContext(ReviewDirty);
  const [showKey, setShowKey] = useState(false);
  const go = (to: NavQ | null) => {
    if (!to) return;
    if ((dirty || shared.dirty) && !window.confirm("You have unsaved changes on this question. Leave without saving?")) return;
    router.push(`/admin/ai-importer/questions/${to.id}`);
  };
  return (
    <div className="flex flex-col gap-2">
      <nav className="grid grid-cols-[1fr_auto_1fr] items-center gap-2" aria-label={`Question navigation (${location})`} data-testid="review-nav" data-location={location}>
        <Button size="sm" variant="outline" className="justify-self-start" disabled={!prev} onClick={() => go(prev)} data-testid="rv-prev">
          ← Previous{prev ? ` (Q${prev.sourceLabel})` : ""}
        </Button>
        {answerKey ? (
          <Button size="sm" variant={showKey ? "primary" : "outline"} aria-expanded={showKey} aria-controls={showKey ? `answer-key-${location}` : undefined} onClick={() => setShowKey((v) => !v)} data-testid="rv-answer-key">
            Answer Key
          </Button>
        ) : (
          <span />
        )}
        <Button size="sm" variant="outline" className="justify-self-end" disabled={!next} onClick={() => go(next)} data-testid="rv-next">
          Next{next ? ` (Q${next.sourceLabel})` : ""} →
        </Button>
      </nav>
      {answerKey && showKey && (
        <div id={`answer-key-${location}`} className="rounded-[var(--radius-card)] border border-[var(--color-border)] p-3 text-sm" data-testid="answer-key-panel">
          {answerKey}
        </div>
      )}
    </div>
  );
}

const TYPES = ["SINGLE_CORRECT", "MULTIPLE_CORRECT", "MATCH_THE_FOLLOWING", "ASSERTION_REASON", "NUMERICAL", "FIVE_OPTIONS", "OTHER"];
const OPTION_LABELS = ["A", "B", "C", "D", "E"];

type ActionResult = { ok: true; data?: unknown } | { ok: false; error: string };

function figureTitle(f: ReviewFigure): string {
  return f.owner === "OPTION" ? `Option ${f.optionLabel}` : f.owner === "UNASSIGNED" ? "Unassigned" : f.owner === "EXPLANATION" ? "Explanation picture (not shown with the question)" : "Question text";
}

/** One figure: complete image with zoom, its facts, and the correction tools. */
function FigureRow({ f, questionId, busy, act, onUpload, candidates, models }: { f: ReviewFigure; questionId: string; busy: boolean; act: (fn: () => Promise<ActionResult>, ok: string) => void; onUpload: (file: File, owner: "STEM" | "OPTION", label: string | null, replace: string | null) => void; candidates: FigureVersion[]; models: { id: string; label: string }[] }) {
  const [model, setModel] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [showPage, setShowPage] = useState(false);
  const [editing, setEditing] = useState(false);
  const missing = f.mappingStatus === "MISSING";
  return (
    <div className="flex flex-col gap-2 rounded-[var(--radius-card)] border border-[var(--color-border)] p-2" data-testid="rv-figure" data-figure-id={f.id} data-status={f.mappingStatus}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium">{figureTitle(f)}</span>
        {!missing && (
          <Badge variant={lowResolution(f.width, f.height) ? "warning" : "neutral"} data-testid="rv-figure-quality">
            {lowResolution(f.width, f.height) ? "Low resolution" : "Resolution OK"}
          </Badge>
        )}
        {f.source === "AI_RENEWED" && <Badge variant="warning">AI-generated</Badge>}
        <Badge variant={missing ? "error" : f.confirmed ? "success" : f.mappingStatus === "UNCERTAIN" ? "warning" : "neutral"}>{missing ? "missing" : f.confirmed ? "placement confirmed" : f.mappingStatus === "UNCERTAIN" ? "placement uncertain" : "not confirmed"}</Badge>
        <span className="text-[var(--color-muted-foreground)]">
          page {f.page || "—"} · {sourceLabel(f.source)}
          {!missing && f.width ? ` · ${f.width}×${f.height}px original` : ""}
          {f.box ? ` · box ${Math.round(f.box.x * 100)}%,${Math.round(f.box.y * 100)}% ${Math.round(f.box.w * 100)}×${Math.round(f.box.h * 100)}%` : ""}
          {f.confidence !== null && !f.confirmed ? ` · mapping ${Math.round(f.confidence * 100)}%` : ""}
        </span>
      </div>
      {f.reason && !f.confirmed && (
        <p className="text-xs text-[var(--color-muted-foreground)]" data-testid="rv-figure-reason">
          {f.reason}
        </p>
      )}
      {missing ? (
        <p className="text-xs text-[var(--color-error)]">{f.description ?? "This image could not be extracted."}</p>
      ) : (
        <QuestionMedia
          assets={[{ role: "QUESTION", optionLabel: f.optionLabel, order: 0, url: `/api/admin/ai-importer/figures/${f.id}/image`, alt: f.description ?? `${figureTitle(f)} image`, caption: null, width: f.width, height: f.height, darkBacking: true }]}
        />
      )}
      {f.pageId && f.box && (
        <div>
          <button type="button" className="text-xs underline" onClick={() => setShowPage((v) => !v)} data-testid="rv-figure-source">
            {showPage ? "Hide" : "Show"} where it was cut from the page
          </button>
          {showPage && (
            <div className="relative mt-1 w-full max-w-md">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/admin/ai-importer/pages/${f.pageId}/image`} alt={`Page ${f.page}`} className="w-full rounded border border-[var(--color-border)] bg-white" />
              <span className="pointer-events-none absolute border-2 border-[var(--color-error)]" style={{ left: `${f.box.x * 100}%`, top: `${f.box.y * 100}%`, width: `${f.box.w * 100}%`, height: `${f.box.h * 100}%` }} />
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!missing && (
          <SelectNative
            aria-label="Place this figure"
            defaultValue=""
            disabled={busy}
            onChange={(e) => {
              const v = e.target.value;
              e.target.value = "";
              if (!v) return;
              act(() => setFigureAction(f.id, v === "STEM" ? "STEM" : v === "REMOVE" ? "REMOVE" : "OPTION", v.startsWith("OPT:") ? v.slice(4) : null), v === "REMOVE" ? "Figure detached (kept in the vault)." : "Placement confirmed.");
            }}
            data-testid="rv-figure-assign"
          >
            <option value="">Place / confirm…</option>
            <option value="STEM">Question text</option>
            {["A", "B", "C", "D"].map((l) => (
              <option key={l} value={`OPT:${l}`}>
                Option {l}
              </option>
            ))}
            <option value="REMOVE">Not part of this question</option>
          </SelectNative>
        )}
        {!missing && f.confirmed && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => markFigureUncertainAction(f.id, prompt("What is uncertain about this image? (optional)") ?? ""), "Marked uncertain.")} data-testid="rv-figure-uncertain">
            Mark uncertain
          </Button>
        )}
        {f.pageId && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing((v) => !v)} data-testid="rv-figure-recrop">
            {missing ? "Crop it from the page" : "Adjust crop"}
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()} data-testid="rv-figure-replace">
          {missing ? "Upload the image" : "Upload New Image"}
        </Button>
        {!missing && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => confirm("Remove this image from the question? The original stays in the image history and can be restored.") && act(() => setFigureAction(f.id, "REMOVE", null), "Image removed — it is kept in the image history.")} data-testid="rv-figure-remove">
            Remove Image
          </Button>
        )}
        {!missing && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => renewFigureAction(f.id, "ENHANCE", null), "Enhanced version made (no AI) — compare it below.")} data-testid="rv-figure-enhance">
            Enhance (no AI)
          </Button>
        )}
        {!missing && (
          <>
            <SelectNative aria-label="Image model for Renew Image" value={model} onChange={(e) => setModel(e.target.value)} disabled={busy || !models.length} data-testid="rv-figure-renew-model">
              <option value="">{models.length ? "Default image model" : "No image model that accepts an image"}</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </SelectNative>
            <Button size="sm" variant="outline" disabled={busy || !models.length} onClick={() => confirm("Send this image to an AI image model (paid, through OpenRouter) to recreate it more clearly? The result is AI-generated, is kept separate, and must be compared and accepted by you.") && act(() => renewFigureAction(f.id, "AI", model || null), "Renewed image made — compare it with the original below.")} data-testid="rv-figure-renew">
              Renew Image
            </Button>
          </>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onUpload(file, f.owner === "OPTION" ? "OPTION" : "STEM", f.optionLabel, f.id);
          }}
          data-testid="rv-figure-replace-input"
        />
      </div>
      {editing && f.pageId && (
        <CropEditor
          pageUrl={`/api/admin/ai-importer/pages/${f.pageId}/image`}
          pageNumber={f.page}
          initial={f.box}
          busy={busy}
          saveLabel="Save crop"
          onCancel={() => setEditing(false)}
          onSave={(box) => {
            setEditing(false);
            act(() => cropFigureAction({ questionId, pageNumber: f.page, box, owner: f.owner === "OPTION" ? "OPTION" : "STEM", optionLabel: f.optionLabel, replaceFigureId: f.id }), "New crop saved and confirmed — the earlier image is kept in the vault.");
          }}
        />
      )}
      {candidates.map((c) => (
        <div key={c.id} className="flex flex-col gap-2 rounded border border-[var(--color-warning)] p-2" data-testid="rv-figure-candidate">
          <p className="text-xs font-medium">
            {c.source === "AI_RENEWED" ? `AI-renewed version (${c.model ?? "image model"}) — AI-generated, may change small text or clinical detail. Compare carefully before accepting.` : `Enhanced version (${c.method ?? "no AI"}).`}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <figure className="flex flex-col gap-1">
              <figcaption className="text-xs text-[var(--color-muted-foreground)]">Original · {f.width}×{f.height}px</figcaption>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/admin/ai-importer/figures/${f.id}/image`} alt="Original image" className="w-full rounded border border-[var(--color-border)] bg-white" />
            </figure>
            <figure className="flex flex-col gap-1">
              <figcaption className="text-xs text-[var(--color-muted-foreground)]">{c.source === "AI_RENEWED" ? "Renewed (AI-generated)" : "Enhanced (no AI)"} · {c.width}×{c.height}px</figcaption>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/admin/ai-importer/figures/${c.id}/image`} alt="New version of the image" className="w-full rounded border border-[var(--color-border)] bg-white" />
            </figure>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => confirm(c.source === "AI_RENEWED" ? "Accept the AI-generated image? Check that every word, label, arrow and clinical detail matches the original." : "Use the enhanced image?") && act(() => decideFigureCandidateAction(c.id, true), "New version accepted — the original is kept in the image history.")} data-testid="rv-candidate-accept">
              Accept
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => (c.source !== "AI_RENEWED" || confirm("Make another AI-renewed version? This is a paid AI image call.")) && act(() => renewFigureAction(f.id, c.source === "AI_RENEWED" ? "AI" : "ENHANCE", null), "Another version made — compare it below.")} data-testid="rv-candidate-retry">
              Retry
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => decideFigureCandidateAction(c.id, false), "Version discarded (kept in the vault).")} data-testid="rv-candidate-discard">
              Discard
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}

type ReviewMsg = { ok: boolean; text: string };
// The page remounts QuestionReview whenever the stored question changes (key = updatedAt), and most actions change it:
// the result message ("Re-scan queued", "Saved and re-checked") is carried across that one remount instead of vanishing.
const carriedMsg = new Map<string, { msg: ReviewMsg; at: number }>();

export function QuestionReview({
  q,
  taxonomy,
  compare,
  history,
  nav = { prev: null, next: null },
}: {
  nav?: { prev: NavQ | null; next: NavQ | null };
  q: ReviewQ;
  taxonomy: { id: string; name: string; topics: { id: string; name: string; subTopics: { id: string; name: string }[] }[] }[];
  compare: RescanCompareView | null;
  history: VersionView[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [holdNote, setHoldNote] = useState("");
  const [holdConfirmed, setHoldConfirmed] = useState(false);
  const [msg, setMsgState] = useState<ReviewMsg | null>(() => {
    const kept = carriedMsg.get(q.id);
    return kept && Date.now() - kept.at < 60_000 ? kept.msg : null;
  });
  // Consumed only once this mount is committed: React may run the initializer of a discarded render attempt first, and
  // deleting there lost the Approve / refusal message (seen intermittently in the browser test, 2026-11-11).
  useEffect(() => {
    carriedMsg.delete(q.id);
  }, [q.id]);
  const setMsg = (m: ReviewMsg | null) => {
    if (m) carriedMsg.set(q.id, { msg: m, at: Date.now() });
    setMsgState(m);
  };
  const initial = {
    number: q.number === null ? "" : String(q.number),
    instructions: q.instructions,
    passage: q.passage,
    stem: q.stem,
    options: q.options.length ? q.options : ["A", "B", "C", "D"].map((label) => ({ label, text: "" })),
    type: q.type,
    format: q.contentFormat,
    explanation: q.explanation,
    pages: q.pages.join(", "),
    hiStem: q.hi?.stem ?? "",
    hiOptions: q.hi?.options ?? [],
  };
  const [form, setForm] = useState(initial);
  const [answer, setAnswer] = useState<string[]>(q.finalAnswer);
  const [subjectId, setSubjectId] = useState(q.subjectId ?? "");
  const [topicId, setTopicId] = useState(q.topicId ?? "");
  const [subTopicId, setSubTopicId] = useState(q.subTopicId ?? "");
  // Off by default (Sprint A, 2026-11-06): remembering is an explicit decision, and it only proposes the example.
  const [rememberTax, setRememberTax] = useState(false);
  const [take, setTake] = useState<Set<string>>(() => new Set(compare?.placeholder ? compare.rows.filter((r) => !r.same).map((r) => r.field) : []));
  const [addImg, setAddImg] = useState({ owner: "STEM", label: "A" });
  const [addCrop, setAddCrop] = useState<number | null>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  // Bilingual: the Hindi version is sent (and so confirmed) only when it was edited or explicitly marked as checked.
  const [hiChecked, setHiChecked] = useState(false);
  const canSave = dirty || (hiChecked && !q.hi?.confirmed);
  const { setDirty } = useContext(ReviewDirty);
  useEffect(() => {
    setDirty(canSave);
    return () => setDirty(false);
  }, [canSave, setDirty]);
  const hiDirty = !!q.hi && (form.hiStem !== initial.hiStem || JSON.stringify(form.hiOptions) !== JSON.stringify(initial.hiOptions));

  const act = (fn: () => Promise<ActionResult>, ok: string | ((d: unknown) => string), thenGo?: string) =>
    start(async () => {
      const r = await callImporter(fn as () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>);
      // A committed change whose follow-up step failed comes back as ok with a warning: shown as a warning, never as success.
      const warning = r.ok ? (r.data as { warning?: string } | null | undefined)?.warning : undefined;
      setMsg(r.ok ? (warning ? { ok: false, text: warning } : { ok: true, text: typeof ok === "function" ? ok(r.data) : ok }) : { ok: false, text: r.error ?? "Failed" });
      // Save & Next moves on only after a clean save; a warning or an error keeps the administrator on this question.
      if (r.ok && thenGo && !warning) router.push(thenGo);
      else if (r.ok) router.refresh();
    });
  const upload = (file: File, owner: "STEM" | "OPTION", label: string | null, replace: string | null) =>
    start(async () => {
      const body = new FormData();
      body.set("file", file);
      body.set("owner", owner);
      if (label) body.set("optionLabel", label);
      if (replace) body.set("replaceFigureId", replace);
      const res = await fetch(`/api/admin/ai-importer/questions/${q.id}/figures`, { method: "POST", body }).catch(() => null);
      const data = res ? await res.json().catch(() => ({})) : {};
      setMsg(res?.ok ? { ok: true, text: replace ? "Image replaced. The previous one is kept in the vault." : "Image added." } : { ok: false, text: data.error ?? "The image could not be uploaded." });
      if (res?.ok) router.refresh();
    });
  // Upload New Image: checked and previewed first; nothing is sent until "Save image".
  const [pendingUpload, setPendingUpload] = useState<{ file: File; url: string; owner: "STEM" | "OPTION"; label: string | null; replace: string | null } | null>(null);
  const previewUrl = pendingUpload?.url;
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  const askUpload = (file: File, owner: "STEM" | "OPTION", label: string | null, replace: string | null) => {
    if (!UPLOAD_TYPES.includes(file.type)) return setMsg({ ok: false, text: "Choose a PNG, JPEG or WebP image." });
    if (file.size > 10 * 1024 * 1024) return setMsg({ ok: false, text: "The image is larger than 10 MB." });
    setPendingUpload({ file, url: URL.createObjectURL(file), owner, label, replace });
  };

  // Client-side checks, shown before anything is sent (the server checks again).
  const problems: string[] = [];
  if (!form.stem.trim()) problems.push("The question text cannot be empty.");
  if (form.number && !/^\d{1,3}$/.test(form.number)) problems.push("The question number must be a whole number from 1 to 999.");
  const pageList = form.pages.split(/[,\s]+/).filter(Boolean).map(Number);
  if (!pageList.length || pageList.some((p) => !Number.isInteger(p) || p < 1 || p > q.pageCount)) problems.push(`Source pages must be numbers from 1 to ${q.pageCount}.`);
  if (q.hi && (hiDirty || hiChecked) && !form.hiStem.trim()) problems.push("The Hindi question text cannot be empty.");
  form.options.forEach((o) => {
    if (!o.text.trim() && !q.figures.some((f) => f.owner === "OPTION" && f.optionLabel === o.label && f.mappingStatus !== "MISSING")) problems.push(`Option ${o.label} has neither text nor an image.`);
  });

  const subject = taxonomy.find((s) => s.id === subjectId);
  const topic = subject?.topics.find((t) => t.id === topicId);
  const save = (thenGo?: string) =>
    act(
      () =>
        editQuestionAction(q.id, {
          stem: form.stem,
          options: form.options,
          type: form.type as never,
          contentFormat: form.format,
          number: form.number ? Number(form.number) : null,
          ...(form.instructions !== initial.instructions ? { instructions: form.instructions } : {}),
          ...(form.passage !== initial.passage ? { passage: form.passage } : {}),
          explanation: form.explanation,
          pages: pageList,
          ...(q.hi && (hiDirty || hiChecked) ? { hi: { stem: form.hiStem, options: form.options.map((_, k) => ({ text: form.hiOptions[k] ?? "" })) } } : {}),
        }),
      "Saved and re-checked. Approve it again when you are done.",
      thenGo,
    );

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2" data-testid="question-review">
      {msg && (
        <p className={`text-sm xl:col-span-2 ${msg.ok ? "text-[var(--color-success)]" : "text-[var(--color-error)]"}`} role={msg.ok ? "status" : "alert"} data-testid="review-msg">
          {msg.text}
        </p>
      )}

      {compare && (
        <Card className="xl:col-span-2" data-testid="rv-compare">
          <CardHeader>
            <CardTitle>Re-scan result waiting for your choice</CardTitle>
            <CardDescription>
              Read again from the original page{compare.model ? ` by ${compare.model}` : ""} on {compare.createdAt}. A re-scan never replaces a question: nothing was changed. {compare.placeholder ? "This question was missing from the extraction — the fields the re-scan found are ticked; check them against the page and save." : "Tick the fields to take from the re-scan; everything else stays as it is now."}
              {compare.approved ? " This question is approved: saving any change withdraws the approval (approve it again after checking)." : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs text-[var(--color-muted-foreground)]">
                <tr>
                  <th className="w-24 py-1 font-medium">Use re-scan</th>
                  <th className="py-1 font-medium">Field</th>
                  <th className="py-1 font-medium">Current (kept unless ticked)</th>
                  <th className="py-1 font-medium">Re-scan</th>
                </tr>
              </thead>
              <tbody>
                {compare.rows.map((r) => (
                  <tr key={r.field} className={`border-t border-[var(--color-border)] align-top ${r.same ? "text-[var(--color-muted-foreground)]" : ""}`} data-testid="rv-compare-row" data-field={r.field} data-same={r.same ? "true" : "false"}>
                    <td className="py-1.5">
                      {!r.same && (
                        <input
                          type="checkbox"
                          aria-label={`Use the re-scan for ${r.label}`}
                          checked={take.has(r.field)}
                          onChange={() => setTake((t) => (t.has(r.field) ? new Set([...t].filter((x) => x !== r.field)) : new Set([...t, r.field])))}
                          data-testid={`rv-take-${r.field}`}
                        />
                      )}
                    </td>
                    <td className="py-1.5 pr-2 font-medium">{r.label}</td>
                    <td className="whitespace-pre-wrap py-1.5 pr-2">{r.current}</td>
                    <td className={`whitespace-pre-wrap py-1.5 ${r.same ? "" : "bg-[var(--color-warning)]/10"}`}>{r.same ? "same" : r.rescan}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={pending} onClick={() => act(() => applyRescanAction(compare.versionId, [...take]), take.size ? "Applied the ticked fields; everything else was kept." : "Kept the current question.")} data-testid="rv-compare-apply">
                {take.size ? `Save ${take.size} ticked field(s)` : "Keep the current question"}
              </Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => discardRescanAction(compare.versionId), "Re-scan result discarded (kept in the history).")} data-testid="rv-compare-discard">
                Discard re-scan result
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {q.academicHold && (
        <Card className="xl:col-span-2" data-testid="rv-academic">
          <CardHeader>
            <CardTitle>Academic review hold</CardTitle>
            <CardDescription>This question cannot be approved or imported while it is held. The hold is cleared only by your explicit academic decision; choosing a subject or topic does not clear it.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <p data-testid="rv-academic-question">
              <span className="text-[var(--color-muted-foreground)]">Question: </span>
              {q.academicHold.label}
            </p>
            <p data-testid="rv-academic-reason">
              <span className="text-[var(--color-muted-foreground)]">Reason: </span>
              <span className="font-medium">{q.academicHold.status}</span>
              {q.academicHold.note ? ` — ${q.academicHold.note}` : ""}
            </p>
            <p data-testid="rv-academic-current">
              <span className="text-[var(--color-muted-foreground)]">Current mapping: </span>
              {q.academicHold.current}
            </p>
            {q.academicHold.evidence.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-[var(--color-muted-foreground)]" data-testid="rv-academic-evidence">
                {q.academicHold.evidence.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            )}
            {q.academicHold.canDecide ? (
              <div className="flex flex-col gap-2 border-t border-[var(--color-border)] pt-2">
                <Label htmlFor="rv-academic-note">Reason for your decision (kept in the audit history)</Label>
                <Textarea id="rv-academic-note" rows={2} maxLength={500} value={holdNote} onChange={(ev) => setHoldNote(ev.target.value)} aria-describedby="rv-academic-note-help" data-testid="rv-academic-note" />
                <p id="rv-academic-note-help" className="text-xs text-[var(--color-muted-foreground)]" data-testid="rv-academic-note-help">
                  {holdNote.replace(/\s/g, "").length < 5 ? "Write at least 5 letters or digits (e.g. \"topic checked against syllabus\") to enable the button." : "Clearing also saves the subject and topic above as your decision, so a later re-classify will not change them."}
                </p>
                <label className="flex items-start gap-2 text-xs">
                  <input type="checkbox" checked={holdConfirmed} onChange={(ev) => setHoldConfirmed(ev.target.checked)} data-testid="rv-academic-confirm" />
                  <span>I have reviewed the subject and topic above and accept them as academically correct.</span>
                </label>
                <div>
                  <Button size="sm" disabled={pending || !holdConfirmed || holdNote.replace(/\s/g, "").length < 5} onClick={() => act(() => clearAcademicReviewAction(q.id, { confirmed: holdConfirmed, note: holdNote }), "Academic hold cleared. The question still needs your approval.")} data-testid="rv-academic-clear">
                    Clear hold — mapping confirmed
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[var(--color-muted-foreground)]" data-testid="rv-academic-readonly">Only a Master Admin can clear an academic-review hold.</p>
            )}
          </CardContent>
        </Card>
      )}

      {q.suggestion && (
        <Card className="xl:col-span-2" data-testid="rv-suggestion">
          <CardHeader>
            <CardTitle>Subject / topic suggestion</CardTitle>
            <CardDescription>Nothing is changed unless you choose “Use suggestion”. Only this exam&apos;s own subjects and topics are suggested.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <p data-testid="rv-suggestion-current">
              <span className="text-[var(--color-muted-foreground)]">Current: </span>
              {taxonomy.find((s) => s.id === q.subjectId)?.name ?? "no subject"} › {taxonomy.find((s) => s.id === q.subjectId)?.topics.find((t) => t.id === q.topicId)?.name ?? "no topic"}
            </p>
            <p data-testid="rv-suggestion-suggested">
              <span className="text-[var(--color-muted-foreground)]">Suggested: </span>
              <span className="font-medium">
                {q.suggestion.subject} › {q.suggestion.topic ?? "no topic"}
                {q.suggestion.subTopic ? ` › ${q.suggestion.subTopic}` : ""}
              </span>
              {q.suggestion.confidence !== null && <span className="ml-1 text-xs text-[var(--color-muted-foreground)]">({Math.round(q.suggestion.confidence * 100)}% · {q.suggestion.source})</span>}
            </p>
            <p className="text-xs">{q.suggestion.reason}</p>
            {q.suggestion.evidence.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-[var(--color-muted-foreground)]" data-testid="rv-suggestion-evidence">
                {q.suggestion.evidence.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={pending} onClick={() => act(() => setTaxonomyAction(q.id, q.suggestion!.subjectId!, q.suggestion!.topicId, q.suggestion!.subTopicId, false), "Suggestion used: subject/topic changed. The question needs approval again.")} data-testid="rv-suggestion-use">
                Use suggestion
              </Button>
              <Button size="sm" variant="outline" disabled={pending || !q.subjectId} onClick={() => act(() => keepTaxonomyAction(q.id), "Kept the current subject/topic (recorded as your decision).")} data-testid="rv-suggestion-keep">
                Keep current
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {(q.languageChecks || q.structureOptions.length > 0) && (
        <Card className="xl:col-span-2" data-testid="rv-language">
          <CardHeader>
            <CardTitle>Language and option content checks</CardTitle>
            <CardDescription>Each field is checked on its own: formulas, structures, numbers and English technical terms are not Hindi errors.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-1 text-sm">
            {q.languageChecks?.map((c) => (
              <p key={c.field} data-testid="rv-language-row" data-outcome={c.outcome} className={c.outcome === "OCR_UNCERTAIN" || c.outcome === "SOURCE_UNAVAILABLE" ? "text-[var(--color-warning)]" : ""}>
                <span className="font-medium">{c.field}:</span> {c.label} — {c.detail}
              </p>
            ))}
            {q.structureOptions.length > 0 && (
              <p className="text-xs text-[var(--color-muted-foreground)]" data-testid="rv-structure-note">
                Option{q.structureOptions.length > 1 ? "s" : ""} {q.structureOptions.join(", ")}: students see the original cropped image. The AI-read formula is kept only as the image&apos;s alt text (for screen readers) and is not chemically verified.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card id="edit" className="scroll-mt-20">
        <CardHeader>
          <CardTitle>Edit question</CardTitle>
          <CardDescription>Your edit is saved beside the original extraction, which is kept with every earlier version. Use $…$ for formulas and \ce{"{…}"} for chemistry with the “formulas” format.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="rv-number">Question number{q.section ? ` (section ${q.section})` : ""}</Label>
              <Input id="rv-number" className="w-24" inputMode="numeric" value={form.number} onChange={(e) => setForm((f) => ({ ...f, number: e.target.value.replace(/\D/g, "") }))} data-testid="rv-number" />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rv-type">Type</Label>
              <SelectNative id="rv-type" value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))} data-testid="rv-type">
                {TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.replace(/_/g, " ").toLowerCase()}
                  </option>
                ))}
              </SelectNative>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rv-format">Text format</Label>
              <SelectNative id="rv-format" value={form.format} onChange={(e) => setForm((f) => ({ ...f, format: e.target.value as "PLAIN" | "RICH_V1" }))}>
                <option value="PLAIN">Plain text</option>
                <option value="RICH_V1">With formulas (KaTeX)</option>
              </SelectNative>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rv-pages">Source page(s)</Label>
              <Input id="rv-pages" className="w-28" value={form.pages} onChange={(e) => setForm((f) => ({ ...f, pages: e.target.value }))} data-testid="rv-pages" />
            </div>
          </div>
          <Label htmlFor="rv-instructions">Instructions printed before the question (usually empty)</Label>
          <Textarea id="rv-instructions" rows={2} value={form.instructions} onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))} data-testid="rv-instructions" />
          <Label htmlFor="rv-passage">Passage shared with other questions (usually empty)</Label>
          <Textarea id="rv-passage" rows={2} value={form.passage} onChange={(e) => setForm((f) => ({ ...f, passage: e.target.value }))} data-testid="rv-passage" />
          <Label htmlFor="rv-stem">Question text</Label>
          <Textarea id="rv-stem" rows={5} value={form.stem} onChange={(e) => setForm((f) => ({ ...f, stem: e.target.value }))} data-testid="rv-stem" />
          {form.options.map((o, i) => (
            <div key={i} className="flex items-start gap-2">
              <span className="mt-2 w-5 font-semibold">{o.label}</span>
              <Textarea rows={2} value={o.text} onChange={(e) => setForm((f) => ({ ...f, options: f.options.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)) }))} aria-label={`Option ${o.label}`} data-testid={`rv-option-${o.label}`} />
            </div>
          ))}
          <div className="flex gap-2">
            {form.options.length < 5 && (
              <Button variant="outline" size="sm" onClick={() => setForm((f) => ({ ...f, options: [...f.options, { label: String.fromCharCode(65 + f.options.length), text: "" }] }))}>
                Add option
              </Button>
            )}
            {form.options.length > 2 && (
              <Button variant="outline" size="sm" onClick={() => setForm((f) => ({ ...f, options: f.options.slice(0, -1) }))}>
                Remove last option
              </Button>
            )}
          </div>
          {q.hi && (
            <div lang="hi" className="flex flex-col gap-2 rounded border border-[var(--color-border)] p-2" data-testid="rv-hi">
              <Label htmlFor="rv-hi-stem">हिंदी प्रश्न (Hindi question text, exactly as printed)</Label>
              <Textarea id="rv-hi-stem" rows={5} value={form.hiStem} onChange={(e) => setForm((f) => ({ ...f, hiStem: e.target.value }))} data-testid="rv-hi-stem" />
              {form.options.map((o, i) => (
                <div key={i} className="flex items-start gap-2">
                  <span className="mt-2 w-5 font-semibold">{o.label}</span>
                  <Textarea rows={2} value={form.hiOptions[i] ?? ""} onChange={(e) => setForm((f) => ({ ...f, hiOptions: f.options.map((_, k) => (k === i ? e.target.value : (f.hiOptions[k] ?? ""))) }))} aria-label={`Hindi option ${o.label}`} data-testid={`rv-hi-option-${o.label}`} />
                </div>
              ))}
              {q.hi.confirmed ? (
                <p className="text-xs text-[var(--color-muted-foreground)]" data-testid="rv-hi-confirmed">The Hindi version was checked by an administrator.</p>
              ) : (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={hiChecked} onChange={(e) => setHiChecked(e.target.checked)} data-testid="rv-hi-checked" />
                  I compared the Hindi version with the page: it is complete, exact and in the same option order.
                </label>
              )}
            </div>
          )}
          <Label htmlFor="rv-explanation">Explanation (optional)</Label>
          <Textarea id="rv-explanation" rows={3} value={form.explanation} onChange={(e) => setForm((f) => ({ ...f, explanation: e.target.value }))} data-testid="rv-explanation" />
          {canSave && problems.length > 0 && (
            <ul className="list-disc pl-5 text-sm text-[var(--color-error)]" role="alert" data-testid="rv-problems">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Button disabled={pending || !canSave || problems.length > 0} onClick={() => save()} data-testid="rv-save">
              Save changes
            </Button>
            {nav.next && (
              <Button variant="outline" disabled={pending || !canSave || problems.length > 0} onClick={() => save(`/admin/ai-importer/questions/${nav.next!.id}`)} data-testid="rv-save-next">
                Save &amp; Next
              </Button>
            )}
            <Button variant="outline" disabled={pending || !dirty} onClick={() => setForm(initial)} data-testid="rv-cancel">
              Cancel
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Admin approval</CardTitle>
            <CardDescription>Only approved questions are added to the Question Bank (as Draft). Any later change withdraws the approval.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            {q.approved && q.approvalOutdated ? (
              <>
                <Badge variant="warning" data-testid="rv-approval-outdated">Approval out of date</Badge>
                <span className="w-full text-xs text-[var(--color-warning)]">{q.approvalOutdated}.</span>
              </>
            ) : q.approved ? (
              <Badge variant="success" data-testid="rv-approved">Approved{q.approvedBy ? ` by ${q.approvedBy}` : ""}</Badge>
            ) : (
              <Badge variant="neutral" data-testid="rv-not-approved">Not approved</Badge>
            )}
            {q.status !== "REJECTED" ? (
              <>
                {!q.approved || q.approvalOutdated ? (
                  <Button size="sm" disabled={pending || dirty} onClick={() => act(() => approveQuestionsAction([q.id]), (d) => {
                    const r = d as { approved: number; refused: { reason: string }[] };
                    return r.approved ? "Approved." : `Not approved: ${r.refused[0]?.reason ?? "it has a problem to fix first"}.`;
                  })} data-testid="rv-approve">
                    {q.approved ? "Approve again" : "Approve"}
                  </Button>
                ) : null}
                {q.approved && (
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => unapproveQuestionsAction([q.id]), "Approval withdrawn.")} data-testid="rv-unapprove">
                    Withdraw approval
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => rejectQuestionsAction([q.id], prompt("Reason (optional):") ?? ""), "Rejected.")} data-testid="rv-reject">
                  Reject
                </Button>
                {q.v2Disagrees && (
                  <Button size="sm" variant="outline" disabled={pending || dirty} onClick={() => {
                    const reason = prompt("Verify 2 disagrees with the stored question. What did you check on the original page that shows the stored question is right? (recorded; this does not approve the question)") ?? "";
                    if (reason.trim()) act(() => resolveVerify2DisagreementAction(q.id, reason), "Verify 2 disagreement resolved (recorded). Approve the question separately.");
                  }} data-testid="rv-resolve-v2">
                    Resolve Verify 2 disagreement…
                  </Button>
                )}
                {q.duplicate && (
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => allowDuplicateAction(q.id, !q.allowDuplicate), q.allowDuplicate ? "Duplicate check restored." : "Will be imported despite the similarity.")} data-testid="rv-allow-dup">
                    {q.allowDuplicate ? "Treat as duplicate again" : "Not a duplicate — import anyway"}
                  </Button>
                )}
              </>
            ) : (
              <Button size="sm" disabled={pending} onClick={() => act(() => restoreQuestionAction(q.id), "Restored.")}>
                Restore
              </Button>
            )}
            {dirty && <span className="text-xs text-[var(--color-warning)]">Save or cancel your edit first.</span>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Answer</CardTitle>
            <CardDescription>Choose the answer only if you are sure. It is recorded as chosen by an administrator — never as the official key.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <div className="flex gap-3">
              {form.options.map((o) => (
                <label key={o.label} className="flex items-center gap-1 text-sm">
                  <input type="checkbox" checked={answer.includes(o.label)} onChange={() => setAnswer((a) => (a.includes(o.label) ? a.filter((x) => x !== o.label) : form.type === "MULTIPLE_CORRECT" ? [...a, o.label] : [o.label]))} data-testid={`rv-answer-${o.label}`} />
                  {o.label}
                </label>
              ))}
            </div>
            <div>
              <Button size="sm" disabled={pending || !answer.length} onClick={() => act(() => setAnswerAction(q.id, answer), "Answer saved.")} data-testid="rv-set-answer">
                Set answer
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Subject, topic and sub-topic</CardTitle>
            <CardDescription>From this exam&apos;s existing configuration only — nothing is created.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-2">
            <SelectNative value={subjectId} onChange={(e) => (setSubjectId(e.target.value), setTopicId(""), setSubTopicId(""))} aria-label="Subject" data-testid="rv-subject">
              <option value="">Subject…</option>
              {taxonomy.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectNative>
            <SelectNative value={topicId} onChange={(e) => (setTopicId(e.target.value), setSubTopicId(""))} aria-label="Topic" disabled={!subject} data-testid="rv-topic">
              <option value="">No topic</option>
              {subject?.topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </SelectNative>
            {topic && topic.subTopics.length > 0 && (
              <SelectNative value={subTopicId} onChange={(e) => setSubTopicId(e.target.value)} aria-label="Sub-topic" data-testid="rv-subtopic">
                <option value="">No sub-topic</option>
                {topic.subTopics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </SelectNative>
            )}
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={rememberTax} onChange={(e) => setRememberTax(e.target.checked)} data-testid="rv-remember-topic" /> Remember as a confirmed example for this exam (proposed now; used only after you approve this question with this subject / topic)
            </label>
            <Button size="sm" disabled={pending || !subjectId} onClick={() => act(() => setTaxonomyAction(q.id, subjectId, topicId || null, subTopicId || null, rememberTax), rememberTax ? "Subject/topic saved and proposed as an example — it is used only after you approve this question. The question still needs approval; run Verify 1 / Verify 2 again to check it." : "Subject/topic saved. The question still needs approval; run Verify 1 / Verify 2 again to check it.")} data-testid="rv-set-topic">
              Save
            </Button>
            {q.classification && (
              <div className="flex w-full flex-col gap-0.5 text-xs text-[var(--color-muted-foreground)]" data-testid="rv-classification">
                <p>
                  Source: {q.classification.source ?? "not set"}
                  {q.classification.confidence !== null ? ` · ${Math.round(q.classification.confidence * 100)}%` : ""}
                  {q.classification.kind ? <span className="ml-1 font-medium text-[var(--color-warning)]">{q.classification.kind}</span> : null}
                </p>
                {q.classification.reason && <p>{q.classification.reason}</p>}
                {q.classification.v1 && <p>Verify 1: {q.classification.v1}</p>}
                {q.classification.v2 && <p>Verify 2: {q.classification.v2}</p>}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Images</CardTitle>
            <CardDescription>Each image is shown complete at its original aspect ratio — tap it to zoom. Originals are never redrawn or deleted; a replacement keeps the old one in the vault.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {q.figures.length === 0 && <p className="text-sm text-[var(--color-muted-foreground)]">No images.</p>}
            {pendingUpload && (
              <div className="flex flex-col gap-2 rounded border border-[var(--color-border)] p-2" data-testid="rv-upload-preview">
                <p className="text-xs font-medium">
                  Preview — {pendingUpload.replace ? "replaces the current image (the current one stays in the image history)" : "new image"} on {pendingUpload.owner === "OPTION" ? `option ${pendingUpload.label}` : "the question text"} · {pendingUpload.file.name} ({Math.round(pendingUpload.file.size / 1024)} KB)
                </p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={pendingUpload.url} alt="Preview of the image to upload" className="max-h-80 w-auto self-start rounded border border-[var(--color-border)] bg-white" />
                <div className="flex gap-2">
                  <Button size="sm" disabled={pending} onClick={() => { const p = pendingUpload; setPendingUpload(null); upload(p.file, p.owner, p.label, p.replace); }} data-testid="rv-upload-save">
                    Save image
                  </Button>
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => setPendingUpload(null)} data-testid="rv-upload-cancel">
                    Cancel
                  </Button>
                </div>
              </div>
            )}
            {q.figures.map((f) => (
              <FigureRow key={f.id} f={f} questionId={q.id} busy={pending} act={act} onUpload={askUpload} candidates={q.figureVersions.filter((v) => v.status === "CANDIDATE" && v.of === f.id)} models={q.renewModels} />
            ))}
            {q.figureVersions.some((v) => v.status !== "CANDIDATE") && (
              <details className="rounded border border-[var(--color-border)] p-2 text-xs" data-testid="rv-image-history">
                <summary className="cursor-pointer font-medium">Image history ({q.figureVersions.filter((v) => v.status !== "CANDIDATE").length}) — earlier, removed and discarded images, all kept</summary>
                <ul className="mt-2 flex flex-col gap-2">
                  {q.figureVersions
                    .filter((v) => v.status !== "CANDIDATE")
                    .map((v) => (
                      <li key={v.id} className="flex flex-wrap items-center gap-2" data-testid="rv-image-history-item">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/api/admin/ai-importer/figures/${v.id}/image`} alt="Earlier image" className="h-16 w-auto rounded border border-[var(--color-border)] bg-white" />
                        <span>
                          {v.status === "REPLACED" ? "Replaced" : v.status === "DETACHED" ? "Removed" : "Discarded version"} · {sourceLabel(v.source)}
                          {v.model ? ` (${v.model})` : ""} · {v.width}×{v.height}px · {new Date(v.at).toLocaleString("en-IN")}
                        </span>
                        {(v.status === "REPLACED" || v.status === "DETACHED") && (
                          <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => restoreFigureAction(v.id), "Earlier image restored — the image it replaces stays in the history.")} data-testid="rv-image-restore">
                            Restore
                          </Button>
                        )}
                      </li>
                    ))}
                </ul>
              </details>
            )}
            <div className="flex flex-wrap items-end gap-2 border-t border-[var(--color-border)] pt-3 text-sm" data-testid="rv-add-image">
              <SelectNative aria-label="Image belongs to" value={addImg.owner === "STEM" ? "STEM" : `OPT:${addImg.label}`} onChange={(e) => setAddImg(e.target.value === "STEM" ? { owner: "STEM", label: "A" } : { owner: "OPTION", label: e.target.value.slice(4) })}>
                <option value="STEM">Question text</option>
                {OPTION_LABELS.slice(0, Math.max(4, form.options.length)).map((l) => (
                  <option key={l} value={`OPT:${l}`}>
                    Option {l}
                  </option>
                ))}
              </SelectNative>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => addRef.current?.click()} data-testid="rv-add-image-button">
                Add an image
              </Button>
              {q.pageImages.length > 0 && (
                <Button size="sm" variant="outline" disabled={pending} onClick={() => setAddCrop((v) => (v === null ? q.pageImages[0].page : null))} data-testid="rv-add-crop">
                  Crop another figure from the page
                </Button>
              )}
              {q.textOnly?.confirmed ? (
                <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => confirmTextOnlyAction(q.id, false), "Text-only decision withdrawn.")} data-testid="rv-text-only-withdraw">
                  Text-only confirmed — withdraw
                </Button>
              ) : q.textOnly?.offer ? (
                <Button size="sm" variant="outline" disabled={pending} onClick={() => confirm("Confirm that this question needs no image? The image flag is cleared for this exact wording; any later change of the text asks again.") && act(() => confirmTextOnlyAction(q.id, true), "Confirmed as text-only — no image needed.")} data-testid="rv-text-only">
                  Confirm text-only, no image needed
                </Button>
              ) : q.textOnly?.refusal ? (
                <span className="text-xs text-[var(--color-muted-foreground)]" data-testid="rv-text-only-refusal">{q.textOnly.refusal}</span>
              ) : null}
              <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => markImageMissingAction(q.id, addImg.owner === "OPTION" ? "OPTION" : "STEM", addImg.owner === "OPTION" ? addImg.label : null, prompt("Describe the missing image (optional):") ?? ""), "Marked missing — upload the image or re-scan the page.")} data-testid="rv-mark-missing">
                Mark an image missing
              </Button>
              <input
                ref={addRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) askUpload(file, addImg.owner === "OPTION" ? "OPTION" : "STEM", addImg.owner === "OPTION" ? addImg.label : null, null);
                }}
                data-testid="rv-add-image-input"
              />
            </div>
            {addCrop !== null && (
              <div className="flex flex-col gap-2" data-testid="rv-add-crop-panel">
                {q.pageImages.length > 1 && (
                  <SelectNative aria-label="Page to crop from" value={String(addCrop)} onChange={(e) => setAddCrop(Number(e.target.value))}>
                    {q.pageImages.map((p) => (
                      <option key={p.page} value={p.page}>
                        Page {p.page}
                      </option>
                    ))}
                  </SelectNative>
                )}
                <CropEditor
                  key={addCrop}
                  pageUrl={`/api/admin/ai-importer/pages/${q.pageImages.find((p) => p.page === addCrop)?.pageId ?? q.pageImages[0].pageId}/image`}
                  pageNumber={addCrop}
                  initial={null}
                  busy={pending}
                  saveLabel={`Add crop to ${addImg.owner === "OPTION" ? `option ${addImg.label}` : "the question text"}`}
                  onCancel={() => setAddCrop(null)}
                  onSave={(box) => {
                    const page = addCrop;
                    setAddCrop(null);
                    act(() => cropFigureAction({ questionId: q.id, pageNumber: page, box, owner: addImg.owner === "OPTION" ? "OPTION" : "STEM", optionLabel: addImg.owner === "OPTION" ? addImg.label : null, replaceFigureId: null }), "Crop added and confirmed.");
                  }}
                />
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Re-scan / re-check</CardTitle>
            <CardDescription>Reads the ORIGINAL uploaded page again. Your corrections are never overwritten: if this question was corrected, the new read waits here for you to compare and choose.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {!q.rescanAllowed.ok && <p className="text-xs text-[var(--color-warning)]" data-testid="rv-rescan-unavailable">{q.rescanAllowed.reason}</p>}
            {q.rescanAllowed.ok && !q.ocrRescanAllowed.ok && <p className="text-xs text-[var(--color-muted-foreground)]" data-testid="rv-rescan-ocr-unavailable">Indra OCR + Hybrid OCR re-scan unavailable: {q.ocrRescanAllowed.reason}</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={pending || !q.rescanAllowed.ok} onClick={() => act(() => rescanQuestionsAction([q.id], "question"), "Re-scan queued — the result appears here when the worker has read the page.")} data-testid="rv-rescan-question">
                Re-scan this question
              </Button>
              <Button size="sm" variant="outline" disabled={pending || !q.rescanAllowed.ok} onClick={() => act(() => rescanQuestionsAction([q.id], "page"), "Re-scan of the whole page queued.")} data-testid="rv-rescan-page">
                Re-scan its source page{q.pages.length > 1 ? "s" : ""}
              </Button>
              <Button size="sm" variant="outline" disabled={pending || !q.ocrRescanAllowed.ok} title={q.ocrRescanAllowed.reason ?? undefined} onClick={() => act(() => rescanQuestionsAction([q.id], "ocr"), "Whole-page re-scan with Indra OCR + Hybrid OCR queued — new readings of every question on the page wait here for you to compare and accept.")} data-testid="rv-rescan-ocr">
                Re-scan entire source page with Indra OCR + Hybrid OCR
              </Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => reverifyAnswerKeyAction([q.id]), (d) => `Answer key re-checked: ${Object.entries((d as { answerStatus: Record<string, number> }).answerStatus).map(([k, n]) => `${k.toLowerCase().replace(/_/g, " ")} ${n}`).join(", ")}.`)} data-testid="rv-reverify-key">
                Re-verify answer key
              </Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => reclassifyQuestionsAction([q.id]), "Queued for subject/topic classification.")} data-testid="rv-reclassify">
                Re-classify subject / topic
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {history.length > 0 && (
        <Card className="xl:col-span-2" data-testid="rv-history">
          <CardHeader>
            <CardTitle>History</CardTitle>
            <CardDescription>Every extraction, re-scan and manual correction of this question, newest first.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2 text-xs">
              {history.map((h) => (
                <li key={h.id} className="rounded border border-[var(--color-border)] p-2" data-testid="rv-history-row" data-kind={h.kind} data-status={h.status ?? ""}>
                  <div className="flex flex-wrap gap-2">
                    <span className="font-medium">{h.kind === "ADMIN_EDIT" ? "Manual correction" : h.kind === "RESCAN" ? "Re-scan" : "Earlier extraction"}</span>
                    {h.status && <Badge variant={h.status === "PENDING" ? "warning" : "neutral"}>{h.status.toLowerCase().replace(/_/g, " ")}</Badge>}
                    <span className="text-[var(--color-muted-foreground)]">
                      {h.createdAt}
                      {h.actor ? ` · ${h.actor}` : ""}
                      {h.model ? ` · ${h.model}` : ""}
                    </span>
                  </div>
                  {h.note && <p className="mt-0.5">{h.note}</p>}
                  {h.changes.length > 0 && (
                    <ul className="mt-1 flex flex-col gap-0.5">
                      {h.changes.slice(0, 12).map((c, i) => (
                        <li key={i} className="[overflow-wrap:anywhere]">
                          <span className="font-medium">{c.field}:</span> <span className="line-through opacity-70">{c.before.slice(0, 200)}</span> → {c.after.slice(0, 200)}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
