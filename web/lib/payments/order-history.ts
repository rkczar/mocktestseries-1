import "server-only";
import { prisma } from "@/lib/prisma";

/** Student's own order history (Payments & Invoices page + mobile GET /payments). Scoped by studentId only. */
export const PAYMENT_STATUS_LABEL: Record<string, { label: string; variant: "success" | "warning" | "error" | "neutral" | "info" }> = {
  PAID: { label: "Successful", variant: "success" },
  PARTIALLY_REFUNDED: { label: "Partially refunded", variant: "info" },
  REFUNDED: { label: "Refunded", variant: "info" },
  CREATED: { label: "Processing", variant: "warning" },
  GATEWAY_ORDER_CREATED: { label: "Awaiting payment", variant: "warning" },
  PAYMENT_PENDING: { label: "Processing", variant: "warning" },
  FAILED: { label: "Failed", variant: "error" },
  CANCELLED: { label: "Cancelled", variant: "neutral" },
  EXPIRED: { label: "Expired", variant: "neutral" },
};

export async function getStudentPaymentOrders(studentId: string) {
  return prisma.paymentOrder.findMany({
    where: { studentId },
    include: {
      product: { select: { name: true } },
      payments: { select: { method: true, status: true }, orderBy: { createdAt: "desc" } },
      invoice: { select: { id: true, invoiceNumber: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}
