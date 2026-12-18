#!/usr/bin/env bash
# Restore a pg_dump custom-format file into the stack's Postgres.
#
#   deploy/scripts/db-restore.sh <file.dump>           into an empty database
#   deploy/scripts/db-restore.sh <file.dump> --force   replace existing data
#
# Options: --force, --yes (skip the prompt), --skip-policies (leave out RLS
# policies; migrate-from-supabase.sh uses this).
#
# Works with the Supabase export from migrate-from-supabase.sh and with the
# nightly dumps in deploy/backups/. The restore is one transaction: if any
# statement fails, nothing is changed.
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

main() {
  local file="" force=0 skip_policies=0 arg existing
  for arg in "$@"; do
    case "$arg" in
      --force) force=1 ;;
      --yes) export ASSUME_YES=1 ;;
      --skip-policies) skip_policies=1 ;;
      -h|--help) sed -n '2,13p' "${BASH_SOURCE[0]}"; exit 0 ;;
      *) file="$arg" ;;
    esac
  done
  [[ -n "$file" ]] || die "usage: $0 <file.dump> [--force]"
  [[ -f "$file" ]] || die "no such file: $file"
  require_files .env

  log "starting postgres"
  dc up -d postgres
  wait_healthy postgres

  existing="$(psql_local -At <<'SQL'
SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema');
SQL
)"
  if (( existing > 0 )); then
    (( force )) || die "the database already has $existing tables; rerun with --force to replace them"
    confirm "Replace all $existing existing tables in the VPS database?" || die "aborted"
  fi

  if [[ -n "$(dc ps -q --status running api 2>/dev/null)" ]]; then
    log "stopping the API during the restore"
    dc stop api
    RESTART_API=1
  fi

  # Clearing the old data and loading the dump run as ONE transaction, so a
  # failed restore leaves the database exactly as it was.
  log "restoring $(basename "$file")"
  dc exec -T postgres sh -c 'cat > /tmp/restore.dump' < "$file"
  # The SQL is written out in full before psql sees any of it: piping it would
  # let psql commit a partial restore if pg_restore died partway through.
  # shellcheck disable=SC2016  # expanded by the shell inside the container
  dc exec -T -e PREP_SQL="$PREP_SQL" -e SKIP_POLICIES="$skip_policies" postgres sh -c '
    set -e
    trap "rm -f /tmp/restore.dump /tmp/restore.list /tmp/restore.sql" EXIT
    pg_restore --list /tmp/restore.dump > /tmp/restore.list
    if [ "$SKIP_POLICIES" = 1 ]; then sed -i "/ POLICY /d" /tmp/restore.list; fi
    printf "%s\n" "$PREP_SQL" > /tmp/restore.sql
    pg_restore --no-owner --no-privileges --clean --if-exists \
      --use-list=/tmp/restore.list --file=- /tmp/restore.dump >> /tmp/restore.sql
    rm -f /tmp/restore.dump
    psql -X -q -o /dev/null -v ON_ERROR_STOP=1 --single-transaction \
      -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /tmp/restore.sql
  ' </dev/null || die "restore failed; the database was not changed"

  log "updating planner statistics"
  psql_local -c 'ANALYZE;' </dev/null
  log "restore complete"
}

RESTART_API=0
# shellcheck disable=SC2329  # invoked by the EXIT trap
restart_api() {
  if (( RESTART_API )); then
    log "starting the API"
    dc start api
  fi
}
trap restart_api EXIT

PREP_SQL="$(cat <<'SQL'
SET client_min_messages = warning;
-- Supabase policies can name these roles; here they exist but never log in.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', r);
    END IF;
  END LOOP;
END $$;
DROP SCHEMA IF EXISTS drizzle CASCADE;
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
SQL
)"

main "$@"
exit
