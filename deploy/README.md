# Hosted Expense Integration Writer deployment templates

These templates prepare the synthetic-only `HS-09` hosted staging writer. They do not provision a host, create DNS/TLS certificates, modify the staging database, or authorize a personal/production ledger. Migrations `001`–`013` remain the verified staging schema; do not apply `014`–`015` unless separately authorized.

## Files

- `expense-integration.service`: non-root systemd service for the writer; reads `/etc/expense-writer/writer.env`, runs `/opt/expense-writer/server/expense-integration.ts` through the pinned `tsx` runtime, and keeps the listener on `127.0.0.1:43188`.
- `expenses-api.nginx.conf.example`: same-host TLS reverse proxy exposing only `/api/integrations/v1/` and returning `404` for every other path.
- `writer.env.example`: placeholder-only protected environment file.

## Installation sequence

1. Install a supported Node.js 22+ runtime system-wide on the target host (for example `/usr/bin/node`; the unit sets `ProtectHome=true` and only `/usr/local/bin:/usr/bin:/bin` in `PATH`) and verify `node --version`. Copy the verified release tree to `/opt/expense-writer` as root-owned read-only application files. Run the production dependency install from that directory with `npm ci --omit=dev`; `express` and `tsx` are runtime dependencies.
2. Create a non-login `expense-writer` user and group. Create `/etc/expense-writer` (`0750 root:expense-writer`) and install the populated `writer.env` there with mode `0640` owned by `root:expense-writer`. The `expense-writer` group needs read access for the preflight command; systemd also reads `EnvironmentFile` as root. Never put the database URL in the service unit, Nginx config, logs or command line.
3. Install the single-certificate Supabase staging CA at `/etc/expense-writer/supabase-ca.crt`. The writer verifies that the CA file is owned by its process uid (`expense-writer`); make it mode `0400` owned by `expense-writer:expense-writer`. Put the exact lowercase SHA-256 in `EXPENSE_INTEGRATION_STAGING_CA_SHA256`.
4. Run preflight as the `expense-writer` user with the environment loaded; do not run it as root because the CA ownership check must match the service uid. Use the direct `tsx` entrypoint so `npm` does not need a writable home directory:

   ```sh
   sudo -u expense-writer bash -c 'set -a; . /etc/expense-writer/writer.env; set +a; cd /opt/expense-writer && ./node_modules/.bin/tsx scripts/staging-db.ts preflight --source writer'
   ```

   Preflight must pass before starting the service.
5. Install `expense-integration.service` as `/etc/systemd/system/expense-integration.service`, run `systemctl daemon-reload`, enable and start it. Confirm `systemctl is-active expense-integration.service` and verify `ss -ltn` shows `127.0.0.1:43188`, never a public listener.
6. Configure the operator-approved staging hostname and certificate paths in the Nginx template, install it under `/etc/nginx/conf.d/` (do not replace the existing Pantry Plan vhost), run `nginx -t`, and reload Nginx. Confirm HTTPS redirects, only `/api/integrations/v1/` is served, and all other paths return `404`.
7. Verify unauthenticated requests return `401 invalid_credential` with `Cache-Control: no-store` and no CORS headers; then run the HS-09 authenticated identity, discovery, create, receipt, replay/conflict, stale-generation, foreign-resource and isolation checks from the staging bot network. Never expose the writer port or database credential to the bot/PWA.

## Rollback

Stop and disable `expense-integration.service`, remove the staging Nginx vhost and reload Nginx, then remove `/etc/expense-writer` and `/opt/expense-writer`. Leave the Pantry Plan service, Host 1 database, R2 backups, Cloudflare Pages origin and staging Supabase project untouched. Do not revoke staging credentials as part of a rollback; `HS-08` teardown is a separate operator decision.

## Secrets and evidence

Keep `writer.env` and the CA private to the host/operator, redact tokens/passwords/project references/UUIDs from evidence, and remove temporary deployment credentials after verification. See [the Expense Integration spec](../specs/expense-integration.md#hosted-https-staging-profile-prepared-hs-09) for the contract and acceptance boundary.
