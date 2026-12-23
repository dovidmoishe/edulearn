#!/usr/bin/env bash
# Dump the stack's database to ~/backups and keep BACKUP_KEEP_DAYS (14) days.
# Run daily by the edulearn-backup.timer user unit (deploy/systemd/); also
# safe to run by hand. Dumps hold every user's data: they are mode 0600 in a
# 0700 directory owned by edulearn.
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
umask 077

dir="${BACKUP_DIR:-$HOME/backups}"
keep="${BACKUP_KEEP_DAYS:-14}"
install -d -m 0700 "$dir"
[[ -n "$(dc ps -q --status running postgres)" ]] || die "postgres is not running"

file="$dir/edulearn-$(date -u +%Y%m%dT%H%M%SZ).dump"
# shellcheck disable=SC2016  # expanded by the shell inside the container
if dc exec -T postgres sh -c 'pg_dump --format=custom --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$file.partial" </dev/null \
  && [[ -s "$file.partial" ]]; then
  mv "$file.partial" "$file"
  log "backup written: $file ($(du -h "$file" | cut -f1))"
else
  rm -f "$file.partial"
  die "backup failed"
fi
find "$dir" -maxdepth 1 -name 'edulearn-*.dump' -mtime +"$keep" -delete
