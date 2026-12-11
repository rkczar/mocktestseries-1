import { z } from "zod";

/** Lengths are checked by the shared lib (website messages); these only bound the input. */
export const changePasswordSchema = z.object({
  currentPassword: z.string().max(200),
  newPassword: z.string().max(200),
  confirmPassword: z.string().max(200),
});
export const emailCodeSchema = z.object({ code: z.string().max(20) });
const requestId = z.string().min(1).max(64);
export const recoveryIdSchema = z.object({ requestId });
export const recoveryConfirmSchema = z.object({ requestId, code: z.string().max(20) });
export const recoverySubmitSchema = z.object({ requestId, note: z.string().max(2000).optional() });
