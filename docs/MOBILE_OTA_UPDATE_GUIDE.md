# Mobile OTA update guide (EAS Update)

Ordinary JavaScript/UI changes reach installed Android and iOS apps **without a new Play Store / App Store
upload**. Native changes still need a store build. Website deploys and mobile releases are separate and
never trigger each other.

| | Website | Mobile OTA | Mobile store build |
|---|---|---|---|
| What ships | `web/` + `packages/` | `app/` JS bundle + assets | full native app |
| Command | `web/ops/deploy/mocktestseries-deploy.sh <sha>` | `app/scripts/ota-release.sh …` | `npx eas-cli build …` |
| Triggers the other? | never (ships no `app/`, runs no EAS) | never (runs no web deploy) | never |
| Approval | owner, every deploy | owner for every production step | owner |

## How it is configured

- `expo-updates ~58.0.23`; `app/app.config.ts`:
  - `runtimeVersion: { policy: 'fingerprint' }` — the runtime is a hash of everything native (modules,
    permissions, SDK, config plugins, native config). An update only reaches builds with the **same** hash,
    so an incompatible OTA cannot be delivered to an old build.
  - `updates.url = https://u.expo.dev/<EAS_PROJECT_ID>`, enabled only when `EAS_PROJECT_ID` is set.
  - `checkAutomatically: 'NEVER'`, `fallbackToCacheTimeout: 0` — the native layer never blocks launch on a
    download; the app checks itself at safe points.
- Channels (`app/eas.json` build profiles): `development` (dev client), `staging` (profile `preview`,
  internal APK), `production` (store builds). EAS server environments: `development`, `preview`, `production`.
- Client (`app/src/features/app/ota-updates.tsx`, policy `app/src/lib/ota-policy.ts`):
  - checks on launch and when the app returns to the foreground, at most every 30 min;
  - **never during an exam**: not while `/attempt/*` is open and not while an attempt on the device is
    ACTIVE or SUBMITTING (killed mid-test) — no check, no download, no reload prompt;
  - downloads in the background, never reloads by itself; the update applies on the next cold launch, or
    immediately if the student taps **Restart now** on the banner (shown only outside exams);
  - failures are reported to Sentry (`area: ota`); an **emergency launch** (downloaded update failed to start,
    expo-updates fell back to the store bundle) is reported as an error event.

### CBT compatibility rule for OTA changes
A student can have an attempt saved on the device (`cbt:<attemptId>` records, `v: 1`) when a new bundle
starts on a cold launch. Any OTA that changes the CBT engine's stored record shape must read the old shape
(or bump `v` with a migration). Answer saving / submit protocol changes need the matching server support
first (`web/` deploy), because old builds keep running the old code.

## One-time setup (owner credentials — not done yet)
```bash
cd app
npx eas-cli@^28 login                        # or export EXPO_TOKEN=<token>   (never commit it)
npx eas-cli@^28 init                         # creates the EAS project; note the project id
export EAS_PROJECT_ID=<project id>           # also set it as an EAS env var for build + update
npx eas-cli@^28 build -p all --profile production   # first store builds now carry expo-updates
npx eas-cli@^28 build -p android --profile preview  # staging test build (APK)
```
Builds made before this setup do not contain `expo-updates` and can never receive OTA updates.

## Normal OTA release
All commands run in `app/` from a clean, committed tree with `EAS_PROJECT_ID` set (the script refuses
otherwise). **Every publishing step — staging included — needs the owner's approval** and runs only with
`CONFIRM_PRODUCTION=I_APPROVE`.

