#!/usr/bin/env bash
# MockTestSeries mobile OTA releases (EAS Update). Run from app/. Never touches the website (web/) or its deploy.
# Guide: ../docs/MOBILE_OTA_UPDATE_GUIDE.md
#
#   scripts/ota-release.sh check                       lint + types + tests + runtime (fingerprint) per platform
#   scripts/ota-release.sh staging "<message>"         check, then publish the current commit to channel "staging"
#   scripts/ota-release.sh promote <groupId> [pct]     republish a TESTED staging group to "production" (default 10 %)
#   scripts/ota-release.sh rollout <groupId> <pct>     widen a production rollout (1–100)
#   scripts/ota-release.sh rollback <groupId>          production: republish the group before <groupId>
#   scripts/ota-release.sh rollback-embedded           production: everyone back to the code in their store build
#   scripts/ota-release.sh list [channel]              recent update groups (default: production)
#
# Every publishing command (staging/promote/rollout/rollback*) refuses to run unless CONFIRM_PRODUCTION=I_APPROVE
# is set: the owner's explicit approval, every time (a staging publish is a deploy to testers too).
# There is no command that publishes source straight to production; promote only republishes a group
# taken from `list staging`.
set -euo pipefail
cd "$(dirname "$0")/.."

EAS=(npx --yes eas-cli@^28)
die() { echo "ota-release: $*" >&2; exit 1; }
need_approval() { [[ "${CONFIRM_PRODUCTION:-}" == "I_APPROVE" ]] || die "publishing needs CONFIRM_PRODUCTION=I_APPROVE (owner approval)"; }
need_pct() { [[ "$1" =~ ^[0-9]+$ ]] && (( $1 >= 1 && $1 <= 100 )) || die "percentage must be 1–100, got '$1'"; }

runtime_of() { npx expo-updates runtimeversion:resolve --platform "$1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).runtimeVersion))'; }
runtime() { for p in android ios; do echo "$p runtime: $(runtime_of "$p")"; done; }

check() {
  # The fingerprint includes updates.url/enabled: without the real project id it would not match the builds.
  [[ -n "${EAS_PROJECT_ID:-}" ]] || die "EAS_PROJECT_ID is not set (needed for the real runtime fingerprint)"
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
  staging)
    msg="${1:-}"; [[ -n "$msg" ]] || die 'usage: staging "<message>"'
    need_approval
    check
    "${EAS[@]}" update --channel staging --environment preview -m "$msg ($(git rev-parse --short HEAD))" --non-interactive
    echo "Install/open a staging (preview) build, verify login, tests, a full CBT attempt and submit, then promote the group id above."
    ;;
  promote)
    group="${1:-}"; pct="${2:-10}"; [[ -n "$group" ]] || die "usage: promote <groupId> [pct]"
    need_pct "$pct"; need_approval
    "${EAS[@]}" update:republish --group "$group" --destination-channel production --rollout-percentage "$pct" \
      -m "Promoted from staging group $group" --non-interactive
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
    [[ -n "${EAS_PROJECT_ID:-}" ]] || die "EAS_PROJECT_ID is not set (needed for the real runtime fingerprint)"
    for p in android ios; do
      rt="$(runtime_of "$p")"; [[ -n "$rt" ]] || die "could not resolve the $p runtime"
      "${EAS[@]}" update:roll-back-to-embedded --channel production --platform "$p" --runtime-version "$rt" \
        --message "Roll back to store build" --force-end-active-rollout --non-interactive
    done
    ;;
  list) "${EAS[@]}" update:list --branch "${1:-production}" --limit 10 --non-interactive ;;
  *) sed -n '2,16p' "$0"; exit 1 ;;
esac
