#!/usr/bin/env bash
# Install and start edulearn's systemd user units (the daily backup timer).
# Run as the edulearn user; rerun after the units change.
set -Eeuo pipefail
(( EUID != 0 )) || { echo "run as the edulearn user, not root" >&2; exit 1; }
src="$(cd "$(dirname "${BASH_SOURCE[0]}")/../systemd" && pwd)"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$EUID}"
dest="$HOME/.config/systemd/user"
install -d -m 0700 "$dest"
install -m 0644 "$src"/edulearn-backup.service "$src"/edulearn-backup.timer "$dest/"
systemctl --user daemon-reload
systemctl --user enable --now edulearn-backup.timer
systemctl --user list-timers edulearn-backup.timer --no-pager