**Environment values:** `eas update --environment preview` reads `EXPO_PUBLIC_*` from the EAS server
environment, not from `eas.json`, and `promote` republishes that same staging bundle to production. So the
`preview` and `production` EAS environments must hold identical `EXPO_PUBLIC_API_BASE_URL` and
`EXPO_PUBLIC_SENTRY_DSN` values (the app's default API URL is `https://mocktestseries.in`).

1. **Check** — lint, types, jest, runtime per platform:
   ```bash
   scripts/ota-release.sh check
   ```
   Compare the printed runtimes with the live store builds (`npx eas-cli@^28 build:list --limit 5`). Different
   runtime ⇒ native change ⇒ store build, not OTA.
2. **Publish to staging**:
   ```bash
   CONFIRM_PRODUCTION=I_APPROVE scripts/ota-release.sh staging "Dashboard layout fixes"
   # = npx eas-cli@^28 update --channel staging --environment preview -m "<message> (<sha>)" --non-interactive
   ```
   Note the **update group id** it prints (`scripts/ota-release.sh list staging` shows it again).
3. **Verify staging** on a staging (preview) build: cold-start twice (download, then apply), log in, open
   tests, take and submit a full CBT attempt, open result/review, check that an open exam never shows the
   update banner.
4. **Promote to production** (owner approval) — republishes the exact tested group, staged at 10 % by default:
   ```bash
   CONFIRM_PRODUCTION=I_APPROVE scripts/ota-release.sh promote <groupId> 10
   # = npx eas-cli@^28 update:republish --group <groupId> --destination-channel production --rollout-percentage 10 …
   ```
5. **Monitor** for 24 h: Sentry errors for the new update id, emergency-launch events, EAS dashboard
   (Updates → the group → installs/failed launches). Then widen (a rollout can only be widened; to undo, roll back):
   ```bash
   CONFIRM_PRODUCTION=I_APPROVE scripts/ota-release.sh rollout <productionGroupId> 50
   CONFIRM_PRODUCTION=I_APPROVE scripts/ota-release.sh rollout <productionGroupId> 100
   ```
   `scripts/ota-release.sh list production` shows the production group ids.

There is deliberately no command that publishes source straight to production.

## Rollback
```bash
# Previous good update for everyone (the group must be the latest on production):
CONFIRM_PRODUCTION=I_APPROVE scripts/ota-release.sh rollback <badGroupId>
# Everyone back to the JS that shipped inside their store build (one rollback per platform;
# run it from the commit the live store builds were made from, so the runtimes match):
CONFIRM_PRODUCTION=I_APPROVE EAS_PROJECT_ID=<id> scripts/ota-release.sh rollback-embedded
```
A rollback is itself an update: devices pick it up at their next safe-point check and apply it on the next
cold launch (never mid-exam). expo-updates' own error recovery only covers a fatal crash during launch,
before the first screen renders: the device then falls back to the previous working bundle (an emergency
launch, reported to Sentry). A bug that appears after the app has rendered is **fix-forward**: roll back or
publish a fix with the commands above.

## When a new store build is required (not OTA)
The fingerprint changes and `check` prints a new runtime for any of these — ship a new build:

| Change | Play Store (AAB) | App Store (IPA) |
|---|---|---|
| Adding/removing/upgrading a package with native code (`expo-*` modules, Google Sign-In, Sentry, MMKV…) | yes | yes |
| Expo SDK / React Native upgrade | yes | yes |
| Permissions, `android.*` / `ios.*` config, config plugins, `infoPlist`, entitlements | yes | yes |
| App icon, splash screen, app name, bundle id / package, URL scheme | yes | yes |
| Native code in `android/` / `ios/` (generated — change via config plugins) | yes | yes |
| Only Android-native change | yes | no (iOS runtime unchanged) |
| Only iOS-native change (e.g. `ios.infoPlist`) | no | yes |
| JS/TS, screens, styles, theme, text, navigation, images loaded by JS, bug fixes | **no — OTA** | **no — OTA** |

`version` / `versionCode` / `buildNumber` are not part of the fingerprint: bumping them alone does not change
the runtime (it is only needed when you make a store release anyway).

Store releases: `npx eas-cli@^28 build -p android --profile production` then
`npx eas-cli@^28 submit -p android --profile production` (Play: start with an internal/closed track and a
staged rollout); iOS: `build -p ios --profile production`, `submit -p ios`, then TestFlight → App Store
review with phased release. Store/payment rules: no prices or web checkout links in the app.

## Security
Updates are served over HTTPS from Expo's update service, tied to the project id and channel; only accounts
with access to the EAS project (and `EXPO_TOKEN`, never committed) can publish. Optional end-to-end code
signing (`npx expo-updates codesigning:generate`, then `updates.codeSigningCertificate`) can be added before
the first store build — the private key would stay off the repo; decide before launch because changing it
later needs a store build.
