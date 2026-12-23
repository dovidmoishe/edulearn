#!/usr/bin/env bash
# Add, replace or remove edulearn's site block in the Caddyfile of the host's
# reverse proxy (Caddy running in a Docker container). Run as root:
#
#   infra/scripts/caddy-site.sh check     validate the Caddyfile with the block, change nothing
#   infra/scripts/caddy-site.sh apply     add or update the block, then reload Caddy
#   infra/scripts/caddy-site.sh remove    take the block out, then reload Caddy
#
# The block (infra/caddy/edulearn.caddy) sits between BEGIN/END markers so it
# can be replaced in place. Its {$BIND_ADDR} is filled in from
# /etc/edulearn/network.env (written by host-setup.sh). Before any change the
# Caddyfile is backed up and the watched sites are recorded; if validation,
# the reload or a watched site's answer changes, the backup is restored.
#
# Settings come from the environment or from /etc/edulearn/host.env
# (KEY=value lines, root-owned, outside the repository; EDULEARN_HOST_ENV
# overrides the path). The environment wins.
#   CADDYFILE         required: the proxy's Caddyfile on the host (bind-mounted
#                     into the container as /etc/caddy/Caddyfile)
#   CADDY_CONTAINER   required: name of the proxy container
#   CADDY_BACKUP_DIR  where Caddyfile backups go (default /var/backups/edulearn-caddy)
#   HEALTH_URLS       other sites served by the same proxy (space-separated);
#                     each must answer the same before and after a change
#   EDULEARN_URLS     edulearn's own sites (default https://edulearn.fun/
#                     https://api.edulearn.fun/health); compared too when an
#                     existing block is updated, otherwise only reported
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }

log() { printf '==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

host_env="${EDULEARN_HOST_ENV:-/etc/edulearn/host.env}"
network_env="${EDULEARN_NETWORK_ENV:-/etc/edulearn/network.env}"
# setting NAME FILE: $NAME from the environment, else the last NAME= line in FILE.
setting() {
  if [[ -n "${!1:-}" ]]; then
    printf '%s' "${!1}"
  elif [[ -r "$2" ]]; then
    sed -nE "s/^$1=//p" "$2" | tail -1 | sed -E "s/^\"(.*)\"$/\1/; s/^'(.*)'$/\1/"
  fi
}

action="${1:-check}"
block="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/caddy/edulearn.caddy"
caddyfile="$(setting CADDYFILE "$host_env")"
container="$(setting CADDY_CONTAINER "$host_env")"
backup_dir="$(setting CADDY_BACKUP_DIR "$host_env")"
backup_dir="${backup_dir:-/var/backups/edulearn-caddy}"
read -r -a watch_urls <<<"$(setting HEALTH_URLS "$host_env")"
own="$(setting EDULEARN_URLS "$host_env")"
read -r -a own_urls <<<"${own:-https://edulearn.fun/ https://api.edulearn.fun/health}"
bind_addr="$(setting BIND_ADDR "$network_env")"
begin='# BEGIN edulearn (infra/caddy/edulearn.caddy in the edulearn repo)'
end='# END edulearn'

missing=()
[[ -n "$caddyfile" ]] || missing+=(CADDYFILE)
[[ -n "$container" ]] || missing+=(CADDY_CONTAINER)
(( ${#missing[@]} == 0 )) || die "set ${missing[*]} in the environment or in $host_env"
[[ "$bind_addr" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ && "$bind_addr" != 0.0.0.0 ]] \
  || die "no BIND_ADDR in $network_env (run infra/scripts/host-setup.sh first)"
[[ -f "$block" ]] || die "missing $block"
[[ -f "$caddyfile" ]] || die "CADDYFILE $caddyfile does not exist"
(( ${#watch_urls[@]} )) || log "warning: HEALTH_URLS is empty; no other site is watched"

# Status codes, one "url code" line per URL given.
health() {
  local url
  for url in "$@"; do
    printf '%s %s\n' "$url" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$url" || true)"
  done
}

# Prints the Caddyfile without our block, plus the block if $1 is "with".
# Any BEGIN line counts, so a block written under older marker text is
# replaced too.
render() {
  awk -v e="$end" 'index($0, "# BEGIN edulearn") == 1 { skip = 1; next } $0 == e { skip = 0; next } !skip' "$caddyfile" \
    | sed -e :a -e '/^\n*$/{$d;N;ba' -e '}'
  if [[ "$1" == with ]]; then
    printf '\n%s\n' "$begin"
    sed "s/{\\\$BIND_ADDR}/$bind_addr/g" "$block"
    printf '%s\n' "$end"
  fi
}

# Validates candidate content with the proxy's own image, environment and
# imports, in a throwaway container: nothing in the live one changes.
validate() {
  local candidate="$1" image env_args=() mounts=()
  image="$(docker inspect -f '{{.Config.Image}}' "$container")"
  while IFS= read -r kv; do env_args+=(-e "$kv"); done \
    < <(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$container" | grep -E '^[A-Z_]*DOMAIN[A-Z_]*=' || true)
  while IFS='|' read -r src dst; do
    [[ -z "$src" || -z "$dst" || "$dst" == /etc/caddy/Caddyfile || "$dst" == /data || "$dst" == /config ]] && continue
    mounts+=(-v "$src:$dst:ro")
  done < <(docker inspect -f '{{range .Mounts}}{{if eq .Type "bind"}}{{.Source}}|{{.Destination}}{{println}}{{end}}{{end}}' "$container")
  docker run --rm --network none "${env_args[@]}" "${mounts[@]}" -v "$candidate:/etc/caddy/Caddyfile:ro" \
    "$image" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
}

case "$action" in
  check|apply) mode=with ;;
  remove) mode=without ;;
  *) die "usage: $0 check|apply|remove" ;;
esac

candidate="$(mktemp)"
trap 'rm -f "$candidate"' EXIT
render "$mode" > "$candidate"
chmod 0644 "$candidate"
log "validating the Caddyfile $mode the edulearn block"
validate "$candidate" || die "the candidate Caddyfile does not validate; nothing changed"
log "valid"
[[ "$action" == check ]] && exit 0

if cmp -s "$candidate" "$caddyfile"; then
  log "the Caddyfile already matches; nothing to do"
  exit 0
fi

# edulearn's own sites only stay the same when an existing block is updated.
compared=("${watch_urls[@]}")
if [[ "$action" == apply ]] && grep -q '^# BEGIN edulearn' "$caddyfile"; then
  compared+=("${own_urls[@]}")
fi
log "health before"
before="$(health "${compared[@]}")"
printf '%s\n' "$before"

install -d -m 0750 "$backup_dir"
backup="$backup_dir/Caddyfile.pre-edulearn-$(date -u +%Y%m%dT%H%M%SZ)"
cp -p "$caddyfile" "$backup"
log "backup: $backup"

restore() {
  log "restoring $backup"
  cat "$backup" > "$caddyfile"
  docker exec "$container" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile || true
  die "$1"
}

# Write in place: the file is bind-mounted, so its inode must not change.
cat "$candidate" > "$caddyfile"
docker exec "$container" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null \
  || restore "validation inside $container failed"
docker exec "$container" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile \
  || restore "caddy reload failed"
sleep 3

log "health after"
after="$(health "${compared[@]}")"
printf '%s\n' "$after"
[[ "$after" == "$before" ]] || restore "a watched site answers differently after the reload"
if [[ "$action" == apply ]]; then
  log "edulearn's sites"
  health "${own_urls[@]}"
fi
log "done ($action)"
