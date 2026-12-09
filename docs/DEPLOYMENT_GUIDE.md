# Mobile app — deployment guide

The website (Next.js on the Hostinger VPS) stays the primary platform and the single backend.
The Android/iOS app is a client of the same backend over HTTPS (`/api/mobile/v1`). The app
never connects to PostgreSQL.

## Repository layout
See `DEVELOPMENT.md`. `web/` = website + backend (deployed by `web/ops/deploy/mocktestseries-deploy.sh`,
which extracts only `web/` + `packages/` into `releases/<sha>/`, the same release shape as before);
`app/` = mobile app (EAS); `packages/` = shared contract. Pre-monorepo commits still deploy
(the script detects the layout).

### Switching the VPS working copy to the monorepo layout (owner-approved, one time)
The live site runs from `releases/<sha>` and does not depend on the working copy, but other
sessions and tooling use `/var/www/mocktestseries`:
1. `git checkout <monorepo branch/main>` in `/var/www/mocktestseries` (clean tree first).
2. `ln -s /var/www/mocktestseries-shared/.env web/.env`; move the untracked root `.claude/`
   project skills to `web/.claude/`; `cd web && npm ci && npx prisma generate`.
3. Old root `node_modules/` and `.next/` become stale untracked dirs — delete only with approval.
4. Update tooling that assumes the website at the repo root: `/root/mts-scratch/bin/*`,
   worktrees created from older commits keep the old layout.

## Backend (mobile API) deployment
- Ships with the normal website deploy once the owner approves; additive DB migration
  (push tokens etc.) → deploy with `APPLY_MIGRATIONS=1` (pre-migration dump is automatic).
- Build needs `NODE_OPTIONS=--max-old-space-size=3584`.
- Hostname: `api.mocktestseries.in` can be an Nginx `server_name` proxied to the same Next.js
  upstream (only `/api/mobile/` allowed on that host). Until then the app uses
  `https://mocktestseries.in/api/mobile/v1`. Needs DNS A record + certificate (owner).
- Env flags (all default OFF): `MOBILE_STORE_PURCHASES_ENABLED`, `MOBILE_PUSH_ENABLED`,
  `MOBILE_GOOGLE_CLIENT_IDS`, minimum app version.
- Capacity: the audit measured ~300 concurrent test-takers as comfortable on the current VPS
  (not 1000). Mobile adds polling (heartbeat 30 s) — re-run the staggered-start load test
  before a big live CBT.

## App builds (EAS)
Requires an Expo account token (`EXPO_TOKEN`) — not available yet.
- `cd mobile && npx eas-cli build -p android --profile preview` → installable APK (internal).
- `--profile production` → AAB for Play Console; iOS `-p ios --profile production` → TestFlight
  (needs Apple Developer team, App Store Connect API key).
- Local Android builds are not possible on the VPS (no JDK/Android SDK, 2 CPUs shared with prod).

## Credentials the owner must provide (never committed)
| Need | For |
|---|---|
| Stitch API key | Stitch MCP screen generation |
| Expo account / `EXPO_TOKEN` | EAS cloud builds |
| Google Cloud OAuth client IDs (Android SHA-1, iOS) | Native Google sign-in |
| Apple Developer + App Store Connect API key | iOS builds, TestFlight, IAP, APNs |
| Google Play Console + service account | AAB upload, Play Billing verification, RTDN |
| Firebase project (`google-services.json`) / APNs key | Push notifications |
| Sentry DSN (optional) | Crash reporting |
