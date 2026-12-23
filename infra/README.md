# Running EduLearn on a VPS

Web, admin and API run on one VPS with Docker Compose. A reverse proxy on the
host (Caddy, in its own Docker container) terminates TLS and forwards to
edulearn's ports. EduLearn runs as an unprivileged user with rootless Docker
and must not be able to reach anything else on the host.

```text
 internet ─► :80/:443  reverse proxy (Caddy container on the proxy network)
                        │  site block from infra/caddy/edulearn.caddy
                        ▼  BIND_ADDR:38000-38002 (proxy network gateway; ufw: that network only)
 ┌──────────── user `edulearn`, rootless Docker, user-<uid>.slice (5 GB, 1.5 CPU) ────────┐
 │  web :3000 ◄─38000    api :3001 ◄─38001    admin :3002 ◄─38002 (off by default)        │
 │         network edge (internet egress)  │  network backend (internal: no route out)    │
 │                                   postgres 17, redis 7                                 │
 └────────────────────────────────────────────────────────────────────────────────────────┘
 Supabase (hosted): Auth and Storage only
```

## Isolation model

| Layer | What it does |
| --- | --- |
| User | `edulearn` has no `docker`, `sudo` or other groups, a locked password, home `0700`. `isolation-check.sh` confirms that other paths on the host are unreadable. |
| Docker | edulearn runs its **own rootless daemon** (`systemctl --user`, socket `/run/user/<uid>/docker.sock`). The root daemon socket is denied, and the scripts refuse any daemon that is not rootless. |
| Resources | `/etc/systemd/system/user-<uid>.slice.d/50-edulearn-limits.conf`: `MemoryMax=5G`, `MemoryHigh=4.5G`, `CPUQuota=150%`, `TasksMax=4096`, lower CPU and IO weight. Every container also has `mem_limit`, `cpus` and `pids_limit`. |
| Inbound | Containers publish only on `BIND_ADDR`, the proxy network's gateway address (`/etc/edulearn/network.env`). One ufw rule admits ports 38000-38002 on that bridge from that subnet. Nothing listens on a public address. |
| Outbound | `edulearn-egress.service` (`/usr/local/sbin/edulearn-egress.sh`) matches the edulearn UID and its subordinate UIDs in `OUTPUT`. It rejects loopback, host and private addresses (every other container bridge included). It allows DNS, the internet, and this host's public 80/443 (edulearn's own domains through the proxy). |
| Containers | Non-root users, `read_only` root filesystems with small `tmpfs` mounts, `cap_drop: [ALL]`, `no-new-privileges`, an init process, health checks, `restart: unless-stopped`. Postgres and Redis sit on an `internal` network. |

**Why ports on the gateway address and not a unix socket:** a socket would
need a new bind mount in the proxy container, which means changing and
recreating the proxy. The gateway address is reachable only from the host and
from containers on the proxy network, ufw scopes it to that bridge and subnet,
and nothing new has to run inside the proxy.

## Files

| Path | Purpose |
| --- | --- |
| `infra/compose.yaml` | The stack (rootless daemon only) |
| `infra/caddy/edulearn.caddy` | The site block added to the proxy's Caddyfile |
| `infra/host/` | Root-owned host pieces: egress rules, slice limits, cgroup delegation |
| `infra/systemd/` | edulearn's user units (daily backup timer) |
| `infra/scripts/host-setup.sh` | One-time host setup, as root |
| `infra/scripts/caddy-site.sh` | Adds or removes the block in the proxy's Caddyfile safely, as root |
| `infra/scripts/init-secrets.sh` | Creates the env files and generates local secrets |
| `infra/scripts/deploy.sh` | Build and (re)start; `rollback.sh` goes back one release |
| `infra/scripts/backup.sh` | Database dump with rotation (run by the timer) |
| `infra/scripts/isolation-check.sh` | Proves the isolation above |
| `infra/scripts/ci-deploy.sh` | Forced command for the GitHub Actions deploy key |
| `infra/scripts/migrate-from-supabase.sh`, `db-restore.sh`, `api-task.sh` | Data copy, restore, one-off API scripts |

On the server, everything lives in `/home/edulearn` (`0700`): the checkout in
`~/edulearn`, secrets in `~/edulearn/infra/.env` and `infra/env/*.env`
(`0600`, never committed), backups in `~/backups`, and Docker data in
`~/.local/share/docker`.

## Host settings

Settings that depend on the host live outside the repository, in
`/etc/edulearn/host.env` (root-owned, `0644`, `KEY=value` lines, no secrets).
An environment variable of the same name overrides the file. The scripts stop
with a message if a required setting is missing.

| Setting | Used by | Meaning |
| --- | --- | --- |
| `PROXY_NETWORK` | `host-setup.sh` | Required. Docker network of the proxy container |
| `EDULEARN_PORTS` | `host-setup.sh` | Port range opened to the proxy (default `38000:38002`) |
| `CADDYFILE` | `caddy-site.sh` | Required. The proxy's Caddyfile on the host |
| `CADDY_CONTAINER` | `caddy-site.sh` | Required. Name of the proxy container |
| `CADDY_BACKUP_DIR` | `caddy-site.sh` | Caddyfile backups (default `/var/backups/edulearn-caddy`) |
| `HEALTH_URLS` | `caddy-site.sh` | Other sites behind the proxy that must answer the same before and after a change |
| `EDULEARN_URLS` | `caddy-site.sh` | edulearn's own sites (default `https://edulearn.fun/ https://api.edulearn.fun/health`) |
| `PROTECTED_PATHS` | `isolation-check.sh` | Paths edulearn must not read, besides `/root` and `/var/lib/docker` |

