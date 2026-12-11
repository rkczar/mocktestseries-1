import "server-only";
import type { DashboardLayoutField, ConfigParityFields, PaymentHistoryResponse, StartTrialResponse } from "@mts/api-contracts";
import { getStudentDashboardLayout } from "@/lib/student-dashboard-layout";
import { getPublicWhatsAppSupport } from "@/lib/whatsapp-support";
import { getPublicTelegramChannel } from "@/lib/telegram-channel";
import { getPublicSupportDetails } from "@/lib/public-support-details";
import { getSiteUrl } from "@/lib/site-url";
import { startPremiumTrial } from "@/lib/premium-trial";
import { dismissAnnouncementForStudent } from "@/lib/notifications";
import { getStudentPaymentOrders, PAYMENT_STATUS_LABEL } from "@/lib/payments/order-history";
import { MobileApiError } from "@/lib/mobile/http";
import { getEntitlements, getNotifications } from "@/lib/mobile/catalog";

/** Ordered VISIBLE block ids from the same admin layout the website dashboard renders. */
export async function dashboardLayoutField(): Promise<DashboardLayoutField> {
  return { layout: (await getStudentDashboardLayout()).filter((b) => b.visible).map((b) => b.id) };
}

/** Support/legal/Telegram settings exactly as the website reads them; each channel falls back to null when unset or failing. */
export async function configParityFields(): Promise<ConfigParityFields & { supportEmail: string | null }> {
  const site = await getSiteUrl();
  const [wa, tg, details] = await Promise.all([
    getPublicWhatsAppSupport("dashboard").catch(() => null),
    getPublicTelegramChannel("dashboard").catch(() => null),
    getPublicSupportDetails().catch(() => null),
  ]);
  return {
    supportWhatsapp: wa,
    telegramUrl: tg,
    supportEmail: details?.email || null,
    supportPhone: details?.phone || null,
    refundUrl: `${site}/refund-policy`,
  };
}

/** Website dismissAnnouncementAction; a non-announcement id (push log item) is simply ignored, like an unknown id on the web. */
export async function dismissNotification(studentId: string, id: string) {
  await dismissAnnouncementForStudent(studentId, id);
  return getNotifications(studentId);
}

/** Website startTrialAction: same startPremiumTrial rules (per-exam policy, mobile verification, one per mobile). */
export async function startTrial(studentId: string, examId?: string): Promise<StartTrialResponse> {
  const r = await startPremiumTrial(studentId, undefined, examId);
  if (!r.ok) throw new MobileApiError("FORBIDDEN", r.message, 403);
  return { started: r.started, endsAt: r.endsAt.toISOString(), entitlements: await getEntitlements(studentId, examId ?? null) };
}

export async function paymentHistory(studentId: string): Promise<PaymentHistoryResponse> {
  const orders = await getStudentPaymentOrders(studentId);
  return {
    payments: orders.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      createdAt: o.createdAt.toISOString(),
      productName: o.product.name,
      mrpPaise: o.mrpPaise,
      discountPaise: o.mrpPaise - o.amountPaise,
      amountPaise: o.amountPaise,
      couponCode: o.couponCode ?? null,
      status: o.status,
      statusLabel: (PAYMENT_STATUS_LABEL[o.status] ?? { label: o.status }).label,
      method: o.payments.find((p) => p.method)?.method ?? (o.gateway === "INTERNAL" ? "coupon" : null),
      hasInvoice: !!o.invoice,
      test: o.environment === "TEST",
    })),
  };
}
