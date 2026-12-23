#!/usr/bin/env bash
# Installed as /usr/local/sbin/edulearn-egress.sh and run at boot by
# edulearn-egress.service. Limits what the edulearn user, and the subordinate
# UIDs its rootless containers run as, can connect to from this host.
#
# Every process of a rootless Docker daemon, including slirp4netns, which
# carries all container traffic, opens its sockets on the host as the
# edulearn user. Without these rules edulearn could connect straight to the
# other tenant's container IPs on the host bridges (databases, internal APIs)
# and to anything listening on loopback.
#
# Allowed: replies on connections made to edulearn, DNS through
# systemd-resolved, and the public sites on this host's ports 80 and 443
# (through the shared Caddy, like any internet client). Every other local or
# private destination is rejected. Everything else on the internet is allowed.
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }

user="${EDULEARN_USER:-edulearn}"
chain=EDULEARN_EGRESS
uid="$(id -u "$user")"
public_ip="$(ip -4 -o route get 1.1.1.1 | sed -nE 's/.* src ([0-9.]+).*/\1/p')"
[[ -n "$public_ip" ]] || { echo "cannot find the public IPv4 address" >&2; exit 1; }

owners=("$uid")
while IFS=: read -r name first count; do
  [[ "$name" == "$user" ]] && owners+=("$first-$((first + count - 1))")
done < /etc/subuid

for bin in iptables ip6tables; do
  "$bin" -w -N "$chain" 2>/dev/null || true
  "$bin" -w -F "$chain"
  "$bin" -w -A "$chain" -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
done

iptables -w -A "$chain" -d 127.0.0.53/32 -p udp --dport 53 -j RETURN
iptables -w -A "$chain" -d 127.0.0.53/32 -p tcp --dport 53 -j RETURN
# The public sites, including edulearn's own domains. Docker may DNAT these to
# the proxy container's bridge address, so match the original destination.
iptables -w -A "$chain" -p tcp -m conntrack --ctorigdst "$public_ip" --ctorigdstport 443 -j RETURN
iptables -w -A "$chain" -p tcp -m conntrack --ctorigdst "$public_ip" --ctorigdstport 80 -j RETURN
iptables -w -A "$chain" -m addrtype --dst-type LOCAL -j REJECT
for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10 224.0.0.0/4; do
  iptables -w -A "$chain" -d "$net" -j REJECT
done
iptables -w -A "$chain" -j RETURN

ip6tables -w -A "$chain" -m addrtype --dst-type LOCAL -j REJECT
for net in ::1/128 fc00::/7 fe80::/10 ff00::/8; do
  ip6tables -w -A "$chain" -d "$net" -j REJECT
done
ip6tables -w -A "$chain" -j RETURN

for owner in "${owners[@]}"; do
  for bin in iptables ip6tables; do
    "$bin" -w -C OUTPUT -m owner --uid-owner "$owner" -j "$chain" 2>/dev/null \
      || "$bin" -w -I OUTPUT 1 -m owner --uid-owner "$owner" -j "$chain"
  done
done
echo "edulearn egress rules applied for: ${owners[*]}"
