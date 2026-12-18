# Deploying EduLearn to a VPS

Everything except the mobile app runs on one VPS with Docker Compose. A
single command builds and starts the whole stack.

```text
                 ┌──────────── VPS (docker compose) ─────────────┐
 edulearn.fun ───┤ caddy :80/:443 ──► web    (Next.js, :3000)     │
 admin.…      ───┤   automatic TLS ──► admin  (Next.js, :3002)     │
 api.… mobile.… ─┤                 ──► api    (NestJS,  :3001) ─┐  │
                 │   postgres 17 ◄─── db-backup (nightly dumps)  │  │
                 │   redis 7 (BullMQ, cache) ◄───────────────────┘  │
                 └────────────────────────────────────────────────┘
 Supabase (hosted, unchanged): Auth and Storage only
```

- **Supabase keeps Auth and Storage.** Web and mobile sign in with Supabase,
  the API verifies Supabase JWTs, and images stay in Supabase Storage. Only
  the app's Postgres data (`public` and `drizzle` schemas) moves to the VPS.
- Only Caddy publishes ports. Postgres and Redis are reachable only inside
  the Docker network.
- Images are built on the VPS; there is no registry.

## Files

| Path | Purpose |
| --- | --- |
| `apps/{web,admin,api}/Dockerfile` | Per-app images, built from the repo root |
| `deploy/compose.yaml` | The stack |
| `deploy/Caddyfile` | Domains and reverse proxy |
| `deploy/.env` | Domains, ACME email, Postgres password |
| `deploy/env/{api,web,admin}.env` | App settings and secrets |
| `deploy/scripts/deploy.sh` | Build and (re)start everything |
| `deploy/scripts/rollback.sh` | Go back to the previous images |
| `deploy/scripts/migrate-from-supabase.sh` | One-time data copy from Supabase |
| `deploy/scripts/db-restore.sh` | Restore any dump (for example a nightly backup) |
| `deploy/scripts/api-task.sh` | Run migrations, seeders and other API scripts |
| `deploy/scripts/bootstrap-vps.sh` | One-time server setup |
| `.github/workflows/deploy.yml` | Optional manual deploy button in GitHub Actions |

`deploy/.env`, `deploy/env/*.env` and `deploy/backups/` are git-ignored.

## 1. Prepare the server

A VPS with **4 GB RAM or more** and 2+ vCPUs (Ubuntu 22.04/24.04 or
Debian 12). The Next.js builds are the memory peak; the bootstrap adds swap.

```sh
# As root on the VPS. Set SSH_PORT if sshd is not on 22.
git clone https://github.com/dovidmoishe/edulearn.git /srv/edulearn
sudo DEPLOY_USER=deploy bash /srv/edulearn/deploy/scripts/bootstrap-vps.sh
sudo chown -R deploy:deploy /srv/edulearn
```

`deploy.sh` runs `git fetch` on every deploy. The repository is public, so
HTTPS needs no credentials; if it becomes private, add a read-only
[deploy key](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys)
and switch the remote to SSH.

## 2. Configure

```sh
cd /srv/edulearn/deploy
cp .env.example .env
cp env/api.env.example env/api.env
cp env/web.env.example env/web.env
cp env/admin.env.example env/admin.env
chmod 600 .env env/*.env
```

Fill them in from the current production settings. Rules for these files:

- **Wrap any value containing `$` in single quotes** (bcrypt hashes:
  `ADMIN_PASSWORD_HASH='$2b$10$...'`). Unquoted `$` is treated as a variable.
- **Leave optional settings commented out.** `KEY=` with nothing after it
  sets an empty string, which overrides the API's built-in default.
- `POSTGRES_PASSWORD` must be URL-safe: `openssl rand -hex 32`.
- Do not set `POSTGRES_URL` or `REDIS_URL` in `api.env`; compose points them
  at the local containers.
- Keep `ENCRYPTION_KEY` and `ADMIN_WALLET_SECRET_KEY` identical to the
  current production values.
- `web.env` and `admin.env` are compiled into the Next.js builds, so a change
  there needs a redeploy (`deploy.sh` notices and rebuilds).

