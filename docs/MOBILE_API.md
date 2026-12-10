# Mobile API v1 (`/api/mobile/v1`)

Backend for the Expo app. It runs inside the Next.js app and uses the same database, `Student` identity, devices and sessions, test engine and access rules as the website. The contract lives in `packages/api-contracts/src/index.ts`. Every handler is a thin adapter in `app/api/mobile/v1/**` that calls into `lib/mobile/*`, which calls the existing libs.

## Envelope and errors
- Success: `{ ...payload, serverNow }`. Failure: `{ error: { code, message, retryable }, serverNow }` (`ApiErrorCode`). Responses never contain stack traces. Unknown errors are logged by class name only.
- Headers: `Authorization: Bearer <access>`, `X-Install-Id` (required on authed calls, bound to the device) and `X-App-Version`. An app version below `minSupportedVersion` gets `426 UPGRADE_REQUIRED`. Exempt (so a student mid-exam on an old version can finish): `/auth/refresh`, `GET /attempts/:id`, `/attempts/:id/answers`, `/heartbeat`, `/submit`, `/result`, `/review` (plus `/config`, `/auth/logout`, `/webhooks/*`). Starting an attempt (`POST /attempts`) and every other endpoint still get 426.
- Maintenance (proxy.ts) returns a JSON `503 MAINTENANCE`. These stay open: `/config`, `/auth/refresh`, `/attempts/:id` with `/answers`, `/heartbeat` and `/submit` (as on the web player), and `/webhooks/*`.
- Emergency Lockdown and single paused controls (Admin → Platform Controls) are **not** maintenance: `/config` keeps `maintenance.active=false` and turns the paused parts off in `features` (`googleLogin`, `otpLogin`, `liveCbt`, `storePurchases`, `askAi`). A paused action (login, registration, starting a test, store purchase) returns `503 NOT_AVAILABLE` with a student-safe message; running attempts keep saving, heartbeating and submitting.

## Auth (`lib/mobile/auth.ts`, `tokens.ts`, `google.ts`, `rate-limit.ts`)
- Access token: HS256 JWT valid for 15 minutes. The key is derived with HKDF from `AUTH_SECRET`, using info `mts-mobile-access-token-v1`. Audience is `mts-mobile-v1`; claims are `sub`, `sid` and `did`.
- Refresh token: 32 random bytes, stored only as a hash in `StudentSession.tokenHash` with `method = "MOBILE"`, valid 30 days.
  - It rotates on every refresh. The old hash goes to `MobileRetiredRefreshToken`.
  - Presenting a retired token revokes the whole session (`REFRESH_REUSE`). Clients must serialize refreshes.
  - Exception (lost response): the session's **most recently** retired token, retired under 60 s ago on the DB clock (`REFRESH_REUSE_GRACE_MS`), from the same install, on a live session, rotates the session once more instead of revoking. That rotation retires the current token, so grace is single-use: a second replay, or any older retired token, revokes.
  - Parallel duplicates: losing a rotation race, or replaying the token a rotation consumed under 10 s ago (`REFRESH_IN_FLIGHT_MS`), gets `409 NOT_AVAILABLE` (`retryable: true`), no tokens and no revocation. The app treats it as a transient network error: it keeps its stored pair and retries later, never blocking a running exam. If that stored pair was already rotated away (two lost responses in a row), the later retry is revoked (QA8-1b, accepted).
  - Dead session (revoked, logged out, logged-out-all, expired) → `401 UNAUTHENTICATED`; blocked student → `403 ACCOUNT_BLOCKED`, on the grace path too.
- Device: `admitStudentSignIn` with the raw device id `mobile:<installId>`. Web device-limit rules apply (`DEVICE_LIMIT`), with one live session per device.
- Every authed request re-checks:
  - the session exists, is not revoked and has not expired;
  - the device is active and its hash matches `X-Install-Id`;
  - the student is eligible (`ACCOUNT_BLOCKED` otherwise);
  - `sessionsValidAfter`;
  - mobile verification, when the admin requires it.
- OTP: `lib/otp` with LOGIN purpose. Sign-up and sign-in follow the web rules (`findOtpSignInStudent`, now shared with `lib/auth-student.ts`). Additional limits are tracked in `MobileRateEvent`:
  - sends per install: 5 per 15 minutes and 20 per day;
  - failed verifies: 10 per 15 minutes per install and 10 per 15 minutes per mobile number;
  - the web per-IP failure limit (`assertOtpVerifyAllowed`) also applies.
- Google: the native ID token is verified against Google JWKS (RS256, issuer and expiry). Accepted audiences are those in `MOBILE_GOOGLE_CLIENT_IDS` (`{"android","ios","web"}`), or the website's client id. The token then goes to `resolveGoogleStudent`. `GoogleLinkUnverifiedError` becomes `409 GOOGLE_LINK_UNVERIFIED`.
- Platform controls apply as on the web: login, registrations, tests, payments and AI.

