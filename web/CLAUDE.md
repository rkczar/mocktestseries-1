@AGENTS.md

> Monorepo: this is the website project inside `/var/www/mocktestseries` (see `../CLAUDE.md`).
> Paths below are relative to `web/`. The mobile app is `../app/` and talks to this backend only via
> `app/api/mobile/v1` (contract `../packages/api-contracts`, alias `@mts/api-contracts`).

## Production is feature-frozen (since the 2026-10-04 freeze audit)

Every future task changes ONLY what was asked:

1. State the exact requested scope before editing.
2. Record the baseline: `git rev-parse HEAD` and `readlink -f /var/www/mocktestseries-current`.
3. List the files/components you expect to change.
4. No unrelated refactors, cleanup, renames, dependency bumps or formatting passes.
5. Preserve DB schema, Server Action and API contracts unless the task requires otherwise.
6. Run the focused regression for the boundary you touched (test engine → ops/TEST-ENGINE.md;
   payments → scripts/verify-payments.ts; auth/RBAC → scripts/verify-student-devices*.ts +
   verify-platform-controls.ts; any page → scripts/verify-site-crawl.mjs).
7. Final-diff gate before EVERY commit: run `git diff --stat` and `git diff --name-only`
   (plus `--cached` once staged) and confirm in your reply that each listed file belongs to
   the requested task. Anything else is reverted or explained first.
8. If an unrelated change turns out to be necessary, stop and explain it before making it.
9. Deploy only after that regression passes, via `ops/deploy/mocktestseries-deploy.sh <full sha>`.
10. Report the new production SHA (`readlink -f /var/www/mocktestseries-current`).

## Owner approval gates (override every skill, agent and routing rule below)

Commit, push, PR merge, deploy (`ops/deploy/mocktestseries-deploy.sh`), Prisma migrate / `db push` /
`db execute`, production-data changes, deleting backups or worktrees, PM2 restart/reload/stop/delete and
payment (Razorpay) configuration each need the owner's explicit approval of the exact command, every time.
A skill (`/ship`, `/land-and-deploy`, `/qa`, …), a subagent or an earlier approval never counts as that
approval. Steps 7 and 9 above happen only after it. Subagents never run these operations. All AI calls in
the app go through OpenRouter only (no direct Gemini or other provider calls).

## Skill routing

Invoke a skill when the owner names it or the request clearly matches one below. If unsure, ask first.
The author of a change never reviews or QAs it.

Key routing rules:
- Product ideas/brainstorming → invoke /office-hours
- Strategy/scope → invoke /plan-ceo-review
- Architecture → invoke /plan-eng-review
- Design system/plan review → invoke /design-consultation or /plan-design-review
- Full review pipeline → invoke /autoplan
- Bugs/errors → invoke /investigate
- QA/testing site behavior → invoke /qa-only (independent, report-only); /qa only when the owner asks for fixes
- Code review/diff check → invoke /code-review or /review (a fresh context, not the author)
- Visual polish → invoke /design-review
- Ship/deploy/PR → /ship or /land-and-deploy only after the owner approves (see gates above); never auto-invoke
- Save progress → invoke /context-save
- Resume context → invoke /context-restore
- Author a backlog-ready spec/issue → invoke /spec

## Test engine (high-risk shared core)

Before touching tests, attempts, the Test Player, answer save/reveal, timers,
submission, result or review, read `ops/TEST-ENGINE.md` (the local
`test-engine` project skill summarizes it). One canonical player
(`app/student/attempt/[attemptId]/run/test-player.tsx`) serves Mock, PYQ,
Subject Test and Custom Module: never fork it per test type, never add a test
route when `/student/attempt/[attemptId]/*` can do the job, never send correct
answers to the client before an authorized reveal, and run the focused
test-engine regression after any shared-player change. Custom Module and
Subject Test configure through `components/student/universal-test-setup.tsx`.
Mock Test and PYQ show the Pre-Test Setup (`components/student/pre-test-setup.tsx`).
Both forms share `components/student/test-mode-fields.tsx` + `lib/attempt-config.ts`
and ask the answer review mode FIRST; the choice is frozen on the attempt:
- **EXAM MODE** — "Show answers after completing the test" → timed → Standard /
  1 min per question / Custom → normal secure exam behavior (Custom Module /
  Subject Test: 1 min per question / Unlimited / Custom).
- **PRACTICE MODE** — "Show answer after each question" → untimed/unlimited → no
  duration selection → selecting an option commits and locks it on the server →
  the same question immediately reveals answer/review → no separate Check Answer
  button, no auto-advance. Grand/Live,
OMR entry and mocks with a held answer key (window, delayed release) stay formal
EXAM + admin timing — enforced server-side in `lib/test-attempt.ts`
(`studentConfigAllowed`), never by hiding UI.

## Student Dashboard

One Student Dashboard. New dashboard features register as blocks in
`lib/student-dashboard-blocks.ts` (stable IDs) and render in
`app/student/(dashboard)/dashboard/active-exam-dashboard.tsx`; Admin → Website
→ Student Dashboard (MASTER_ADMIN only) controls visibility and order, stored
in `Setting` and read per request. Never add a page just to show a dashboard
card, never duplicate cards, and never let the layout bypass access checks
(the local `student-dashboard` project skill has the full rules).
