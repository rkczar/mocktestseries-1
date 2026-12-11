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
  | "PREMIUM_REQUIRED" | "ALREADY_SUBMITTED" | "INTERNAL"
  // Added in backend v1 (additive):
  /** The admin requires a verified mobile: only /me, /me/mobile/otp/* and /auth/logout work until verified. */
  | "MOBILE_VERIFICATION_REQUIRED"
  /** Attempt closed by an admin content correction: drop unsent answers, show "test was updated", start again. */
  | "RESET"
  // Added for website-matching auth (additive):
  /** Wrong identifier or password (same message for both: no account enumeration). */
  | "INVALID_CREDENTIALS"
  /** Registration: email or mobile already belongs to an account → sign in or Forgot Password. */
  | "ACCOUNT_EXISTS"
  /** Practice Mode: this answer was already checked and can no longer be changed. */
  | "LOCKED";

export interface ApiError { error: { code: ApiErrorCode; message: string; retryable: boolean }; serverNow: string }
export type ApiOk<T> = T & { serverNow: string };

// ─── Config ─────────────────────────────────────────────────────────────────
/** GET /config (no auth) */
/** Tests screen tabs (Admin → Mobile App → Navigation Management). RESULTS = the student's attempt history. */
export type TestTabKey = 'MOCK' | 'SUBJECT' | 'PYQ' | 'LIVE' | 'RESULTS';
export type BottomTabKey = 'home' | 'tests' | 'performance' | 'profile';
/** Enabled items only, in admin order; one config for Android and iOS. */
export interface MobileNavigation { testTabs: TestTabKey[]; bottomTabs: { key: BottomTabKey; label: string }[] }

export interface ConfigResponse {
  minSupportedVersion: string;
  latestVersion: string;
  maintenance: { active: boolean; message: string | null };
  /** otpSignUp: Create Account by mobile OTP is open (website registerEnabled + registrations Platform Control). */
  features: { googleLogin: boolean; otpLogin: boolean; otpSignUp: boolean; askAi: boolean; storePurchases: boolean; liveCbt: boolean;
    /** Website passwordEnabled: password login (User ID / email / mobile) + password registration + Forgot Password. Optional for old servers. */
    passwordLogin?: boolean;
    /** Website "Get OTP on WhatsApp" (MSG91 on + WhatsApp retry switch + Widget). Optional for old servers. */
    whatsappOtp?: boolean;
    /** Derived from the website's own settings (no app-only switches). Optional for old servers (treat missing as on). */
    aiExplanation?: boolean; aiVariants?: boolean; savedQuestions?: boolean; analytics?: boolean; leaderboard?: boolean };
  googleClientIds: { android: string | null; ios: string | null; web: string | null };
  supportEmail: string | null;
  privacyUrl: string;
  /** Navigation Management (admin). Optional for old servers: the app falls back to its defaults. */
  navigation?: MobileNavigation;
  termsUrl: string;
}

// ─── Auth ───────────────────────────────────────────────────────────────────
export interface DeviceInfo { installId: string; platform: "android" | "ios"; model: string | null; osVersion: string | null; appVersion: string }
/** POST /auth/otp/send */
/** login (default) = sign in to an existing account; register = Create Account (name required, 2–80 chars). */
export type OtpPurpose = "login" | "register";
export interface OtpSendRequest { mobile: string; device: DeviceInfo; purpose?: OtpPurpose; name?: string }
export interface OtpSendResponse { sent: true; resendAfterSeconds: number; channel: "SMS" | "WHATSAPP" }
/** POST /auth/otp/verify */
/** login: no account for the number → 404 NOT_FOUND (offer Create account). register: send the same name again. */
export interface OtpVerifyRequest { mobile: string; code: string; device: DeviceInfo; purpose?: OtpPurpose; name?: string }
/** POST /auth/google  (idToken from native Google Sign-In; verified server-side) */
export interface GoogleLoginRequest { idToken: string; device: DeviceInfo }
export interface AuthTokens { accessToken: string; accessTokenExpiresAt: string; refreshToken: string; refreshTokenExpiresAt: string }
/** needsProfile: always false since accounts are created with a name (kept for the profile-setup safety net). */
export interface AuthResponse { tokens: AuthTokens; student: StudentMe; isNewStudent: boolean; needsProfile: boolean }
/**
 * POST /auth/refresh — rotates the refresh token; reuse of an old one revokes the session.
 * Clients MUST serialise refreshes (one in flight; queue other requests behind it):
 * two parallel refreshes with the same token count as reuse and end the session.
 */
