#!/usr/bin/env bash
# STAGING ONLY: build a release of <sha> into /var/www/mts-staging-releases/<sha>, migrate the
# mts_staging database (strict guard), and switch /var/www/mts-staging-current.
# Never touches production paths, the production database, nginx or the production PM2 app.
# Usage: mts-staging-deploy.sh <full sha> [--no-switch]
# After the first `pm2 start` (S5), reload with: pm2 reload mts-staging
set -euo pipefail
SHA=${1:?usage: mts-staging-deploy.sh <full sha>}
REPO=/root/mts-worktrees/mobile-app
BASE=/var/www/mts-staging-releases
SHARED=/var/www/mts-staging-shared
CURRENT=/var/www/mts-staging-current
LOG=/var/log/mts-staging
R=$BASE/$SHA
# QA25-F1: prisma/next prefer an inherited DATABASE_URL over .env, so drop it and export the guarded one.
unset DATABASE_URL
log() { echo "[staging-deploy $(date -u +%T)] $*"; }
die() { log "ABORT: $*"; exit 1; }

[[ $SHA =~ ^[0-9a-f]{40}$ ]] || die "need a full 40-char sha"
[ -e "$R" ] && die "$R exists (remove it if it is a failed, non-current build)"
[ -f "$SHARED/.env" ] || die "missing $SHARED/.env"

# Strict database guard: user, host and database must all be the staging ones, checked from the
# URL and from a live connection. Runs before every migration or seed.
db_guard() {
  local url; url=$(grep '^DATABASE_URL=' "$SHARED/.env" | cut -d= -f2-)
  node -e '
    const u = new URL(process.argv[1]);
    const ok = u.search === "" && u.username === "mts_staging" && ["127.0.0.1", "localhost"].includes(u.hostname)
      && u.pathname === "/mts_staging";
    if (!ok) { console.error("db guard: URL is not mts_staging@localhost/mts_staging"); process.exit(1); }
  ' "$url" || die "database URL guard failed"
  local live; live=$(psql "$url" -Atc "select current_user||'@'||host(inet_server_addr())||'/'||current_database()") || die "cannot connect"
  [ "$live" = "mts_staging@127.0.0.1/mts_staging" ] || die "live guard got '$live'"
  log "db guard OK: $live"
  export DATABASE_URL="$url"
}
db_guard

log "extracting $SHA"
mkdir -p "$R"
git -C "$REPO" archive "$SHA:web" | tar -x -C "$R"
git -C "$REPO" archive --prefix=packages/ "$SHA:packages" | tar -x -C "$R"
ln -s "$SHARED/.env" "$R/.env"
# The tracked public/storage symlink targets PRODUCTION storage: replace it with staging storage.
rm -f "$R/public/storage"
ln -s "$SHARED/storage" "$R/public/storage"
[ "$(readlink -f "$R/public/storage")" = "$SHARED/storage" ] || die "storage link not staging"

log "npm ci + prisma generate"
(cd "$R" && env -u NODE_ENV npm ci --no-audit --no-fund >"$LOG/npm-$SHA.log" 2>&1 && npx prisma generate >/dev/null 2>&1)

# npm ci briefly holds memory: wait up to 90 s for it to come back before deciding.
for _ in $(seq 1 18); do
  avail=$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)
  [ "$avail" -gt 4000 ] && break
  sleep 5
done
[ "$avail" -gt 4000 ] || die "MemAvailable ${avail} MB <= 4000 MB; retry off-peak"
# Migrate BEFORE the build: static generation reads the database (a fresh staging DB has no tables).
db_guard
pg_dump -Fc "$(grep '^DATABASE_URL=' "$SHARED/.env" | cut -d= -f2-)" > "/var/backups/mts-staging/pre-$SHA-$(date -u +%Y%m%dT%H%M%S).dump"
ls -1t /var/backups/mts-staging/*.dump | tail -n +4 | xargs -r rm --   # keep the newest 3 staging dumps
log "prisma migrate deploy (mts_staging)"
(cd "$R" && npx prisma migrate deploy >"$LOG/migrate-$SHA.log" 2>&1) || die "migrate failed: $LOG/migrate-$SHA.log"

log "building (MemAvailable ${avail} MB)"
ACTIONS_KEY=$(cd "$R" && node -e '
require("dotenv").config({ path: ".env", quiet: true });
const s = process.env.AUTH_SECRET; if (!s) process.exit(1);
process.stdout.write(require("crypto").createHmac("sha256", s).update("mts-server-actions-key-v1").digest("base64"));
') || die "cannot derive server actions key"
(cd "$R" && NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="$ACTIONS_KEY" NODE_OPTIONS="--max-old-space-size=3584" npx next build >"$LOG/build-$SHA.log" 2>&1) \
  || die "build failed: $LOG/build-$SHA.log"


if [ "${2:-}" != "--no-switch" ]; then
  ln -sfn "$R" "$CURRENT"
  log "current -> $(readlink -f "$CURRENT")"
fi
log "done"
