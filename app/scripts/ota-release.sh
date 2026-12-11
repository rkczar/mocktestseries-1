#!/usr/bin/env bash
# MockTestSeries mobile OTA releases (EAS Update). Run from app/. Never touches the website (web/) or its deploy.
# Guide: ../docs/MOBILE_OTA_UPDATE_GUIDE.md
#
#   scripts/ota-release.sh check                       lint + types + tests + runtime (fingerprint) per platform
#   scripts/ota-release.sh publish "<message>" [pct]   check, then publish the current commit to "production" (default 10 %)
#   scripts/ota-release.sh rollout <groupId> <pct>     widen a production rollout (1–100)
#   scripts/ota-release.sh rollback <groupId>          production: republish the group before <groupId>
#   scripts/ota-release.sh rollback-embedded           production: everyone back to the code in their store build
#   scripts/ota-release.sh list [channel]              recent update groups (default: production)
#
# Every publishing command (publish/rollout/rollback*) refuses to run unless CONFIRM_PRODUCTION=I_APPROVE
# is set: the owner's explicit approval, every time. There is no staging channel (owner 2026-12-11):
# publish starts as a partial rollout; test on a preview APK (same channel), then widen with rollout.
set -euo pipefail
cd "$(dirname "$0")/.."

EAS=(npx --yes eas-cli@^28)
die() { echo "ota-release: $*" >&2; exit 1; }
need_approval() { [[ "${CONFIRM_PRODUCTION:-}" == "I_APPROVE" ]] || die "publishing needs CONFIRM_PRODUCTION=I_APPROVE (owner approval)"; }
need_pct() { [[ "$1" =~ ^[0-9]+$ ]] && (( $1 >= 1 && $1 <= 100 )) || die "percentage must be 1–100, got '$1'"; }

runtime_of() { npx expo-updates runtimeversion:resolve --platform "$1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).runtimeVersion))'; }
runtime() { for p in android ios; do echo "$p runtime: $(runtime_of "$p")"; done; }

check() {
  [[ -z "$(git status --porcelain -- .)" ]] || die "app/ has uncommitted changes: an OTA must match a commit"
  npx tsc --noEmit
  CI=1 npx expo lint
  npx jest --maxWorkers=2
  runtime
  echo "Only store builds with the SAME runtime receive this update. A different runtime than the live"
  echo "builds (eas build:list) means a native change: ship a new store build instead (see the guide)."
}

cmd="${1:-}"; shift || true
case "$cmd" in
  check) check ;;
  publish)
    msg="${1:-}"; pct="${2:-10}"; [[ -n "$msg" ]] || die 'usage: publish "<message>" [pct]'
    need_pct "$pct"; need_approval
    check
    "${EAS[@]}" update --channel production --environment production --rollout-percentage "$pct" \
      -m "$msg ($(git rev-parse --short HEAD))" --non-interactive
    echo "Open a preview APK, verify login, tests, a full CBT attempt and submit, then widen with: rollout <groupId> 100"
    ;;
  rollout)
    group="${1:-}"; pct="${2:-}"; [[ -n "$group" ]] || die "usage: rollout <groupId> <pct>"
    need_pct "$pct"; need_approval
    "${EAS[@]}" update:edit "$group" --rollout-percentage "$pct" --non-interactive
    ;;
  rollback)
    group="${1:-}"; [[ -n "$group" ]] || die "usage: rollback <groupId>"
    need_approval
    "${EAS[@]}" update:rollback "$group" -m "Rollback of $group" --force-end-active-rollout --non-interactive
    ;;
  rollback-embedded)
    # Non-interactive eas-cli needs an explicit runtime, and runtimes are per-platform fingerprints:
    # run from the commit the live store builds were made from (compare with `eas build:list`).
    need_approval
    for p in android ios; do
      rt="$(runtime_of "$p")"; [[ -n "$rt" ]] || die "could not resolve the $p runtime"
      "${EAS[@]}" update:roll-back-to-embedded --channel production --platform "$p" --runtime-version "$rt" \
        --message "Roll back to store build" --force-end-active-rollout --non-interactive
    done
    ;;
  list) "${EAS[@]}" update:list --branch "${1:-production}" --limit 10 --non-interactive ;;
  *) sed -n '2,13p' "$0"; exit 1 ;;
esac
