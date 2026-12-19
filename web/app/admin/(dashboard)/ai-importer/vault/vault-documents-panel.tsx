"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatBytes } from "@/lib/ai-import/config";

export interface VaultDocRow {
  id: string;
  displayName: string;
  originalName: string;
  ext: string;
  typeLabel: string;
  bytes: number;
  declaredBytes: number;
  pageCount: number | null;
  sha256: string | null;
  status: "UPLOADING" | "UPLOADED" | "REJECTED";
  errorMessage: string | null;
  uploadedBy: string;
  createdAt: string;
  uploadedAt: string | null;
  history: { at: string; action: string; by: string }[];
}

interface Props {
  docs: VaultDocRow[];
  canUpload: boolean;
  canManage: boolean;
  accept: string[];
  limits: { maxFileMb: number; minFreeGb: number };
  usage: { docsBytes: number; docsCount: number; freeBytes: number; totalBytes: number };
}

type Job = { key: string; name: string; size: number; done: number; state: "uploading" | "paused" | "retrying" | "finishing" | "done" | "failed"; message?: string; file: File; abort?: AbortController };

const STATUS: Record<VaultDocRow["status"], { label: string; variant: "success" | "warning" | "error" }> = {
  UPLOADED: { label: "Stored", variant: "success" },
  UPLOADING: { label: "Incomplete upload", variant: "warning" },
  REJECTED: { label: "Rejected", variant: "error" },
};

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const resumeKey = (f: File) => `mts-vault-upload:${f.name}|${f.size}|${f.lastModified}`;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; reason?: string };
  if (!res.ok) throw Object.assign(new Error(body.error ?? body.reason ?? `Request failed (${res.status})`), { status: res.status });
  return body;
}

