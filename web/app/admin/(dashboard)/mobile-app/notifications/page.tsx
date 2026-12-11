import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getAdminSession } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { BODY_MAX, TITLE_MAX, audiencePreview, deliveryLog, parseComposer, sendBlockedReason } from "@/lib/mobile/push-admin";
import { RestrictedCard } from "@/components/admin/restricted-card";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SelectNative } from "@/components/ui/select-native";
import { Button } from "@/components/ui/button";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { sendPushAction } from "./actions";

export const metadata = { title: "Mobile Push Notifications — Mock Test Series.in Admin" };
export const dynamic = "force-dynamic";

const IST: Intl.DateTimeFormatOptions = { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" };
type SP = Record<string, string | undefined>;

export default async function MobilePushAdminPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await getAdminSession();
  if (session?.user?.role !== "MASTER_ADMIN" || !session.user.permissions?.includes(PERMISSIONS.SETTINGS_MANAGE)) return <RestrictedCard title="Mobile Push Notifications" />;

  const sp = await searchParams;
  const fd = new FormData();
  for (const k of ["title", "body", "link", "audience", "examId", "studentId"]) fd.set(k, sp[k] ?? "");
  const previewing = Boolean(sp.preview);
  const { composer, errors } = parseComposer(fd);
  const [exams, log, preview] = await Promise.all([
    prisma.exam.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    deliveryLog(),
    composer ? audiencePreview(composer.audience) : null,
  ]);
  const blocked = preview ? sendBlockedReason(preview.devices) : "Preview a valid notification first.";
  const v = (k: string) => sp[k] ?? "";

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/mobile-app" className="text-sm text-[var(--color-primary)] hover:underline">← Mobile App</Link>
        <h1 className="text-2xl font-semibold">Push Notifications</h1>
        <p className="text-sm text-[var(--color-muted-foreground)]">Compose and preview app push notifications. Drafts are not saved (the delivery table is also each student&apos;s Alerts list), so the preview lives in this page&apos;s URL only.</p>
      </div>
      {sp.error && <p role="alert" className="text-sm text-[var(--color-error)]">{sp.error === "forbidden" ? "Only the Master Admin can send." : sp.error}</p>}
      {sp.sent && <p className="text-sm text-[var(--color-success)]">Queued for {sp.sent} student(s).</p>}

      <Card>
        <CardHeader>
          <CardTitle>Composer</CardTitle>
          <CardDescription>Opted-out students (announcement notifications off) are never counted or sent.</CardDescription>
        </CardHeader>
        <CardContent>
          <form method="get" className="space-y-3">
            <input type="hidden" name="preview" value="1" />
            <label className="block text-sm">Title (max {TITLE_MAX})<Input name="title" maxLength={TITLE_MAX} required defaultValue={v("title")} /></label>
            <label className="block text-sm">Body (max {BODY_MAX})<Textarea name="body" maxLength={BODY_MAX} required defaultValue={v("body")} /></label>
            <label className="block text-sm">Deep link (optional, in-app path e.g. /tests or /results/ID)<Input name="link" maxLength={300} defaultValue={v("link")} /></label>
            <label className="block text-sm">Audience
              <SelectNative name="audience" defaultValue={v("audience") || "all"}>
                <option value="all">All app users</option>
                <option value="exam">Students of an exam</option>
                <option value="student">Single student (Student ID)</option>
              </SelectNative>
            </label>
            <label className="block text-sm">Exam (for &quot;Students of an exam&quot;)
              <SelectNative name="examId" defaultValue={v("examId")}>
                <option value="">—</option>
                {exams.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </SelectNative>
            </label>
            <label className="block text-sm">Student ID (for &quot;Single student&quot;)<Input name="studentId" defaultValue={v("studentId")} /></label>
            <Button type="submit" variant="outline">Preview recipients</Button>
          </form>
          {previewing && errors.length > 0 && <ul role="alert" className="mt-3 list-disc pl-5 text-sm text-[var(--color-error)]">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
          {preview && (
            <div className="mt-4 space-y-3 border-t border-[var(--color-border)] pt-4 text-sm">
              <p>Recipients: <strong>{preview.devices}</strong> device(s) of {preview.students} student(s).</p>
              <form action={sendPushAction} className="space-y-2">
                {["title", "body", "link", "audience", "examId", "studentId"].map((k) => <input key={k} type="hidden" name={k} value={v(k)} />)}
                <label className="block">Type the recipient count ({preview.devices}) to confirm<Input name="confirm" autoComplete="off" disabled={Boolean(blocked)} /></label>
                <PendingSubmitButton disabled={Boolean(blocked)}>Send</PendingSubmitButton>
                {blocked && <p className="text-[var(--color-muted-foreground)]">Send disabled: {blocked}</p>}
              </form>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Delivery log</CardTitle>
          <CardDescription>Last 50 push deliveries (all triggers).</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr><th>When (IST)</th><th>Student</th><th>Event</th><th>Title</th><th>Status</th><th>Tickets OK/all</th><th>Errors</th></tr></thead>
            <tbody>
              {log.map((r) => (
                <tr key={r.id} className="border-t border-[var(--color-border)]">
                  <td>{r.createdAt.toLocaleString("en-IN", IST)}</td>
                  <td>{r.studentId}</td>
                  <td>{r.eventKey.split(":")[0]} · {r.category}</td>
                  <td>{r.title}</td>
                  <td><Badge variant={r.status === "SENT" ? "success" : "neutral"}>{r.status}</Badge>{r.skipReason ? ` ${r.skipReason}` : ""}</td>
                  <td>{r.ok}/{r.ticketCount}</td>
                  <td>{r.errors || "—"}</td>
                </tr>
              ))}
              {log.length === 0 && <tr><td colSpan={7}>No deliveries yet.</td></tr>}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
