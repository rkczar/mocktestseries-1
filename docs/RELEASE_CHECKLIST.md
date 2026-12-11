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

## Staging + first preview APK — owner approval checklist (NOT executed; 2026-12-10)
Exact commands: `STAGING_PLAN.md` §4. Each line is a separate approval; tick in order. Read-only prod safety checks (§11) run before and after every step.

| # | Step | Owner provides / approves | Pre-check (read-only) | Done when |
|---|---|---|---|---|
| S1 | **DNS** A `staging.mocktestseries.in` → 200.234.42.227, TTL 300 | Owner sets it at the DNS provider | `dig +short staging.mocktestseries.in` empty today | `dig` returns the VPS IP |
| S2 | **DB + role** `mts_staging` (non-superuser, no grants on `mocktestseries`), password generated on the server | Approve §4.2 | `psql -l` shows no `mts_staging` | role/DB exist; `\dp` on prod shows no new grant |
| S3 | **Env + secrets** `/var/www/mts-staging-shared/.env` (600): new `AUTH_SECRET`, `NEXTAUTH_URL=https://staging…`, `PORT=3102`, own `STORAGE_DIR`; Instagram/email unset | Approve §4.3 + §5; choose OTP option (i) separate MSG91 key + cap, or (ii) staging-only test OTP (new code, needs its own QA); Razorpay **test** keys only if wanted; OpenRouter capped key or AI paused | No prod value copied (compare key names only) | `.env` mode 600, DB name guard passes |
| S4 | **Release build + migrate + synthetic seed** on `mts_staging` only | Approve §4.4; run only when MemAvailable > 4 GB, low-traffic hour | `free -m`; prod `readlink -f /var/www/mocktestseries-current` recorded | build OK; `migrate deploy` touched `mts_staging` only |
| S5 | **PM2** new app `mts-staging` :3102, 1 instance, 700 MB cap; prod `mocktestseries` never reloaded | Approve §4.5 | `pm2 jlist` prod uptime recorded | prod uptime unchanged after |
| S6 | **Nginx** new site file + `nginx -t` + reload (not restart); basic auth except `/api/mobile/v1`; noindex | Approve §4.6 + htpasswd user | `nginx -t` on current config passes | prod site still 200; staging `/api/mobile/v1/config` 200 |
| S7 | **SSL** `certbot --nginx -d staging.mocktestseries.in` (separate cert) | Approve | prod cert expiry recorded | staging HTTPS valid; prod cert unchanged |
| S8 | **Expo EAS**: `eas init` already linked (projectId `52696e86-…`); Free plan only, no upgrade | Owner confirms Free plan; any paid plan needs a cost note first | `npx eas-cli whoami` (fails today: no login) | `whoami` shows the owner's account |
| S9 | **`EXPO_TOKEN`** in `/root/.config/mts-expo.env` (600), never in git/docs/chat | Owner creates the token at expo.dev | file absent today | `whoami` works with it |
| S10 | **`eas.json` change**: `preview` (+`development`) `EXPO_PUBLIC_API_BASE_URL` → `https://staging.mocktestseries.in`; `production` unchanged | Approve the one-line diff + commit | today all 3 profiles point at `https://mocktestseries.in` (prod has no `/api/mobile/v1` yet) | diff reviewed |
| S11 | **First preview APK** `npx eas-cli build -p android --profile preview` (EAS cloud; nothing installed on the VPS) | Approve; uses 1 of the Free-plan monthly builds | S1–S10 done; staging `/config` 200 over HTTPS | APK link; device run per `AUTH_DEVICE_TEST_KIT.md` |
| S12 | (later) iPhone preview build | Apple Developer account, iPhone UDID (`eas device:create`), iOS Google client + `GOOGLE_IOS_URL_SCHEME` | — | `.ipa` installs on the registered iPhone |

Hard rules: no APK/IPA is built while any profile it uses points at production; no production credentials in staging; Android SDK/Xcode are never installed on the VPS.

### S1–S11 rollback and production impact (prepared 2026-12-10; nothing executed)
| # | Files / services affected | Rollback | Production touched? |
|---|---|---|---|
| S1 | DNS zone: new A record | Delete the record | No (new name only) |
| S2 | Postgres: new role + DB `mts_staging` | `dropdb mts_staging && dropuser mts_staging` | Same Postgres server process; no prod DB, role or grant changed |
| S3 | New `/var/www/mts-staging-shared/.env`, dirs `/var/www/mts-staging-*`, `/var/log/mts-staging`, `/var/backups/mts-staging` | `rm -rf` those new paths | No |
| S4 | New `/var/www/mts-staging-releases/<sha>`, `mts-staging-current` symlink; `migrate deploy` + seed on `mts_staging` | Point the symlink back / `pg_restore --clean -d mts_staging <dump>` | CPU/RAM only during the build (MemAvailable > 4 GB gate, off-peak); prod DB untouched (name guard) |
| S5 | PM2 list: +`mts-staging` (:3102) | `pm2 delete mts-staging && pm2 save` | `pm2 save` rewrites the dump file (adds one app); prod process not reloaded |
| S6 | New nginx site + `.htpasswd-mts-staging`; `nginx -t` + `systemctl reload nginx` | Remove the site symlink, `nginx -t`, reload | **Shared nginx reload** (graceful; prod config file unchanged, `diff` before/after) |
| S7 | New certbot cert | `certbot delete --cert-name staging.mocktestseries.in` | Certbot edits only the staging site file; prod cert unchanged |
| S8 | Expo account login (eas-cli) | `npx eas-cli logout` | No |
| S9 | `/root/.config/mts-expo.env` (600) | Delete the file; revoke the token at expo.dev | No |
| S10 | `app/eas.json` preview + development `EXPO_PUBLIC_API_BASE_URL` | `git revert` the commit | No (production profile unchanged) |
| S11 | EAS cloud build (1 Free-plan build) | Delete the build at expo.dev | No |

