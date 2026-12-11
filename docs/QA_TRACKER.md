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
| GA-3 | P2 | azp check added; mobile refuses email_verified=false (409 GOOGLE_LINK_UNVERIFIED, no account; website path unchanged); 8 negative verify checks (195/195). Still open: no nonce (token replay ≤1 h), native errors shown generically | Server fixes QA17 PASS; nonce still missing — OPEN until the real Google flow passes on Android and iOS |
| GA-4 | — | Owner decision 2026-12-10: OTP + Google on BOTH Android and iOS (not OTP-only on iOS) | DECIDED |
| AUTH-APPLE | P2 | Sign in with Apple not built. Re-check App Store guideline 4.8 before the first iOS submission and implement if still required | OPEN (blocks iOS submission only) |
| AUTH-DEVICE | P1 | Real Google + OTP flows not yet run on Android or iOS: success, invalid/expired OTP, Google cancel, invalid token, existing-account link, logout + refresh. Needs Android/iOS OAuth clients + preview builds | OPEN — do not close until both platforms pass |
| QA16 P3 ×2 | P3 | Late reminders · re-enable back-fill (push blockers) | FIXED — QA17 PASS |
| QA17 | P3 | 9 notes: worker deletes the watermark on every cron run while off · stale SENDING rows expire only once the token is set · no verify for expiry while the token is unset · expired items look normal in Alerts · no app test for the 409 message · iOS Google flag from app config (an OTA with other config could show the button) · nonce (GA-3) · review contrast test misses some pairs · SCREEN-CHANGES wording | OPEN |
| AUTH-SHARED | P2 | Mobile OTP/Google sign-in sequence was a copy of the website's | FIXED 2026-12-10, committed 92b4c41 (owner-approved Option A): one shared sequence `web/lib/student-signin.ts` (`signInWithOtp` modes login/register/auto, `signInWithGoogle`); adapters `web/lib/auth-student.ts` (Auth.js: messages, redirects, cookie device) and `web/lib/mobile/auth.ts` (MobileApiError codes, install device + refresh token, per-install limits). Policy unchanged except QA19-F1. Evidence /root/mts-evidence/mobile-dev/auth-shared — QA19 PASS (/root/mts-evidence/mobile-dev/qa19/QA19-REPORT.md) |
| AUTH-OTP-NAMELESS | P3 | App OTP for an unknown number created a nameless "Student" account | FIXED 2026-12-10: app sign-in never creates an account (404 NOT_FOUND → "Create an account"); Create Account = website register mode, name required + sanitised before any code is sent or consumed. "auto" mode removed from `student-signin.ts`. verify-student-signin 44/0; QA20 PASS; QA22 PASS |
| QA19-F1 | P3 | App OTP verify: per-install/per-number limits ran before the OTP toggles/Platform Controls (429 instead of 403/503) | FIXED 2026-12-10: limits run in `beforeVerify`, after toggles + Platform Controls; 3 regression checks. QA20 PASS |
| QA19-F3 | P3 | QA19 probe not in the permanent suite | FIXED 2026-12-10: `web/scripts/verify-student-signin.ts` (44 checks); mutation-tested (4 mutations by author, 6 by QA20: each caught) |
| AUTH-OTP-SIGNUP | P3 | Sign-up toggle/Platform Control checked after the OTP was consumed | FIXED 2026-12-10: checked at send (no OTP created) and before verify consumes the code; existing students sign in while sign-up is closed; `/config` `features.otpSignUp` hides Create account. QA20 PASS; QA22 PASS |
| QA20-F1 | P2 | App hid Create account when phone sign-in was off but sign-up open | FIXED + jest; QA22 PASS |
| QA20-F2 | P2 | Names only trimmed: NUL → 500 after the code was used; zero-width/control/RTL-override names stored (website too) | FIXED: `web/lib/student-name.ts` shared by website Create Account, app sign-up and `/me`; 5 checks; QA22 PASS (all 4 paths) |
| QA20-F3 | P3 | Verify offered "Create an account" with sign-up closed | FIXED + jest; QA22 PASS |
| QA20-F4 | P3 | Full-name rule copied in 4 places | FIXED server-side (one function); the app keeps a UX-only copy (`features/auth/otp.ts` isFullName) |
| QA20-F5 | P3 | New student who taps Sign in first needs a second SMS for Create account | OPEN (by design, documented) |
| QA20-F6 | P3 | verify-mobile-api.ts: 4 no-explicit-any lint errors | OPEN (also in HEAD) |
| STITCH-A11Y-1 | P1 | VoiceOver could not reach Switch/Remove inside list rows (`list-item.tsx`) | FIXED: `accessible={!right}`; QA22 confirmed in code; real VoiceOver/TalkBack check still needed (D17) |
| STITCH-TOUCH-1 | P2 | Segmented tabs 40 pt high | FIXED: 44 pt |
| STITCH-CONTRAST-1 | P2 | Input/OTP-box/switch-track borders 1.59–1.75:1 (< 3:1) in the 4 themes | FIXED 2026-12-10 (Step 3): new `inputBorder` token per theme (light #858C88, dark #6B7A72, midnight #6E6E6E, mono #858585; 3.2–4.3:1 on card/background/surface) for TextField, OTP boxes, Switch off-track; theme.test.ts asserts ≥ 3:1 — QA23 PASS WITH FIXES |
| STITCH-THEME-A11Y | P2 | Selected theme not announced (`settings/appearance.tsx:70`) | FIXED 2026-12-10 (Step 3): `announceForAccessibility("<Theme> theme selected")` + `accessibilityState.selected` on theme rows (ListItem `selected` prop); real TalkBack/VoiceOver check = AUTH_DEVICE_TEST_KIT D20 — QA23 PASS WITH FIXES |
| STITCH-P3 | P3 | Placeholder contrast 3.22–4.43:1; Google button not in Google colours; small Terms/Privacy targets; Android keyboard may cover buttons; Verify → Create account leaves 2 Login screens in the stack; profile name rules differ in the app | OPEN — /root/mts-evidence/mobile-dev/stitch-auth/STITCH-AUTH-AUDIT.md |
| QA21-F1 | P2 | Name rule turned ZWJ/ZWNJ into spaces, splitting Indic names | FIXED: ZWJ/ZWNJ kept, other format characters deleted; 7 checks (signin suite 51/0); QA22 PASS — Hindi/Bengali/Malayalam stored byte-exact on all 4 paths |
| QA21-F2 | P2 | Website password Create Account skipped the name rule (NUL → 500, invisible names stored) | FIXED: registerSchema uses normalizeStudentName; QA22 PASS over HTTP (NUL → name error, not 500) |
| QA21-F6 | P2 | App lets students rename themselves (PATCH /me, settings/account.tsx); the website forbids it | OWNER DECISION |
| QA21-F4 | P3 | Server name error shown under the Mobile field | FIXED + jest |
| QA21-F3/F5 | P3 | Double space-collapse in account.ts; Hangul filler / private-use characters still accepted in names | OPEN |
| QA22-N1 | P3 | ZWJ/ZWNJ kept even outside words (`web/lib/student-name.ts:11`): a name can carry invisible characters | FIXED 2026-12-10 (Step 3): joiners kept only between letters/marks or after a mark at a word end (Malayalam old-style chillu, Hindi half forms); deleted elsewhere; verify cases — QA23 PASS WITH FIXES |
| QA22-N2 | P3 | Unpaired surrogate stored as U+FFFD instead of rejected | FIXED 2026-12-10 (Step 3): lone surrogates and Hangul fillers (U+115F/1160/3164/FFA0) refused; closes QA21-F5 for these — QA23 PASS WITH FIXES |
| QA22-N3 | P3 | No Unicode NFC normalisation (NFD/NFC spellings stored differently); length counted in UTF-16 units | FIXED 2026-12-10 (Step 3): `normalize("NFC")` first; length in code points; existing stored names are not rewritten — QA23 PASS WITH FIXES |
| QA22-N4 | P3 | `auth-signup.test.tsx:91-103` (QA21-F4 test) still passes with the fix disabled; QA22's stronger test in qa22/ | FIXED 2026-12-10 (Step 3): `app/src/__tests__/auth-name-field.test.tsx` (QA22's test, `within(nameField)`); mutation of login.tsx:59 → 2 FAIL (step3/mutation-N4.log) — QA23 PASS WITH FIXES |
| QA22-N5 | P3 | Google sign-up names (`web/lib/student-lifecycle.ts:375`) skip the shared name rule | FIXED 2026-12-10 (Step 3): Google sign-up stores `normalizeStudentName(name) ?? "Student"` (student-lifecycle.ts; website + app share it); 2 verify checks — QA23 PASS WITH FIXES |
| QA18 | P3 | 9 notes, main: app OTP for an unknown number creates a nameless account via the login path, and registration-open checks run after the code is consumed (mobile/auth.ts:400-423); OTP-only student + Google with a different email → second account (same on website); /config hides OTP when only sign-up is on (config.ts:112); stored `mobile.app` setting overrides MOBILE_GOOGLE_CLIENT_IDS (doc gap, fixed in build guide); cancel test lacks no-error assert; lockout check not specific; no "Google off, OTP works" server check; Google-off attempt not logged | OPEN |
| DR-DUP | P3 | Profile showed "Dr. Dr. Name" when the student typed "Dr." (setup placeholder suggested it) | FIXED 2026-12-10 (Step 3): profile adds "Dr." only when the name does not start with "Dr"/"Dr."; placeholder "Your full name" — QA23 PASS WITH FIXES |
| QA23-F1 | P3 | "Dr.Sharma" (no space) showed "Dr. Dr.Sharma" | FIXED: `doctorName()` in `app/src/lib/format.ts` (`/^dr(?:\.|\s|$)/i`), `doctor-name.test.ts` (19 cases) — QA24 CLOSED |
| QA23-F2 | P3 | Theme announcement may be cut off by the re-render (iOS) or double "selected" (TalkBack); re-tapping announces again; no test | OPEN — radio role/checked like `attempt-setup.tsx`; device D20 |
| QA23-F3 | P3 | Contrast claim covers inputs/OTP/Switch only (answer options ~1.2:1, allowed); test omits `elevated` (light 3.004) ; iOS Switch off-track fill unchecked | OPEN |
| QA23-F4 | P3 | Other invisibles still accepted (U+034F, FE00–FE0F, U+2800, U+17B4/5, U+180B–D, U+FFFC, ZWJ between Latin letters) | OPEN — strip Default_Ignorable except script-needed joiners |
| QA23-F5 | P3 | Redundant joiner loop in `student-name.ts` | FIXED: single pass; verify-student-signin proves equality with the loop on 58,821 strings — QA24 CLOSED |
| QA23-F6 | P3 | Existing stored names keep hidden chars / "Dr. Dr." until edited | OPEN — document; backfill only with owner approval |
| QA23-F7 | P3 | Author eslint log predated the last edit | CLOSED — re-run after final edit: same 4 pre-existing errors (step3/web-eslint-final.log) |
| QA24-F1 | P4 | Profile avatar initial uses `charAt(0)`: half of a non-BMP letter; stored "Dr. Sharma" shows "D" (`(tabs)/profile.tsx:34`, pre-existing) | OPEN |
| SEC-PG-PUBLIC | P3 | Staging role `mts_staging` can CONNECT to and create TEMP tables in the prod DB `mocktestseries` (and CONNECT to 106 other DBs) via the default PUBLIC privileges; pg_hba allows scram login for all roles on localhost. No table/sequence/schema-create access (verified: SELECT "Student" and CREATE in public denied). Risk: if the staging password leaks, a holder can open prod connections (pool exhaustion, TEMP disk use), not read data | OPEN — owner decided not to change prod ACLs now. Fix (needs approval): `REVOKE CONNECT, TEMP ON DATABASE mocktestseries FROM PUBLIC` (prod role `mocktestseries` keeps its own grant) or a pg_hba line rejecting `mts_staging` for `mocktestseries`. Evidence /root/mts-evidence/mobile-dev/apk-first/s2/permissions.txt |
| STAGING-OTP-MSG | P3 | OTP send failure tells app users "Please try Password login instead" (shared website message; the app has no password login) — seen on staging with no SMS provider | OPEN |
| STAGING-HOMEPAGE | P4 | Staging website homepage has no Featured Exam: the build auto-created a homepage row before the synthetic seed (seed step P2002). App unaffected | OPEN |
| STAGING-MOBILE-E2E | P1 | Signed-in mobile flows not yet run against staging over HTTPS (needs staging MSG91 creds or Google client); lib-level flows pass on `mts_mobile_flows` (verify-mobile-api 205/0, same code) | OPEN |
| QA25-F1 | P2 | Staging deploy: an inherited shell DATABASE_URL would override the guarded one for prisma/next | FIXED 2026-12-10: `unset DATABASE_URL` at start, guard exports the checked URL (not re-reviewed) |
| QA25-F2 | P2 | `app/src/lib/env.ts:5` + `app/.env.example:4` fall back to the PRODUCTION origin when EXPO_PUBLIC_API_BASE_URL is missing (local start, `eas update` without env) | OPEN — fallback to staging on non-production channels / throw; template → staging |
| QA25-F3 | P3 | Deploy migrated before the memory check | FIXED: memory check moved before migrate |
| QA25-F4 | P3 | No rate limit on basic-auth pages | FIXED: `limit_req zone=mts_staging_auth 5r/s burst=20` on `/` (staging nginx reloaded; prod files sha unchanged) |
| QA25-F5 | P3 | Staging deploy script, seed guard change, docs/staging uncommitted (live release has the old seed guard) | OPEN — commit with owner approval |
| QA25-F6/F7/F8 | P4 | Seed guard checks DB name only; deploy URL guard ignored query params; doc nginx conf was pre-certbot | F7 FIXED (`u.search === ""`), F8 FIXED (doc = live conf), F6 OPEN |
| AI-PAUSE-MOBILE | P3 | Mobile `/ai/explain` runs reveal/premium/quota gates before the AI pause, so a paused AI may answer 403 instead of 503 NOT_AVAILABLE. No spend possible: `lib/ai-provider.ts:33` refuses every provider call while `ai` is paused | OPEN (message order only) |
| PARITY-EXPLAIN-STYLES | P2 | Website "Explain it:" styles (Simpler / Exam Trick / Step-by-Step) missing in the app | FIXED 2026-12-11 (uncommitted): core `explanationVariantForStudent` in lib/ai-student-access.ts (website action = forWeb wrapper), `/ai/explain` `variantId` + `styles`, app chip row; verify-mobile-ai 23/0, verify-p0-answer-reveal 0 FAIL, verify-ai-hindi 14/0, app jest 467 |
| QA26-P3-1 | P3 | Code comments in app files and contracts `index.ts:54` still mention "app switches" (switches removed in 268f155) | FIXED (uncommitted) |
| QA26-P3-2 | P3 | Admin version placeholder can show a stored value labelled "env default" right after the field is cleared | OPEN |
| QA26-P3-3 | P3 | `/config` does not tie `whatsappOtp`/`passwordLogin` to the website login pause: buttons show, server refuses | OPEN |
| QA26-P3-4 | P3 | `OTP_RESEND_SECONDS` in lib/mobile/auth.ts duplicates the lib/otp.ts cooldown (one-platform rule: read it from lib/otp) | FIXED (uncommitted): derived from lib/otp.ts RESEND_COOLDOWN_MS |
| QA26-P3-5 | P4 | Old Setting "mobile.app" rows may keep an unused `features` object (prod has no row — checked 2026-12-11) | OPEN (harmless) |
| QA25W3-P3-3/4/5 | P3 | Mobile App admin nav shown to non-master admins; 15 s per-worker config cache; eas.json dev/preview → staging + expo-iap dep | OWNER DECISION |
| PAY-RZP-TESTMODE | P2 | Real Razorpay TEST-mode smoke (scripts/smoke-razorpay-test.ts) not run: needs owner `rzp_test_` keys in a scratch/staging admin | OPEN — owner |
| QA27-P3-1 | P3 | App Default chip stayed tappable while a style generated (website blocks all chips) | FIXED (uncommitted) + test |
| QA27-P3-2 | P3 | Usage line keeps the Default count when a style hits the daily limit | WON'T FIX — same as website panel |
| QA27-P3-3 | P3 | App test lacked pending/disabled + error/Retry cases | FIXED: explain-styles.test.tsx case 3 |
| QA27-P3-4 | P3 | Nothing checked the website AI actions stay thin wrappers over the core | FIXED: verify-p0-answer-reveal +3 checks |
| QA28-P2-1 | P2 | Tests screen empty when only Live CBT enabled and website tests paused | FIXED: falls back to Results |
| QA28-P2-2 | P2 | Admin position ties saved in default order (Results→1 landed 2nd) | FIXED: remove-and-insert `orderByPositions` + 3 checks |
| QA28-P2-3 | P2 | Admin preview shows the published order, not unsaved edits; no duplicate-position warning | OPEN — needs a client component (moves now always resolve) |
| QA28-P2-4 | P2 | Dynamic bottom tabs not device-tested; launch tab could follow admin order | PARTIAL: `unstable_settings.initialRouteName='index'`; device test DEV-NAV pending |
| QA28-P3 | P3 | `/history` deep link (removed route); malformed nav payload; Appearance lacked text size | FIXED (/history dropped, guarded + deduped payload, Appearance text-size list) |
| QA28-P3-FONT | P3 | App text size × system font scale can stack (≤ ~2×); CBT zoom may stack too | OPEN — check on device |
| QA29-P1-1 | P1 | Admin Mobile App page 500 when a device sent a blank/odd appVersion (NULL → isVersionSupported crash) | FIXED: odd versions bucketed as "unknown" (counted below-min); list capped at newest 20 |
| QA29-P2-1 | P2 | Admin push re-submit could send twice (random eventKey) | FIXED: eventKey = UTC day + hash(message, audience); unique key absorbs re-submits; verified |
| QA29-P2-2 | P2 | Admin push sends not audited | FIXED: AuditLog MOBILE_PUSH_SENT (actor, audience, counts, title) |
| QA29-P3 | P3 | Bulk gate counts devices not students; `?sent=0` reads as success; confirm optional in sendBlockedReason; appVersion schema loose; App status gated by SETTINGS not MASTER_ADMIN | OPEN (push stays OFF; tighten before enabling) |
| QA29-ACCENT | Owner | Website accent is blue #3b82f6; app uses brand green #008209 for buttons | OWNER DECISION |