`host-setup.sh` writes `/etc/edulearn/network.env` itself (`BIND_ADDR`,
`PROXY_SUBNET`, `PROXY_BRIDGE`).

## 1. Host setup (root, once)

Root runs scripts only from its own checkout, never from `~edulearn`, which
the edulearn user can change.

```sh
git clone -b main https://github.com/dovidmoishe/edulearn.git /root/edulearn-setup
install -d -m 0755 /etc/edulearn && editor /etc/edulearn/host.env
bash /root/edulearn-setup/infra/scripts/host-setup.sh
```

It is idempotent. Rerun it if the proxy network is ever recreated: the
gateway address or bridge name may change.

## 2. Checkout and secrets (as edulearn)

Become the user with `machinectl shell edulearn@` (or `sudo -iu edulearn`; the
scripts set `XDG_RUNTIME_DIR` and `DOCKER_HOST` themselves).

```sh
git clone -b main https://github.com/dovidmoishe/edulearn.git ~/edulearn
~/edulearn/infra/scripts/init-secrets.sh
```

`init-secrets.sh` generates `POSTGRES_PASSWORD` and the admin
`SESSION_SECRET` and lists what is still empty. Copy the remaining values from
the production settings straight into the files with an editor on the server.
Never commit them. Rules:

- Wrap any value containing `$` in single quotes (bcrypt hashes).
- Leave optional settings commented out. `KEY=` sets an empty string.
- Do not set `POSTGRES_URL` or `REDIS_URL` in `api.env`; compose sets them.
- Keep `ENCRYPTION_KEY`, `ADMIN_WALLET_SECRET_KEY`, `UNSUBSCRIBE_SECRET` and
  `MOBILE_API_KEY` identical to production.
- `web.env` and `admin.env` are compiled into the Next.js builds.

## 3. Deploy

```sh
~/edulearn/infra/scripts/deploy.sh            # latest origin/main
~/edulearn/infra/scripts/deploy.sh <ref>      # a branch, tag or commit
~/edulearn/infra/scripts/install-user-units.sh  # once: daily backups
~/edulearn/infra/scripts/isolation-check.sh
```

`deploy.sh` checks out the commit, builds api, web and admin one at a time,
then starts them and waits for health checks. Before each build it waits until
the host's 1-minute load is below `BUILD_MAX_LOAD` (2.5), so builds do not
pile onto other work on the host. The slice caps it either way. It never runs
migrations.

**Rollback:** `~/edulearn/infra/scripts/rollback.sh` restarts the images that
were live before the last deploy. Database changes are not rolled back:
restore a dump for that.

### From GitHub Actions

`.github/workflows/deploy.yml` (manual) logs in as `edulearn` with a key that
`authorized_keys` limits to `ci-deploy.sh`. That script accepts only a commit
SHA. Never give the workflow a key for root or any other user.

## 4. The Caddy block (root)

`infra/caddy/edulearn.caddy` serves `edulearn.fun` (with `www` redirected),
`api.edulearn.fun` and `mobile.edulearn.fun`. Admin is not served from here.
Its upstream address is the `{$BIND_ADDR}` placeholder, which `caddy-site.sh`
fills in from `/etc/edulearn/network.env`. From root's checkout:

```sh
cd /root/edulearn-setup && git pull
infra/scripts/caddy-site.sh check    # validate in a throwaway container only
infra/scripts/caddy-site.sh apply    # back up, write, validate, reload
infra/scripts/caddy-site.sh remove   # take it out again
```

`apply` backs up `CADDYFILE` to `CADDY_BACKUP_DIR`. It records the answers of
`HEALTH_URLS` before and after, and restores the backup if validation, the
reload or any of those answers change. If something else rewrites the proxy's
Caddyfile, the block is lost: rerun `caddy-site.sh apply` afterwards.

## 5. Cutover from Vercel, Railway and Supabase

edulearn.fun ran on Vercel (web, admin) and Railway (api, mobile), with data
in Supabase Postgres. Moving it:

1. Deploy here with the production secrets. Nobody reaches it yet.
2. Lower the DNS TTLs (Vercel DNS) a day ahead.
3. Stop writes on the old API, then run
   `infra/scripts/migrate-from-supabase.sh`. It dumps `public` and `drizzle`
   from the Session pooler URL, restores them in one transaction and compares
   row counts.
4. Point the A records for `edulearn.fun`, `www`, `api` and `mobile` at the
   VPS, then run `caddy-site.sh apply`. Caddy gets certificates once DNS
   resolves here.
5. Check sign-in on web and mobile, and watch `docker compose logs -f api`.

## Everyday operations (as edulearn, in `~/edulearn/infra`)

| Task | Command |
| --- | --- |
| Status | `docker compose ps` |
| Logs | `docker compose logs -f api` |
| Restart one service | `docker compose restart api` |
| Postgres shell | `docker compose exec postgres psql -U edulearn` |
| Back up now | `scripts/backup.sh` |
| Restore a dump | `scripts/db-restore.sh ~/backups/edulearn-<time>.dump --force` |
| API task | `scripts/api-task.sh migrate:legacy` |

Compose needs `BIND_ADDR`: the user's `~/.bashrc` (written by
`host-setup.sh`) loads it from `/etc/edulearn/network.env`, along with
`DOCKER_HOST` for the rootless daemon.

Backups stay on the same disk as the database. Copy them off the server as
well, for example with `restic` or `rclone` from `~/backups`.
