# Mobile app — development status

Updated 2026-12-10. Branch `feature/mobile-app-development` (local only, not pushed). Open bugs: `QA_TRACKER.md`.

## How completion is measured
Each area is scored on 5 gates, 20 % each:
1. **Implemented**: real code, no placeholders
2. **Integrated**: works against `/api/mobile/v1` on the scratch DB (verify-mobile-api)
3. **Automated tests**: app jest and/or server verify cases for the area
4. **Independent QA**: an agent that did not write it reviewed it
5. **Real device**: checked on an Android and an iOS phone

Overall = the average of the 11 areas. "Production-ready" is a separate gate. It needs the prod migration, the website deploy of `/api/mobile/v1`, DNS, a store build and store review. **No area is production-ready yet.**
Gate 4 is counted only where a QA report covers that area. Gate 4 counts only a QA PASS. B, C, E, G were audited by QA10 (/root/mts-evidence/mobile-dev/qa10); H is still unaudited.

| Area | 1 Impl | 2 Integ | 3 Tests | 4 QA | 5 Device | Score |
|---|---|---|---|---|---|---|
| A. Auth: OTP, refresh, logout, secure storage, one account with web | ✓ | ✓ | ✓ | ✓ (QA1, QA5, QA8, QA9) | ✗ | 80 % |
| A2. Google Sign-In | ✓ | partial (server verify; no real client IDs) | partial | partial | ✗ | 40 % |
| B. Dashboard, profile, exam selector, stats | ✓ | ✓ (numbers equal web) | ✓ | ✓ (QA11, QA12) | ✗ | 80 % |
| C. Test series, free/premium visibility, instructions | ✓ | ✓ | ✓ | ✓ (QA11) | ✗ | 80 % |
| D. CBT engine (save, timer, resume, submit, multi-device, maintenance) | ✓ | ✓ | ✓ (engine, sleep, palette tests) | ✓ (QA1–QA7) | ✗ | 80 % |
| E. Results, review, explanations, leaderboard | ✓ (KaTeX formulas via WebView) | ✓ (scores equal web) | ✓ | ✓ (QA11, QA13, QA15) | ✗ | 80 % |
| F. Premium: show central entitlements; store purchases | ✓ (IAP built, off by default) | partial (stores mocked; no real store/Razorpay test keys) | ✓ (verify-payments 107, verify-mobile-purchases 33) | ✓ (QA25, QA26) | ✗ | 70 % |
| G. Ask AI via central OpenRouter engine (explanation, Explain-it styles, variants = website core) | ✓ | partial (success path not run, to avoid AI spend) | ✓ (gates, limits) | ✓ (QA10) | ✗ | 70 % |
| H. Push: device registration, preferences, sending | ✓ (off by default) | partial (Expo endpoint stubbed; no FCM/APNs) | ✓ | ✓ (QA14, QA16) | ✗ | 70 % |
| OTA updates (channels, exam-safe, gated script) | ✓ | n/a (counted ✓) | ✓ | ✓ (QA3, QA4, QA5) | ✗ | 80 % |
| Stitch design, 4 themes, contrast | ✓ | n/a (counted ✓) | ✓ (theme, palette tests) | ✓ (QA3) | ✗ | 80 % |

**Overall: 74 %** (810 ÷ 11 areas; 10 of 11 areas QA-approved; 2026-12-11) (average of the 11 rows above). Production-ready: 0 %.

2026-12-10 AUTH-SHARED committed 92b4c41: website and app OTP/Google sign-in run one shared sequence, `web/lib/student-signin.ts`.

2026-12-10 auth hardening (committed after QA22, owner-approved): app Create Account with a name (AUTH-OTP-NAMELESS), sign-up gates before any code is sent or used (AUTH-OTP-SIGNUP), rate-limit order (QA19-F1), permanent suite `verify-student-signin.ts` 44/0 (QA19-F3), shared name sanitiser `web/lib/student-name.ts` (QA20-F2, also website Create Account), app fixes QA20-F1/F3, VoiceOver list rows + 44 pt tabs (Stitch audit). QA20 PASS WITH FIXES → fixed; QA21 NEEDS WORK → fixed; QA22 PASS WITH FIXES (/root/mts-evidence/mobile-dev/qa22/QA22-REPORT.md; 13/13 items, 5 new P3 N1–N5 open). Area A stays 80 % (gate 5 = real device not run). Device kit: `AUTH_DEVICE_TEST_KIT.md`. Staging/APK approvals: `RELEASE_CHECKLIST.md`.

