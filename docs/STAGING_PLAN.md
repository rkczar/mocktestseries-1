> **SUPERSEDED 2026-12-11 (owner):** no staging in the app workflow. All app builds and OTA use the live API (`https://mocktestseries.in`). The staging server below is still running but no build uses it (PM2 `mts-staging`, DB `mts_staging`, `/var/www/mts-staging-*`); tearing it down needs separate approvals.

# Staging environment for mobile testing: staging.mocktestseries.in (PLAN ONLY)

Status: **plan, not executed.** Every step below needs a separate owner approval of these exact commands.
Facts were read from the VPS on 2026-12-10 using read-only commands.

## 1. Architecture
```
                    ┌──────────── nginx (1.24, one config per site) ────────────┐
 mocktestseries.in ─┤ sites-enabled/mocktestseries.in  → 127.0.0.1:3002 (UNCHANGED)│→ PM2 "mocktestseries" (2 inst) → DB mocktestseries (role mocktestseries)
 staging.mts.in ────┤ sites-enabled/staging.mocktestseries.in (NEW) → 127.0.0.1:3102 │→ PM2 "mts-staging" (1 inst)    → DB mts_staging (NEW role mts_staging)
                    └────────────────────────────────────────────────────────────┘
 Preview APK (EAS "preview" profile) → https://staging.mocktestseries.in/api/mobile/v1
 Production builds (EAS "production") → https://mocktestseries.in (only after release step M7)
```
Nothing is shared with production except the machine, nginx and the Postgres server process.
- **Code:** a separate directory tree.
- **Database:** a separate database and a separate role.
- **Config:** a separate `.env`.
- **Processes:** a separate PM2 app and port.
- **Storage and logs:** a separate storage directory and separate logs.
- **Cron:** none (no staging cron jobs).

## 2. Directories (new; nothing existing is touched)
| Path | Purpose |
|---|---|
| `/var/www/mts-staging-releases/<sha>/` | Built releases (`git archive` of the branch commit, same shape as prod) |
| `/var/www/mts-staging-current` → symlink | Active staging release |
| `/var/www/mts-staging-shared/.env` (chmod 600) | Staging-only env |
| `/var/www/mts-staging-shared/storage/` | Staging uploads/media (never prod storage) |
| `/var/log/mts-staging/` | Staging logs |
| `/var/backups/mts-staging/` | Staging DB dumps |

## 3. Database (new; production database untouched)
- New role `mts_staging` (LOGIN, password generated on the server, stored only in the staging `.env`). It is not a superuser and has no grants on `mocktestseries`.
- New database `mts_staging` owned by `mts_staging`.
- Schema from the branch's Prisma migrations via `prisma migrate deploy`. This includes the mobile tables. **Production never receives these migrations here.**
- Data: synthetic only (`critical-flows-synthetic-seed.ts` + mobile fixtures). It holds test students, one RUHS MO and one UPSC CMS exam, a few free and premium mocks, and sample questions written for testing (no copied papers). **No production data is copied** (owner rule: no tests on prod or copies of prod data).
- Guard: the staging deploy script aborts unless the DATABASE_URL database name is `mts_staging` and the role is `mts_staging`.

## 4. Exact commands (to run only after approval)
```bash
# 4.1 DNS (owner, at the DNS provider): A record  staging.mocktestseries.in → 200.234.42.227  (TTL 300)

# 4.2 Database
sudo -u postgres psql -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE mts_staging LOGIN PASSWORD :'pw';       -- pw generated: openssl rand -hex 24, passed via -v pw=...
CREATE DATABASE mts_staging OWNER mts_staging;
SQL

# 4.3 Directories + env
install -d -m 750 /var/www/mts-staging-releases /var/www/mts-staging-shared/storage /var/log/mts-staging /var/backups/mts-staging
install -m 600 /dev/null /var/www/mts-staging-shared/.env    # then filled per section 5 (values never printed)

# 4.4 Build a release from the branch (worktree commit, never the prod checkout)
SHA=$(git -C /root/mts-worktrees/mobile-app rev-parse HEAD)
R=/var/www/mts-staging-releases/$SHA; mkdir -p "$R"
git -C /root/mts-worktrees/mobile-app archive "$SHA:web" | tar -x -C "$R"
git -C /root/mts-worktrees/mobile-app archive --prefix=packages/ "$SHA:packages" | tar -x -C "$R"
ln -s /var/www/mts-staging-shared/.env "$R/.env"
cd "$R" && npm ci && npx prisma generate
awk '/MemAvailable/{exit !($2>4000000)}' /proc/meminfo || { echo "not enough free RAM, abort"; exit 1; }
NODE_OPTIONS=--max-old-space-size=3072 npm run build
set -a; . /var/www/mts-staging-shared/.env; set +a
[ "$(node -e 'console.log(new URL(process.env.DATABASE_URL).pathname)')" = "/mts_staging" ] || exit 1
npx prisma migrate deploy
NODE_OPTIONS=--conditions=react-server npx tsx scripts/critical-flows-synthetic-seed.ts   # staging DB only
ln -sfn "$R" /var/www/mts-staging-current

# 4.5 PM2 (new app only; prod process never reloaded)
pm2 start npm --name mts-staging --cwd /var/www/mts-staging-current \
  --max-memory-restart 700M -- start -- -p 3102
pm2 save

# 4.6 nginx + SSL
cp docs/staging/nginx-staging.conf /etc/nginx/sites-available/staging.mocktestseries.in
ln -s /etc/nginx/sites-available/staging.mocktestseries.in /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx          # reload, not restart: prod connections keep running
certbot --nginx -d staging.mocktestseries.in   # separate cert; prod cert untouched
```
A reusable `web/ops/deploy/mts-staging-deploy.sh` (new file) wraps 4.4–4.5 with the same atomic switch and rollback as the prod script, plus the database-name guard. **The prod script is not changed.**

