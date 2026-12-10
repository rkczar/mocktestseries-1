# Mobile QA tracker

Reports: `/root/mts-evidence/mobile-dev/qa*/`. Status: OPEN, FIXED (awaiting independent QA), CLOSED.

| ID | Sev | Issue | Status |
|---|---|---|---|
| QA1-4 | P2 | Unsent answers dropped when the attempt was submitted on another device (reopen path) | FIXED 2026-12-10 (`engine.ts` applyServerAttempt + test) |
| QA1-5 | P2 | Lost refresh response signs the student out | FIXED 2026-12-10 (`auth.ts` 60 s same-install grace re-rotation; app clears tokens only on 401 UNAUTHENTICATED / 403 ACCOUNT_BLOCKED) |
| QA1-6 | P2 | Timer shows extra time after the phone sleeps offline | FIXED 2026-12-10 (`clock.catchUp` on foreground + test); confirm on real Android |
| QA4-1 | P2 | `ota-release.sh rollback-embedded` fails (no runtime) | FIXED 2026-12-10 (per-platform `--runtime-version`) |
| QA4-2 | P3 | Test card "Resume" opened test details | FIXED 2026-12-10 (opens `/attempt/:id`) |
| QA4-3 | P3 | Force-update screen also covers a running exam (server 426s attempt calls too) | FIXED 2026-12-10 (gate lifted in /attempt/*, "Resume your test" on the update screen; server exempts existing-attempt endpoints) — QA8 PASS |
| QA4-4 | P3 | Design doc says ghost buttons keep an outline; exam bar's don't | OPEN |
| QA4-5 | P3 | QUEUED tasks pointed to the wrong guide | FIXED 2026-12-10 |
| QA4-6 | P3 | 2 `no-explicit-any` lint errors in `verify-mobile-api.ts:48-49` (pre-existing) | OPEN |
| QA5-1 | P2 | `catchUp` rebased wall on a wound-back clock; restoring it cut exam time | FIXED 2026-12-10 (QA5's fix + test) |
| QA5-2 | P3 | Grace window not single-use; 2 simultaneous grace retries revoke; DB vs app clock; blocked → 401 not 403 | OPEN |
| QA5-3 | P3 | No verify case: grace retry on revoked / logged-out-all session | OPEN |
| QA5-4 | P3 | BLOCKED attempt then submitted elsewhere keeps unsent answers pending, not rejected | FIXED 2026-12-10 (+ test) — QA8 PASS |
| QA5-5 | P3 | rollback-embedded must run from the store-build commit; iOS failure leaves a partial rollback | OPEN (documented) |
| QA6-1 | P2 | Device clock jumping forward in background could auto-submit early (catchUp time used for the deadline) | FIXED 2026-12-10 (auto-submit ignores `clock.unverifiedMs()` until a server sync + test); QA7 PASS |
| QA6-2 | P3 | After such a jump, answers before the heartbeat get a seq ~30 min ahead (server overwrites/clamps; no loss) | OPEN |
| QA6-3 | info | Sleep while the clock is wound back is not counted until the next sync | OPEN (accepted) |
| QA7-1 | P3 | Timer shows 00:00 while sleep time is unconfirmed, yet offline answering continues (late edits rejected, score safe) | FIXED 2026-12-10 (`engine.timeUnconfirmed()` + sync banner) — QA8 PASS |
| QA7-2 | P3 | Repo test missing for held-heartbeat and sleep-past-deadline cases (probes in qa7/probe/engine.probe7.ts) | FIXED 2026-12-10 (`__tests__/sleep-deadline-test.ts`, 9 tests) — QA8 PASS |
| QA8-1 | P2 | Refresh 409 (in flight) became NOT_AVAILABLE → exam BLOCKED with no action | FIXED 2026-12-10 (`api.ts`: 409 → transient NETWORK, tokens kept + test) — QA9 PASS |
| QA8-1b | P3 | Two refresh responses lost in a row still end in sign-out after ~10 s (single-use grace by design) | OPEN (accepted trade-off vs QA5-2) |
| QA8-2 | P3 | Stolen refresh token + install id can alternate with the real user inside 60 s windows (pre-existing) | OPEN |
| QA8-3 | P3 | Blocked account: any retired token gets 403 without reuse revocation | OPEN |
| QA8-4 | P3 | "Time may be up" banner hid offline status and unsaved count | FIXED 2026-12-10 — QA9 PASS |
| QA8-5 | P3 | Misplaced doc comment in engine.ts | FIXED 2026-12-10 |
| QA9-1 | P3 | MOBILE_API.md said the client keeps "the winner's" pair | FIXED 2026-12-10 (docs) |
| QA9-2 | P3 | A refresh 409 shows as "offline" in the exam banner / error screen though the server answered | OPEN (cosmetic) |
| QA10-P1a | P1 | Subject Tests could not start (no examId/count) | FIXED 2026-12-10 — QA11 PASS |
| QA10-P1b | P1 | Live CBT had no Enroll; start failed | FIXED 2026-12-10 — QA11 PASS |
| QA10-P2a | P2 | Result screen ignored review.available | FIXED 2026-12-10 — QA11 PASS |
| QA10-P2b | P2 | No Exam/Practice mode choice | FIXED 2026-12-10 — QA11 PASS |
| QA10-P2c | P2 | Review dropped rich/Match/Hindi | FIXED 2026-12-10 (formulas shown as TeX text) — QA11 PASS |
| QA10-P2d | P2 | Study streak differed from the website | FIXED 2026-12-10 — QA11 PASS |
| QA11-1 | P2 | Dashboard ran the whole web dashboard + analytics (~78 queries/load) + double fetch | FIXED 2026-12-10 (`computeStudyStreak` exported, accuracy groupBy; dashboard waits for exams; 78 → 48 queries) — QA12 PASS |
| QA11-P3 | P3 | 11 items in /root/mts-evidence/mobile-dev/qa11/QA11-REPORT.md (rich-text entity throw, held Live accuracy on Home, cross-subject topic 500, raw float scores, "Dr." strings, …) | OPEN |
| QA12-1 | P3 | `analyticsAccuracy` copies the web formula and could drift (verify catches a mismatch) | OPEN |
| QA12-2 | P3 | Stale doc comment on getDashboard | FIXED 2026-12-10 |
| DEV-2 | — | Typeset formulas (KaTeX via react-native-webview) in exam + review | DONE (QA13 → fixes → QA15 GO); device check pending |
| QA13/15 | P3 | Remaining: blank Match item edge case, review flash on scroll-back, bold-italic font face, review text not selectable, long formula shrinks to ~9.7 px (check on 360 dp), exam screen omits rich.assets figures | OPEN |
| QA14 | P2×2 | Website hook shared the main flag; push taps opened any URL | FIXED (own flag MOBILE_PUSH_ANNOUNCEMENT_HOOK; safeAppPath; EXPO_ACCESS_TOKEN required) — QA16 PASS |
| QA16 | P3 | Queued pushes never expire (late reminders) · watermark not reset on re-enable · scheduled announcements under main flag only · contract comment deliveryId vs notificationId · token re-bind 403 can lock out a real account on the same phone | OPEN (fix before enabling push) |
| DEV-1 | — | Real-device sleep/resume timer test (Android + iOS, screen off 10+ min, online and offline) | WAITING for devices |
| QA3-8/9/10 | P3 | Accepted in QA3 | OPEN (accepted) |
| GA-1 | P1 | Android showed "Continue with Google" with no Android OAuth client (DEVELOPER_ERROR) — google.ts:19 | FIXED (requires googleClientIds.android) — QA17 PASS |
| GA-2 | P1 | iOS button shown when the build lacks the URL scheme → crash on tap | FIXED (build-time `extra.googleIos` gate) — QA17 PASS |
| GA-3 | P2 | azp check added; mobile refuses email_verified=false (409 GOOGLE_LINK_UNVERIFIED, no account; website path unchanged); 8 negative verify checks (195/195). Still open: no nonce (token replay ≤1 h), native errors shown generically | FIXED except nonce — QA17 PASS |
| GA-4 | — | App Store 4.8: Google on iOS needs Sign in with Apple. Recommendation: iOS ships OTP-only (no iOS client id → button hidden) | OWNER DECISION |
| QA16 P3 ×2 | P3 | Late reminders · re-enable back-fill (push blockers) | FIXED — QA17 PASS |
| QA17 | P3 | 9 notes: worker deletes the watermark on every cron run while off · stale SENDING rows expire only once the token is set · no verify for expiry while the token is unset · expired items look normal in Alerts · no app test for the 409 message · iOS Google flag from app config (an OTA with other config could show the button) · nonce (GA-3) · review contrast test misses some pairs · SCREEN-CHANGES wording | OPEN |
| AUTH-SHARED | P2 | Mobile OTP/Google sign-in sequence was a copy of the website's | FIXED 2026-12-10, UNCOMMITTED (owner-approved Option A): one shared sequence `web/lib/student-signin.ts` (`signInWithOtp` modes login/register/auto, `signInWithGoogle`); adapters `web/lib/auth-student.ts` (Auth.js: messages, redirects, cookie device) and `web/lib/mobile/auth.ts` (MobileApiError codes, install device + refresh token, per-install limits). Policy unchanged except QA19-F1. Evidence /root/mts-evidence/mobile-dev/auth-shared — QA19 PASS (/root/mts-evidence/mobile-dev/qa19/QA19-REPORT.md) |
| AUTH-OTP-NAMELESS | P3 | App OTP for a number with no account creates the account through the sign-in screen, named "Student" + needsProfile (website Create Account requires a name). Kept as-is (policy; owner decision) — marked in `student-signin.ts` | OPEN — documented, not changed |
| QA19-F1 | P3 | App OTP verify: per-install/per-number limits now run before the OTP toggles and Platform Controls → an over-limit install gets 429 instead of 403/503 while OTP is off or login paused. No counting or security change | OPEN (accepted, documented) |
| QA19-F3 | P3 | verify-mobile-api.ts has no checks for app OTP toggles, Platform Controls, unverified/taken number, needsProfile, verified upgrade (QA19 probe covers them: qa19/probe-mobile-otp.ts, 20 PASS) | OPEN — adopt probe into the suite |
| AUTH-OTP-SIGNUP | P3 | App sign-up path: "new accounts allowed" toggle + registrations Platform Control are checked after the OTP is consumed (website Create Account checks before). Kept as-is — marked in `student-signin.ts` | OPEN — documented, not changed |
