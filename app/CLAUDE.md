@AGENTS.md

# MockTestSeries mobile app (Android + iOS)

Part of the monorepo (see `../CLAUDE.md`). This app is a client of the website backend:
everything goes through HTTPS `/api/mobile/v1` (implemented in `../web/app/api/mobile/v1`,
business logic in `../web/lib/**`). Never add direct database access or a separate backend.

- API contract: `../packages/api-contracts/src/index.ts` (alias `@mts/api-contracts`, wired in
  `tsconfig.json`, `metro.config.js` watchFolders and jest `moduleNameMapper`). A contract change
  needs the matching server change in `../web`.
- Exam engine: `src/features/cbt/` — read `../docs/MOBILE_CBT.md` first. Never trust the device
  clock (use `serverNow()`), never drop unsent answers, submit is idempotent on submissionId.
- Shared app plumbing: `src/lib/api.ts` (apiFetch, refresh), `src/lib/server-clock.ts`,
  `src/lib/storage.ts` (encrypted MMKV), `src/theme` (4 themes, brand #008209).
- Checks: `npx tsc --noEmit`, `CI=1 npx expo lint`, `npx jest`, `npx expo-doctor`.
- Builds run on EAS (`npx eas-cli build ...`); the VPS cannot build native apps.
- Design system: `../docs/MOBILE_DESIGN_SYSTEM.md`.
