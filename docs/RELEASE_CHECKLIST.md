# Mobile release checklist

Each item needs owner approval where marked (A).

1. Independent QA PASS on the release commit; `QA_TRACKER.md` has no open P0/P1/P2.
2. Real-device pass on Android + iOS: login (OTP, Google), full CBT attempt incl. offline, sleep 10+ min, kill + resume, submit, result.
3. Credentials in EAS secrets only (never git/docs/chat): EXPO_TOKEN, Google client IDs, Sentry DSN, FCM/APNs.
4. (A) Website deploy carrying the `/api/mobile/v1` changes + any migration; `api.mocktestseries.in` DNS + nginx.
5. (A) `eas build --profile production` per platform; set the App Store id in `blocking-screens.tsx`.
6. (A) Store submission (internal testing track / TestFlight first).
7. (A) OTA: staging first, then promote — `MOBILE_OTA_UPDATE_GUIDE.md`. Never raise `minSupportedVersion` during a live exam window.

## Build artifacts (APK / AAB / IPA)
Built only on EAS (the VPS has no Java/Android SDK, 2 CPUs, no Xcode). Checked 2026-12-10: no EXPO_TOKEN, no EAS login.
- APK (directly installable): `eas build -p android --profile preview` (needs EXPO_TOKEN + `eas init`; no Play account needed).
- AAB: `eas build -p android --profile production` (upload key managed by EAS; Play Console needed to publish).
- IPA / TestFlight: `eas build -p ios --profile production` + `eas submit` (needs a paid Apple Developer account; EAS manages signing).
- Env template: `app/.env.example` style values come from EAS environments; never commit secrets.

## Push enablement (owner-approved, in order) — see docs/MOBILE_PUSH.md
1. Fix QA16 P3s (expiry of queued reminders, re-enable watermark). 2. Prod migration `20261210120000_mobile_push` (A).
3. FCM V1 service account + APNs key uploaded to EAS; Expo "Enhanced push security" on; `EXPO_ACCESS_TOKEN` in server env (A).
4. `MOBILE_PUSH_ENABLED=1` + install `web/ops/mobile-push/mocktestseries-mobile-push.cron` (A). 5. `MOBILE_PUSH_ANNOUNCEMENT_HOOK=1` only with separate approval (A).

## Formula rendering
New native module react-native-webview 14.0.1 → needs a store build (not OTA). Device checks: typeset < 6 s, option taps, 360 dp long formulas, low-end Android memory over a 100-question review, TalkBack/VoiceOver.
