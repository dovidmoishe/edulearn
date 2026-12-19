# Deploying EduLearn to the shared VPS

Web, admin and API run on one VPS that **also hosts another project (Oren)**,
which handles real money. EduLearn is a separate, unprivileged tenant. Nothing
in it may reach Oren's containers, files or Docker daemon.

```text
 internet ─► :80/:443  Oren's Caddy (oren-caddy-1, root Docker, network oren_oren)
                        │  site block from deploy/caddy/edulearn.caddy
                        ▼  172.18.0.1:38000-38002 (oren_oren gateway; ufw: that network only)
 ┌──────────── user `edulearn`, rootless Docker, user-1007.slice (5 GB, 1.5 CPU) ──────────┐
 │  web :3000 ◄─38000    api :3001 ◄─38001    admin :3002 ◄─38002 (off by default)        │
 │         network edge (internet egress)  │  network backend (internal: no route out)    │
 │                                   postgres 17, redis 7                                 │
 └────────────────────────────────────────────────────────────────────────────────────────┘
 Supabase (hosted, unchanged): Auth and Storage only
```

## Isolation model

| Layer | What it does |
| --- | --- |
| User | `edulearn` has no `docker`, `sudo` or other groups, a locked password, home `0700`. Oren's `/opt/oren` is `0750 deploy`, so it is unreadable. |
| Docker | edulearn runs its **own rootless daemon** (`systemctl --user`, socket `/run/user/<uid>/docker.sock`). The root daemon socket is denied, and the deploy scripts refuse any daemon that is not rootless. |
| Resources | `/etc/systemd/system/user-<uid>.slice.d/50-edulearn-limits.conf`: `MemoryMax=5G`, `MemoryHigh=4.5G`, `CPUQuota=150%`, `TasksMax=4096`, lower CPU and IO weight. Every container also has `mem_limit`, `cpus` and `pids_limit`. |
| Inbound | Containers publish only on `BIND_ADDR`, the `oren_oren` gateway (`/etc/edulearn/network.env`). One ufw rule admits ports 38000-38002 on that bridge from that subnet. Nothing listens on a public address. |
| Outbound | `edulearn-egress.service` (`/usr/local/sbin/edulearn-egress.sh`) matches the edulearn UID and its subordinate UIDs in `OUTPUT`. It rejects loopback, host and private addresses (other tenants' bridges included). It allows DNS, the internet, and this host's public 80/443 (edulearn's own domains through Caddy). |
| Containers | Non-root users, `read_only` root filesystems with small `tmpfs` mounts, `cap_drop: [ALL]`, `no-new-privileges`, an init process, health checks, `restart: unless-stopped`. Postgres and Redis sit on an `internal` network. |

**Why ports on the gateway address and not a unix socket:** a socket would
need a new bind mount in Oren's Caddy container, which means editing Oren's
compose file and recreating its proxy. The gateway address is only reachable
from the host and from containers on `oren_oren`. ufw scopes it to that bridge
and subnet, and nothing new has to run inside Oren. Oren's PR previews sit on
other bridges, so they cannot reach edulearn.

## Files

| Path | Purpose |
| --- | --- |
| `deploy/compose.yaml` | The stack (rootless daemon only) |
| `deploy/caddy/edulearn.caddy` | The site block added to Oren's Caddyfile |
| `deploy/host/` | Root-owned host pieces: egress rules, slice limits, cgroup delegation |
| `deploy/systemd/` | edulearn's user units (daily backup timer) |
| `deploy/scripts/host-setup.sh` | One-time host setup, as root |
| `deploy/scripts/caddy-site.sh` | Adds or removes the block in Oren's Caddyfile safely, as root |
| `deploy/scripts/init-secrets.sh` | Creates the env files and generates local secrets |
| `deploy/scripts/deploy.sh` | Build and (re)start; `rollback.sh` goes back one release |
| `deploy/scripts/backup.sh` | Database dump with rotation (run by the timer) |
| `deploy/scripts/isolation-check.sh` | Proves the isolation above |
| `deploy/scripts/ci-deploy.sh` | Forced command for the GitHub Actions deploy key |
| `deploy/scripts/migrate-from-supabase.sh`, `db-restore.sh`, `api-task.sh` | Data copy, restore, one-off API scripts |

On the server, everything lives in `/home/edulearn` (`0700`): the checkout in
`~/edulearn`, secrets in `~/edulearn/deploy/.env` and `deploy/env/*.env`
(`0600`, never committed), backups in `~/backups`, and Docker data in
`~/.local/share/docker`.

## 1. Host setup (root, once)

Root runs scripts only from its own checkout, never from `~edulearn`, which
the edulearn user can change.

```sh
git clone -b main https://github.com/dovidmoishe/edulearn.git /root/edulearn-setup
bash /root/edulearn-setup/deploy/scripts/host-setup.sh
```

It is idempotent. Rerun it if the `oren_oren` network is ever recreated: the
gateway address or bridge name may change.

## 2. Checkout and secrets (as edulearn)

Become the user with `machinectl shell edulearn@` (or `sudo -iu edulearn`; the
scripts set `XDG_RUNTIME_DIR` and `DOCKER_HOST` themselves).

```sh
git clone -b main https://github.com/dovidmoishe/edulearn.git ~/edulearn
~/edulearn/deploy/scripts/init-secrets.sh
```

`init-secrets.sh` generates `POSTGRES_PASSWORD` and the admin
`SESSION_SECRET` and lists what is still empty. Copy those values from the
current production settings (Vercel for web and admin, Railway for the API)
straight into the files with an editor on the server. Do not paste them into
chat or commit them. Rules:

- Wrap any value containing `$` in single quotes (bcrypt hashes).
- Leave optional settings commented out. `KEY=` sets an empty string.
- Do not set `POSTGRES_URL` or `REDIS_URL` in `api.env`; compose sets them.
- Keep `ENCRYPTION_KEY`, `ADMIN_WALLET_SECRET_KEY`, `UNSUBSCRIBE_SECRET` and
  `MOBILE_API_KEY` identical to production.
- `web.env` and `admin.env` are compiled into the Next.js builds.

## 3. Deploy

```sh
~/edulearn/deploy/scripts/deploy.sh            # latest origin/main
~/edulearn/deploy/scripts/deploy.sh <ref>      # a branch, tag or commit
~/edulearn/deploy/scripts/install-user-units.sh  # once: daily backups
~/edulearn/deploy/scripts/isolation-check.sh
```

`deploy.sh` checks out the commit, builds api, web and admin one at a time,
then starts them and waits for health checks. Before each build it waits until
the host's 1-minute load is below `BUILD_MAX_LOAD` (2.5), so it stays out of
the way of Oren's CI. The slice caps it either way. It never runs migrations.

**Rollback:** `~/edulearn/deploy/scripts/rollback.sh` restarts the images that
were live before the last deploy. Database changes are not rolled back:
restore a dump for that.

### From GitHub Actions

`.github/workflows/deploy.yml` (manual) logs in as `edulearn` with a key that
`authorized_keys` limits to `ci-deploy.sh`. That script accepts only a commit
SHA. Never give the workflow a root or `deploy` key.

## 4. The Caddy block in Oren's proxy (root)

`deploy/caddy/edulearn.caddy` serves `edulearn.fun` (with `www` redirected),
`api.edulearn.fun` and `mobile.edulearn.fun`. Admin is not served from here.
Add it, from root's checkout:

```sh
cd /root/edulearn-setup && git pull
deploy/scripts/caddy-site.sh check    # validate in a throwaway container only
deploy/scripts/caddy-site.sh apply    # back up, write, validate, reload
deploy/scripts/caddy-site.sh remove   # take it out again
```

`apply` backs up `/opt/oren/Caddyfile` to `/opt/oren/backups/`. It records
Oren's sites (oren.finance, its API health, admin, docs, www) before and
after, and restores the backup if validation, the reload or any of those
answers change.

Oren's `deploy-production.yml` overwrites `/opt/oren/Caddyfile` from the
oren-finance repository on every Oren deploy, and that removes the block.
Until oren-finance imports it (see the deploy report), rerun
`caddy-site.sh apply` after each Oren deploy.

## 5. Cutover from Vercel, Railway and Supabase

edulearn.fun is live on Vercel (web, admin) and Railway (api, mobile), with
data in Supabase Postgres. Moving it:

1. Deploy here with the production secrets. Nobody reaches it yet.
2. Lower the DNS TTLs (Vercel DNS) a day ahead.
3. Stop writes on the old API, then run
   `deploy/scripts/migrate-from-supabase.sh`. It dumps `public` and `drizzle`
   from the Session pooler URL, restores them in one transaction and compares
   row counts.
4. Point the A records for `edulearn.fun`, `www`, `api` and `mobile` at the
   VPS, then run `caddy-site.sh apply`. Caddy gets certificates once DNS
   resolves here.
5. Check sign-in on web and mobile, and watch `docker compose logs -f api`.

## Everyday operations (as edulearn, in `~/edulearn/deploy`)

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
