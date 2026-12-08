"use server";

import { revalidatePath } from "next/cache";
import { requireStudentOrLogin } from "@/lib/student-session";
import { claimTrialPopup, getTrialStatus, startPremiumTrial, type TrialPopupData } from "@/lib/premium-trial";
import { PLANS_AND_PRICING_PATH } from "@/lib/plans-path";

/**
 * Dashboard-entry popup. Called once on mount: the server decides the state
 * and claims today's slot (lib/premium-trial.ts#claimTrialPopup), so a
 * refresh or another tab gets null. `force` = the student arrived from a
 * Premium lock (?premium=locked) and should see their options right away.
 */
/** examId from the client only picks which exam's policy to read; every rule is decided on the server. */
const BAD_EXAM = Symbol("bad exam");
function examArg(examId: unknown): string | undefined | typeof BAD_EXAM {
  if (examId === undefined || examId === null) return undefined;
  return typeof examId === "string" && /^[a-z0-9]{1,40}$/i.test(examId) ? examId : BAD_EXAM;
}

export async function claimTrialPopupAction(force: boolean, examId?: string): Promise<TrialPopupData | { redirect: string } | null> {
  const student = await requireStudentOrLogin();
  const exam = examArg(examId);
  if (exam === BAD_EXAM) return null;
  try {
    const data = await claimTrialPopup(student.id, { force, examId: exam });
    // Arrived from a Premium lock but no trial can be offered (e.g. the mobile
    // already used one): send them to the plans rather than leave the Unlock
    // click doing nothing. Paid / enforcement-OFF students stay put.
    if (!data && force && (await getTrialStatus(student.id, undefined, exam)).phase === "INELIGIBLE") return { redirect: PLANS_AND_PRICING_PATH };
    return data;
  } catch (error) {
    // The popup is optional: never let it break the dashboard.
    console.error("[trial] popup claim failed", error instanceof Error ? error.name : typeof error);
    return null;
  }
}

/** "Start <N>-Hour Free Trial" — duration from the saved policy, never from the client; the only way a trial starts (explicit click; all rules re-checked on the server). */
export async function startTrialAction(examId?: string): Promise<{ ok: true; endsAt: string; started: boolean } | { ok: false; message: string }> {
  const student = await requireStudentOrLogin();
  const exam = examArg(examId);
  if (exam === BAD_EXAM) return { ok: false, message: "The free trial is not available right now." };
  const result = await startPremiumTrial(student.id, undefined, exam);
  if (!result.ok) return { ok: false, message: result.message };
  revalidatePath("/student", "layout");
  return { ok: true, endsAt: result.endsAt.toISOString(), started: result.started };
}
