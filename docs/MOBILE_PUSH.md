# Mobile push notifications (M4)

Code: `web/lib/mobile/push.ts` (registration, preferences, send pipeline), `web/lib/mobile/push-triggers.ts`
(triggers + worker), `web/scripts/mobile-push-worker.ts`, app `app/src/features/app/push.ts` + `deep-link.ts`.
Tests: `web/scripts/verify-mobile-api.ts` (Expo endpoint stubbed), `app/src/__tests__/push.test.tsx`.

## How it works
- The app registers an **Expo push token** (`getExpoPushTokenAsync`); the server sends through the Expo Push
  Service, which forwards to FCM/APNs. A rolled FCM/APNs token is re-registered via `addPushTokenListener`.
- One live token per install. A token still bound to **another device with a live mobile session** is never
  moved (403). It binds to the requesting install only once the old binding is dead (logout revokes the
  install's tokens; logout-all / device revoke make them die at the next send).
- `MobilePushDelivery` = one row per (student, eventKey): idempotency key, Alerts-tab item, send state.
  Announcements use `ann:<announcementId>`, so edits/re-publishes never re-send.
- Preferences (`MobilePushPreference`, default all on) are checked at send time; skipped items still show in Alerts.
- Push payload `data`: `{ link, notificationId }`. The app follows `link` only if it is an allowlisted in-app
  path (`safeAppPath`), otherwise it opens Alerts; `notificationId` is marked read on tap.

## Switches (all default OFF; each needs owner approval)
| Env | Effect |
|---|---|
| `MOBILE_PUSH_ENABLED=1` | Queueing + worker triggers (reminders, results, access, scheduled announcements). |
| `EXPO_ACCESS_TOKEN` | Required: without it nothing is sent (rows wait as PENDING, logged `send-skipped`). |
| `MOBILE_PUSH_ANNOUNCEMENT_HOOK=1` | Website hook: push on Admin → Announcements → Publish. Separate approval. |

First worker run with push enabled stores `Setting mobile.push.enabledAt`; the 6 h lookback never reaches
before it, so enabling does not back-fill old grants/results. A worker run while `MOBILE_PUSH_ENABLED` is off
deletes that watermark, so a later re-enable starts again from the new enable time. (Keep the cron installed
while push is off, or delete the Setting by hand before re-enabling.)

Expiry: a queued push is dropped (status `EXPIRED`, never sent, still listed in Alerts) once it is stale —
a Live CBT reminder at the test start, everything else 24 h after it was queued. The same instant is sent
to Expo as `expiration`, so Expo/FCM/APNs drop undelivered messages too.

## Enabling (owner steps, in order)
1. EAS: `eas init` (projectId), upload the FCM V1 service-account key and the APNs key (`eas credentials`).
2. Expo dashboard → project → Credentials/Settings: turn on **Enhanced push security** so Expo accepts only
   sends authenticated with an access token; create the access token and set `EXPO_ACCESS_TOKEN` in `.env`.
3. Production migration `20261210120000_mobile_push` via `prisma migrate deploy` (additive: 3 tables).
4. `MOBILE_PUSH_ENABLED=1`, reload the app; install `web/ops/mobile-push/mocktestseries-mobile-push.cron`.
5. Optionally `MOBILE_PUSH_ANNOUNCEMENT_HOOK=1`.

## Scratch DB note (mts_mobile_flows)
The M4 tables were applied to the scratch DB with `psql -f` on the migration SQL, so its `_prisma_migrations`
has **no row** for `20261210120000_mobile_push`. Before ever running `prisma migrate deploy` there, record it with
`npx prisma migrate resolve --applied 20261210120000_mobile_push` (scratch only). Production is unaffected.

## Known limits
- Announcement fan-out checks visibility once per token holder (fine for the current app user base).
- Category toggles: last saved response wins if toggled very fast.
- No "Premium expiring soon" push.