### Expo / EAS readiness (audited 2026-12-10)
| Item | State |
|---|---|
| Project id | `52696e86-7ed9-40f1-aad1-8e6d1acea01b` (default in `app/app.config.ts`, override `EAS_PROJECT_ID`) |
| Identifiers | Android package + iOS bundle `in.mocktestseries.app` |
| SDK / OTA | expo ~58.1.2, expo-updates ~58.0.23, runtime = fingerprint, channels development/staging/production |
| APK profile | `preview` → `buildType: apk`, channel `staging`; **API URL still production → blocked until S10** |
| AAB profile | `production` → `app-bundle`, autoIncrement, API `https://mocktestseries.in` (only after M7) |
| iOS IPA / TestFlight | `production` profile + `eas submit`; needs Apple Developer account, `GOOGLE_IOS_URL_SCHEME`, App Store id |
| Google OAuth | Server reads `googleClientIds` from `MOBILE_GOOGLE_CLIENT_IDS` / `mobile.app` setting; Android client (package + EAS SHA-1) and iOS client not created yet → button hidden (GA-1/GA-2) |
| Build deps | All JS deps in `app/package.json`; builds only on EAS (no SDK/Xcode on the VPS) |
| `EXPO_TOKEN` | Absent. Owner: expo.dev → Account settings → Access tokens → create a token named e.g. "mts-vps"; then on the VPS run, typing the token at the hidden prompt (never paste it in chat): `mkdir -p /root/.config && read -rs EXPO_TOKEN && printf 'export EXPO_TOKEN=%s\n' "$EXPO_TOKEN" > /root/.config/mts-expo.env && chmod 600 /root/.config/mts-expo.env`. Check: `. /root/.config/mts-expo.env && cd app && npx eas-cli whoami` |

### Separate follow-up tasks (not mixed into staging work)
| Task | Scope | State |
|---|---|---|
| T1 N1–N5 Unicode + Google sign-up names | `web/lib/student-name.ts`, `student-lifecycle.ts`, tests | Built in Step 3; QA23 pending |
| T2 GA-3 Google nonce | App sends a nonce to Google Sign-In; server checks `nonce` claim (single-use, short TTL) in the shared Google path | Not started; needs the real client IDs to test |
| T3 Stitch input-border contrast | `inputBorder` token | Built in Step 3; QA23 pending |
| T4 Screen-reader theme announcement | `settings/appearance.tsx`, `ListItem selected` | Built in Step 3; device check D20 |
| T5 AUTH-DEVICE (P1) | Run `AUTH_DEVICE_TEST_KIT.md` D1–D20 on a physical Android + iPhone | Blocked on S1–S11 + Google clients + Apple account |

