#!/usr/bin/env bash
# Build and start the whole EduLearn stack on this VPS.
#
#   deploy/scripts/deploy.sh             deploy the latest origin/main
#   deploy/scripts/deploy.sh <ref>       deploy a branch, tag or commit
#   deploy/scripts/deploy.sh --no-pull   deploy the current checkout as-is
#
# Database migrations are never run here; see deploy/scripts/api-task.sh.
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

main() {
  local ref="main" pull=1 commit svc
  case "${1:-}" in
    --no-pull) pull=0 ;;
    -h|--help) sed -n '2,8p' "${BASH_SOURCE[0]}"; exit 0 ;;
    "") ;;
    *) ref="$1" ;;
  esac

  require_files .env env/api.env env/web.env env/admin.env
  command -v docker >/dev/null || die "docker is not installed (run deploy/scripts/bootstrap-vps.sh)"

  if (( pull )); then
    if ! git -C "$REPO_DIR" diff --quiet || ! git -C "$REPO_DIR" diff --cached --quiet; then
      die "the checkout has uncommitted changes; commit or stash them first"
    fi
    log "fetching origin"
    git -C "$REPO_DIR" fetch --prune --tags origin
    if commit="$(git -C "$REPO_DIR" rev-parse --verify --quiet "origin/$ref^{commit}")"; then :
    elif commit="$(git -C "$REPO_DIR" rev-parse --verify --quiet "$ref^{commit}")"; then :
    else die "unknown ref: $ref"
    fi
    git -C "$REPO_DIR" checkout --quiet --detach "$commit"
  fi
  commit="$(git -C "$REPO_DIR" rev-parse --short HEAD)"
  log "deploying $commit"

  # Secret file contents do not invalidate the build cache, so pass a hash.
  WEB_ENV_HASH="$(sha256sum "$DEPLOY_DIR/env/web.env" | cut -d' ' -f1)"
  ADMIN_ENV_HASH="$(sha256sum "$DEPLOY_DIR/env/admin.env" | cut -d' ' -f1)"
  export WEB_ENV_HASH ADMIN_ENV_HASH

  # One at a time: a Next.js build can use several GB of memory.
  for svc in "${APP_SERVICES[@]}"; do
    log "building $svc"
    dc build "$svc"
  done

  # Keep the last healthy images for rollback.sh, now that new ones are about
  # to go live. Not :latest: after a failed deploy it can hold a build that
  # never ran.
  for svc in "${APP_SERVICES[@]}"; do
    if docker image inspect "edulearn-$svc:deployed" >/dev/null 2>&1; then
      docker tag "edulearn-$svc:deployed" "edulearn-$svc:previous"
    fi
  done

  log "starting the stack"
  dc up -d --remove-orphans
  wait_healthy postgres redis "${APP_SERVICES[@]}" caddy
  for svc in "${APP_SERVICES[@]}"; do
    docker tag "edulearn-$svc:latest" "edulearn-$svc:deployed"
  done

  docker image prune -f >/dev/null
  log "deployed $commit"
}

main "$@"
exit
