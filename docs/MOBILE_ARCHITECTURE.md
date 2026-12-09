# MockTestSeries Mobile App — Architecture

Expo SDK 58 · expo-router 58 · React Native 0.88 · React 19.3 · TypeScript. App root: `mobile/`. API contract: `packages/api-contracts/src/index.ts` (imported as `@mts/api-contracts` via tsconfig path + Metro `watchFolders`/`extraNodeModules`; Jest `moduleNameMapper`).

## Layers
```
src/app/            expo-router routes only (screens + layouts)
src/features/       feature logic: auth, app (boot/push/offline), data (query hooks), home, tests, results, cbt (CBT engineer)
src/components/ui/  design-system components
src/theme/          tokens + ThemeProvider/useTheme
src/lib/            platform/infra: api, server-clock, install-id, storage, auth-tokens, query, env, device, format
```

## Shared interfaces (stable — CBT feature depends on them)
| File | Export |
|---|---|
| `lib/api.ts` | `apiFetch<T>(path, {method, body, signal, auth})`, `ApiRequestError {status, code, message, retryable}`, `onApiEvent`, `refreshAccessToken` |
| `lib/server-clock.ts` | `serverNow()`, `recordServerTime(serverNowIso, sentAt, receivedAt)` |
| `lib/install-id.ts` | `getInstallId()` (sync, SecureStore) |
| `lib/storage.ts` | `storage` — encrypted MMKV (AES-256, key in SecureStore) for non-secret caches |
| `theme/index.tsx` | `useTheme()` → `{colors, spacing, radius, typography, mode, layout, elevation, name}` |

## Networking (`lib/api.ts`)
- Base: `EXPO_PUBLIC_API_BASE_URL` (default `https://mocktestseries.in`) + `/api/mobile/v1`.
- Headers: `Authorization: Bearer`, `X-App-Version`, `X-Install-Id`, JSON.
- Every response's `serverNow` feeds the server clock (round-trip midpoint; low-RTT samples preferred).
- `401 TOKEN_EXPIRED` → **single-flight** `POST /auth/refresh` (one in flight; concurrent callers await it) → retry once. Refresh rejected (401/403) → tokens cleared + `SESSION_EXPIRED` event → auth context signs out. Network/5xx during refresh keeps tokens.
- Errors: envelope → `ApiRequestError(code)`; fetch failure → `NETWORK` (retryable); non-JSON → `INTERNAL` (retryable when ≥500).
- `UPGRADE_REQUIRED` / `MAINTENANCE` / `ACCOUNT_BLOCKED` raise app events (forced-update / maintenance screens / sign-out).

## State
- Server state: TanStack Query v5. Persisted to MMKV (`rq-cache`, 7 days, buster = app version) for a whitelist of read models (config, me, exams, dashboard, tests, test, attempts, result, review, entitlements, plans, notifications) → offline read. `onlineManager` ← expo-network, `focusManager` ← AppState.
- Tokens: SecureStore only (`mts.tokens`), mirrored in memory.
- Preferences: MMKV (`pref.theme`, `pref.push`, `onboarding.done`, `auth.needsProfile`).

## Boot & navigation
1. Native splash held (`preventAutoHideAsync`).
2. `BootGate`: `GET /config` (cached) → forced update if `APP_VERSION < minSupportedVersion`, maintenance screen if active. Offline without cache → app continues.
3. `AuthProvider` restores tokens from SecureStore; shows cached `/me`, refreshes in background; hides splash.
4. Root `Stack` with `Stack.Protected` guards: `(auth)` (onboarding → login → verify) when signed out; `profile-setup` when `needsProfile`; `(tabs)` + detail screens + `attempt/[attemptId]` when signed in.

Routes: `(tabs)/index` Home · `(tabs)/tests` · `(tabs)/history` (Results) · `(tabs)/notifications` · `(tabs)/profile` · `exams` (modal) · `test/[kind]/[id]` · `attempt/[attemptId]` (CBT) · `results/[attemptId]` · `results/[attemptId]/review` · `leaderboard?testKind&testId` · `premium` · `settings/{account,devices,notifications,appearance,delete-account}`.

Tabs use `expo-router/native-tabs` (UITabBar / Material bottom navigation, SF Symbols / Material icons, unread badge on Alerts).

## Platform features
- Auth: phone OTP (`/auth/otp/send` → `/auth/otp/verify`, 6-digit, SMS autofill, resend timer), Google (`@react-native-google-signin/google-signin`, lazy-loaded, client ids from `/config`, `POST /auth/google {idToken}`), logout revokes refresh token + push token.
- Push: opt-in from Settings → Notifications only (never prompted at launch). Android channel created before the prompt. Expo push token → `POST /push-tokens {token, platform, installId}`; re-synced silently on sign-in if previously enabled; denial → link to system settings.
- Premium: entitlements + plans display; iOS shows App-Store products only; no web checkout; store purchase buttons disabled ("coming soon"); Restore refreshes entitlements.
- Errors: expo-router `ErrorBoundary` in root layout → Sentry. Sentry enabled only when `EXPO_PUBLIC_SENTRY_DSN` is set; no PII.
- Offline banner from `expo-network`.

## Config / builds
`app.config.ts` (no secrets; env: `EAS_PROJECT_ID`, `GOOGLE_IOS_URL_SCHEME`, `SENTRY_ORG`, `SENTRY_PROJECT`); runtime env `EXPO_PUBLIC_API_BASE_URL`, `EXPO_PUBLIC_SENTRY_DSN`. Bundle id / package `in.mocktestseries.app`, scheme `mocktestseries`. `eas.json`: development (dev client, internal), preview (Android APK, internal), production (AAB / iOS store, auto-increment).

## Testing
`npm test` (jest-expo + @testing-library/react-native v14 — `render`/`fireEvent` are async). `jest.setup.js` provides in-memory SecureStore/MMKV and a static Reanimated stand-in (Reanimated 4's own mock boots native init under jest-expo).
