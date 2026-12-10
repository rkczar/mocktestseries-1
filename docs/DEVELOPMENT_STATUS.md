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
| E. Results, review, explanations, leaderboard | partial (formulas shown as TeX text, DEV-2) | ✓ (scores equal web) | ✓ | ✓ (QA11) | ✗ | 70 % |
| F. Premium: show central entitlements; store purchases | partial (display only; IAP off) | partial | ✗ | partial | ✗ | 20 % |
| G. Ask AI via central OpenRouter engine | ✓ | partial (success path not run, to avoid AI spend) | ✓ (gates, limits) | ✓ (QA10) | ✗ | 70 % |
| H. Push: device registration, preferences, sending | partial (no sending pipeline verified, no FCM/APNs) | partial | ✗ | ✗ | ✗ | 20 % |
| OTA updates (channels, exam-safe, gated script) | ✓ | n/a (counted ✓) | ✓ | ✓ (QA3, QA4, QA5) | ✗ | 80 % |
| Stitch design, 4 themes, contrast | ✓ | n/a (counted ✓) | ✓ (theme, palette tests) | ✓ (QA3) | ✗ | 80 % |

**Overall: 64 %** (700 ÷ 11 areas; was 51 % before M3) (average of the 11 rows above). Production-ready: 0 %.

## Milestones
| # | Milestone | State |
|---|---|---|
| M0 | Scaffold, mobile API, screens, monorepo, OTA, Stitch | Done (to 3ec2df0) |
| M1 | Reliability: unsent answers, sign-out on lost response, sleep timer, OTA rollback | Done (0677bc2, 0ef5cae) |
| M2 | Reliability P3s: time-unconfirmed banner, sleep tests, single-use grace, taken-over answers, force-update vs exam | Done (4d8e515) |
| M3 | Module QA + fixes + tests for B, C, E, G | QA-approved (QA10 → fixes → QA11 → QA12 PASS); awaiting owner commit approval |
| M4 | Push sending pipeline (announcements, reminders, results, access) | Planned (delivery needs FCM/APNs) |
| M5 | First EAS builds + real-device test pass (incl. DEV-1 sleep test) | Blocked: EXPO_TOKEN, eas init, devices |
| M6 | Store purchases (Play Billing / Apple IAP) | Blocked: owner decisions D1–D7 |
| M7 | Release prep: prod migration, website deploy, api.mocktestseries.in | Blocked: owner approval |
| M8 | Store submission (internal track / TestFlight first) | Blocked: Apple + Play accounts |

Totals: 9 milestones. Done 3, in progress 1, remaining 5 (4 blocked on the owner).

## Build readiness
- **Android (APK/AAB):** app config and EAS profiles are ready; jest, tsc and lint pass. Not buildable yet: needs EXPO_TOKEN + `eas init`, and Play Console for an AAB. The VPS cannot build locally (no SDK).
- **iOS:** same, plus an Apple Developer account and the App Store id (placeholder in `blocking-screens.tsx`).
- **API host:** `api.mocktestseries.in` DNS + nginx not set (owner).