/**
 * POST /auth/password — same rules as the website "password" sign-in (web/lib/student-signin.ts signInWithPassword):
 * identifier = User ID (MTS-000123) | email | mobile. Errors: INVALID_CREDENTIALS 401 (also for a blocked account or one without a password),
 * RATE_LIMITED 429, DEVICE_LIMIT 403, FORBIDDEN 403 (password login switched off), NOT_AVAILABLE 503 (login paused), MAINTENANCE 503.
 */
export interface PasswordLoginRequest { identifier: string; password: string; device: DeviceInfo }
/**
 * POST /auth/register — one-form sign-up (owner decision 2026-12-11). First POST /auth/otp/send {purpose:"register"},
 * then this verifies the OTP and creates ONE account with mobile (verified) + email + password. → AuthResponse (isNewStudent true).
 * Website validation: name (lib/student-name.ts), Indian mobile, email, password ≥ 8, confirm equal, acceptTerms true.
 * Errors: VALIDATION 400, OTP_INVALID 400, OTP_EXPIRED 400, ACCOUNT_EXISTS 409 (only after a correct code), RATE_LIMITED 429,
 * DEVICE_LIMIT 403, FORBIDDEN 403 (sign-up or password switched off), NOT_AVAILABLE 503 (registrations paused), MAINTENANCE 503.
 */
export interface RegisterRequest {
  name: string; mobile: string; code: string; email: string; password: string; confirmPassword: string;
  acceptTerms: boolean; device: DeviceInfo;
}
/**
 * Forgot Password — the website flow (web/lib/password-reset.ts), code to the account's registered mobile.
 * POST /auth/password-reset/send {identifier, channel?} → always {sent:true} (no enumeration).
 * POST /auth/password-reset/verify {identifier, code} → {resetToken} (10 min, single use).
 * POST /auth/password-reset/complete {resetToken, newPassword, confirmPassword} → {ok:true}; all sessions on every platform end.
 */
export interface PasswordResetSendRequest { identifier: string; channel?: "SMS" | "WHATSAPP" }
export interface PasswordResetSendResponse { sent: true; resendAfterSeconds: number }
export interface PasswordResetVerifyRequest { identifier: string; code: string }
export interface PasswordResetVerifyResponse { resetToken: string }
export interface PasswordResetCompleteRequest { resetToken: string; newPassword: string; confirmPassword: string }
export interface PasswordResetCompleteResponse { ok: true }
export interface RefreshRequest { refreshToken: string; installId: string }
export interface RefreshResponse { tokens: AuthTokens }
/** POST /auth/logout */
export interface LogoutRequest { refreshToken: string }

// ─── Me / profile / devices ─────────────────────────────────────────────────
export interface StudentMe {
  id: string; studentId: string; name: string; email: string | null; mobile: string | null;
  emailVerified: boolean; mobileVerified: boolean; avatarUrl: string | null;
  status: "ACTIVE" | "SUSPENDED" | "INACTIVE" | "DELETED" | "DELETION_REQUESTED";
  activeExamId: string | null;
}
/** GET /me ; PATCH /me {name?} */
export interface MeResponse { student: StudentMe }
export interface UpdateMeRequest { name?: string }
/** GET /me/devices ; DELETE /me/devices/:id */
export interface DeviceSummary { id: string; displayName: string; deviceType: string; os: string | null; lastSeenAt: string; current: boolean }
export interface DevicesResponse { devices: DeviceSummary[]; limit: number }
/** POST /me/delete-request {reason?} */
export interface DeleteRequestBody { reason?: string }
export interface DeleteRequestResponse { requestId: string; status: "PENDING" }
/** POST /me/mobile/otp/send {mobile} ; POST /me/mobile/otp/verify {mobile, code} → MeResponse (verify an existing account's mobile). */
export interface MobileVerifySendRequest { mobile: string }
export interface MobileVerifyConfirmRequest { mobile: string; code: string }

