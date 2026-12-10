# Mobile QA tracker

Reports: `/root/mts-evidence/mobile-dev/qa*/`. Status: OPEN, FIXED (awaiting independent QA), CLOSED.

| ID | Sev | Issue | Status |
|---|---|---|---|
| QA1-4 | P2 | Unsent answers dropped when the attempt was submitted on another device (reopen path) | FIXED 2026-12-10 (`engine.ts` applyServerAttempt + test) |
| QA1-5 | P2 | Lost refresh response signs the student out | FIXED 2026-12-10 (`auth.ts` 60 s same-install grace re-rotation; app clears tokens only on 401 UNAUTHENTICATED / 403 ACCOUNT_BLOCKED) |
| QA1-6 | P2 | Timer shows extra time after the phone sleeps offline | FIXED 2026-12-10 (`clock.catchUp` on foreground + test); confirm on real Android |
| QA4-1 | P2 | `ota-release.sh rollback-embedded` fails (no runtime) | FIXED 2026-12-10 (per-platform `--runtime-version`) |
| QA4-2 | P3 | Test card "Resume" opened test details | FIXED 2026-12-10 (opens `/attempt/:id`) |
| QA4-3 | P3 | Force-update screen also covers a running exam (server 426s attempt calls too) | OPEN — policy: only raise `minSupportedVersion` outside exam windows |
| QA4-4 | P3 | Design doc says ghost buttons keep an outline; exam bar's don't | OPEN |
| QA4-5 | P3 | QUEUED tasks pointed to the wrong guide | FIXED 2026-12-10 |
| QA4-6 | P3 | 2 `no-explicit-any` lint errors in `verify-mobile-api.ts:48-49` (pre-existing) | OPEN |
| QA5-1 | P2 | `catchUp` rebased wall on a wound-back clock; restoring it cut exam time | FIXED 2026-12-10 (QA5's fix + test) |
| QA5-2 | P3 | Grace window not single-use; 2 simultaneous grace retries revoke; DB vs app clock; blocked → 401 not 403 | OPEN |
| QA5-3 | P3 | No verify case: grace retry on revoked / logged-out-all session | OPEN |
| QA5-4 | P3 | BLOCKED attempt then submitted elsewhere keeps unsent answers pending, not rejected | OPEN |
| QA5-5 | P3 | rollback-embedded must run from the store-build commit; iOS failure leaves a partial rollback | OPEN (documented) |
| QA3-8/9/10 | P3 | Accepted in QA3 | OPEN (accepted) |
