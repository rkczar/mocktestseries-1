# Mobile app — deployment guide

The website (Next.js on the Hostinger VPS) stays the primary platform and the single backend.
The Android/iOS app is a client of the same backend over HTTPS (`/api/mobile/v1`). The app
never connects to PostgreSQL.

## Repository layout (current)

| Path | What | Deployed by |
|---|---|---|
| repo root (`app/`, `lib/`, `components/`, `prisma/` …) | Website + Admin Panel + backend (incl. `/api/mobile/v1`) | `ops/deploy/mocktestseries-deploy.sh <sha>` (unchanged) |
| `mobile/` | Expo / React Native app (Android + iOS) | EAS Build → Play Console / App Store Connect |
| `packages/api-contracts/` | Types-only API contract shared by both | compiled into each side |
| `docs/` | Architecture, API, status, this guide | — |

### Why the mobile app is in `mobile/`, not `app/`, and the website is not yet in `web/`
- `app/` at the repo root is the Next.js App Router directory of the live website. A mobile
  folder cannot use that name until the website moves.
- Moving the website into `web/` changes every path the production pipeline depends on:
  the deploy script (`git archive` of the repo root → `npm ci` → `next build` in the release
  root), PM2's cwd, the release/`current` symlinks, cron jobs and ops scripts that call
  `/var/www/mocktestseries/scripts/*`, the shared `.env`/storage symlinks, and the scratch
  build tooling. Doing that on a feature branch with no production rehearsal is a deploy risk,
  so it is deliberately NOT done yet.

### Planned migration (separate, owner-approved step)
1. Branch `chore/monorepo-web-dir`: `git mv` website files into `web/`; rename `mobile/` → `app/`.
2. Update `ops/deploy/mocktestseries-deploy.sh` to build in `releases/<sha>/web`, PM2 ecosystem
   cwd, cron/ops script paths, `/root/mts-scratch/bin/*` guards, tsconfig/eslint roots.
3. Root `package.json` + `pnpm-workspace.yaml` (`web`, `app`, `packages/*`) — only after the
   deploy script installs with the workspace-aware command.
4. Rehearse a full deploy + rollback on a scratch release directory; then one approved prod deploy.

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
