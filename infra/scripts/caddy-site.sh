#!/usr/bin/env bash
# Add, replace or remove edulearn's site block in the shared proxy's
# Caddyfile. Run as root on the VPS:
#
#   infra/scripts/caddy-site.sh check     validate the Caddyfile with the block, change nothing
#   infra/scripts/caddy-site.sh apply     add or update the block, then reload Caddy
#   infra/scripts/caddy-site.sh remove    take the block out, then reload Caddy
#
# The block (infra/caddy/edulearn.caddy) sits between BEGIN/END markers so
# it can be replaced in place. Before any change the Caddyfile is backed up,
# and the other tenant's sites must answer the same way before and after. If
# validation, the reload or a health check fails, the backup is restored.
#
# Settings: CADDYFILE (/opt/oren/Caddyfile), CADDY_CONTAINER (oren-caddy-1),
# BACKUP_DIR (/opt/oren/backups), HEALTH_URLS (space-separated URLs).
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }

action="${1:-check}"
block="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/caddy/edulearn.caddy"
caddyfile="${CADDYFILE:-/opt/oren/Caddyfile}"
container="${CADDY_CONTAINER:-oren-caddy-1}"
backup_dir="${BACKUP_DIR:-/opt/oren/backups}"
read -r -a health_urls <<<"${HEALTH_URLS:-https://oren.finance/ https://api.oren.finance/api/health https://admin.oren.finance/ https://docs.oren.finance/ https://www.oren.finance/}"
begin='# BEGIN edulearn (infra/caddy/edulearn.caddy in the edulearn repo)'
end='# END edulearn'
# Any BEGIN line counts, so blocks written under an older marker text are
# replaced too.
log() { printf '==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

[[ -f "$block" && -f "$caddyfile" ]] || die "missing $block or $caddyfile"

# Status codes of the other tenant's sites, one per URL.
health() {
  local url
  for url in "${health_urls[@]}"; do
    printf '%s %s\n' "$url" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$url" || true)"
  done
}

# Prints the Caddyfile without our block, plus the block if $1 is "with".
render() {
  awk -v e="$end" 'index($0, "# BEGIN edulearn") == 1 { skip = 1; next } $0 == e { skip = 0; next } !skip' "$caddyfile" \
    | sed -e :a -e '/^\n*$/{$d;N;ba' -e '}'
  if [[ "$1" == with ]]; then
    printf '\n%s\n' "$begin"
    cat "$block"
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

log "health before"
before="$(health)"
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
after="$(health)"
printf '%s\n' "$after"
[[ "$after" == "$before" ]] || restore "the other tenant's sites answer differently after the reload"
log "done ($action)"
