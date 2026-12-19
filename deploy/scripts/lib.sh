# Shared helpers for the deploy scripts. Source it; do not run it.
# shellcheck shell=bash
# shellcheck disable=SC2034  # variables are used by the scripts that source this

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_DIR="$(cd "$DEPLOY_DIR/.." && pwd)"
# Must match the postgres image in compose.yaml so dump and restore versions agree.
PG_IMAGE="postgres:17-bookworm"
# admin runs only when deploy/.env enables its compose profile.
APP_SERVICES=(api web)
if grep -Eq '^COMPOSE_PROFILES=.*\badmin\b' "$DEPLOY_DIR/.env" 2>/dev/null; then
  APP_SERVICES+=(admin)
fi

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mwarning:\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

dc() {
  docker compose --project-directory "$DEPLOY_DIR" -f "$DEPLOY_DIR/compose.yaml" "$@"
}

# The stack runs only in the edulearn user's rootless Docker daemon. Never as
# root and never through the host's root daemon, which belongs to another
# tenant.
(( EUID != 0 )) || die "run as the edulearn user, not root"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$EUID}"
export DOCKER_HOST="unix://$XDG_RUNTIME_DIR/docker.sock"
unset DOCKER_CONTEXT
[[ -S "$XDG_RUNTIME_DIR/docker.sock" ]] \
  || die "no rootless Docker socket at $XDG_RUNTIME_DIR/docker.sock (systemctl --user start docker)"
[[ "$(docker info -f '{{.SecurityOptions}}' 2>/dev/null)" == *rootless* ]] \
  || die "the Docker daemon at $DOCKER_HOST is not rootless; refusing to continue"

# Where edulearn publishes its ports: written by host-setup.sh as root.
NETWORK_ENV="${EDULEARN_NETWORK_ENV:-/etc/edulearn/network.env}"
[[ -r "$NETWORK_ENV" ]] || die "missing $NETWORK_ENV (run deploy/scripts/host-setup.sh as root)"
BIND_ADDR="$(sed -n 's/^BIND_ADDR=//p' "$NETWORK_ENV")"
[[ "$BIND_ADDR" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ && "$BIND_ADDR" != 0.0.0.0 ]] \
  || die "BIND_ADDR in $NETWORK_ENV must be one specific IPv4 address"
export BIND_ADDR

require_files() {
  local f
  for f in "$@"; do
    [[ -f "$DEPLOY_DIR/$f" ]] || die "missing deploy/$f (copy deploy/$f.example and fill it in)"
  done
}

# Run SQL from stdin against the stack's Postgres as the configured user.
psql_local() {
  # shellcheck disable=SC2016  # expanded by the shell inside the container
  dc exec -T postgres sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' psql "$@"
}

wait_healthy() {
  local timeout="${WAIT_TIMEOUT:-240}" svc id status deadline
  deadline=$((SECONDS + timeout))
  for svc in "$@"; do
    id="$(dc ps -q "$svc")"
    [[ -n "$id" ]] || die "service $svc is not running"
    while :; do
      status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id")"
      case "$status" in
        healthy|running) log "$svc is $status"; break ;;
        unhealthy|exited|dead)
          dc logs --tail 80 "$svc" >&2 || true
          die "$svc is $status" ;;
      esac
      if (( SECONDS >= deadline )); then
        dc logs --tail 80 "$svc" >&2 || true
        die "timed out waiting for $svc (last status: $status)"
      fi
      sleep 3
    done
  done
}

confirm() {
  local reply
  [[ "${ASSUME_YES:-0}" == 1 ]] && return 0
  read -r -p "$1 [y/N] " reply
  [[ "$reply" == [yY] || "$reply" == [yY][eE][sS] ]]
}
