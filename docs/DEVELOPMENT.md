# Development workflows

```
/var/www/mocktestseries/
├── web/        Next.js website + Admin Panel + backend + Prisma (PRIMARY platform)
├── app/        Expo / React Native app (Android + iOS)
├── packages/   api-contracts (types-only mobile API v1 contract)
├── docs/       monorepo + mobile docs
├── CLAUDE.md   monorepo map (auto-loaded by Claude in web/ and app/ too)
└── package.json  convenience scripts only (no root install)
```

## Claude Code
| Start in | Loads | Use for |
|---|---|---|
| `cd /var/www/mocktestseries/web && claude` | `web/CLAUDE.md` + root `CLAUDE.md` | website / admin / backend / mobile API server |
| `cd /var/www/mocktestseries/app && claude` | `app/CLAUDE.md` (+ `app/AGENTS.md`) + root `CLAUDE.md` | mobile app |
| `cd /var/www/mocktestseries && claude` | root `CLAUDE.md` (nested ones when files are opened) | cross-cutting work (API contract + both sides) |

Project skills for the website (`test-engine`, `student-dashboard`) live in `web/.claude/skills/` (untracked, local).

## 1. Website development
```bash
cd web
npm ci                      # first time
npm run dev                 # http://localhost:3000 (uses web/.env → shared prod .env: see warning)
```
`web/.env` is a symlink to the shared production `.env`, so a local server talks to the
production database. For anything that writes data use a scratch DB (`mts_*`, `PG_POOL_MAX=3`;
see the scratch-testing notes) and never run `next build` without an explicit scratch `DATABASE_URL`.

## 2. Mobile development
```bash
cd app
npm ci
EXPO_PUBLIC_API_BASE_URL=https://mocktestseries.in npx expo start   # dev client build required for native modules
```
Native modules (MMKV, SecureStore, Google sign-in) need a development build
(`eas build --profile development`), not Expo Go.

## 3. Shared packages
`packages/api-contracts/src/index.ts` is plain TypeScript types; nothing to build or install.
- Web resolves it via `web/tsconfig.json` paths (`../packages/...` in the repo, `./packages/...` inside a release).
- App resolves it via `app/tsconfig.json` paths, `app/metro.config.js` watchFolders and jest `moduleNameMapper`.
- After editing it run both type checks: `npm run contracts:check` (repo root).
- Web must import it with `import type` only (types are erased; releases still ship `packages/` for the type check).

## 4. Website tests
```bash
cd web
NODE_OPTIONS=--max-old-space-size=3584 npx tsc --noEmit
npx eslint <paths>
# focused regressions on a scratch DB (see web/ops/TEST-ENGINE.md), e.g.
NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-test-engine-core.ts
NODE_OPTIONS=--conditions=react-server npx tsx scripts/verify-mobile-api.ts      # mobile API v1
```

## 5. Mobile tests
```bash
cd app
npx tsc --noEmit && CI=1 npx expo lint && npx jest && npx expo-doctor
```

## 6. Build Android
```bash
cd app
npx eas-cli login                      # or EXPO_TOKEN
npx eas-cli init                       # once: sets EAS_PROJECT_ID
npx eas-cli build -p android --profile preview      # installable APK (internal testing)
npx eas-cli build -p android --profile production   # AAB for Play Console
```
The VPS cannot build natively (no JDK / Android SDK; 2 CPUs shared with production).

## 7. Build iOS
```bash
cd app
npx eas-cli build -p ios --profile production       # needs Apple Developer team + App Store Connect API key
npx eas-cli submit -p ios --latest                   # TestFlight
```

## 8. Deploy the website (independent of the app)
Owner approval required. From the repo root on the VPS, after the commit is on `origin/main`:
```bash
NODE_OPTIONS=--max-old-space-size=3584 web/ops/deploy/mocktestseries-deploy.sh <full 40-char sha>
# add APPLY_MIGRATIONS=1 when the release adds Prisma migrations (automatic pre-migration dump)
```
The script ships only `web/` (+ `packages/`) into `/var/www/mocktestseries-releases/<sha>/`
(same release layout as before the monorepo, so PM2, cron, guards and retention are unchanged).
`app/` is never built or shipped by it. A mobile-only commit can be deployed but changes nothing on the site.

## 9. Release the mobile app (independent of the website)
1. Bump `version` in `app/app.config.ts` (EAS auto-increments build numbers in production profile).
2. `eas build` (6/7), then `eas submit` to Play Console (internal → production) / App Store Connect.
3. If the release needs new `/api/mobile/v1` behaviour, deploy the website first; old app
   versions keep working until the server raises `minSupportedVersion` (forced update screen).
A website-only change never needs an app rebuild unless `packages/api-contracts` changed in a
breaking way.