// ─── Exams / dashboard ──────────────────────────────────────────────────────
export interface ExamSummary { id: string; slug: string; name: string; shortName: string | null; enrolled: boolean; examDate: string | null; examDateNote: string | null }
/** GET /exams ; POST /exams/:id/enroll ; PUT /exams/active {examId} */
export interface ExamsResponse { exams: ExamSummary[]; activeExamId: string | null }
export interface Countdown { status: "UPCOMING" | "TODAY" | "PAST" | "TBA" | "POSTPONED"; days: number | null; label: string }
/** GET /dashboard?examId= */
export interface DashboardResponse {
  exam: ExamSummary | null;
  countdown: Countdown | null;
  stats: {
    testsCompleted: number;
    /** Web Analytics "Accuracy" (all exams, answer-level, 1 decimal). */
    accuracyPercent: number | null;
    /** @deprecated always null; use averageScore (the web dashboard's raw Average Score). */
    averageScorePercent: number | null;
    /** Web "Study Streak (All Exams)". */
    streakDays: number;
    mcqSolvedToday?: number;
    questionsAttempted?: number;
    averageScore?: number | null;
  };
  /** Web dashboard Weak Topics for the active exam; subjectId null = topic without a subject (no link). */
  weakTopics?: { topicId: string; name: string; incorrectCount: number; subjectId: string | null }[];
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
/** POST /tests/LIVE/:id/enroll — Live CBT enrollment (never starts an attempt). */
export interface EnrollResponse { status: "ENROLLED" | "ALREADY_ENROLLED" }
/** GET /tests/:kind/:id — overview + instructions */
export interface TestDetailResponse {
  test: TestCard; instructions: string[]; sections: { name: string; questionCount: number }[];
  /** True = the student may choose StartAttemptRequest.config (Practice Mode / custom time). False = formal exam timing. */
  configurable?: boolean;
  /** LIVE only: per-test enrollment (POST /tests/LIVE/:id/enroll) is needed and its current state. */
  enrollment?: { required: boolean; enrolled: boolean };
}

// ─── CBT ────────────────────────────────────────────────────────────────────
/**
 * POST /attempts {kind, testId} — resumes the in-progress attempt when one exists (its frozen config wins).
 * kind LIVE = a Live CBT mock (testId = mock id). kind SUBJECT: testId = subjectId, plus `subject`.
 * `config` is applied only when the test allows it (TestDetailResponse.configurable); otherwise ignored.
 * PRACTICE = "show answer after each question": always untimed; a save with a selection commits + reveals.
 */
export interface AttemptConfig { answerMode: "EXAM" | "PRACTICE"; durationMode?: "FIXED" | "PER_QUESTION" | "CUSTOM" | "UNLIMITED"; customMinutes?: number }
export interface StartAttemptRequest {
  kind: TestKind; testId: string;
  config?: AttemptConfig;
  subject?: { examId: string; count: number; topicId?: string };
}
export interface StartAttemptResponse { attemptId: string; resumed: boolean }

export interface CbtOption { label: string; text: string; imageUrl: string | null }
/** Server-rendered rich content (RICH_V1 / KaTeX HTML, same as the web player). Render html in a WebView; absent = plain text. */
export interface RichAsset { role: string; optionLabel: string | null; listKey?: string | null; order: number; url: string; alt: string; caption: string | null; width: number; height: number; darkBacking: boolean }
export type RenderedText = { format: "PLAIN"; text: string } | { format: "RICH_V1"; html: string };
export interface RichQuestion { textHtml: string; optionHtml: Record<string, string>; assets: RichAsset[] }
export interface MatchLists { listI: { key: string; body: RenderedText; assets: RichAsset[] }[]; listII: { key: string; body: RenderedText; assets: RichAsset[] }[] }
export interface ExplanationRich { body: RenderedText | null; assets: RichAsset[] }
export interface CbtQuestion {
  questionId: string; index: number; section: string | null;
  text: string; imageUrl: string | null; options: CbtOption[];
  questionType: "SINGLE_CORRECT" | "MULTIPLE_CORRECT" | "MATCH_THE_FOLLOWING";
  hi?: { text: string; options: Record<string, string>; rich?: RichQuestion };
  withdrawn?: true;
  rich?: RichQuestion;
  match?: MatchLists;
  /** Saved state on the server. */
  selected: string | null; selectedLabels?: string[]; marked: boolean;
  /** Practice mode only, after the server locked the answer. */
  reveal: { correctLabel: string; correctLabels?: string[]; explanation: string | null; explanationRich?: ExplanationRich } | null;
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
export interface SubmitResponse {
  attemptId: string; status: "SUBMITTED"; resultAvailable: boolean;
  /** Per-change verdicts for `changes` (same shape as SaveAnswersResponse.results); absent when the attempt was already final. */
  results?: SaveAnswersResponse["results"];
}

// ─── Results / leaderboard ──────────────────────────────────────────────────
export interface AttemptListItem { attemptId: string; title: string; kind: TestKind; status: string; score: number | null; maxScore: number | null; submittedAt: string | null }
/** GET /attempts?examId=&cursor= */
export interface AttemptsResponse { attempts: AttemptListItem[]; nextCursor: string | null }
/** GET /attempts/:id/result — `locked` while a held answer key / result window applies. */
export interface ResultResponse {
  attemptId: string; title: string; locked: boolean; lockedUntil: string | null;
  /** Review availability exactly as the web: LOCKED_RESULT (held key / live results), PREMIUM_REQUIRED (needs access). */
  review: { available: boolean; reason: "LOCKED_RESULT" | "PREMIUM_REQUIRED" | null };
  score: number | null; maxScore: number | null; correct: number | null; incorrect: number | null; unattempted: number | null;
  accuracyPercent: number | null; timeTakenSeconds: number | null;
  rank: { rank: number; total: number; percentile: number } | null;
  subjects: { name: string; correct: number; incorrect: number; unattempted: number; accuracyPercent: number | null }[];
  weakTopics: { name: string; accuracyPercent: number }[];
}
/** GET /attempts/:id/review — only when the result is unlocked. */
export interface ReviewQuestion extends Omit<CbtQuestion, "reveal"> { correctLabel: string; correctLabels?: string[]; explanation: string | null; explanationRich?: ExplanationRich; status: "CORRECT" | "INCORRECT" | "UNATTEMPTED" | "WITHDRAWN" }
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
/**
 * GET /notifications/preferences ; PUT /notifications/preferences {partial} → full object.
 * Push categories per student (server-side, enforced at send time). Alerts still list every item.
 * Push payload data: { link: app path to open on tap, notificationId (Alerts item marked read on tap) }.
 */
export interface PushPreferences { examAnnouncements: boolean; testReminders: boolean; results: boolean; premiumAccess: boolean }
/** POST /ai/explain {attemptId, questionId} — only after reveal; goes through the existing OpenRouter AI engine. */
export interface AskAiRequest { attemptId: string; questionId: string; question?: string }
export interface AskAiResponse {
  answer: string; remainingToday: number | null;
  /** The structured explanation the web shows (answer = a plain-text rendering of it). */
  content?: { concept: string; optionAnalysis: Record<string, string>; pointsToRemember: string[]; memoryTrick: string; examinerTraps: string[]; trapWords: string[]; examinerVariation: string };
  isStale?: boolean;
  /** The website's "Explain it:" styles (lib/ai-explanation-variants-catalog.ts), in its order. */
  styles?: { id: string; label: string }[];
}

// ─── Store webhooks (server-to-server, not called by the app) ──────────────
// POST /webhooks/apple  (App Store Server Notifications v2, signedPayload JWS)
// POST /webhooks/google (Play RTDN via Pub/Sub push, OIDC bearer)
// Both answer 403 until store purchases are enabled.
export * from './dashboard-parity';
export * from './study';
export * from './account';
export * from './purchases';
export * from './ai-variants';
