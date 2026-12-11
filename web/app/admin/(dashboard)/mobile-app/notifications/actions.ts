"use server";

import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { parseComposer, sendAdminPush } from "@/lib/mobile/push-admin";

const PAGE = "/admin/mobile-app/notifications";

/** MASTER_ADMIN only. Every send gate is re-checked in sendAdminPush (never trusts the disabled button). */
export async function sendPushAction(fd: FormData): Promise<void> {
  const session = await getAdminSession();
  if (session?.user?.role !== "MASTER_ADMIN" || !session.user.permissions?.includes(PERMISSIONS.SETTINGS_MANAGE)) redirect(`${PAGE}?error=forbidden`);
  const { composer, errors } = parseComposer(fd);
  if (!composer) redirect(`${PAGE}?error=${encodeURIComponent(errors.join(" "))}`);
  let out: Awaited<ReturnType<typeof sendAdminPush>>;
  try {
    out = await sendAdminPush(composer, String(fd.get("confirm") ?? "").trim(), session.user.id);
  } catch (e) {
    console.error("[mobile-push-admin] send failed", e instanceof Error ? e.name : typeof e);
    redirect(`${PAGE}?error=failed`);
  }
  redirect("error" in out ? `${PAGE}?error=${encodeURIComponent(out.error)}` : `${PAGE}?sent=${out.queued}`);
}