export function VaultDocumentsPanel({ docs, canUpload, canManage, accept, limits, usage }: Props) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [details, setDetails] = useState<VaultDocRow | null>(null);
  const [verify, setVerify] = useState<string | null>(null);
  const patch = (key: string, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.key === key ? { ...j, ...p } : j)));

  /** Uploads (or resumes) one file: only the chunks the server lacks are sent; each chunk retries on its own. */
  async function run(file: File, key: string) {
    const abort = new AbortController();
    patch(key, { state: "uploading", message: undefined, abort });
    try {
      let id = localStorage.getItem(resumeKey(file));
      let plan: { chunks: number; chunkBytes: number; received: number[] } | null = null;
      if (id) {
        const s = await api<{ status: string; chunks: number; chunkBytes: number; received: number[] }>(`/api/admin/vault/documents/${id}`).catch(() => null);
        if (s?.status === "UPLOADING") plan = { chunks: s.chunks, chunkBytes: s.chunkBytes, received: s.received };
      }
      if (!plan) {
        const s = await api<{ id: string; chunks: number; chunkBytes: number }>("/api/admin/vault/documents", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: file.name, size: file.size }) });
        id = s.id;
        localStorage.setItem(resumeKey(file), id);
        plan = { chunks: s.chunks, chunkBytes: s.chunkBytes, received: [] };
      }
      const have = new Set(plan.received);
      let done = have.size;
      patch(key, { done: Math.min(file.size, done * plan.chunkBytes) });
      for (let i = 0; i < plan.chunks; i++) {
        if (have.has(i)) continue;
        const blob = await file.slice(i * plan.chunkBytes, Math.min(file.size, (i + 1) * plan.chunkBytes)).arrayBuffer();
        const sha = hex(await crypto.subtle.digest("SHA-256", blob));
        for (let attempt = 1; ; attempt++) {
          if (abort.signal.aborted) return patch(key, { state: "paused", message: "Paused. Resume continues from the last stored part." });
          try {
            await api(`/api/admin/vault/documents/${id}/chunks/${i}`, { method: "PUT", body: blob, headers: { "x-chunk-sha256": sha }, signal: abort.signal });
            break;
          } catch (e) {
            if (abort.signal.aborted) return patch(key, { state: "paused", message: "Paused. Resume continues from the last stored part." });
            const status = (e as { status?: number }).status;
            if (attempt >= 6 || status === 403 || status === 404 || status === 409 || status === 413) throw e;
            patch(key, { state: "retrying", message: `Part ${i + 1} failed (${(e as Error).message}); retrying (${attempt}/5)…` });
            await sleep(1000 * 2 ** (attempt - 1));
            patch(key, { state: "uploading", message: undefined });
          }
        }
        done++;
        patch(key, { done: Math.min(file.size, done * plan.chunkBytes) });
      }
      patch(key, { state: "finishing", message: "Verifying size, type and SHA-256…" });
      const r = await api<{ ok: boolean; sha256?: string; reason?: string }>(`/api/admin/vault/documents/${id}/complete`, { method: "POST" });
      localStorage.removeItem(resumeKey(file));
      patch(key, { state: "done", done: file.size, message: `Stored. SHA-256 ${r.sha256}` });
      router.refresh();
    } catch (e) {
      const msg = (e as Error).message;
      // A rejected or finished upload cannot be resumed: the next try starts a fresh upload.
      if ([404, 409, 422].includes((e as { status?: number }).status ?? 0)) localStorage.removeItem(resumeKey(file));
      patch(key, { state: "failed", message: msg });
      router.refresh();
    }
  }

  function pick(files: FileList | null) {
    if (!files) return;
    const added: Job[] = [...files].map((file) => ({ key: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`, name: file.name, size: file.size, done: 0, state: "paused", file }));
    for (const j of added) {
      if (j.size > limits.maxFileMb * 1024 * 1024) {
        j.state = "failed";
        j.message = `Larger than the ${limits.maxFileMb} MB limit.`;
      }
    }
    setJobs((js) => [...added, ...js]);
    // One upload at a time keeps the server and the connection steady.
    void (async () => {
      for (const j of added) if (j.state !== "failed") await run(j.file, j.key);
    })();
    if (input.current) input.current.value = "";
  }

  async function rename(d: VaultDocRow) {
    const name = prompt("New display name (the stored file is not changed):", d.displayName);
    if (!name || name.trim() === d.displayName) return;
    try {
      await api(`/api/admin/vault/documents/${d.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: name }) });
      router.refresh();
    } catch (e) {
      alert((e as Error).message);
    }
  }

  async function remove(d: VaultDocRow) {
    if (!confirm(`Delete "${d.displayName}"?\n\nThe stored bytes are removed unless an import or another vault file uses the same file. This cannot be undone.`)) return;
    try {
      await api(`/api/admin/vault/documents/${d.id}`, { method: "DELETE" });
      router.refresh();
    } catch (e) {
      alert((e as Error).message);
    }
  }

  async function check(d: VaultDocRow) {
    setVerify("Checking… (large files take a few seconds)");
    try {
      const r = await api<{ ok: boolean; actual: string }>(`/api/admin/vault/documents/${d.id}/verify`, { method: "POST" });
      setVerify(r.ok ? "Checksum matches: the stored file is intact." : `MISMATCH: stored file hashes to ${r.actual}.`);
    } catch (e) {
      setVerify((e as Error).message);
    }
  }

  const types = useMemo(() => [...new Set(docs.map((d) => d.typeLabel))].sort(), [docs]);
  const q = query.trim().toLowerCase();
  const shown = docs.filter((d) => (!type || d.typeLabel === type) && (!q || d.displayName.toLowerCase().includes(q) || d.originalName.toLowerCase().includes(q)));
  const usedPct = usage.totalBytes ? Math.round(((usage.totalBytes - usage.freeBytes) / usage.totalBytes) * 100) : 0;
  const lowSpace = usage.freeBytes < (limits.minFreeGb + 2 * limits.maxFileMb / 1024) * 1024 ** 3;

  return (
    <div className="flex flex-col gap-3" data-testid="vault-documents">
      <div className="grid gap-2 text-sm sm:grid-cols-3">
        <div className="rounded-md border border-[var(--color-border)] p-3">
          <div className="text-xs text-[var(--color-muted-foreground)]">Original files</div>
          <div className="font-medium">{usage.docsCount} · {formatBytes(usage.docsBytes)}</div>
        </div>
        <div className="rounded-md border border-[var(--color-border)] p-3" data-testid="vault-disk">
          <div className="text-xs text-[var(--color-muted-foreground)]">Server disk</div>
          <div className="font-medium">{formatBytes(usage.freeBytes)} free of {formatBytes(usage.totalBytes)} ({usedPct}% used)</div>
          <div className="mt-1 h-1.5 w-full rounded bg-[color-mix(in_srgb,var(--color-foreground)_10%,transparent)]">
            <div className={`h-1.5 rounded ${lowSpace ? "bg-[var(--color-warning)]" : "bg-[var(--color-primary)]"}`} style={{ width: `${usedPct}%` }} />
          </div>
        </div>
        <div className="rounded-md border border-[var(--color-border)] p-3">
          <div className="text-xs text-[var(--color-muted-foreground)]">Limits</div>
          <div className="font-medium">Up to {limits.maxFileMb} MB per file · {limits.minFreeGb} GB always kept free</div>
        </div>
      </div>
      {lowSpace && (
        <p className="text-sm text-[var(--color-warning)]" role="alert">
          Disk space is low: a file of the maximum size may be refused. Free space in the Storage Manager before uploading large files.
        </p>
      )}

      {canUpload && (
        <div className="flex flex-wrap items-center gap-2">
          <input ref={input} type="file" multiple className="hidden" accept={accept.map((e) => `.${e}`).join(",")} onChange={(e) => pick(e.target.files)} data-testid="vault-file-input" />
          <Button type="button" onClick={() => input.current?.click()} data-testid="vault-upload">
            Upload Original File
          </Button>
          <span className="text-xs text-[var(--color-muted-foreground)]">
            {accept.map((e) => e.toUpperCase()).join(", ")} · stored exactly as uploaded. If an upload stops, choose the same file again to resume it.
          </span>
        </div>
      )}

      {jobs.length > 0 && (
        <ul className="flex flex-col gap-2" data-testid="vault-upload-list">
          {jobs.map((j) => {
            const pct = j.size ? Math.floor((j.done / j.size) * 100) : 0;
            return (
              <li key={j.key} className="rounded-md border border-[var(--color-border)] p-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-medium">{j.name}</span>
                  <span className="text-xs text-[var(--color-muted-foreground)]">
                    {formatBytes(j.done)} / {formatBytes(j.size)} · {pct}%
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full rounded bg-[color-mix(in_srgb,var(--color-foreground)_10%,transparent)]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Upload of ${j.name}`}>
                  <div className={`h-1.5 rounded ${j.state === "failed" ? "bg-[var(--color-error)]" : j.state === "done" ? "bg-[var(--color-success)]" : "bg-[var(--color-primary)]"}`} style={{ width: `${pct}%` }} />
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                  <span className={j.state === "failed" ? "text-[var(--color-error)]" : "text-[var(--color-muted-foreground)]"} data-testid="vault-upload-state">
                    {j.state === "uploading" ? "Uploading…" : j.state === "retrying" || j.state === "finishing" || j.state === "paused" || j.state === "failed" || j.state === "done" ? j.message ?? j.state : ""}
                  </span>
                  {(j.state === "uploading" || j.state === "retrying") && (
                    <Button type="button" size="compact" variant="outline" onClick={() => j.abort?.abort()}>
                      Pause
                    </Button>
                  )}
                  {(j.state === "paused" || j.state === "failed") && j.size <= limits.maxFileMb * 1024 * 1024 && (
                    <Button type="button" size="compact" variant="outline" onClick={() => void run(j.file, j.key)} data-testid="vault-upload-resume">
                      {j.state === "paused" ? "Resume" : "Retry"}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap gap-2">
        <Input className="max-w-xs" placeholder="Search by file name" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search by file name" data-testid="vault-search" />
        <select className="h-10 rounded-md border border-[var(--color-border)] bg-transparent px-2 text-sm" value={type} onChange={(e) => setType(e.target.value)} aria-label="Filter by file type">
          <option value="">All types</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-sm" data-testid="vault-documents-table">
          <thead className="text-xs text-[var(--color-muted-foreground)]">
            <tr>
              {["Name", "Type", "Size", "Pages", "Uploaded", "By", "Status", ""].map((h) => (
                <th key={h} className="py-1 pr-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={8} className="py-3 text-[var(--color-muted-foreground)]">
                  {docs.length ? "No file matches the search." : "No original files uploaded yet."}
                </td>
              </tr>
            )}
            {shown.map((d) => (
              <tr key={d.id} className="border-t border-[var(--color-border)]" data-testid="vault-document-row">
                <td className="max-w-[320px] py-1.5 pr-2">
                  <div className="truncate font-medium" title={d.displayName}>{d.displayName}</div>
                  {d.displayName !== d.originalName && <div className="truncate text-xs text-[var(--color-muted-foreground)]" title={d.originalName}>Original: {d.originalName}</div>}
                </td>
                <td className="py-1.5 pr-2">{d.typeLabel}</td>
                <td className="py-1.5 pr-2">{formatBytes(d.bytes || d.declaredBytes)}</td>
                <td className="py-1.5 pr-2">{d.pageCount ?? "—"}</td>
                <td className="py-1.5 pr-2 text-xs">{fmt(d.uploadedAt ?? d.createdAt)}</td>
                <td className="py-1.5 pr-2 text-xs">{d.uploadedBy}</td>
                <td className="py-1.5 pr-2">
                  <Badge variant={STATUS[d.status].variant} title={d.errorMessage ?? undefined}>{STATUS[d.status].label}</Badge>
                </td>
                <td className="space-x-2 whitespace-nowrap py-1.5 pr-2 text-xs">
                  {d.status === "UPLOADED" && <a className="underline" href={`/api/admin/vault/documents/${d.id}/download`}>Download</a>}
                  <button type="button" className="underline" onClick={() => { setVerify(null); setDetails(d); }}>Details</button>
                  {canUpload && d.status === "UPLOADED" && <button type="button" className="underline" onClick={() => rename(d)} data-testid="vault-rename">Rename</button>}
                  {canManage && <button type="button" className="text-[var(--color-error)] underline" onClick={() => remove(d)} data-testid="vault-delete">Delete</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={!!details} onOpenChange={(o) => !o && setDetails(null)}>
        {details && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="break-all">{details.displayName}</DialogTitle>
              <DialogDescription>Stored privately in the vault; never public.</DialogDescription>
            </DialogHeader>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm" data-testid="vault-details">
              <dt className="text-[var(--color-muted-foreground)]">File ID</dt><dd className="break-all font-mono text-xs">{details.id}</dd>
              <dt className="text-[var(--color-muted-foreground)]">Original name</dt><dd className="break-all">{details.originalName}</dd>
              <dt className="text-[var(--color-muted-foreground)]">Type</dt><dd>{details.typeLabel} (.{details.ext})</dd>
              <dt className="text-[var(--color-muted-foreground)]">Size</dt><dd>{formatBytes(details.bytes || details.declaredBytes)} ({(details.bytes || details.declaredBytes).toLocaleString("en-IN")} bytes)</dd>
              <dt className="text-[var(--color-muted-foreground)]">Pages</dt><dd>{details.pageCount ?? "—"}</dd>
              <dt className="text-[var(--color-muted-foreground)]">SHA-256</dt><dd className="break-all font-mono text-xs">{details.sha256 ?? "—"}</dd>
              <dt className="text-[var(--color-muted-foreground)]">Uploaded</dt><dd>{fmt(details.uploadedAt ?? details.createdAt)} by {details.uploadedBy}</dd>
              <dt className="text-[var(--color-muted-foreground)]">Status</dt><dd>{STATUS[details.status].label}{details.errorMessage ? ` — ${details.errorMessage}` : ""}</dd>
            </dl>
            {details.history.length > 0 && (
              <div className="text-xs">
                <div className="mb-1 font-medium">History</div>
                <ul className="flex flex-col gap-0.5 text-[var(--color-muted-foreground)]">
                  {details.history.map((h, i) => (
                    <li key={i}>{fmt(h.at)} · {h.action} · {h.by}</li>
                  ))}
                </ul>
              </div>
            )}
            {details.status === "UPLOADED" && (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => check(details)} data-testid="vault-verify">Verify checksum</Button>
                {verify && <span className="text-xs" data-testid="vault-verify-result">{verify}</span>}
              </div>
            )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
