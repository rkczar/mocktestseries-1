import { prisma } from "@/lib/prisma";
import { examDayEnd, getExamPolicies, getPremiumPolicy, isPolicyComplete, parseExamPolicy, TRIAL_HOURS_MAX, TRIAL_HOURS_MIN } from "@/lib/premium-policy";
import { TRIAL_HOURS_PRESETS, trialLengthText } from "@/lib/trial-duration";
import { examPolicyBlockers } from "@/lib/premium-admin";
import { formatIst } from "@/lib/ist-time";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectNative } from "@/components/ui/select-native";
import { Button } from "@/components/ui/button";
import { ActionForm } from "./action-form";
import { extendTillExamAccessAction, saveExamPolicyAction, setExamPolicyEnforcementAction } from "../free-access-actions";

/**
 * Admin → Payments → Free Access & Trial → "Other exams". One access policy per
 * additional exam (e.g. UPSC CMS): free PYQ papers + free mocks, everything else
 * Premium. Lists inactive exams too, so a policy can be prepared before launch.
 * View: PAYMENTS_VIEW; every change: PAYMENTS_MANAGE (enforced in the actions).
 */
export async function ExamPoliciesPanel({ canManage, selectedExamId }: { canManage: boolean; selectedExamId: string | null }) {
  const ro = !canManage;
  const [primary, policies, exams] = await Promise.all([
    getPremiumPolicy({ fresh: true }),
    getExamPolicies({ fresh: true }),
    prisma.exam.findMany({ select: { id: true, name: true, code: true, isActive: true }, orderBy: [{ order: "asc" }, { name: "asc" }] }),
  ]);
  const options = exams.filter((e) => e.id !== primary.examId);
  const exam = options.find((e) => e.id === selectedExamId) ?? null;
  const policy = exam ? (policies.get(exam.id) ?? parseExamPolicy(exam.id, null)) : null;
  const [products, papers, mocks] = exam
    ? await Promise.all([
        prisma.product.findMany({
          where: { examId: exam.id, accessType: "PAID" },
          select: { id: true, code: true, name: true, isActive: true, isVisible: true, purchaseEnabled: true, sellingPricePaise: true },
          orderBy: { order: "asc" },
        }),
        prisma.previousYearPaper.findMany({ where: { examId: exam.id }, select: { id: true, title: true, year: true, isActive: true }, orderBy: [{ year: "desc" }, { order: "asc" }] }),
        prisma.mockTest.findMany({ where: { examId: exam.id, status: "PUBLISHED" }, select: { id: true, title: true, coverageType: true }, orderBy: { createdAt: "asc" } }),
      ])
    : [[], [], []];
  const on = Boolean(policy?.enforcementEnabled && isPolicyComplete(policy));
  const blockers = policy ? examPolicyBlockers(policy) : [];
  const freePapers = new Set([...(policy?.freePyqIds ?? []), ...(policy?.freePyqId ? [policy.freePyqId] : [])]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Other exams — access policy {exam ? <Badge variant={on ? "primary" : "neutral"}>{on ? "ON" : "OFF"}</Badge> : null}
        </CardTitle>
        <CardDescription>
          For exams other than the one above: choose the free PYQ papers and free mocks; with enforcement ON every other test of that exam needs one of its
          Premium products. This exam&rsquo;s own Free Trial (one per student for this exam, started from a Premium lock) and its own &ldquo;Till Exam&rdquo; date; no popups or reminder emails here — those stay with the main policy. Policies of different exams never affect each other.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="tab" value="free-access" />
          <div className="flex flex-col gap-1">
            <Label htmlFor="ep-exam">Exam</Label>
            <SelectNative id="ep-exam" name="policyExam" defaultValue={exam?.id ?? ""}>
              <option value="">Select an exam…</option>
              {options.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name} ({e.code}){e.isActive ? "" : " — inactive"}
                  {policies.get(e.id)?.enforcementEnabled ? " — ON" : ""}
                </option>
              ))}
            </SelectNative>
          </div>
          <Button type="submit" variant="outline" size="sm">
            Open
          </Button>
        </form>

        {exam && policy ? (
          <>
            <p className="text-xs text-[var(--color-muted-foreground)]">
              {policy.updatedAt ? `Last saved ${formatIst(new Date(policy.updatedAt))}.` : "Not saved yet."}
              {policy.enforcedSince ? ` Last switched ON: ${formatIst(new Date(policy.enforcedSince))}.` : ""}
            </p>
            <ActionForm action={saveExamPolicyAction} submitLabel="Save exam policy" readOnly={ro} className="flex flex-col gap-4">
              <input type="hidden" name="examId" value={exam.id} />
              <fieldset className="flex flex-col gap-1">
                <legend className="text-sm font-medium">Premium products (unlock every test of this exam)</legend>
                {products.length === 0 ? <p className="text-xs text-[var(--color-error)]">This exam has no PAID product yet.</p> : null}
                {products.map((p) => (
                  <label key={p.id} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" name="premiumProductIds" value={p.id} defaultChecked={policy.premiumProductIds.includes(p.id)} className="mt-0.5 h-4 w-4" />
                    <span>
                      {p.name} ({p.code}) · ₹{(p.sellingPricePaise / 100).toFixed(0)}
                      {!p.isActive ? " · inactive" : !p.isVisible || !p.purchaseEnabled ? " · hidden / not purchasable" : ""}
                    </span>
                  </label>
                ))}
                {products.map((p) => (
                  <label key={`till-${p.id}`} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" name="tillExamProductIds" value={p.id} defaultChecked={policy.tillExamProductIds.includes(p.id)} className="mt-0.5 h-4 w-4" />
                    <span>&ldquo;Till Exam&rdquo; validity for {p.code} (access at least until the end of the exam day below)</span>
                  </label>
                ))}
                <div className="mt-1 flex flex-col gap-1">
                  <Label htmlFor="ep-examdate">Exam date (IST) for &ldquo;Till Exam&rdquo;</Label>
                  <Input id="ep-examdate" name="examDate" type="date" defaultValue={policy.examDate ?? ""} className="max-w-[12rem]" />
                  <span className="text-xs text-[var(--color-muted-foreground)]">
                    {examDayEnd(policy.examDate) ? `Till-Exam access ends ${formatIst(examDayEnd(policy.examDate)!)}.` : "Not set."} When the official date changes, save the new date here, then use
                    &ldquo;Extend access&rdquo; below for existing buyers (and update the product&rsquo;s fixed end date if the exam moves earlier).
                  </span>
                </div>
              </fieldset>
              <fieldset className="flex flex-col gap-1">
                <legend className="text-sm font-medium">Free PYQ papers</legend>
                {papers.map((p) => (
                  <label key={p.id} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" name="freePyqIds" value={p.id} defaultChecked={freePapers.has(p.id)} className="mt-0.5 h-4 w-4" />
                    <span>
                      {p.year} · {p.title}
                      {p.isActive ? "" : " · inactive"}
                    </span>
                  </label>
                ))}
              </fieldset>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ep-mock">Free Mock Test</Label>
                  <SelectNative id="ep-mock" name="freeMockTestId" defaultValue={policy.freeMockTestId ?? ""}>
                    <option value="">None</option>
                    {mocks.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                  </SelectNative>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ep-smock">Free Subject Mock Test</Label>
                  <SelectNative id="ep-smock" name="freeSubjectMockTestId" defaultValue={policy.freeSubjectMockTestId ?? ""}>
                    <option value="">None</option>
                    {mocks
                      .filter((m) => m.coverageType === "SUBJECT_WISE")
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.title}
                        </option>
                      ))}
                  </SelectNative>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ep-grace">Grace for untimed attempts (minutes)</Label>
                  <Input id="ep-grace" name="attemptGraceMinutes" type="number" min={0} defaultValue={policy.attemptGraceMinutes} />
                </div>
                <div className="flex flex-col gap-2">
                  <Label>Free Trial (this exam only)</Label>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" name="trialEnabled" defaultChecked={policy.trialEnabled} className="mt-0.5 h-4 w-4" />
                    <span>Free Trial ON</span>
                  </label>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" name="requireVerifiedMobile" defaultChecked={policy.requireVerifiedMobile} className="mt-0.5 h-4 w-4" />
                    <span>Require a verified mobile (one trial per number for this exam)</span>
                  </label>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ep-hours">Trial duration (hours)</Label>
                  <SelectNative id="ep-hours" name="trialHours" defaultValue={String(policy.trialHours)}>
                    {[...new Set([...TRIAL_HOURS_PRESETS, policy.trialHours])]
                      .filter((h) => h >= TRIAL_HOURS_MIN && h <= TRIAL_HOURS_MAX)
                      .sort((a, b) => a - b)
                      .map((h) => (
                        <option key={h} value={h}>
                          {h} {h === 1 ? "hour" : "hours"}
                          {h % 24 === 0 ? ` (${trialLengthText(h)})` : ""}
                        </option>
                      ))}
                  </SelectNative>
                  <span className="text-xs text-[var(--color-muted-foreground)]">
                    Now: {trialLengthText(policy.trialHours)}, {policy.trialEnabled ? "ON" : "OFF"}. Applies to trials started after saving.
                  </span>
                </div>
              </div>
            </ActionForm>

            {!on && blockers.length ? (
              <ul className="list-disc pl-5 text-xs text-[var(--color-error)]">
                {blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            ) : null}
            <ActionForm
              action={setExamPolicyEnforcementAction}
              submitLabel={on ? "Switch OFF" : "Switch ON"}
              readOnly={ro}
              variant={on ? "outline" : "primary"}
              className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end"
            >
              <input type="hidden" name="examId" value={exam.id} />
              <input type="hidden" name="enforcement" value={on ? "OFF" : "ON"} />
              <div className="flex flex-col gap-1">
                <Label htmlFor="ep-confirm">Confirm</Label>
                <Input id="ep-confirm" name="confirm" autoComplete="off" />
                <p className="text-[11px] text-[var(--color-muted-foreground)]">Type {on ? "DISABLE" : "ENABLE"} to confirm.</p>
              </div>
            </ActionForm>
            <ActionForm
              action={extendTillExamAccessAction}
              submitLabel="Extend access"
              readOnly={ro || !examDayEnd(policy.examDate)}
              variant="outline"
              className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end"
            >
              <input type="hidden" name="examId" value={exam.id} />
              <div className="flex flex-col gap-1">
                <Label htmlFor="ep-extend">Extend &ldquo;Till Exam&rdquo; access for this exam</Label>
                <Input id="ep-extend" name="confirm" autoComplete="off" />
                <p className="text-[11px] text-[var(--color-muted-foreground)]">
                  Moves ACTIVE Till-Exam subscriptions of this exam that end earlier to the end of the exam day above. Never shortens. Type EXTEND to confirm.
                </p>
              </div>
            </ActionForm>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
