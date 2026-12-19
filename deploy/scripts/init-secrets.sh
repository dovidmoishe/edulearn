#!/usr/bin/env bash
# Create the env files on the VPS (as the edulearn user) and generate the
# secrets that belong to this deployment alone. Never prints a value.
#
#   deploy/scripts/init-secrets.sh
#
# Creates deploy/.env and deploy/env/{api,web,admin}.env from their examples
# when missing (mode 0600), then fills these if they are empty:
#   POSTGRES_PASSWORD  (deploy/.env)
#   SESSION_SECRET     (env/admin.env)
# Values shared with other systems (Supabase keys, ENCRYPTION_KEY, API keys
# the mobile app ships with, third-party keys) must be copied from the current
# production settings; see deploy/README.md. Rerunning never overwrites a
# value that is already set.
set -Eeuo pipefail
DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
umask 077
(( EUID != 0 )) || { echo "run as the edulearn user, not root" >&2; exit 1; }

ensure_file() {
  local target="$DEPLOY_DIR/$1" example="$DEPLOY_DIR/$1.example"
  [[ "$1" == .env ]] && example="$DEPLOY_DIR/.env.example"
  if [[ ! -f "$target" ]]; then
    cp "$example" "$target"
    echo "created deploy/$1"
  fi
  chmod 0600 "$target"
}

# Sets KEY=value only where the file has `KEY=` with nothing after it.
fill_if_empty() {
  local file="$DEPLOY_DIR/$1" key="$2" value tmp
  if grep -Eq "^$key=.+" "$file"; then
    echo "kept $key in deploy/$1"
    return
  fi
  value="$(openssl rand -hex 32)"
  tmp="$(mktemp "$file.XXXXXX")"
  if grep -q "^$key=" "$file"; then
    KEY="$key" VALUE="$value" awk '$0 == ENVIRON["KEY"] "=" { print ENVIRON["KEY"] "=" ENVIRON["VALUE"]; next } { print }' "$file" > "$tmp"
  else
    { cat "$file"; printf '%s=%s\n' "$key" "$value"; } > "$tmp"
  fi
  mv "$tmp" "$file"
  echo "generated $key in deploy/$1"
}

ensure_file .env
ensure_file env/api.env
ensure_file env/web.env
ensure_file env/admin.env
fill_if_empty .env POSTGRES_PASSWORD
fill_if_empty env/admin.env SESSION_SECRET

missing="$(grep -lE '^[A-Z0-9_]+=$' "$DEPLOY_DIR"/env/*.env 2>/dev/null || true)"
if [[ -n "$missing" ]]; then
  echo "still empty (copy them from the current production settings):"
  grep -HE '^[A-Z0-9_]+=$' "$DEPLOY_DIR"/env/*.env | sed -E "s#^$DEPLOY_DIR/##; s/=$//; s/^/  /"
fi
