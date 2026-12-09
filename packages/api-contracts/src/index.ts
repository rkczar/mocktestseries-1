/**
 * MockTestSeries mobile API v1 contract: the single source of truth shared by
 * the web backend (app/api/mobile/v1/**) and the Expo app (mobile/).
 *
 * Types only (no runtime deps) so both trees can import it without sharing
 * node_modules; the server validates request bodies with zod in lib/mobile/.
 *
 * Rules:
 * - Base path /api/mobile/v1, JSON only, HTTPS only.
 * - Auth: `Authorization: Bearer <accessToken>`; refresh via POST /auth/refresh.
 * - Every request sends `X-App-Version` and `X-Install-Id`.
 * - Every response carries `serverNow` (ISO). Clients NEVER trust the device clock.
 * - Correct answers/explanations are never sent before an authorised reveal.
 */

export const API_BASE_PATH = "/api/mobile/v1";

// ─── Envelope ───────────────────────────────────────────────────────────────
export type ApiErrorCode =
  | "UNAUTHENTICATED" | "TOKEN_EXPIRED" | "FORBIDDEN" | "NOT_FOUND" | "VALIDATION"
  | "RATE_LIMITED" | "MAINTENANCE" | "UPGRADE_REQUIRED" | "ACCOUNT_BLOCKED" | "DEVICE_LIMIT"
  | "OTP_INVALID" | "OTP_EXPIRED" | "GOOGLE_LINK_UNVERIFIED"
  // Test engine (same codes the web engine uses)
  | "EXPIRED" | "NOT_EDITABLE" | "OTHER_DEVICE" | "STALE_SEQ" | "NO_ACCESS" | "NOT_AVAILABLE"
  | "PREMIUM_REQUIRED" | "ALREADY_SUBMITTED" | "INTERNAL";

export interface ApiError { error: { code: ApiErrorCode; message: string; retryable: boolean }; serverNow: string }
export type ApiOk<T> = T & { serverNow: string };

// ─── Config ─────────────────────────────────────────────────────────────────
/** GET /config (no auth) */
export interface ConfigResponse {
  minSupportedVersion: string;
  latestVersion: string;
  maintenance: { active: boolean; message: string | null };
  features: { googleLogin: boolean; otpLogin: boolean; askAi: boolean; storePurchases: boolean; liveCbt: boolean };
  googleClientIds: { android: string | null; ios: string | null; web: string | null };
  supportEmail: string | null;
  privacyUrl: string;
  termsUrl: string;
}

// ─── Auth ───────────────────────────────────────────────────────────────────
export interface DeviceInfo { installId: string; platform: "android" | "ios"; model: string | null; osVersion: string | null; appVersion: string }
/** POST /auth/otp/send */
export interface OtpSendRequest { mobile: string; device: DeviceInfo }
export interface OtpSendResponse { sent: true; resendAfterSeconds: number; channel: "SMS" | "WHATSAPP" }
/** POST /auth/otp/verify */
export interface OtpVerifyRequest { mobile: string; code: string; device: DeviceInfo; name?: string }
/** POST /auth/google  (idToken from native Google Sign-In; verified server-side) */
export interface GoogleLoginRequest { idToken: string; device: DeviceInfo }
export interface AuthTokens { accessToken: string; accessTokenExpiresAt: string; refreshToken: string; refreshTokenExpiresAt: string }
export interface AuthResponse { tokens: AuthTokens; student: StudentMe; isNewStudent: boolean; needsProfile: boolean }
/** POST /auth/refresh — rotates the refresh token; reuse of an old one revokes the session. */
export interface RefreshRequest { refreshToken: string; installId: string }
export interface RefreshResponse { tokens: AuthTokens }
/** POST /auth/logout */
export interface LogoutRequest { refreshToken: string }

