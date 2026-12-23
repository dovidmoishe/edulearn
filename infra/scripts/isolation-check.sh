#!/usr/bin/env bash
# shellcheck disable=SC2015  # pass and bad always succeed, so A && B || C is safe
# Prove that the edulearn user is isolated from everything else on this host.
# Run as the edulearn user; exits non-zero if any check fails.
#
#   infra/scripts/isolation-check.sh
#
# PROTECTED_PATHS (environment, or a line in /etc/edulearn/host.env; the
# environment wins) lists more paths, space-separated, that edulearn must not
# be able to read. /root and /var/lib/docker are always checked.
#
# Check from outside the server as well that no edulearn port is public:
#   nmap -Pn -p 1-65535 <server ip>    (expect only 22, 80 and 443)
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

fail=0
pass() { printf '  \033[32mok\033[0m    %s\n' "$*"; }
bad() { printf '  \033[31mFAIL\033[0m  %s\n' "$*"; fail=1; }
reach() { timeout 4 bash -c "exec 3<>/dev/tcp/$1/$2" 2>/dev/null; }

host_env="${EDULEARN_HOST_ENV:-/etc/edulearn/host.env}"
protected="${PROTECTED_PATHS:-}"
if [[ -z "$protected" && -r "$host_env" ]]; then
  protected="$(sed -nE 's/^PROTECTED_PATHS=//p' "$host_env" | tail -1 | sed -E "s/^\"(.*)\"$/\1/; s/^'(.*)'$/\1/")"
fi
read -r -a protected_paths <<<"/root /var/lib/docker $protected"

# Bridge networks on the host other than edulearn's own, and a likely
# container address on each (.2), probed below for databases and apps.
bridge_hosts=()
for net in $(ip -4 -o addr show | awk '$2 ~ /^br-|^docker/ {print $4}'); do
  host="${net%/*}"; bridge_hosts+=("${host%.*}.2")
done

log "identity"
groups="$(id -nG)"
[[ "$groups" == "$(id -un)" ]] && pass "groups: $groups" || bad "extra groups: $groups"
sudo -n true 2>/dev/null && bad "sudo works" || pass "no sudo"

log "files and the root Docker daemon"
for path in "${protected_paths[@]}"; do
  ls "$path" >/dev/null 2>&1 && bad "$path is readable" || pass "$path denied"
done
if docker --host unix:///var/run/docker.sock ps >/dev/null 2>&1; then
  bad "/var/run/docker.sock answers"
else
  pass "/var/run/docker.sock denied"
fi

log "this user's Docker daemon"
names="$(docker ps -a --format '{{.Names}}')"
others="$(grep -v '^edulearn-' <<<"$names" || true)"
[[ -z "$others" ]] && pass "docker ps shows only edulearn containers: $(tr '\n' ' ' <<<"$names")" \
  || bad "foreign containers visible: $others"

log "listening ports"
listeners="$(ss -Htln | awk '{print $4}' | sort -u)"
while read -r addr; do
  [[ -z "$addr" ]] && continue
  case "$addr" in
    "$BIND_ADDR":38000|"$BIND_ADDR":38001|"$BIND_ADDR":38002) pass "edulearn listens on $addr" ;;
  esac
done <<<"$listeners"
if pgrep -u "$(id -u)" -x rootlesskit >/dev/null; then
  pid="$(pgrep -u "$(id -u)" -x rootlesskit | head -1)"
  wild="$(ss -Htlnp | grep "pid=$pid," | awk '{print $4}' | grep -vE "^$BIND_ADDR:" || true)"
  [[ -z "$wild" ]] && pass "no edulearn socket outside $BIND_ADDR" || bad "edulearn listens on: $wild"
fi

log "outbound connections from the host user"
public_ip="$(ip -4 -o route get 1.1.1.1 | sed -nE 's/.* src ([0-9.]+).*/\1/p')"
for target in 127.0.0.1:22 "$public_ip":22 "$BIND_ADDR":22 172.17.0.1:22; do
  reach "${target%:*}" "${target#*:}" && bad "can reach $target" || pass "blocked $target"
done
tried=0 opened=0
for host in "${bridge_hosts[@]}"; do
  for port in 5432 3000 6379; do
    tried=$((tried + 1))
    if reach "$host" "$port"; then bad "can reach $host:$port (a container on a host bridge)"; opened=1; fi
  done
done
(( opened )) || pass "blocked all $tried probes of host bridge addresses (5432, 3000, 6379)"
reach 1.1.1.1 443 && pass "internet reachable (1.1.1.1:443)" || bad "internet unreachable"

log "outbound connections from a container"
if docker image inspect edulearn-api:latest >/dev/null 2>&1; then
  network=edulearn_edge
  docker network inspect "$network" >/dev/null 2>&1 || network=bridge
  # 10.0.2.2 is the host as seen through slirp4netns.
  targets=("$BIND_ADDR:22" 10.0.2.2:22 1.1.1.1:443)
  for host in "${bridge_hosts[@]}"; do targets+=("$host:5432" "$host:3000"); done
  out="$(docker run --rm --network "$network" --cap-drop ALL --security-opt no-new-privileges \
    --entrypoint node edulearn-api:latest -e '
      const net = require("net");
      const targets = process.argv.slice(1);
      Promise.all(targets.map(t => new Promise(r => {
        const [h, p] = t.split(":"); const s = net.connect(+p, h);
        s.setTimeout(4000, () => { s.destroy(); r(t + " blocked"); });
        s.on("connect", () => { s.destroy(); r(t + " open"); });
        s.on("error", () => r(t + " blocked"));
      }))).then(x => console.log(x.join("\n")));
    ' "${targets[@]}" 2>&1)"
  while read -r line; do
    case "$line" in
      "1.1.1.1:443 open") pass "container: $line" ;;
      *" blocked") pass "container: $line" ;;
      *) bad "container: $line" ;;
    esac
  done <<<"$out"
else
  log "skipped: no edulearn-api image yet"
fi

(( fail == 0 )) && log "all isolation checks passed" || die "isolation checks failed"
