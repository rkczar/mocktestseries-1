import type { ConfigResponse, DashboardResponse, EntitlementsResponse, ExamsResponse } from './index';

/** Dashboard block ids (web/lib/student-dashboard-blocks.ts). The server sends every visible id in admin order; the app skips ids it cannot render. */
export type DashboardLayoutField = { layout?: string[] };
/** GET /dashboard: `layout` = ordered VISIBLE block ids from the admin Student Dashboard layout (absent on old servers: app uses its default). */
export type DashboardResponseV2 = DashboardResponse & DashboardLayoutField;

/** GET /config additions (all optional for old servers). Null/absent = the website hides that channel, so the app does too. */
export interface ConfigParityFields {
  /** Website WhatsApp Support (Admin → Footer → WhatsApp Support, dashboard surface): ready wa.me link + label. */
  supportWhatsapp?: { href: string; label: string } | null;
  supportPhone?: string | null;
  refundUrl?: string;
  /** Telegram channel link when the admin enabled it for the dashboard. */
  telegramUrl?: string | null;
}
export type ConfigResponseV2 = ConfigResponse & ConfigParityFields;

/** DELETE /exams/:id/enroll → the refreshed exam list (website unenrollExamAction). */
export type UnenrollResponse = ExamsResponse;

/** POST /notifications/dismiss {id} → refreshed list (website dismissAnnouncementAction). */
export interface DismissNotificationRequest { id: string }

/** POST /entitlements/trial {examId?} → website startTrialAction result + refreshed entitlements. */
export interface StartTrialRequest { examId?: string }
export interface StartTrialResponse { started: boolean; endsAt: string; entitlements: EntitlementsResponse }

/** GET /payments — read-only order history (website Payments & Invoices page). Money in paise. */
export interface PaymentHistoryItem {
  id: string; orderNumber: string; createdAt: string; productName: string;
  mrpPaise: number; discountPaise: number; amountPaise: number; couponCode: string | null;
  status: string; statusLabel: string; method: string | null; hasInvoice: boolean; test: boolean;
}
export interface PaymentHistoryResponse { payments: PaymentHistoryItem[] }