## 5. Staging `.env` (names only; values are generated or chosen per environment, never copied from prod)
| Variable | Staging value |
|---|---|
| `DATABASE_URL` | `postgresql://mts_staging:<generated>@127.0.0.1:5432/mts_staging` |
| `AUTH_SECRET` | new random value (staging sessions can never be valid on prod) |
| `NEXTAUTH_URL` | `https://staging.mocktestseries.in` |
| `PORT` | `3102` |
| `STORAGE_DIR` | `/var/www/mts-staging-shared/storage` |
| `NODE_ENV` | `production` (same runtime as prod) |
| `RESEND_API_KEY` / email | unset (emails disabled) or a separate restricted key |
| `INSTAGRAM_*` | **unset** |
| `EXPO_ACCESS_TOKEN` (push) | unset at first (push send stubbed and logged); later a separate Expo project or staging channel |

Payments, AI and OTP providers are configured in the database (admin settings). The staging DB starts empty, so **no production keys exist there**:
- **Razorpay:** test-mode keys only (`rzp_test_…`), if payment testing is wanted.
- **AI (OpenRouter):** a separate OpenRouter key with a hard credit limit (for example ₹500), or AI left paused.
- **OTP: owner choice**
  - **(i)** The real SMS/WhatsApp provider, with a separate key, a small daily cap and only tester numbers.
  - **(ii)** A staging-only fixed OTP for an allowlist of synthetic numbers. This is new code, active only when `STAGING_TEST_OTP=1` **and** `NEXTAUTH_URL` is the staging host, and impossible in prod builds. It needs its own security QA. **Recommended: (i)**, because it adds no new code paths.
- **Push:** notification hooks stay off; sends are stubbed until FCM/APNs and the Expo project exist.

## 6. Access protection
- **Web pages:** nginx HTTP basic auth for everything **except** `/api/mobile/v1/*`. The app cannot send basic auth, and those routes already require mobile tokens.
- **`/api/mobile/v1`:** login only works for accounts in the synthetic staging DB, rate-limited (30 r/s per IP; the existing app limits also apply).
- **Admin panel:** basic auth + admin login, staging-only admin account.
- **Search engines:** `X-Robots-Tag: noindex, nofollow` and a disallow-all `robots.txt` (no SEO leakage, no duplicate content).
- **Banner:** a visible "STAGING" banner on web pages (env flag) so nobody mistakes it for production.

nginx site (new file `docs/staging/nginx-staging.conf`, final form written at execution):
```nginx
upstream mts_staging_app { server 127.0.0.1:3102; keepalive 16; }
limit_req_zone $binary_remote_addr zone=mts_staging:10m rate=30r/s;
server {
  server_name staging.mocktestseries.in;
  add_header X-Robots-Tag "noindex, nofollow" always;
  client_max_body_size 20m;
  location /api/mobile/v1/ { limit_req zone=mts_staging burst=60 nodelay; proxy_pass http://mts_staging_app; include /etc/nginx/proxy_params; }
  location / { auth_basic "Staging"; auth_basic_user_file /etc/nginx/.htpasswd-mts-staging; proxy_pass http://mts_staging_app; include /etc/nginx/proxy_params; }
  listen 80;   # certbot adds 443 + redirect
}
```

## 7. EAS preview build
- `app/eas.json` `preview.env.EXPO_PUBLIC_API_BASE_URL` → `https://staging.mocktestseries.in` (a one-line change, committed only with approval). `development` also points to staging. **`production` stays `https://mocktestseries.in`.**
- APK: `npx eas-cli build -p android --profile preview` → artifact URL on expo.dev (install directly).
- OTA channel `staging` is already mapped to the preview profile. Preview builds never receive production updates.

## 8. Resources on the current VPS (measured 2026-12-10)
| Resource | Now | Staging adds | Risk |
|---|---|---|---|
| RAM | 7.9 GB total, ~4.5 GB available. Prod PM2 uses ~1.4 GB (2 × ~690 MB). **No swap** | ~0.5–0.7 GB at runtime (1 instance, capped at 700 MB) | **Build peak ~3 GB.** Builds run only when MemAvailable > 4 GB, at low-traffic hours, never during a Live CBT window |
| Disk | 96 GB, 36 GB free | ~1.7 GB per release; keep 2 releases + DB < 1 GB | Low |
| CPU | 2 vCPU | Build ~5–10 min at full CPU | Prod is slower during the build; same hours rule |
| Postgres | One server | One small DB with a separate role | Low; connection pool capped (`connection_limit=5`) |

