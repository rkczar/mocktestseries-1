# Website ↔ Mobile app parity matrix

Updated 2026-12-11 from worktree HEAD 93018c0. Sources: `DEVELOPMENT_STATUS.md`, `QA_TRACKER.md`, `MOBILE_CBT.md`, `app/src/app/**`, `web/app/api/mobile/v1/**`, `web/scripts/verify-mobile-*`, `packages/api-contracts/src`.

**Legend**
- **App**: Implemented = real screen + API, no placeholder · Partial = built but limited, switched off, or differs from the website · Missing = not in the app.
- **Shared backend**: the `web/lib/mobile/*` adapter → the website lib(s) it calls. The website and the app use one DB and one set of rules.
- **Tested**: server `verify-*` suites (scratch DB) and app jest files (`app/src/__tests__/` or `features/**/__tests__/`). Independent QA reports are in `QA_TRACKER.md`.
- **Prod released**: Srv = server code in production. Prod runs **0c91284**. 93018c0 is **not** deployed. App = **No** for every row: there is no store release, only preview APKs (staging API). Push sending and store purchases are **OFF** in production.
- **Real device**: **No** for every row. The docs record no real-device pass (DEV-1, AUTH-DEVICE, D17/D20, DEV-NAV pending).

## 1. Authentication

| Feature | Website | App | Shared backend | Tested | Prod released | Real device |
|---|---|---|---|---|---|---|
| Password login | Yes | Implemented (shown when `features.passwordLogin`) | `mobile/auth` → `student-password`, `platform-controls` | auth-password, login-methods; verify-mobile-api | Srv: Yes (b9614e9) · App: No | No |
| Mobile OTP login (SMS) | Yes | Implemented | `mobile/auth` → `student-signin`, `otp` | otp, login-methods; verify-student-signin, verify-mobile-otp.mjs, verify-mobile-api | Srv: Yes · App: No | No |
| WhatsApp OTP | Yes | Implemented (login, register, forgot) | `mobile/auth` → `otp`, `student-signin` | login-methods; verify-mobile-otp.mjs | Srv: Yes · App: No | No |
| Google Sign-In | Yes | Partial (no real Android/iOS client IDs; nonce missing GA-3) | `mobile/google` → `student-signin.signInWithGoogle` | google-available; verify-mobile-api (8 negative checks), verify-student-signin | Srv: Yes · App: No | No |
| Forgot password | Yes | Implemented (`(auth)/forgot-password`) | `mobile/auth` → `password-reset` | auth-password; verify-mobile-api | Srv: Yes (b9614e9) · App: No | No |
| Register (one-form: name, mobile OTP, email, password) | Yes | Implemented (`(auth)/register`) | `mobile/auth` → `student-signin`, `student-name`, `student-lifecycle` | auth-signup, auth-name-field; verify-student-signin | Srv: Yes · App: No | No |
| Refresh / logout / secure storage | Cookie session | Implemented (app-only tokens) | `mobile/tokens`, `mobile/auth` → `student-devices` | api; verify-mobile-api | Srv: Yes · App: No | No |
| Sign in with Apple | No | Missing (AUTH-APPLE; blocks iOS submission only) | — | — | — | No |

## 2. Exams, dashboard, tests

| Feature | Website | App | Shared backend | Tested | Prod released | Real device |
|---|---|---|---|---|---|---|
| Exams list + enrol / exam selector | Yes | Implemented (`exams`, profile-setup) | `mobile/catalog` → `student-data`, `exam-countdown`, `exam-editorial-facts` | profile-exams; verify-mobile-api | Srv: Yes · App: No | No |
| Dashboard blocks (stats, streak, countdown, trial, support, Telegram) | Yes | Implemented (`(tabs)/index`) | `mobile/dashboard-parity` → `student-dashboard-layout`, `premium-trial`, `notifications`, `telegram-channel`, `whatsapp-support` | dashboard-parity, screens; verify-mobile-dashboard | Srv: Yes · App: No | No |
| Tests tab: Full Mocks | Yes | Implemented | `mobile/catalog` → `mock-test-schedule`, `payments/access` | test-series, test-state; verify-mobile-api | Srv: Yes · App: No | No |
| Tests tab: Subject Tests | Yes | Implemented (QA10-P1a fixed) | `mobile/catalog`, `mobile/cbt` → `attempt-config` | test-setup; verify-mobile-api | Srv: Yes · App: No | No |
| Tests tab: PYQ (by year + paper PDFs) | Yes | Implemented | `mobile/catalog` → `paper-pdfs` | test-series; verify-mobile-study | Srv: Yes · App: No | No |
| Tests tab: Live CBT (enrol + start) | Yes | Implemented (QA10-P1b fixed) | `mobile/catalog`, `mobile/cbt` → `mock-test-schedule` | test-series; verify-mobile-api | Srv: Yes · App: No | No |
| Custom Module (builder) | Yes | Missing (web-only builder; app only shows its attempts by title) | `mobile/cbt` reads `customModule.title` | — | Srv: n/a · App: No | No |
| Pre-test setup: EXAM / PRACTICE modes, count, timing | Yes | Implemented (`attempt-setup.tsx`) | `mobile/cbt` → `attempt-config`, `attempt-timing` | test-setup; verify-mobile-api | Srv: Yes · App: No | No |

