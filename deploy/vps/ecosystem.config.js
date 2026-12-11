// pm2 process list for Prachaar, installed at /opt/marketing/ecosystem.config.js.
// cwd goes through the `current` symlinks that bin/deploy flips, so every reload runs the
// newest release. Cluster mode: `pm2 reload` swaps the two workers one at a time.
const common = {
  exec_mode: 'cluster',
  instances: 2,
  listen_timeout: 15000,
  kill_timeout: 10000,
  min_uptime: '30s',
  max_restarts: 10,
  exp_backoff_restart_delay: 200,
  merge_logs: true,
  log_date_format: 'YYYY-MM-DD HH:mm:ss.SSS Z',
};
const logs = (name) => ({
  out_file: `/var/log/marketing/${name}.out.log`,
  error_file: `/var/log/marketing/${name}.err.log`,
});

module.exports = {
  apps: [
    {
      name: 'marketing-web',
      cwd: '/opt/marketing/web/current/.next/standalone',
      script: 'server.js', // Next.js standalone server
      max_memory_restart: '512M',
      ...common,
      env: { NODE_ENV: 'production', HOSTNAME: '127.0.0.1', PORT: '3040', SITE_URL: 'https://pr.xenextech.com' },
      ...logs('web'),
    },
    {
      name: 'marketing-api',
      cwd: '/opt/marketing/server/current',
      script: 'src/main.ts', // Node runs the TypeScript directly (type stripping)
      interpreter: 'node', // pm2 would pick another runtime for .ts
      // --env-file is absolute: cluster workers start in pm2's cwd, not the app's; it keeps the secrets out of
      // pm2's dump. strict: pm2 only logs an unhandled rejection, so a failed startup (main.ts's top-level await)
      // would leave a worker alive that never listens; strict makes it exit and pm2 restart it.
      node_args: '--env-file=/opt/marketing/server/shared/.env.production --unhandled-rejections=strict',
      max_memory_restart: '768M',
      ...common,
      // pm2 sets NODE_APP_INSTANCE per worker, which names its DBOS executor (api-0, api-1).
      env: { NODE_ENV: 'production', PORT: '3041' },
      ...logs('api'),
    },
  ],
};
