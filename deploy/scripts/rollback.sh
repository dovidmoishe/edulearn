#!/usr/bin/env bash
# Restart web, admin and api on the images that were live before the last
# deploy. Database changes are not rolled back.
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

main() {
  local svc
  for svc in "${APP_SERVICES[@]}"; do
    docker image inspect "edulearn-$svc:previous" >/dev/null 2>&1 \
      || die "no previous image for $svc"
  done
  for svc in "${APP_SERVICES[@]}"; do
    docker tag "edulearn-$svc:previous" "edulearn-$svc:latest"
  done
  log "restarting on the previous images"
  dc up -d --no-build "${APP_SERVICES[@]}"
  wait_healthy "${APP_SERVICES[@]}"
  for svc in "${APP_SERVICES[@]}"; do
    docker tag "edulearn-$svc:previous" "edulearn-$svc:deployed"
  done
  log "rolled back; the git checkout is unchanged"
}

main "$@"
exit