## 3. Test player, results, study

| Feature | Website | App | Shared backend | Tested | Prod released | Real device |
|---|---|---|---|---|---|---|
| Player: answer save (outbox, seq, offline) | Yes | Implemented | `mobile/cbt` → `test-attempt`, `test-player-data`, `attempt-device-lease` | engine-test; verify-mobile-api, verify-test-engine-core | Srv: Yes · App: No | No |
| Player: server timer, sleep / resume | Yes | Implemented (sleep timer needs DEV-1) | `mobile/cbt` → `attempt-timing` | server-clock, sleep-deadline-test, engine-test | Srv: Yes · App: No | No |
| Player: palette, mark for review, EN/हिं, formulas | Yes | Implemented (KaTeX WebView; QA13/15 P3s open) | `mobile/cbt` → `rich-content`, `question-types` | rich-html, engine-test; verify-mobile-api | Srv: Yes · App: No | No |
| Player: submit (idempotent, auto-submit, other device) | Yes | Implemented | `mobile/cbt` → `test-attempt`, `test-engine-log` | engine-test, sleep-deadline-test; verify-mobile-api | Srv: Yes · App: No | No |
| Results + score | Yes | Implemented (scores equal web) | `mobile/cbt` → `attempt-performance` | results; verify-mobile-api, verify-mobile-study | Srv: Yes · App: No | No |
| Review with Prev/Next, Q n of N, grid | Yes | Implemented (review-nav, QA25) | `mobile/cbt`, `mobile/study` | review-nav, review-design; verify-mobile-study | Srv: Yes · App: No | No |
| Analytics / Performance | Yes | Implemented (`analytics`, `(tabs)/performance`) | `mobile/study` → `student-data` | study; verify-mobile-study, verify-mobile-dashboard | Srv: Yes · App: No | No |
| Leaderboard / Overall Rank | Yes | Implemented | `mobile/catalog` → `leaderboard` | study; verify-mobile-api, verify-mobile-study | Srv: Yes · App: No | No |
| Saved questions + report question | Yes | Implemented (`saved`) | `mobile/study` → `student-data` | study; verify-mobile-study | Srv: Yes · App: No | No |

## 4. AI

| Feature | Website | App | Shared backend | Tested | Prod released | Real device |
|---|---|---|---|---|---|---|
| Ask AI explanation (7 sections) | Yes | Partial (built + QA; real AI success path not run, no spend approval) | `mobile/account` → `ai-student-access`, `ai-explanation` (OpenRouter engine) | ai-explanation; verify-mobile-ai, verify-p0-answer-reveal | Srv: Yes · App: No | No |
| "Explain it" styles (Simpler / Exam Trick / Step-by-Step) | Yes | Implemented (generation not run live) | `mobile/account` → `ai-student-access.explanationVariantForStudent`, `ai-explanation-variants-catalog` | explain-styles; verify-mobile-ai | Srv: Yes (40cf8df) · App: No | No |
| AI question variants | Yes | Partial (shared core; real generation not run) | `mobile/account` → `ai-student-access` | ai-explanation; verify-mobile-ai | Srv: Yes · App: No | No |
| Hindi AI output | Yes | Implemented | `mobile/account` → `ai-language` | verify-ai-hindi, verify-mobile-ai | Srv: Yes · App: No | No |

## 5. Premium, notifications, account, appearance

