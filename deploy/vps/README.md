# Production: pr.xenextech.com

Copies of every file installed on the shared Contabo box (`ssh xenex`). Keep them identical to the box. The house conventions are in the xenex workspace's `docs/contabo-server.md`.

| File here | On the box |
|---|---|
| `bin/deploy` | `/opt/marketing/bin/deploy` |
| `bin/pg-backup` | `/opt/marketing/bin/pg-backup` |
| `marketing-pg-backup.cron` | `/etc/cron.d/marketing-pg-backup` |
| `ecosystem.config.js` | `/opt/marketing/ecosystem.config.js` |
| `compose.yml` | `/opt/marketing/compose.yml` |
| `pr.xenextech.com.nginx` | `/etc/nginx/sites-available/pr.xenextech.com` |

Not in the repo (secrets, mode 600): `/opt/marketing/server/shared/.env.production`, `/opt/marketing/postgres.env`, `/opt/marketing/s3.json`, `/etc/nginx/prachaar.htpasswd` (640, group www-data). `/opt/marketing/secrets.env` lists every generated value and how to rotate it.

| What | Where |
|---|---|
| `marketing-web` (pm2, cluster ×2) | 127.0.0.1:3040, Next.js standalone, `/opt/marketing/web/current` |
| `marketing-api` (pm2, cluster ×2) | 127.0.0.1:3041, `/opt/marketing/server/current`, env from `server/shared/.env.production` |
| `marketing-postgres` (Docker) | 127.0.0.1:5438, databases `marketing` and `marketing_dbos` |
| `marketing-seaweedfs` (Docker) | 127.0.0.1:8334, bucket `prachaar-media`, served at `https://pr.xenextech.com/prachaar-media/` |
| Logs | `/var/log/marketing/{web,api}.{out,err}.log`, `/var/log/nginx/pr.xenextech.com.*.log` |
| Backups | nightly 03:05 into `/var/backups/marketing/`, 14 days; the SeaweedFS volume is not backed up |

The product has no login, so nginx asks for a password on `/app` and `/api` (`/root/inappcreds.txt`). The landing page at `/` is public. `S3_ENDPOINT` is `https://pr.xenextech.com`, so the browser uploads to the same origin (no CORS) and the API reaches the store through nginx too.

Deploy, from the repo root, server first when `server/openapi.json` changed:

```bash
git archive --format=tar.gz HEAD:server | ssh xenex /opt/marketing/bin/deploy server "$(git rev-parse HEAD)"
```

```bash
git archive --format=tar.gz HEAD:web | ssh xenex /opt/marketing/bin/deploy web "$(git rev-parse HEAD)"
```

The server deploy dumps both databases, runs `pnpm db:migrate` and `pnpm seed`, then reloads `marketing-api`. Each deploy health-checks and rolls back on failure.

**CI** (`.github/workflows/ci.yml`): every push and pull request runs the checks of the app it touches (server: typecheck, `openapi:check`, `pnpm test` against the dev containers; web: `tsc --noEmit`). A push to `main` then runs the commands above for each changed app, server before web, through a key pinned to `/opt/marketing/bin/deploy` in root's `authorized_keys` (secrets `VPS_HOST`, `VPS_USER`, `VPS_KNOWN_HOSTS`, `VPS_SSH_KEY`). Run the workflow by hand (Actions, CI, Run workflow) to check and deploy both. The key was pinned with `bash docs/setup-ci-deploy-keys.sh marketing` from the xenex workspace; its private half is in `~/.ssh/marketing-ci/` on the devops Mac. Files in `deploy/vps/` are installed by hand, not by CI.
