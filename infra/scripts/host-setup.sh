#!/usr/bin/env bash
# One-time, idempotent setup of edulearn on a host where a reverse proxy
# (Caddy in a Docker container) already serves the public ports. Run as root
# from a checkout of this repo:
#
#   sudo bash infra/scripts/host-setup.sh
#
# It creates an unprivileged `edulearn` user (no docker, sudo or other
# groups) with its own rootless Docker daemon, caps the user's memory, CPU and
# tasks, restricts its outbound connections (infra/host/edulearn-egress.sh),
# and lets only the proxy container's network reach edulearn's ports.
# It does not touch the proxy's configuration; see infra/README.md.
#
# Settings come from the environment or from /etc/edulearn/host.env
# (KEY=value lines, outside the repository; EDULEARN_HOST_ENV overrides the
# path). The environment wins.
#   PROXY_NETWORK    required: Docker network of the proxy container
#   EDULEARN_USER    default edulearn
#   EDULEARN_PORTS   host ports edulearn publishes (default 38000:38002)
set -Eeuo pipefail

[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
host_env="${EDULEARN_HOST_ENV:-/etc/edulearn/host.env}"
# setting NAME: $NAME from the environment, else the last NAME= line in host.env.
setting() {
  if [[ -n "${!1:-}" ]]; then
    printf '%s' "${!1}"
  elif [[ -r "$host_env" ]]; then
    sed -nE "s/^$1=//p" "$host_env" | tail -1 | sed -E "s/^\"(.*)\"$/\1/; s/^'(.*)'$/\1/"
  fi
}
user="$(setting EDULEARN_USER)"
user="${user:-edulearn}"
proxy_network="$(setting PROXY_NETWORK)"
[[ -n "$proxy_network" ]] || { echo "set PROXY_NETWORK (the proxy container's Docker network) in the environment or in $host_env" >&2; exit 1; }
ports="$(setting EDULEARN_PORTS)"
ports="${ports:-38000:38002}"
log() { printf '==> %s\n' "$*"; }

log "user $user"
if ! id "$user" >/dev/null 2>&1; then
  useradd --create-home --home-dir "/home/$user" --shell /bin/bash --user-group "$user"
fi
passwd -l "$user" >/dev/null
extra_groups="$(id -nG "$user" | tr ' ' '\n' | grep -vx "$user" || true)"
[[ -z "$extra_groups" ]] || { echo "$user must not be in other groups: $extra_groups" >&2; exit 1; }
uid="$(id -u "$user")"
home="$(getent passwd "$user" | cut -d: -f6)"
chmod 0700 "$home"
grep -q "^$user:" /etc/subuid || usermod --add-subuids "$(( 1000000 + uid * 65536 ))-$(( 1000000 + uid * 65536 + 65535 ))" "$user"
grep -q "^$user:" /etc/subgid || usermod --add-subgids "$(( 1000000 + uid * 65536 ))-$(( 1000000 + uid * 65536 + 65535 ))" "$user"

log "resource caps for user-$uid.slice"
install -d -m 0755 "/etc/systemd/system/user-$uid.slice.d" "/etc/systemd/system/user@$uid.service.d"
install -m 0644 "$here/host/user-slice-limits.conf" "/etc/systemd/system/user-$uid.slice.d/50-edulearn-limits.conf"
install -m 0644 "$here/host/user-service-delegate.conf" "/etc/systemd/system/user@$uid.service.d/50-edulearn-delegate.conf"

log "outbound connection rules"
install -m 0755 "$here/host/edulearn-egress.sh" /usr/local/sbin/edulearn-egress.sh
sed "s/EDULEARN_UID/$uid/" "$here/host/edulearn-egress.service" > /etc/systemd/system/edulearn-egress.service
chmod 0644 /etc/systemd/system/edulearn-egress.service
systemctl daemon-reload
systemctl enable edulearn-egress.service >/dev/null
systemctl restart edulearn-egress.service

log "proxy address on $proxy_network"
gateway="$(docker network inspect "$proxy_network" -f '{{(index .IPAM.Config 0).Gateway}}')"
subnet="$(docker network inspect "$proxy_network" -f '{{(index .IPAM.Config 0).Subnet}}')"
bridge="br-$(docker network inspect "$proxy_network" -f '{{.Id}}' | cut -c1-12)"
grep -q "inet $gateway/" <<<"$(ip -4 addr show dev "$bridge")" || { echo "$bridge does not hold $gateway" >&2; exit 1; }
install -d -m 0755 /etc/edulearn
cat > /etc/edulearn/network.env <<EOF
# Written by infra/scripts/host-setup.sh. edulearn publishes its ports only
# on this address, which only the $proxy_network containers can reach.
BIND_ADDR=$gateway
PROXY_SUBNET=$subnet
PROXY_BRIDGE=$bridge
EOF
chmod 0644 /etc/edulearn/network.env
# ufw rules are idempotent: adding an existing rule only prints "Skipping".
ufw allow in on "$bridge" from "$subnet" to "$gateway" port "$ports" proto tcp \
  comment "edulearn via $proxy_network proxy" >/dev/null

log "rootless Docker for $user"
loginctl enable-linger "$user"
for _ in $(seq 30); do [[ -S "/run/user/$uid/bus" ]] && break; sleep 1; done
as_user() {
  runuser -u "$user" -- env HOME="$home" XDG_RUNTIME_DIR="/run/user/$uid" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus" PATH=/usr/bin:/bin "$@"
}
install -d -o "$user" -g "$user" -m 0700 "$home/.config" "$home/.config/docker"
cat > "$home/.config/docker/daemon.json" <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" },
  "no-new-privileges": true,
  "live-restore": false
}
EOF
chown "$user:$user" "$home/.config/docker/daemon.json"
chmod 0600 "$home/.config/docker/daemon.json"
if ! as_user systemctl --user is-enabled docker.service >/dev/null 2>&1; then
  as_user dockerd-rootless-setuptool.sh install
fi
as_user systemctl --user enable --now docker.service
profile="$home/.bashrc"
if ! grep -q 'edulearn rootless docker' "$profile" 2>/dev/null; then
  cat >> "$profile" <<EOF

# edulearn rootless docker (never the root daemon)
export XDG_RUNTIME_DIR=/run/user/$uid
export DOCKER_HOST=unix:///run/user/$uid/docker.sock
export BIND_ADDR="\$(sed -n 's/^BIND_ADDR=//p' /etc/edulearn/network.env)"
EOF
  chown "$user:$user" "$profile"
fi
grep -q rootless <<<"$(as_user docker --host "unix:///run/user/$uid/docker.sock" info -f '{{.SecurityOptions}}')" \
  || { echo "the $user Docker daemon is not rootless" >&2; exit 1; }

log "done: uid $uid, bind address $gateway, ports $ports"
