"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/rbac";
import { PERMISSIONS } from "@/lib/permissions";
import { MobileAppSettingsError, saveMobileAppSettings, type MobileAppSettingsPatch } from "@/lib/mobile/admin";
import { BOTTOM_TABS, orderByPositions, TEST_TABS } from "@/lib/mobile/navigation";

const PAGE = "/admin/mobile-app";

/**
 * Admin → Mobile App save (SETTINGS_MANAGE, same gate as API Management).
 * section=app: Google client ids + min/latest version; section=testTabs|bottomTabs: Navigation Management
 * (pos_/on_/label_<key>). Writes only Setting "mobile.app".
 */
export async function saveMobileAppAction(fd: FormData): Promise<void> {
  let actorId: string | undefined;
  try {
    actorId = (await requirePermission(PERMISSIONS.SETTINGS_MANAGE)).user.id;
  } catch {
    redirect(`${PAGE}?error=forbidden`);
  }
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  const patch: MobileAppSettingsPatch = {};
  if (s("section") === "app") {
    patch.googleClientIds = { android: s("googleAndroid"), ios: s("googleIos"), web: s("googleWeb") };
    patch.minSupportedVersion = s("minSupportedVersion");
    patch.latestVersion = s("latestVersion");
  } else if (s("section") === "testTabs" || s("section") === "bottomTabs") {
    const section = s("section") as "testTabs" | "bottomTabs";
    const defs = section === "testTabs" ? TEST_TABS : BOTTOM_TABS;
    const items = orderByPositions(
      defs.map((d, i) => {
        const cur = Number(s(`cur_${d.key}`)) || i + 1;
        return { key: d.key, enabled: fd.get(`on_${d.key}`) === "on", label: s(`label_${d.key}`) || undefined, pos: Number(s(`pos_${d.key}`)) || cur, cur };
      })
    )
      .map(({ key, enabled, label }) => ({ key, enabled, label }));
    patch.navigation = { [section]: items };
  } else {
    redirect(`${PAGE}?error=unknown`);
  }
  try {
    await saveMobileAppSettings(patch, actorId);
  } catch (e) {
    if (e instanceof MobileAppSettingsError) redirect(`${PAGE}?error=${encodeURIComponent(e.message)}`);
    console.error("[mobile-app-admin] save failed", e instanceof Error ? e.name : typeof e);
    redirect(`${PAGE}?error=failed`);
  }
  revalidatePath(PAGE);
  redirect(`${PAGE}?saved=${s("section")}`);
}
