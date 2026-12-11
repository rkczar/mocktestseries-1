import { z } from "zod";
import { normalizeStudentName } from "@/lib/student-name";

/** zod validation for every mobile API v1 request body (shapes = packages/api-contracts). */

const id = z.string().min(1).max(64);
export const installIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/, "invalid install id");

export const deviceInfoSchema = z.object({
  installId: installIdSchema,
  platform: z.enum(["android", "ios"]),
  model: z.string().max(80).nullable(),
  osVersion: z.string().max(40).nullable(),
  appVersion: z.string().max(32),
});

/** login = sign in (default, existing account only); register = Create Account (name required, checked server-side). */
const otpPurposeSchema = z.enum(["login", "register"]).default("login");
export const otpSendSchema = z.object({ mobile: z.string().min(10).max(20), device: deviceInfoSchema, purpose: otpPurposeSchema, name: z.string().max(200).optional() });
export const otpVerifySchema = z.object({
  mobile: z.string().min(10).max(20),
  code: z.string().regex(/^[0-9]{6}$/, "enter the 6-digit code"),
  device: deviceInfoSchema,
  purpose: otpPurposeSchema,
  name: z.string().max(200).optional(),
});
export const googleLoginSchema = z.object({ idToken: z.string().min(20).max(8192), device: deviceInfoSchema });
export const passwordLoginSchema = z.object({ identifier: z.string().max(200), password: z.string().max(200), device: deviceInfoSchema });
/** Shape only: the field rules (website registerSchema) run in lib/student-signin.ts registerWithOtpAndPassword. */
export const registerSchema = z.object({
  name: z.string().max(200),
  mobile: z.string().min(10).max(20),
  code: z.string().regex(/^[0-9]{6}$/, "enter the 6-digit code"),
  email: z.string().max(254),
  password: z.string().max(200),
  confirmPassword: z.string().max(200),
  acceptTerms: z.boolean(),
  device: deviceInfoSchema,
});
export const passwordResetSendSchema = z.object({ identifier: z.string().trim().min(1, "Enter your email, mobile number or User ID.").max(200), channel: z.enum(["SMS", "WHATSAPP"]).optional() });
export const passwordResetVerifySchema = z.object({ identifier: z.string().trim().min(1).max(200), code: z.string().max(10) });
export const passwordResetCompleteSchema = z.object({ resetToken: z.string().min(1).max(200), newPassword: z.string().max(200), confirmPassword: z.string().max(200) });
export const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200), installId: installIdSchema });
export const logoutSchema = z.object({ refreshToken: z.string().min(20).max(200) });

export const updateMeSchema = z.object({
  name: z
    .string()
    .max(200)
    .optional()
    .refine((v) => v === undefined || normalizeStudentName(v) !== null, "Enter your full name (2–80 characters).")
    .transform((v) => (v === undefined ? undefined : normalizeStudentName(v)!)),
});
export const deleteRequestSchema = z.object({ reason: z.string().max(500).optional() });
export const mobileVerifySendSchema = z.object({ mobile: z.string().min(10).max(20) });
export const mobileVerifyConfirmSchema = z.object({ mobile: z.string().min(10).max(20), code: z.string().max(10) });

export const activeExamSchema = z.object({ examId: id });

export const testKindSchema = z.enum(["MOCK", "PYQ", "SUBJECT", "LIVE"]);
export const startAttemptSchema = z.object({
  kind: testKindSchema,
  testId: id,
  config: z
    .object({
      answerMode: z.enum(["EXAM", "PRACTICE"]),
      durationMode: z.enum(["FIXED", "PER_QUESTION", "CUSTOM", "UNLIMITED"]).optional(),
      customMinutes: z.number().int().min(1).max(600).optional(),
    })
    .optional(),
  subject: z.object({ examId: id, count: z.number().int().min(1).max(200), topicId: id.optional() }).optional(),
});

const label = z.string().min(1).max(8);
export const answerChangeSchema = z.object({
  questionId: id,
  selected: label.nullable(),
  selectedLabels: z.array(label).max(10).optional(),
  marked: z.boolean(),
  // Server-corrected epoch ms (contract): positive, finite, not absurdly far in the future.
  seq: z.number().positive().finite(),
  clientTs: z.string().max(40),
});
export const saveAnswersSchema = z.object({ changes: z.array(answerChangeSchema).min(1).max(200) });
export const submitSchema = z.object({
  submissionId: z.string().min(8).max(64),
  changes: z.array(answerChangeSchema).max(200).optional(),
});

export const verifyPurchaseSchema = z.object({
  platform: z.enum(["apple", "google"]),
  productId: id,
  transactionId: z.string().min(1).max(200),
  receipt: z.string().min(1).max(16_384),
});
export const pushTokenSchema = z.object({
  token: z.string().regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/, "not an Expo push token"),
  platform: z.enum(["android", "ios"]),
  installId: installIdSchema,
});
export const pushTokenDeleteSchema = z.object({ token: z.string().max(260).optional() });
export const pushPreferencesSchema = z.object({ examAnnouncements: z.boolean(), testReminders: z.boolean(), results: z.boolean(), premiumAccess: z.boolean() }).partial().strict();
export const notificationsReadSchema = z.object({ ids: z.array(id).min(1).max(100) });
export const askAiSchema = z.object({ attemptId: id, questionId: id, question: z.string().max(500).optional() });