## CBT (`lib/mobile/cbt.ts`)
Start, save, reveal, heartbeat and submit all call `lib/test-attempt.ts`, `attempt-device-lease.ts` and `attempt-timing.ts`. Nothing is re-implemented.
- `POST /attempts {kind, testId, config?, subject?}`:
  - `config.answerMode` is `EXAM` or `PRACTICE`. PRACTICE maps to INSTANT plus UNLIMITED.
  - The web parser (`parseAttemptConfigForm`) validates the duration mode.
  - `resumed` is true when the engine returned an attempt that was already open.
- `GET /attempts/:id`:
  - `deadlineAt` is the server deadline, or null when unlimited. `lastSeq` is the highest saved seq.
  - EXAM mode never sends correct answers or explanations. A practice question carries `reveal` only after it has been committed.
  - Checks access (with grace) and the device lease (`409 OTHER_DEVICE`).
  - An attempt finalized by its deadline reports `EXPIRED`. An attempt that was reset returns `409 RESET`.
- `POST /attempts/:id/answers {changes[]}`:
  - Returns one result per change, echoing its seq: `SAVED`, `STALE` (an older seq, or a replay), or `REJECTED` with a code (`EXPIRED`, `NOT_EDITABLE`, `LOCKED`, `VALIDATION`, `STALE_SEQ` when the seq is more than 5 minutes ahead of the server).
  - Per question, the highest seq wins (engine conditional UPDATE).
  - Practice: a non-empty selection on an unrevealed question is the commit, and `reveals[qid]` carries the answer and explanation. A mark-only change never commits. Changing a committed answer returns `REJECTED LOCKED`.
  - Another device holding the lease gets a thrown `409 OTHER_DEVICE`.
- `POST /attempts/:id/heartbeat` renews the lease. It returns `{status, deadlineAt}` and finalizes the attempt once the deadline has passed.
- `POST /attempts/:id/submit {submissionId, changes?}`:
  - Saves `changes` first and returns their `results`.
  - The engine submit is idempotent: a second call, a different id, or a call after expiry all return `200 SUBMITTED`. `resultAvailable` is false while a Mock result is held.
- `GET /attempts/:id/result` and `/review` use the web gates:
  - a held FULL_MOCK result returns `locked: true` with no score;
  - review needs review access (`PREMIUM_REQUIRED`) and a released answer key (`NOT_AVAILABLE` otherwise).

## Catalog, premium and account (`lib/mobile/catalog.ts`, `account.ts`)
- `/exams`, `/exams/:id/enroll`, `PUT /exams/active`: the active exam is `StudentProfile.targetExamId` (the web keeps it in a cookie).
- `/dashboard`, `/tests`, `/tests/:kind/:id` and `POST /tests/LIVE/:id/enroll` (Live CBT). Lock state comes from `evaluateContentAccess`.
- `/leaderboard?testKind&testId`: requires a SUBMITTED attempt, a released result and the leaderboard switched on.
- `/entitlements`, `/plans`: the `/plans-and-pricing` catalog plus `storeProductIds`, which are null until mapped in `MOBILE_STORE_PRODUCTS` or the `mobile.app` setting.
- `/notifications`, `/notifications/read`, `/me` (GET/PATCH), `/me/devices`, `DELETE /me/devices/:id`, `/me/delete-request`, `/me/mobile/otp/send|verify`.
- `/ai/explain` uses the same gates and order as the web Ask AI, then the OpenRouter engine (`lib/ai-explanation.ts`).

## Store purchases and push (disabled by default)
- `POST /purchases/verify`, `/webhooks/apple` (ASN v2, x5c chain to Apple Root G3) and `/webhooks/google` (RTDN, Google OIDC push token).
  - All three return `403 FORBIDDEN` unless `MOBILE_STORE_PURCHASES_ENABLED=1` and the platform credentials exist.
  - Grants are an ordinary `StudentEntitlement` (source PURCHASE) plus a `StoreTransaction` row. `(platform, transactionId)` is unique, so a replay never grants twice.
  - Refunds and voids revoke the entitlement.
- `POST/DELETE /push-tokens`: Expo tokens are stored in `MobilePushToken`. `sendPushToStudents` is a no-op unless `MOBILE_PUSH_ENABLED=1`.

## Schema (migration `20261209120000_mobile_api_v1`, additive only)
`MobileRetiredRefreshToken`, `MobileRateEvent`, `MobilePushToken`, `StoreTransaction`.

## Tests
`. /root/mts-scratch/mobile-env.sh && NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-mobile-api.ts` runs against the synthetic `mts_mobile_flows` DB only.
