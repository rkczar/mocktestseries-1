import { useConfig } from '@/features/data/hooks';

/** Website copy after "Get OTP on WhatsApp" (the code itself is never shown). */
export const WHATSAPP_SENT = 'Code sent on WhatsApp. Enter the same 6-digit code here.';
export const WHATSAPP_LABEL = 'Get OTP on WhatsApp';

/** Shown only when the server offers it (website rule: MSG91 on + WhatsApp retry switch + Widget). */
export const useWhatsAppOtp = () => useConfig().data?.features?.whatsappOtp === true;
