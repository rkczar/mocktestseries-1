# AUTH-DEVICE — real-phone sign-in test kit (Android + iOS)

Closes QA_TRACKER `AUTH-DEVICE` (P1) only when every row below passes on a **physical** Android
phone AND a **physical** iPhone. Automated tests (jest, verify-*.ts) never count as a device pass.
CBT/timer device tests stay in `REAL_DEVICE_TEST_KIT.md`.

## 0. What only the owner can provide

| Needed for | Item | Who / where |
|---|---|---|
| Any build | `EXPO_TOKEN` (Expo account, Free plan) in `/root/.config/mts-expo.env` | Owner |
| Any build | Approved staging API host (`STAGING_PLAN.md` §14 items 1–5) — **no test APK may point at production** | Owner approval |
| Android Google | Android OAuth client in Google Cloud: package `in.mocktestseries.app` + SHA-1 of the EAS keystore (`eas credentials -p android`) | Owner (Google Cloud console) |
| iOS Google | iOS OAuth client, bundle id `in.mocktestseries.app`; its reversed client id → `GOOGLE_IOS_URL_SCHEME` (EAS env) | Owner |
| Web client id | Existing website Google client id (server `aud` check) — already configured | — |
| iPhone build | Paid Apple Developer Program account (ad-hoc/internal distribution needs it) + the iPhone's UDID registered with `eas device:create` | Owner |
| Phones | 1 Android phone (Android 10+), 1 iPhone (iOS 16+), each with a SIM that receives SMS from MSG91 | Owner |
| OTP | Staging OTP option from `STAGING_PLAN.md` §5/§14 item 6 (separate MSG91 test credentials or console provider) | Owner decision |
| Accounts | One existing staging student with a verified mobile; one Google account whose email matches a staging student; one fresh Google account; one fresh mobile number | Synthetic staging seed |

## 1. Builds (EAS cloud only — nothing is installed on the VPS)

- **Android APK:** `eas build -p android --profile preview` → install the `.apk` from the EAS link (allow "Install unknown apps").
  Before the build, `eas.json` `preview.env.EXPO_PUBLIC_API_BASE_URL` must be the **staging** host (today it still says `https://mocktestseries.in`: do not build preview until that change is approved).
- **iPhone:** `eas build -p ios --profile preview` (internal distribution, ad-hoc profile containing the registered UDID) → open the EAS link on the iPhone, install, then Settings → General → VPN & Device Management → trust. Requires `GOOGLE_IOS_URL_SCHEME` set in the EAS env **at build time** (the Google button is hidden without it).
- Record for each build: EAS build id, git sha, profile and the `EXPO_PUBLIC_API_BASE_URL` value shown on the EAS build page.

## 2. Test cases (run on Android AND iPhone; record PASS/FAIL + screenshot/video per row)

| # | Case | Steps | Expected |
|---|---|---|---|
| D1 | OTP sign-in, existing student | Sign in → number → SMS code (autofill on iOS / SMS Retriever-paste on Android) | Home opens as that student; no Profile-setup screen |
| D2 | OTP sign-in, unknown number | Sign in → fresh number → code | "No account is linked…" + **Create an account** button; no account created (check admin) |
| D3 | Create account | "New here? Create an account" → Full name + fresh number → code | Account created with that name; Home opens |
| D4 | Create account, blank/1-letter name | Leave name empty → Send OTP | Inline error, **no SMS sent** |
| D5 | Sign-up closed | Admin: New account creation off → reopen app | "Create an account" link hidden; existing student (D1) still signs in |
| D6 | Wrong OTP / expired OTP | Enter wrong code; then wait > 5 min and enter the real code | Error message each time; no sign-in |
| D7 | Resend | Wait for the timer → Resend code | New SMS; old code refused |
| D8 | Google, existing linked account | Continue with Google → account matching a staging student | Signs in as that SAME student (no duplicate in admin) |
| D9 | Google, new account | Fresh Google account | New student created, Home opens |
| D10 | Google cancelled | Open chooser → back/cancel | Back on Login, no error, OTP still works |
| D11 | iOS OAuth redirect/callback (iPhone only) | Continue with Google → Google sheet → choose account | Returns to the app (URL scheme), signed in; no Safari dead-end |
| D12 | Logout and sign in again | Profile → Sign out → sign in (OTP, then Google) | Login screen after sign-out; signs in again normally |
| D13 | Session persistence | Sign in → kill app → reopen after 1 min, after 1 h | Still signed in, no OTP asked |
| D14 | Refresh after token expiry | Leave app in background > access-token lifetime → reopen, open Tests | Data loads without re-login |
| D15 | Device limit | Sign the same student in on more phones than the limit | Clear "Device Limit Reached" message, no crash |
| D16 | Offline sign-in attempt | Airplane mode → Send OTP | Offline/network message, no crash |
| D17 | Accessibility | VoiceOver / TalkBack through Login, Verify, Create account | All fields/buttons announced with labels; code boxes read as "Verification code" |
| D18 | Existing account linking | OTP-only student whose email equals a Google account → Continue with Google | Same student signs in (no second account); website shows the Google link |
| D19 | Indian-language names | Create account (OTP) with: `सूर्य प्रकाश`, `রবীন্দ্রনাথ ঠাকুর`, `അൻവർ സാദത്ത്` (also typed with the old-style chillu keyboard); Google sign-up with a Hindi display name | Name shows exactly as typed on Profile, results and the website admin; no box/blank glyphs; no "Dr. Dr." |
| D20 | Theme announcement | TalkBack / VoiceOver on → Settings → Appearance → pick each of the 4 themes | "<Theme> theme selected" spoken once; the row reads as selected; input borders visible in every theme |

## 3. Reporting
Store results in `/root/mts-evidence/mobile-dev/device-auth/<platform>-<date>/` (screenshots, screen recordings, build id).
A failure → new `QA_TRACKER.md` row (P0–P3) with device, OS version, build id, steps.
`AUTH-DEVICE` is closed only when D1–D17 pass on both platforms (D11 iPhone only).
