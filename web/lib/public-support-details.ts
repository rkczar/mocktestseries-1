import "server-only";
import { getPublishedHomepage, getFallbackHomepage } from "@/lib/homepage";
import { composeSellerAddress, getInvoiceSettings } from "@/lib/payments/settings";

export interface PublicSupportDetails {
  businessName: string;
  address: string;
  email: string;
  phone: string;
}

const s = (content: Record<string, unknown>, key: string) => (typeof content[key] === "string" ? (content[key] as string) : "");

/**
 * Public business / support details (website /contact page + mobile /config), from the
 * owner-entered values: Admin → Payments → Settings (Invoice & Business Details) first,
 * then the Footer's public email / location. Only these display fields are exposed.
 */
export async function getPublicSupportDetails(): Promise<PublicSupportDetails> {
  const [inv, published] = await Promise.all([getInvoiceSettings(), getPublishedHomepage()]);
  const footer = (published ?? getFallbackHomepage()).sections.find((x) => x.key === "FOOTER");
  const footerContent = (footer?.content as Record<string, unknown>) ?? {};
  return {
    businessName: inv.legalName.trim(),
    address: composeSellerAddress(inv).trim() || s(footerContent, "location"),
    email: inv.supportEmail.trim() || s(footerContent, "email"),
    phone: inv.supportPhone.trim(),
  };
}