## 9. Backup, monitoring, rollback
- **Backup:** `pg_dump -Fc mts_staging > /var/backups/mts-staging/<date>.dump` before each migration; keep 3. This is separate from the prod backup cron, which is not changed.
- **Monitoring:**
  - `pm2 logs mts-staging` and the `/var/log/mts-staging` logs.
  - A health check `curl https://staging.mocktestseries.in/api/mobile/v1/config` after each deploy.
  - The PM2 memory cap restarts staging, never prod.
  - The prod watchdog cron is not changed. It watches only the prod app.
- **Rollback:**
  - Staging release: switch the symlink to the previous release and run `pm2 reload mts-staging`.
  - Database: `pg_restore --clean -d mts_staging <dump>`.
- **Full removal:**
  ```bash
  pm2 delete mts-staging && pm2 save
  rm /etc/nginx/sites-enabled/staging.mocktestseries.in && nginx -t && systemctl reload nginx
  certbot delete --cert-name staging.mocktestseries.in
  sudo -u postgres dropdb mts_staging && sudo -u postgres dropuser mts_staging
  rm -rf /var/www/mts-staging-*
  ```
  Then remove the DNS record. Production is unaffected at every step.

## 10. Security risks and mitigations
| Risk | Mitigation |
|---|---|
| Staging accidentally points at the prod DB | Separate role with no prod grants; deploy guard on the database name; `.env` written fresh, never copied |
| Prod secrets leak into staging | No prod keys copied; staging keys are separate and test-mode |
| Staging sessions or tokens accepted by prod | Different `AUTH_SECRET` and different mobile token keys |
| nginx mistake takes prod down | New file only; `nginx -t` before `reload`; rollback = remove the symlink and reload |
| Build OOM hurts prod (no swap) | Memory pre-check, heap capped at 3 GB, off-peak builds only |
| Public discovery | Basic auth on web pages, noindex, robots disallow |
| AI or SMS spend | Separate keys with hard caps or paused |

## 11. Production safety checks (run before and after; read-only)
- `readlink -f /var/www/mocktestseries-current` is unchanged (`3176c46…`).
- `pm2 jlist`: the `mocktestseries` restart count and uptime are unchanged (no reload).
- `curl -sI https://mocktestseries.in` returns 200, and `diff` of `/etc/nginx/sites-enabled/mocktestseries.in` before and after is empty.
- Prod DB: the `_prisma_migrations` row count is unchanged, with no new tables.
- `/etc/cron.d/mocktestseries-*` is unchanged.

## 12. Student journey test plan (preview APK on a real Android phone; iOS when available)
| # | Step | Pass criteria |
|---|---|---|
| 1 | Login (OTP per choice 5(i)/(ii)) | Session created; `/me` correct; relaunch keeps the session |
| 2 | Dashboard | Countdown, streak, MCQs, accuracy, weak topics shown; numbers equal the staging website dashboard for the same student |
| 3 | Exam selection | Switching RUHS MO and UPSC CMS changes tests and stats |
| 4 | Test series | Free vs Premium lock; Subject (count, topic); Live enroll |
| 5 | CBT | Answer, mark, clear, palette; airplane mode for 2 min, then reconnect: no answer lost; screen off 10 min (DEV-1): timer correct; kill and resume |
| 6 | Submit | One submit; double-tap safe; auto-submit at 0 |
| 7 | Results | Score and counts equal the website result page for the same attempt |
| 8 | Review | Formulas typeset (DEV-2), Hindi toggle, Match lists, Premium gate |
| 9 | Ask AI | One explanation within the capped key; the limit message appears after the quota |
| 10 | Cross-device | Start on web, finish on app (and the reverse); taken-over handling |
Evidence: screen recordings and logs in `/root/mts-evidence/mobile-dev/staging-e2e/`.

## 13. Files that would change
- **New:** `docs/STAGING_PLAN.md` (this file), `docs/staging/nginx-staging.conf`, `web/ops/deploy/mts-staging-deploy.sh`.
- **Edited:** `app/eas.json` (preview/development API URL).
- **Server (outside git):** `/etc/nginx/sites-available|enabled/staging.mocktestseries.in` (new), `/etc/nginx/.htpasswd-mts-staging` (new), `/var/www/mts-staging-*` (new), the PM2 process list (+1 app), and a new Postgres role and database. **No existing file or process is changed.**

## 14. Owner approvals needed (separately)
1. DNS A record. 2. Database + role creation. 3. Directories + build + `migrate deploy` on `mts_staging`. 4. PM2 start of `mts-staging`. 5. nginx site + certbot. 6. OTP choice (i)/(ii) and test-mode payment and AI keys. 7. The `eas.json` change + preview APK build (needs EXPO_TOKEN).