| Feature | Website | App | Shared backend | Tested | Prod released | Real device |
|---|---|---|---|---|---|---|
| Plans + entitlements + free trial | Yes | Implemented (shows central access; web purchases unlock the app) | `mobile/catalog` → `plans-catalog`, `payments/access`, `premium-trial` | purchases; verify-mobile-purchases, verify-premium-trial | Srv: Yes · App: No | No |
| Razorpay checkout | Yes | Missing in app by design ("buy on mocktestseries.in"); app shows payment history only | `mobile/dashboard-parity` → `payments/order-history` | verify-payments; Razorpay TEST-mode smoke not run (PAY-RZP-TESTMODE) | Srv: Yes (web) · App: No | No |
| Store purchases (Play Billing / Apple IAP) + restore | No | Partial (expo-iap built; OFF; stores mocked; D1–D7 pending) | `mobile/store` → `payments/orders` | purchases; verify-mobile-purchases | Srv: code in prod, **OFF** · App: No | No |
| Notifications / announcements inbox + bell | Yes | Implemented (`notifications`, header bell) | `mobile/catalog` → `notifications` | notification-card, navigation-header; verify-mobile-api | Srv: Yes · App: No | No |
| Push: device token, preferences, delivery | No (web) | Partial (built; Expo stubbed; no FCM/APNs; QA16/17 P3 open) | `mobile/push`, `mobile/push-triggers` | push; verify-mobile-api | Srv: code in prod, sending **OFF** · App: No | No |
| Profile, name, email / mobile verify | Yes | Partial (app allows rename, website forbids: QA21-F6 owner decision) | `mobile/account` → `student-lifecycle`, `mobile-verification`; `account-security` → `email-otp` | account-parity, profile-design; verify-mobile-account | Srv: Yes · App: No | No |
| Change password | Yes | Implemented | `mobile/account-security` → `student-password` | auth-password; verify-mobile-account | Srv: Yes · App: No | No |
| Devices / sessions / log out others | Yes | Implemented (`settings/devices`) | `mobile/catalog` → `student-device-settings`; `student-devices` | account-parity; verify-mobile-account | Srv: Yes · App: No | No |
| Account recovery / delete request | Yes | Implemented (`settings/delete-account`, `/me/recovery`) | `mobile/account-security` → `account-recovery` | account-parity; verify-mobile-account | Srv: Yes · App: No | No |
| Themes (System / Day / Night / Eye-Saving) | Yes | Implemented in 93018c0 (accent differs: QA29-ACCENT) | app-only tokens (website token values) | theme | Srv: n/a · App: No (93018c0 not deployed) | No |
| Header theme + text size | Yes | Implemented (text size may stack with OS scale: QA28-P3-FONT) | app-only (website xs–xl scale) | navigation-header, theme | Srv: n/a · App: No | No |

## 6. Admin → Mobile App controls (website admin; the app reads them via `/config`)

| Feature | Website | App | Shared backend | Tested | Prod released | Real device |
|---|---|---|---|---|---|---|
| Min / latest version, force update | Yes (admin) | Implemented (blocking screen; exam exempt) | `mobile/admin`, `mobile/config` | ota-policy; verify-mobile-admin | Srv: Yes · App: No | No |
| Navigation management (tests tabs order, bottom nav) | Yes (admin) | Implemented (dynamic tabs need DEV-NAV; unsaved preview QA28-P2-3) | `mobile/navigation` → `/config` | navigation-header; verify-mobile-admin | Srv: Yes (0c91284) · App: No | No |
| Maintenance + announcements | Yes (website Platform Controls) | Partial (reuses website controls; no app-only message, Q10) | `mobile/config` → `platform-controls` | verify-mobile-api | Srv: Yes · App: No | No |
| App status (installs, active, versions, below-min) | Yes (admin) | Partial (build no. + app errors not sent by app) | `mobile/overview` | verify-mobile-admin | **No** (93018c0) | No |
| Push composer + audience + delivery log | Yes (admin) | Partial (sending OFF; QA29-P3 open) | `mobile/push-admin` | verify-mobile-push-admin | **No** (93018c0); sending OFF | No |

## Gaps (Missing / Partial)

- Custom Module builder: Missing in the app. It is a website-only builder.
- Razorpay checkout: Missing in the app by design. Students buy on the website. The Razorpay TEST-mode smoke has not been run.
- Sign in with Apple: Missing. It blocks iOS submission only (AUTH-APPLE).
- Google Sign-In: Partial. There are no real Android/iOS OAuth clients, the nonce is missing (GA-3), and AUTH-DEVICE has not run.
- Store purchases: Partial. Built but OFF, with mocked stores. Owner decisions D1–D7 are pending.
- Push delivery: Partial. Expo is stubbed, there is no FCM/APNs, sending is OFF in production, and QA17/QA29 P3s are open.
- Ask AI explanation: Partial. The real AI success path has not been run (needs spend approval).
- AI question variants: Partial. Real generation has not been run (needs spend approval).
- Profile name edit: Partial. The app allows a rename and the website does not (QA21-F6 owner decision).
- Maintenance/announcements: Partial. The app reuses the website controls and has no app-only maintenance message (Q10).
- App status: Partial. The app does not send build number or app errors. Not in production (93018c0).
- Push composer: Partial. Sending is OFF and QA29-P3 is open. Not in production (93018c0).
- All rows: no store release and no real-device pass (DEV-1, AUTH-DEVICE, DEV-NAV, D17/D20).
