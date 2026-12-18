#!/usr/bin/env bash
# Run one API package script against the VPS database, e.g.
#
#   deploy/scripts/api-task.sh migrate:legacy     apply SQL migrations
#   deploy/scripts/api-task.sh seed:rewards
#   deploy/scripts/api-task.sh migrate:check
#
# Migrations, seeders and cleanup scripts are explicit operations: deploy.sh
# never runs them.
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

main() {
  (( $# > 0 )) || die "usage: $0 <api package script> [args...]"
  require_files .env env/api.env
  log "building the API tools image"
  dc --profile tools build api-tasks
  log "running: pnpm $*"
  dc --profile tools run --rm api-tasks "$@"
}

main "$@"
exit