### Staging execution log
| Step | State | Evidence |
|---|---|---|
| Owner decisions 2026-12-10 | OTP option (i): separate MSG91 staging credentials, strict daily limit, approved test numbers only · OpenRouter: AI **paused** on staging (no AI requests/spend until approved) · basic-auth user `mts-staging-admin` (password generated on the server) | — |
| S1 DNS | **DONE** (owner) — `staging.mocktestseries.in` → 200.234.42.227 (local resolver, 1.1.1.1, 8.8.8.8; checked 2026-12-10) | `apk-first/s3/dns.txt` |
| S2 DB + role | **DONE 2026-12-10** (owner-approved). Role `mts_staging`: LOGIN, no superuser/createdb/createrole/replication/bypassrls/inherit, no memberships, conn limit 10; owns only DB `mts_staging` (ACL `mts_staging=CTc`, PUBLIC revoked). Password: `/root/.config/mts-staging-db.pw` (root:root 600; dir 700). Prod: 0/124 tables, 0 sequences, 0 objects; `SELECT "Student"` → permission denied; `CREATE` in public → denied. **Not fully isolated:** PUBLIC default lets it CONNECT (verified login, `select 1`) and create TEMP tables in `mocktestseries` and CONNECT to 106 other DBs; pg_hba allows scram login for all roles on localhost. Prod ACLs/config unchanged by owner instruction. Rollback: `sudo -u postgres dropdb mts_staging && sudo -u postgres dropuser mts_staging && rm /root/.config/mts-staging-db.pw` | `/root/mts-evidence/mobile-dev/apk-first/s2/` (prod-before/after diff = +1 DB, +1 role) |
| S3 dirs + `.env` | **DONE 2026-12-10** (owner-approved). Dirs root:root: `/var/www/mts-staging-releases` 750, `/var/www/mts-staging-shared` 750, `…/storage` 750, `/var/log/mts-staging` 750, `/var/backups/mts-staging` 700. `.env` root:root 600, 13 keys: NODE_ENV, PORT=3102, NEXTAUTH_URL/AUTH_URL staging, DATABASE_URL → `mts_staging@127.0.0.1/mts_staging` (login verified), PG_POOL_MAX=5, fresh AUTH_SECRET/DEVICE_ID_SECRET/EMAIL_PREFERENCES_SECRET (differ from prod; values never printed), STORAGE_DIR staging, MOBILE_PUSH_ENABLED=0, MOBILE_PUSH_ANNOUNCEMENT_HOOK=0, MOBILE_STORE_PURCHASES_ENABLED=0. No OpenRouter/MSG91/Resend/Instagram/Google/Expo keys. Prod .env sha, symlink, PM2 restarts, nginx, cron unchanged. Rollback: `rm -rf /var/www/mts-staging-releases /var/www/mts-staging-shared /var/log/mts-staging /var/backups/mts-staging` | `apk-first/s3/` (verify.txt, prod-before/after) |
| S4 build + migrate + seed | **DONE 2026-12-10** (owner directive). `web/ops/deploy/mts-staging-deploy.sh` (new): strict DB guard (URL user/host/db + live `current_user@host/db` = `mts_staging@127.0.0.1/mts_staging`) before migrate; pg_dump before migrate; migrate runs BEFORE build (fresh DB: static generation reads tables); tracked `public/storage` symlink (→ PROD storage) replaced with staging storage. Release `3da5099` → `/var/www/mts-staging-current`. Staging: 86 migrations / 130 tables (2 mobile migrations prod lacks); prod unchanged 84 / 124. Seeds: roles + MASTER_ADMIN `mts-staging-admin` (pw `/root/.config/mts-staging-admin.pw`, 600); synthetic exam, 60 questions, 3 mocks (FREE/PAID/upcoming), PYQ, product, OMR (homepage step failed: build had auto-created a homepage row — website-only gap). AI paused (Platform Controls `ai.open=false`; no OpenRouter key). Seed guard now also accepts exactly `mts_staging` + its storage dir (uncommitted). Build failures fixed on the way: inet `/32` guard format, migrate-before-build | `apk-first/s4/` |
| S5 PM2 | **DONE** — `mts-staging` (id 2), fork, `next start -p 3102 -H 127.0.0.1`, 700 MB cap, heap 512 MB, logs `/var/log/mts-staging/{out,err}.log`; `pm2 save` (dump adds staging only). Prod `mocktestseries` restarts 47/46 + uptimes unchanged. Rollback: `pm2 delete mts-staging && pm2 save` | `apk-first/s5/` |
| S6 nginx | **DONE** — new site `staging.mocktestseries.in` (file = `docs/staging/nginx-staging.conf`), `.htpasswd-mts-staging` (root:www-data 640, user `mts-staging-admin`, pw `/root/.config/mts-staging-basicauth.pw`), `nginx -t` + reload. Pages 401 without auth / 200 with; `/api/mobile/v1/`, `/storage/`, `/_next/image` open (rate-limited 30 r/s); robots disallow + `X-Robots-Tag: noindex`. Prod site file + nginx.conf sha unchanged; nginx backup `s6/nginx-before.tgz`. Rollback: `rm /etc/nginx/sites-enabled/staging.mocktestseries.in && nginx -t && systemctl reload nginx` | `apk-first/s6/` |
| S7 SSL | **DONE** — certbot cert `staging.mocktestseries.in` (expires 2027-03-10), HTTP→HTTPS 301; prod cert unchanged (2027-02-08). HTTPS: `/api/mobile/v1/config` 200, `/` 401/200, `/admin` 401, protected API 401 UNAUTHENTICATED, OTP send without SMS provider → 502 retryable (no SMS). Rollback: `certbot delete --cert-name staging.mocktestseries.in` | `apk-first/s7/`, `apk-first/e2e/` |
| S8/S9 Expo login + EXPO_TOKEN | **BLOCKED (owner)** — `/root/.config/mts-expo.env` absent | — |
| S10 eas.json | DONE in working copy (uncommitted): `development` + `preview` → `https://staging.mocktestseries.in`; `production` unchanged | `git diff app/eas.json` |
| S11 preview APK | BLOCKED on S8/S9 | — |
| MSG91 staging | **BLOCKED (owner)** — enter separate MSG91 staging credentials in staging Admin → settings (never in chat); until then OTP send fails safely | — |
