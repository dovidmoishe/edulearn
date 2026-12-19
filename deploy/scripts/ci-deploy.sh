#!/usr/bin/env bash
# Forced command for the GitHub Actions deploy key. In
# ~edulearn/.ssh/authorized_keys the key is limited to this script:
#
#   restrict,command="/home/edulearn/edulearn/deploy/scripts/ci-deploy.sh" ssh-ed25519 AAAA... github-actions
#
# The key can then do nothing but deploy one full commit SHA, as edulearn.
# It never reaches root or another user.
set -Eeuo pipefail
sha="${SSH_ORIGINAL_COMMAND:-}"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "expected a full commit SHA" >&2; exit 2; }
exec flock -n "$HOME/.deploy.lock" "$(dirname "${BASH_SOURCE[0]}")/deploy.sh" "$sha"
