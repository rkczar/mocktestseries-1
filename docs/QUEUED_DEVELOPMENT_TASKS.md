# Queued development tasks

Tasks the owner has registered for later. A queued task is **not started** until the owner explicitly
approves it after the current milestones are done.

## Q1 — Production-grade Expo OTA updates (Android + iOS)

- **Status:** IMPLEMENTED, NOT PUBLISHED (owner made it mandatory 2026-12-09; code + guide in `docs/MOBILE_OTA_UPDATE_GUIDE.md`). Pending: owner EAS credentials (`EXPO_TOKEN`, `eas init` project id), first store builds with expo-updates, staging test, owner approval for any production update.
- **Priority:** Planned — after the current authorized development and QA milestones.
- **Start rule:** when current milestones finish, show this task + its prerequisites to the owner and ask for
  approval. Never start automatically.

### Scope (when approved)
Expo EAS Update with `expo-updates`; runtime-version compatibility; development / staging / production
channels; update download and install; safe application; rollback; staged rollout; update health monitoring;
release notes; version tracking; an independent mobile release workflow.

### CBT safety (hard requirement)
An update must never interrupt an active exam: no forced reload, no interruption of answer saving or
submission, no exam-engine change during an active attempt. Apply compatible updates only at a safe point
(no open `/attempt/*` screen and no pending CBT outbox).

### Release pipeline separation
- Website changes never trigger an OTA update.
- Mobile JS/UI changes may ship by OTA only after testing and owner approval.
- Native Android/iOS changes need a new native build and the store release process.
- Not every JS change is OTA-compatible: it must match the installed runtime version.

### State found when queued (2026-12-09, read-only check)
- `app/package.json`: Expo SDK `~58.1.2`; `expo-updates` **not installed**.
- `app/app.config.ts`: no `runtimeVersion` / `updates` config.
- `app/eas.json`: build profiles already carry channels `development`, `preview`, `production`.

### Prerequisites / checks before implementing
1. Inspect the Expo project and SDK version; review EAS config and runtime compatibility.
2. EAS account + `EXPO_TOKEN` (owner credential, still outstanding).
3. Verify update security (code signing).
4. Test a staging update, rollback, interrupted downloads, and active-CBT protection.
5. Document the exact release commands in `docs/MOBILE_OTA_UPDATE_GUIDE.md`.