// ─── Me / profile / devices ─────────────────────────────────────────────────
export interface StudentMe {
  id: string; studentId: string; name: string; email: string | null; mobile: string | null;
  emailVerified: boolean; mobileVerified: boolean; avatarUrl: string | null;
  status: "ACTIVE" | "SUSPENDED" | "INACTIVE" | "DELETED";
  activeExamId: string | null;
}
/** GET /me ; PATCH /me {name?} */
export interface MeResponse { student: StudentMe }
export interface UpdateMeRequest { name?: string }
/** GET /me/devices ; DELETE /me/devices/:id */
export interface DeviceSummary { id: string; displayName: string; deviceType: string; os: string | null; lastSeenAt: string; current: boolean }
export interface DevicesResponse { devices: DeviceSummary[]; limit: number }
/** POST /me/delete-request */
export interface DeleteRequestResponse { requestId: string; status: "PENDING" }

// ─── Exams / dashboard ──────────────────────────────────────────────────────
export interface ExamSummary { id: string; slug: string; name: string; shortName: string | null; enrolled: boolean; examDate: string | null; examDateNote: string | null }
/** GET /exams ; POST /exams/:id/enroll ; PUT /exams/active {examId} */
export interface ExamsResponse { exams: ExamSummary[]; activeExamId: string | null }
export interface Countdown { status: "UPCOMING" | "TODAY" | "PAST" | "TBA" | "POSTPONED"; days: number | null; label: string }
/** GET /dashboard?examId= */
export interface DashboardResponse {
  exam: ExamSummary | null;
  countdown: Countdown | null;
  stats: { testsCompleted: number; accuracyPercent: number | null; averageScorePercent: number | null; streakDays: number };
  recent: AttemptListItem[];
  premium: EntitlementSummary;
}

// ─── Catalog ────────────────────────────────────────────────────────────────
export type TestKind = "MOCK" | "PYQ" | "SUBJECT" | "LIVE";
export interface TestCard {
  id: string; kind: TestKind; title: string; questionCount: number; durationMinutes: number | null;
  negativeMarking: number; access: "FREE" | "UNLOCKED" | "LOCKED";
  availableFrom: string | null; availableUntil: string | null;
  inProgressAttemptId: string | null; lastAttemptId: string | null;
}
/** GET /tests?examId=&kind= */
export interface TestsResponse { tests: TestCard[] }
/** GET /tests/:kind/:id — overview + instructions */
export interface TestDetailResponse { test: TestCard; instructions: string[]; sections: { name: string; questionCount: number }[] }

// ─── CBT ────────────────────────────────────────────────────────────────────
/** POST /attempts {kind, testId} — resumes the in-progress attempt when one exists. */
export interface StartAttemptRequest { kind: TestKind; testId: string }
export interface StartAttemptResponse { attemptId: string; resumed: boolean }

export interface CbtOption { label: string; text: string; imageUrl: string | null }
export interface CbtQuestion {
  questionId: string; index: number; section: string | null;
  text: string; imageUrl: string | null; options: CbtOption[];
  questionType: "SINGLE_CORRECT" | "MULTIPLE_CORRECT" | "MATCH_THE_FOLLOWING";
  hi?: { text: string; options: Record<string, string> };
  withdrawn?: true;
  /** Saved state on the server. */
  selected: string | null; selectedLabels?: string[]; marked: boolean;
  /** Practice mode only, after the server locked the answer. */
  reveal: { correctLabel: string; correctLabels?: string[]; explanation: string | null } | null;
}
/** GET /attempts/:id */
export interface AttemptResponse {
  attemptId: string; title: string; status: "IN_PROGRESS" | "SUBMITTED" | "EXPIRED";
  answerMode: "EXAM" | "PRACTICE";
  /** null = untimed. Client shows deadlineAt - (serverNow + elapsed-since-response). */
  deadlineAt: string | null;
  /**
   * Highest answer seq the server has accepted for this attempt.
   * seq = server-corrected epoch ms (device clock + offset from serverNow), strictly
   * increasing: max(lastSeq + 1, correctedNow). Same scheme as the web player, so web
   * and mobile saves on one attempt order correctly (latest real edit wins).
   */
  lastSeq: number;
  questions: CbtQuestion[];
}
/** POST /attempts/:id/answers — batch, idempotent per (questionId, seq). Server keeps the highest seq per question. */
export interface AnswerChange { questionId: string; selected: string | null; selectedLabels?: string[]; marked: boolean; seq: number; clientTs: string }
export interface SaveAnswersRequest { changes: AnswerChange[] }
export interface SaveAnswersResponse {
  results: { questionId: string; seq: number; status: "SAVED" | "STALE" | "REJECTED"; code?: ApiErrorCode }[];
  deadlineAt: string | null;
  /** Practice mode reveals after commit. */
  reveals?: Record<string, CbtQuestion["reveal"]>;
}
/** POST /attempts/:id/heartbeat — keeps the device lease; returns authoritative timing. */
export interface HeartbeatResponse { status: AttemptResponse["status"]; deadlineAt: string | null }
/** POST /attempts/:id/submit {submissionId} — idempotent on submissionId. */
export interface SubmitRequest { submissionId: string; changes?: AnswerChange[] }
export interface SubmitResponse { attemptId: string; status: "SUBMITTED"; resultAvailable: boolean }

