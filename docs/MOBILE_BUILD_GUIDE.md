# Mobile builds (EAS Cloud Build): APK, AAB, IPA

The VPS cannot build native apps (no Java, Android SDK or Xcode; 2 CPUs). Every build runs on Expo's
EAS cloud. Publishing to a store or sending an OTA update needs separate owner approval.

## 1. One-time setup (owner)
1. Create an Expo account at expo.dev (an organization account is recommended).
2. expo.dev → Account settings → Access tokens → create a **robot token**.
3. Put it on the VPS **in your own SSH terminal** (not in chat, never in git):
   `mkdir -p /root/.config && read -rs EXPO_TOKEN && printf 'export EXPO_TOKEN=%s\n' "$EXPO_TOKEN" > /root/.config/mts-expo.env && chmod 600 /root/.config/mts-expo.env`
   (`read -rs` takes the paste silently). Claude only sources the file and never prints it.
4. Project already created by the owner: id `52696e86-7ed9-40f1-aad1-8e6d1acea01b`, set as the default in `app.config.ts`.
   With the token in place, Claude runs `. /root/.config/mts-expo.env && cd app && npx eas-cli@latest init --id 52696e86-7ed9-40f1-aad1-8e6d1acea01b`,
   which only verifies the link (account, slug `mocktestseries`). `EAS_PROJECT_ID` env is optional now.

## 2. Builds
| Artifact | Command (from app/) | Also needs |
|---|---|---|
| Android preview **APK** (install directly) | `npx eas-cli build -p android --profile preview` | Nothing else. EAS creates and stores the upload keystore |
| Android production **AAB** | `npx eas-cli build -p android --profile production` | Play Console only for uploading |
| iOS **IPA** (signed distribution) / TestFlight | `npx eas-cli build -p ios --profile production`, then `npx eas-cli submit -p ios` (owner-approved) | Paid Apple Developer account. EAS manages certificates and profiles after an interactive Apple login, which the owner does once |
| Dev client (testing) | `npx eas-cli build -p android --profile development` | — |

Each build prints an expo.dev artifact URL (the APK/AAB/IPA download), which is the verified artifact location.

## 3. The API backend matters (blocker)
All profiles point to `EXPO_PUBLIC_API_BASE_URL=https://mocktestseries.in`. **Production does not have `/api/mobile/v1`
or the mobile migration yet**, so an APK built today installs but cannot sign in. Before a useful tester build, one of these must happen:
- **(a)** an owner-approved deploy of the mobile API + prod migration (release step M7), or
- **(b)** (superseded 2026-12-11: builds use the live API) an owner-approved staging host (for example `staging.mocktestseries.in`) running this branch on a staging copy of the schema with synthetic data,
  with the `preview` profile pointed at it.

## 4. Release notes and versions
`version` lives in app.config.ts. Build numbers are remote and auto-incremented on `production` (`appVersionSource: remote`).
Release notes go in `docs/RELEASE_CHECKLIST.md` per build.

## Google Sign-In setup (Android + iOS) — owner steps
Both platforms offer OTP + Google. Use the **same Google Cloud project as the website** (its Web client already powers website Google login).
1. **Web client** (existing): keep it. Its id is the app's `webClientId`, and the server accepts it as an audience.
2. **Android client**: Google Cloud → Credentials → Create OAuth client → Android. Package `in.mocktestseries.app`. SHA-1 from `npx eas-cli@latest credentials -p android` (EAS upload key). After the first Play upload, add a second Android client with the **Play App Signing** SHA-1 (Play Console → App integrity).
3. **iOS client**: Create OAuth client → iOS, bundle ID `in.mocktestseries.app`. Its "iOS URL scheme" (`com.googleusercontent.apps.…`) goes into the EAS environment variable `GOOGLE_IOS_URL_SCHEME` for the preview/production profiles (it is baked into the build; without it the iOS button stays hidden).
4. **Server**: set `MOBILE_GOOGLE_CLIENT_IDS={"android":"…","ios":"…","web":"…"}` in the production env (owner approval). Client IDs are public, not secrets. A stored `mobile.app` setting's `googleClientIds` (if present) overrides the env value field by field (`web/lib/mobile/config.ts:46`). The server accepts tokens only for these audiences/azp.
5. OAuth consent screen: published (Production), with privacy policy + terms URLs.
6. **Sign in with Apple**: not built. Re-check App Store guideline 4.8 before the first iOS submission (QA_TRACKER AUTH-APPLE).
Then run the auth rows of docs/REAL_DEVICE_TEST_KIT.md on both platforms (QA_TRACKER AUTH-DEVICE).
