#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 22.04+/Debian 12+ VPS. Run as root:
#
#   sudo DEPLOY_USER=deploy bash deploy/scripts/bootstrap-vps.sh
#
# Installs Docker Engine with the compose plugin, opens only SSH, HTTP and
# HTTPS in the firewall, adds swap for the Next.js builds, and lets
# DEPLOY_USER (optional) run docker.
#
# SSH_PORT  your sshd port if it is not 22 (otherwise you will be locked out)
# SWAP_SIZE swap to create when the server has none (default 4G)
set -Eeuo pipefail

[[ $EUID -eq 0 ]] || { echo "run as root (sudo)" >&2; exit 1; }
# shellcheck source=/dev/null
. /etc/os-release
case "$ID" in ubuntu|debian) ;; *) echo "unsupported OS: $ID" >&2; exit 1 ;; esac

ssh_port="${SSH_PORT:-22}"
swap_size="${SWAP_SIZE:-4G}"

echo "==> installing Docker"
apt-get update
apt-get install -y ca-certificates curl git ufw
install -m 0755 -d /etc/apt/keyrings
curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker

echo "==> configuring the firewall (SSH on $ssh_port, 80, 443)"
ufw allow "$ssh_port/tcp"
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
# Postgres and Redis publish no ports, so Docker never opens them past ufw.

if [[ -z "$(swapon --show --noheadings)" ]]; then
  echo "==> adding $swap_size swap"
  fallocate -l "$swap_size" /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if [[ -n "${DEPLOY_USER:-}" ]]; then
  echo "==> letting $DEPLOY_USER run docker"
  usermod -aG docker "$DEPLOY_USER"
fi

docker --version
docker compose version
echo "==> done. Log out and back in for the docker group to apply."
