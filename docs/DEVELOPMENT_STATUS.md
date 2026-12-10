# Mobile app — development status

Updated 2026-12-10. Branch `feature/mobile-app-development` (local only, not pushed). Details of open bugs: `QA_TRACKER.md`.

| Module | State | Blocked on |
|---|---|---|
| A. Auth: mobile OTP, refresh/logout, secure token storage (encrypted MMKV), one account with web | Built, API-verified on scratch DB | — |
| A. Google Sign-In (`features/auth/google.ts`, `/auth/google`) | Built, off until client IDs exist | Owner: Google OAuth client IDs |
| B. Dashboard, profile, exam selector, enrolled exams, stats, recent attempts | Built (`(tabs)/index`, `profile`, `exams`, `/dashboard`) | — |
| C. Test series by exam (PYQ, subject, mock, live), free/premium visibility, instructions | Built (`(tabs)/tests`, `test/[kind]/[id]`) | — |
| D. CBT engine: palette, save/outbox, mark, clear, timer, resume, auto-submit, idempotent submit, multi-device, maintenance | Built; 3 reliability P2s fixed 2026-12-10 (pending QA) | Real-device sleep test |
| E. Results, review with explanations, leaderboard | Built (`results/*`, `leaderboard`) | — |
| F. Premium: shows central entitlements Active/Expired; web Razorpay untouched | Display only. Store IAP / Play Billing off by flag | Owner decisions D1–D7 |
| G. Ask AI / explanations via central OpenRouter engine | Built (`/ai/explain`, review screen) | — |
| H. Push: token registration, preferences screen | Built client + API | Owner: FCM / APNs credentials |
| OTA updates (dev/staging/production channels, exam-safe) | Built, never published | Owner: EXPO_TOKEN, `eas init` |
| Stitch design, 4 themes | Adopted | — |

## Build readiness
- **Android:** config + EAS profiles ready. Needs EXPO_TOKEN / `eas init` and Play Console. No local build (VPS has no SDK).
- **iOS:** same, plus Apple Developer account and App Store id (`blocking-screens.tsx` placeholder).
- **API host:** `api.mocktestseries.in` DNS + nginx not set (owner).
