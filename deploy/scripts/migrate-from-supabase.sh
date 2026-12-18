#!/usr/bin/env bash
# Copy EduLearn's app data from the Supabase Postgres database into the VPS
# Postgres, then compare row counts table by table.
#
#   SUPABASE_DB_URL='postgresql://...' deploy/scripts/migrate-from-supabase.sh [--force] [--yes]
#
# Without SUPABASE_DB_URL the script asks for it (input hidden). Use the
# Supabase "Session pooler" connection string (port 5432): the direct
# db.<ref>.supabase.co host is IPv6-only and Docker containers have no IPv6
# by default. Do not use the transaction pooler (port 6543).
#
# Only the app's schemas are copied (DUMP_SCHEMAS, default "public drizzle").
# Supabase Auth and Storage stay on Supabase, so keep that project running.
# Row-level security policies are left out: they exist for Supabase's
# anon/authenticated API roles and often call auth.uid(), which does not
# exist here. The API connects as the table owner and never used them.
#
# --force  replace data already in the VPS database
# --yes    skip the confirmation prompts
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# Prints "schema.table<TAB>rows" for every table in $schemas, sorted.
ROW_COUNT_SQL="$(cat <<'SQL'
SELECT n.nspname || '.' || c.relname,
       (xpath('/row/c/text()', query_to_xml(
          format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname),
          false, true, '')))[1]::text
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p')
  AND n.nspname = ANY (string_to_array(:'schemas', ' '))
ORDER BY 1;
SQL
)"

main() {
  local arg restore_args=() schemas schema_args=() ts out
  for arg in "$@"; do
    case "$arg" in
      --force) restore_args+=(--force) ;;
      --yes) export ASSUME_YES=1 ;;
      -h|--help) sed -n '2,23p' "${BASH_SOURCE[0]}"; exit 0 ;;
      *) die "unknown argument: $arg" ;;
    esac
  done
  require_files .env

  if [[ -z "${SUPABASE_DB_URL:-}" ]]; then
    read -r -s -p "Supabase session pooler connection string: " SUPABASE_DB_URL
    echo
  fi
  [[ "$SUPABASE_DB_URL" == postgres://* || "$SUPABASE_DB_URL" == postgresql://* ]] \
    || die "SUPABASE_DB_URL must be a postgres:// connection string"
  export SUPABASE_DB_URL

  schemas="${DUMP_SCHEMAS:-public drizzle}"
  for arg in $schemas; do schema_args+=(--schema="$arg"); done

  cat <<EOF

This copies the schemas [$schemas] from Supabase into the VPS database.
Writes made to Supabase after the dump starts are NOT copied: stop the old
API (or put it in maintenance) before continuing.

EOF
  confirm "Continue?" || die "aborted"

  mkdir -p "$DEPLOY_DIR/backups"
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  out="$DEPLOY_DIR/backups/supabase-$ts.dump"

  log "dumping from Supabase"
  # The URL travels as an env var so it never shows up in `ps` or `docker inspect` args.
  docker run --rm -e SUPABASE_DB_URL "$PG_IMAGE" \
    sh -c 'exec pg_dump --dbname="$SUPABASE_DB_URL" "$@"' pg_dump \
    --format=custom --no-owner --no-privileges "${schema_args[@]}" > "$out.partial"
  mv "$out.partial" "$out"
  chmod 600 "$out"
  log "dump saved to $out ($(du -h "$out" | cut -f1))"

  log "RLS policies in the dump (not restored):"
  docker run --rm -i "$PG_IMAGE" pg_restore --list < "$out" \
    | grep ' POLICY ' | awk '{print "  " $5 "." $6 ": " $7}' || echo "  none"

  "$DEPLOY_DIR/scripts/db-restore.sh" "$out" --skip-policies "${restore_args[@]}"

  log "comparing row counts"
  local src dst
  src="$(mktemp)"; dst="$(mktemp)"
  trap 'rm -f "$src" "$dst"' RETURN
  docker run --rm -i -e SUPABASE_DB_URL "$PG_IMAGE" \
    sh -c 'exec psql "$SUPABASE_DB_URL" "$@"' psql -X -A -t -F $'\t' -v ON_ERROR_STOP=1 -v schemas="$schemas" \
    <<<"$ROW_COUNT_SQL" > "$src"
  psql_local -A -t -F $'\t' -v schemas="$schemas" <<<"$ROW_COUNT_SQL" > "$dst"

  if diff -u --label supabase --label vps "$src" "$dst"; then
    log "all $(wc -l < "$dst" | tr -d ' ') tables match"
  else
    die "row counts differ (see diff above). If Supabase was still taking writes, stop them and rerun with --force."
  fi
}

main "$@"
exit
