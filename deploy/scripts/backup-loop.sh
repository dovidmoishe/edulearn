#!/bin/sh
# Runs inside the db-backup container: dump the database on an interval and
# keep BACKUP_KEEP_DAYS days of dumps in /backups (deploy/backups on the host).
set -eu
# Dumps hold every user's data: readable by the owner only.
umask 077

interval="${BACKUP_INTERVAL_SECONDS:-86400}"
keep="${BACKUP_KEEP_DAYS:-14}"

while :; do
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  file="/backups/edulearn-$ts.dump"
  if pg_dump --format=custom --no-owner --file="$file.partial"; then
    mv "$file.partial" "$file"
    echo "backup written: $file"
  else
    rm -f "$file.partial"
    echo "backup failed at $ts" >&2
  fi
  find /backups -maxdepth 1 -name 'edulearn-*.dump' -mtime +"$keep" -delete
  sleep "$interval"
done