// ─── Results / leaderboard ──────────────────────────────────────────────────
export interface AttemptListItem { attemptId: string; title: string; kind: TestKind; status: string; score: number | null; maxScore: number | null; submittedAt: string | null }
/** GET /attempts?examId=&cursor= */
export interface AttemptsResponse { attempts: AttemptListItem[]; nextCursor: string | null }
/** GET /attempts/:id/result — `locked` while a held answer key / result window applies. */
export interface ResultResponse {
  attemptId: string; title: string; locked: boolean; lockedUntil: string | null;
  score: number | null; maxScore: number | null; correct: number | null; incorrect: number | null; unattempted: number | null;
  accuracyPercent: number | null; timeTakenSeconds: number | null;
  rank: { rank: number; total: number; percentile: number } | null;
  subjects: { name: string; correct: number; incorrect: number; unattempted: number; accuracyPercent: number | null }[];
  weakTopics: { name: string; accuracyPercent: number }[];
}
/** GET /attempts/:id/review — only when the result is unlocked. */
export interface ReviewQuestion extends Omit<CbtQuestion, "reveal"> { correctLabel: string; correctLabels?: string[]; explanation: string | null; status: "CORRECT" | "INCORRECT" | "UNATTEMPTED" | "WITHDRAWN" }
export interface ReviewResponse { attemptId: string; questions: ReviewQuestion[] }
/** GET /leaderboard?testKind=&testId= */
export interface LeaderboardResponse { entries: { rank: number; name: string; score: number; isMe: boolean }[]; me: { rank: number; score: number } | null; total: number }

// ─── Premium ────────────────────────────────────────────────────────────────
export interface EntitlementSummary { hasFullAccess: boolean; plans: { productId: string; name: string; validUntil: string | null; source: "WEB" | "APPLE" | "GOOGLE" | "TRIAL" | "ADMIN" }[]; trialEligible: boolean }
/** GET /entitlements */
export type EntitlementsResponse = EntitlementSummary;
/** GET /plans — display; iOS shows only store-purchasable products. */
export interface PlanItem { productId: string; name: string; description: string | null; webPriceInr: number | null; storeProductIds: { apple: string | null; google: string | null } }
export interface PlansResponse { plans: PlanItem[] }
/** POST /purchases/verify — store receipt verification (disabled until store credentials + owner approval). */
export interface VerifyPurchaseRequest { platform: "apple" | "google"; productId: string; transactionId: string; receipt: string }

// ─── Notifications / AI ─────────────────────────────────────────────────────
/** POST /push-tokens {token, platform} ; DELETE /push-tokens */
export interface PushTokenRequest { token: string; platform: "android" | "ios"; installId: string }
/** GET /notifications ; POST /notifications/read {ids} */
export interface NotificationItem { id: string; title: string; body: string; createdAt: string; read: boolean; link: string | null }
export interface NotificationsResponse { notifications: NotificationItem[]; unread: number }
/** POST /ai/explain {attemptId, questionId} — only after reveal; goes through the existing OpenRouter AI engine. */
export interface AskAiRequest { attemptId: string; questionId: string; question?: string }
export interface AskAiResponse { answer: string; remainingToday: number | null }
