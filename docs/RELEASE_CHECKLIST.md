# Mobile release checklist

Each item needs owner approval where marked (A).

1. Independent QA PASS on the release commit; `QA_TRACKER.md` has no open P0/P1/P2.
2. Real-device pass on Android + iOS: login (OTP, Google), full CBT attempt incl. offline, sleep 10+ min, kill + resume, submit, result.
3. Credentials in EAS secrets only (never git/docs/chat): EXPO_TOKEN, Google client IDs, Sentry DSN, FCM/APNs.
4. (A) Website deploy carrying the `/api/mobile/v1` changes + any migration; `api.mocktestseries.in` DNS + nginx.
5. (A) `eas build --profile production` per platform; set the App Store id in `blocking-screens.tsx`.
6. (A) Store submission (internal testing track / TestFlight first).
7. (A) OTA: staging first, then promote — `MOBILE_OTA_UPDATE_GUIDE.md`. Never raise `minSupportedVersion` during a live exam window.