## 3. First deploy and data migration (cutover)

Lower the TTL on the DNS records a day ahead (for example 300 seconds).

1. **Start the stack on the VPS.** The database is empty and DNS still points
   at the old hosts, so nobody reaches it yet.

   ```sh
   ./deploy/scripts/deploy.sh
   ```

   Caddy cannot get certificates until DNS points here; it retries on its own.

2. **Stop writes on the old deployment.** Stop the old API or put it in
   maintenance. Anything written to Supabase after the next step starts is
   not copied.

3. **Copy the data.** In the Supabase dashboard, open *Connect* and copy the
   **Session pooler** connection string (port 5432). The direct
   `db.<ref>.supabase.co` host is IPv6-only and Docker has no IPv6 by
   default; the transaction pooler (6543) does not work with `pg_dump`.

   ```sh
   ./deploy/scripts/migrate-from-supabase.sh
   # paste the connection string when asked (input is hidden)
   ```

   It dumps the `public` and `drizzle` schemas to
   `deploy/backups/supabase-<time>.dump`, restores them in one transaction,
   and compares the row count of every table on both sides. It stops if
   anything differs. Row-level security policies are listed and skipped:
   they were for Supabase's `anon`/`authenticated` roles, often call
   `auth.uid()` (absent here), and the API never used them.

4. **Point DNS at the VPS**: `edulearn.fun`, `www.edulearn.fun`,
   `api.edulearn.fun`, `mobile.edulearn.fun`, `admin.edulearn.fun`
   (A and, if the VPS has IPv6, AAAA records).

5. **Check** that each domain loads with a valid certificate, sign in on web
   and mobile, and watch the logs: `docker compose logs -f api`.

Keep the Supabase project: Auth and Storage still run there. The old
Supabase tables stay untouched and can serve as a fallback until you are
confident in the move.

The mobile app needs no release if `api.edulearn.fun` stays the API domain.

## Everyday operations

Run these from `/srv/edulearn` on the VPS. Use `docker compose` inside
`deploy/`.

| Task | Command |
| --- | --- |
| Deploy latest `main` | `./deploy/scripts/deploy.sh` |
| Deploy a branch, tag or commit | `./deploy/scripts/deploy.sh <ref>` |
| Roll back to the previous images | `./deploy/scripts/rollback.sh` |
| Status | `cd deploy && docker compose ps` |
| Logs | `cd deploy && docker compose logs -f api` |
| Restart one service | `cd deploy && docker compose restart api` |
| Postgres shell | `cd deploy && docker compose exec postgres psql -U edulearn` |

`deploy.sh` fetches from `origin`, checks out the commit (detached), builds
api, web and admin one at a time, restarts what changed, and waits for every
health check. It never runs database migrations. Containers restart, so
expect a few seconds of downtime per deploy.

### From GitHub Actions

`.github/workflows/deploy.yml` adds a manual **Run workflow** button that
SSHes in and runs `deploy.sh` for the selected branch's commit. It needs the
repository secrets listed at the top of that file. Nothing deploys on push.

### Database migrations and API scripts

Migrations, seeders and cleanup scripts are explicit. `api-task.sh` runs any
script from `apps/api/package.json` against the VPS database:

```sh
./deploy/scripts/api-task.sh migrate:legacy   # apply new SQL migrations
./deploy/scripts/api-task.sh migrate          # drizzle-kit push
./deploy/scripts/api-task.sh seed:rewards
```

The SQL migration history does not replay on an empty database:
`0035_equal_sway.sql` fails with "multiple primary keys for table
user_follows". Production gets its schema and migration journal from
the Supabase dump, so new migrations apply on top of it.

### Backups

`db-backup` dumps the whole database every `BACKUP_INTERVAL_SECONDS` (daily)
to `deploy/backups/edulearn-<time>.dump`. It keeps `BACKUP_KEEP_DAYS` (14)
days. These stay on the same disk as the database, so **copy them off the
server** as well (for example `rclone` or `restic` to object storage on a
cron).

Restore one (it replaces the current data in a single transaction):

```sh
./deploy/scripts/db-restore.sh deploy/backups/edulearn-<time>.dump --force
```
