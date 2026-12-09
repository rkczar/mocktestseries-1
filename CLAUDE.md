# MockTestSeries monorepo

Three independent projects share one git repository. The **website is the primary platform**:
one backend, one PostgreSQL database, one Prisma schema (`web/prisma/schema.prisma`).

| Dir | What | Own rules |
|---|---|---|
| `web/` | Next.js website + Admin Panel + backend (incl. mobile API `/api/mobile/v1`) | `web/CLAUDE.md` (feature freeze, test engine, deploy) |
| `app/` | Expo / React Native Android + iOS app (client of the website backend only) | `app/CLAUDE.md` |
| `packages/api-contracts/` | Types-only mobile API v1 contract, imported by both as `@mts/api-contracts` | edit = API change: update `web/app/api/mobile/v1/**` and `app/` together |
| `docs/` | Monorepo + mobile docs (`MOBILE_*.md`, `DEPLOYMENT_GUIDE.md`, `DEVELOPMENT.md`) | — |

Rules that hold everywhere:
- The app never talks to PostgreSQL; there is no second database, user table, question bank or admin panel.
- No shared root `node_modules`: `web/` and `app/` each have their own `package.json` + lockfile
  (npm). Install inside the project. Root `package.json` holds convenience scripts only.
- Website deploy = `web/ops/deploy/mocktestseries-deploy.sh <full sha>` (manual, owner-approved;
  ships only `web/` + `packages/`). Mobile release = EAS Build from `app/` (manual). Neither triggers the other.
- Owner approval for every commit, push, deploy, migration, PM2 action and payment config
  (global guardrails). AI calls only through the existing OpenRouter engine.
- How-to for every workflow: `docs/DEVELOPMENT.md`.