## Milestones
| # | Milestone | State |
|---|---|---|
| M0 | Scaffold, mobile API, screens, monorepo, OTA, Stitch | Done (to 3ec2df0) |
| M1 | Reliability: unsent answers, sign-out on lost response, sleep timer, OTA rollback | Done (0677bc2, 0ef5cae) |
| M2 | Reliability P3s: time-unconfirmed banner, sleep tests, single-use grace, taken-over answers, force-update vs exam | Done (4d8e515) |
| M3 | Module QA + fixes + tests for B, C, E, G | Done (95da342) |
| M4 | Push pipeline + formula rendering (DEV-2) + Stitch exam/profile screens | DONE (ef4ba70, f1c4e32, 718fc45). Push-blocker fixes, Google Sign-In fixes, Stitch Review + Alerts: QA17 PASS, awaiting commit. Real delivery needs FCM/APNs |
| M4b | Auth hardening: AUTH-SHARED, Create Account with name, sign-up gates, name sanitising, permanent signin suite | Done: AUTH-SHARED 92b4c41 + auth hardening commit (QA22 PASS WITH FIXES); real-device sign-in = AUTH-DEVICE (M5) |
| M4c | Step 3 quality hardening: input-border contrast (4 themes), theme announcement, "Dr." duplication, QA22-N1–N5 | Done (Step 3 commit; QA23 PASS WITH FIXES, F1+F5 fixed, QA24 PASS); app jest 395, tsc/lint 0; web tsc 0; verify-mobile-api 205/0; verify-student-signin 64/0; reports `/root/mts-evidence/mobile-dev/qa23/`, `qa24/` |
| M5 | Staging host + first EAS builds + real-device test pass (incl. DEV-1, AUTH-DEVICE) | IN PROGRESS: staging S1–S7 live (https://staging.mocktestseries.in, 2026-12-10), eas.json preview → staging (uncommitted); blocked: EXPO_TOKEN (S8–S11), staging MSG91 creds, Android Google client, devices |
| M6 | Store purchases (Play Billing / Apple IAP) | Blocked: owner decisions D1–D7 |
| M7 | Release prep: prod migration, website deploy, api.mocktestseries.in | Blocked: owner approval |
| M8 | Store submission (internal track / TestFlight first) | Blocked: Apple + Play accounts |

Totals: 11 milestones. Done 7 (M0–M4c), remaining 4 (M5–M8, all blocked on the owner).

## Build readiness
- **Android (APK/AAB):** app config and EAS profiles are ready; jest, tsc and lint pass. Not buildable yet: needs EXPO_TOKEN + `eas init`, and Play Console for an AAB. The VPS cannot build locally (no SDK).
- **iOS:** same, plus an Apple Developer account and the App Store id (placeholder in `blocking-screens.tsx`).
- **API host:** `api.mocktestseries.in` DNS + nginx not set (owner).

## Master Directive queue (received 2026-12-11) — what already exists vs to do
Status words: DONE = implemented + automated tests + independent QA; PARTIAL; TODO. None is production-released or real-device verified yet.

| # | Item | Existing state (evidence) | Remaining work |
|---|---|---|---|
| Q1 | One DB / identity / shared logic | DONE in code: /api/mobile/v1 calls website libs; app-only switches removed (268f155) | Production deploy of /api/mobile/v1 (M7, owner approval) |
| Q2 | Four themes Day/Evening/Night/Eye-Saving | PARTIAL: app has light/dark/midnight/mono; website has light/dark/eyesaver (web/lib/theme.ts) — no Evening anywhere | Map app to website tokens; add Eye-Saving; Evening needs owner decision |
| Q3 | Header theme + text-size controls | DONE + QA28: header theme + text size (website xs–xl scale), persisted, also in Appearance | Device check |
| Q4 | MTS branding (icon/header) | DONE: icons from web/scripts/generate-pwa-icons.mjs --app (website artwork), black splash/adaptive bg, Home wordmark | New EAS build to see icons |
| Q5 | Review Prev/Next, Q n of N, grid, status | DONE (wave 3 review-nav.tsx, QA25) | Real-device safe-area check |
| Q6 | AI explanation structured parity | DONE (7 sections, QA25/QA26) | Device check; real AI success path (spend approval) |
| Q7 | AI Question Variants | DONE (shared core, QA25) | Real generation not run (spend approval) |
| Q7b | "Explain it" styles | DONE, UNCOMMITTED (QA27) | Owner commit approval |
| Q8 | Admin Website/Mobile App selector | DONE (dashboard-view-switch.tsx) | — |
| Q9 | Mobile overview (Android/iOS status, versions, health) | PARTIAL (mobile-app/page.tsx: versions, devices, push, maintenance status) | Build numbers per platform, recent app errors (Sentry), last sync |
| Q10 | App ops: maintenance, min version/force update, announcements | PARTIAL: min/latest version form; maintenance + announcements reuse website Platform Controls/Announcements | App-only maintenance message? (owner rule: reuse website) |
| Q11 | Push notifications admin composer | PARTIAL: backend + device registration + announcement hook (OFF); no admin composer/targeting/delivery log UI | Composer, audience (exam enrollment), delivery log; stays OFF until creds + approval |
| Q12 | Parity matrix | PARTIAL: /root/mts-evidence/mobile-dev/parity/02-FEATURE-MATRIX.md | Refresh into Website/Android/iOS/Required-work table |
| Q13 | Tests tabs admin order/visibility + Results tab | DONE + QA28 (mobile.app.navigation → /config; admin section) | Device check |
| Q14 | Bottom nav admin management | DONE + QA28 (Home/Tests/Profile locked on; Performance optional; labels) | Device check (QA28-P2-4); live preview of unsaved edits (QA28-P2-3) |
| Q15 | Home header bell + badge; remove Alerts tab | DONE + QA28 (Notifications = stack screen, same /notifications route) | Device check |
| Q16 | Android preview APK | DONE once (5cf7ec83, staging API) | New build after native/asset changes (Q4) |
| Q17 | iOS build readiness | TODO (no Apple account/creds) | Owner: Apple Developer account |
| Q18 | Evidence QA report per feature | ongoing (QA25–27) | Consolidated per-feature status table |
