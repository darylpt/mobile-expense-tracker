# Hosted Expense Integration Writer deployment templates

These files document the existing Host 1 writer service and two profiles:

- **Historical synthetic staging (`HS-09`, deployed and verified on Host 1 on 2026-12-23):** separate Supabase Free-plan project `homelog-expense-staging`, now on reviewed migrations `001`–`018`, with synthetic principals and `expense_integration_login` only. This record is retained for the synthetic staging deployment and its repeatable two-principal verifier.
- **Approved Personal Expense Tracker Production Writer Profile:** personal Supabase docs record `001`–`018` with operator-reported `019` applied 2026-12-27 (not independently re-verified from this environment); one personal sender/principal, restricted `expense_integration_login` with zero extra grants, and read-only `--single-principal` verification. Household Assistant docs record the Host 1 single-household personal cutover passed `G1`–`G12` on 2026-12-26, with the writer active on loopback behind Nginx TLS, isolated household-bot, backup/health timers, and rollback snapshot. Authenticated live sync and Host 1 bot smoke remain operator follow-ups (not verified here).

Already verified: synthetic staging schema `001`–`018`, staging PWA `v0.28.1`, the `--single-principal` read-only verifier with fail-closed `--write` refusal (exit code `2`, zero HTTP requests) in the repository test suite, and the personal PWA now live at `v0.32.0` (PR #22 merged 2026-12-29 at merge commit `f23a6f0`, Vercel Production deployment success, public origin `https://mobile-expense-tracker-tau.vercel.app` serves HTML + JS chunk containing `0.32.0` and `/manifest.json` 200 — verified 2026-12-29). The historical pre-cutover baseline (personal Vercel PWA `v0.28.2` and Host 1 on the HS-09 synthetic staging configuration) is superseded by the executed cutover; the provisioning, cutover and rollback runbook below is retained for reference. Authenticated live sync and Host 1 bot smoke remain operator follow-ups (not verified here). The service, Nginx template and verification runbook below are shared by both profiles; only the database/CA/token and verification mode differ.

## Files

- `expense-integration.service`: non-root systemd service for the writer; reads `/etc/expense-writer/writer.env`, runs `/opt/expense-writer/server/expense-integration.ts` through the pinned `tsx` runtime, and keeps the listener on `127.0.0.1:43188`.
- `expenses-api.nginx.conf.example`: same-host TLS reverse proxy exposing only `/api/integrations/v1/` and returning `404` for every other path.
- `writer.env.example`: placeholder-only protected environment file.

## Historical initial installation sequence (HS-09 synthetic staging)

1. Install a supported Node.js 22+ runtime system-wide on the target host (for example `/usr/bin/node`; the unit sets `ProtectHome=true` and only `/usr/local/bin:/usr/bin:/bin` in `PATH`) and verify `node --version`. Copy the verified release tree to `/opt/expense-writer` as root-owned read-only application files. Run the production dependency install from that directory with `npm ci --omit=dev --ignore-scripts`; `express` and `tsx` are runtime dependencies.
2. Create a non-login `expense-writer` user and group. Create `/etc/expense-writer` (`0750 root:expense-writer`) and install the populated `writer.env` there with mode `0640` owned by `root:expense-writer`. The `expense-writer` group needs read access for the preflight command; systemd also reads `EnvironmentFile` as root. Never put the database URL in the service unit, Nginx config, logs or command line.
3. Install the single-certificate Supabase staging CA at `/etc/expense-writer/supabase-ca.crt`. The writer verifies that the CA file is owned by its process uid (`expense-writer`); make it mode `0400` owned by `expense-writer:expense-writer`. Put the exact lowercase SHA-256 in `EXPENSE_INTEGRATION_STAGING_CA_SHA256`.
4. Run preflight as the `expense-writer` user with the environment loaded; do not run it as root because the CA ownership check must match the service uid. Use the direct `tsx` entrypoint so `npm` does not need a writable home directory:

   ```sh
   sudo -u expense-writer bash -c 'set -a; . /etc/expense-writer/writer.env; set +a; cd /opt/expense-writer && ./node_modules/.bin/tsx scripts/staging-db.ts preflight --source writer'
   ```

   Preflight must pass before starting the service.
5. Install `expense-integration.service` as `/etc/systemd/system/expense-integration.service`, run `systemctl daemon-reload`, enable and start it. Confirm `systemctl is-active expense-integration.service` and verify `ss -ltn` shows `127.0.0.1:43188`, never a public listener.
6. Prepare certificate issuance before enabling the TLS block: create `/var/www/letsencrypt` (root-owned `0755`), serve `/.well-known/acme-challenge/` from it in a temporary HTTP-only vhost for the approved staging hostname, reload Nginx, and issue the certificate with Certbot webroot (`certbot certonly --webroot -w /var/www/letsencrypt -d <staging-hostname>`). Then replace the placeholder hostname and Let's Encrypt certificate paths in the Nginx template and install it as a separate vhost without replacing existing vhosts; remove the temporary HTTP-only vhost so only the full template's HTTP server block remains for that hostname. Add a Certbot deploy hook such as `/etc/letsencrypt/renewal-hooks/deploy/reload-nginx` that runs `nginx -t && systemctl reload nginx`; run `nginx -t` and reload Nginx, then verify `certbot renew --dry-run`. Confirm HTTPS works, HTTP redirects with `301`, only `/api/integrations/v1/` is served, and all other paths return `404`.
7. Verify unauthenticated requests return `401 invalid_credential` with `Cache-Control: no-store` and no CORS headers; then run the HS-09 authenticated identity, discovery, create, receipt, replay/conflict, stale-generation, foreign-resource, concurrent-replay and isolation checks from the staging bot network. Never expose the writer port or database credential to the bot/PWA.

## Approved Personal Expense Tracker Production Writer Profile (Host 1 cutover executed)

### Status and verification boundary

- **Already verified:** synthetic staging `homelog-expense-staging` on reviewed migrations `001`–`018`; staging PWA baseline `v0.28.1`; the `scripts/verify-hosted-writer.mjs` `--single-principal` read-only verifier (including fail-closed `--single-principal --write` exit code `2` with zero HTTP requests) through repository tests; and the personal PWA now live at `v0.32.0` (PR #22 merged 2026-12-29 at merge commit `f23a6f0`, Vercel Production deployment success, public origin `https://mobile-expense-tracker-tau.vercel.app` serves HTML + JS chunk containing `0.32.0` and `/manifest.json` 200 — verified 2026-12-29).
- **Personal cutover executed (per Household Assistant docs):** the Host 1 single-household personal cutover passed `G1`–`G12` on 2026-12-26, with the writer active on loopback behind Nginx TLS, isolated household-bot, backup/health timers, and rollback snapshot. Personal Supabase docs record `001`–`018` with operator-reported `019` applied 2026-12-27 (not independently re-verified from this environment).
- **Historical pre-cutover baseline:** Host 1 previously ran the HS-09 synthetic staging writer and the personal Vercel PWA was `v0.28.2`; that baseline is retained in the historical HS-09 record and runbook, not current state.
- **Operator follow-ups:** authenticated live sync and Host 1 bot smoke remain operator follow-ups and are not verified from this repository/environment. Do not mark them verified from the historical HS-09 record or local tests.

### 1. Provision the personal Supabase writer login and token

Run as the schema owner (`postgres`) in the personal Supabase project. Provision the restricted login with only the API role membership and **zero extra grants** (no direct schema/table/column/sequence/function grants, `CREATE`, ownership or default privileges):

```sql
CREATE ROLE expense_integration_login LOGIN
  NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION INHERIT
  PASSWORD '<writer-password>';
GRANT expense_integration_api TO expense_integration_login;
```

Generate a personal bearer token (the writer accepts a 43+ character base64url-style token; never print it into shell history/evidence or commit it):

```sh
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Insert only its lowercase SHA-256 hash mapped to the personal Auth user UUID into `expense_integration.credentials`:

```sql
INSERT INTO expense_integration.credentials (token_hash, user_id)
VALUES (
  encode(pg_catalog.sha256(convert_to('<personal-bearer-token>', 'UTF8')), 'hex'),
  '<personal-auth-user-uuid>'
);
```

The password is percent-encoded only in the connection URL; the token plaintext is never stored in the database or repository.

### 2. Run preflight against personal Supabase

`EXPENSE_INTEGRATION_STAGING=true` is **required** for personal production: it enables the remote verified-TLS Supabase writer profile (it does not mean the ledger is synthetic). Prepare an updated `writer.env` containing `EXPENSE_INTEGRATION_STAGING=true`, the personal project ref, the lowercase SHA-256 of the personal project CA, and the personal verified-TLS pooler URL:

```sh
EXPENSE_INTEGRATION_STAGING=true
EXPENSE_INTEGRATION_PORT=43188
EXPENSE_INTEGRATION_STAGING_PROJECT_REF=<personal-project-ref>
EXPENSE_INTEGRATION_STAGING_CA_SHA256=<64-lowercase-hex-sha256-of-personal-ca>
EXPENSE_INTEGRATION_DATABASE_URL="postgresql://expense_integration_login.<personal-project-ref>:<percent-encoded-password>@<personal-pooler-host>:5432/postgres?sslmode=verify-full&sslrootcert=/etc/expense-writer/supabase-ca.crt"
```

Prepare the personal CA PEM (`0400 expense-writer:expense-writer`) and updated `writer.env` (`0640 root:expense-writer`). Do not overwrite the current `/etc/expense-writer` until the root-only pre-cutover snapshot in step 1 below is saved. After installing them in step 2, run preflight as `expense-writer` (not root, so the CA ownership check matches the service uid):

```sh
sudo -u expense-writer bash -c 'set -a; . /etc/expense-writer/writer.env; set +a; cd /opt/expense-writer && npm run staging:db -- preflight --source writer'
```

If `npm` cannot use the service user's home directory, use the equivalent direct entrypoint `./node_modules/.bin/tsx scripts/staging-db.ts preflight --source writer`. Preflight must pass before restarting the production writer.

### 3. Host 1 in-place cutover (executed 2026-12-26 per HA docs; runbook retained)

The steps below are the retained runbook; Household Assistant docs record this cutover passed `G1`–`G12` on 2026-12-26. Do not re-run blindly; use for provisioning or rollback reference. Deploy the updated verified release to `/opt/expense-writer` first (application code and templates only; no personal credentials in the repository). Then, as root on Host 1:

1. Take a root-only pre-cutover snapshot of the existing `/etc/expense-writer` directory. The snapshot directory must be `0700 root:root`; `cp -a` preserves the original file modes/owners inside it for an exact rollback:

   ```sh
   SNAP="/root/expense-writer-precutover-$(date -u +%Y%m%dT%H%M%SZ)"
   install -d -m 0700 -o root -g root "$SNAP"
   cp -a /etc/expense-writer/. "$SNAP/"
   chmod 0700 "$SNAP"
   ```

2. Install the personal project CA PEM as `0400 expense-writer:expense-writer` and the updated personal `writer.env` as `0640 root:expense-writer`, run preflight as `expense-writer`, then restart the service:

   ```sh
   install -m 0400 -o expense-writer -g expense-writer <personal-ca.pem> /etc/expense-writer/supabase-ca.crt
   install -m 0640 -o root -g expense-writer <updated-writer.env> /etc/expense-writer/writer.env
   sudo -u expense-writer bash -c 'set -a; . /etc/expense-writer/writer.env; set +a; cd /opt/expense-writer && npm run staging:db -- preflight --source writer'
   systemctl restart expense-integration.service
   systemctl is-active expense-integration.service
   ```

3. Verify loopback-only listening, Nginx/TLS, and run the read-only single-principal verifier with only `HOSTED_WRITER_BASE_URL` and `HOSTED_WRITER_TOKEN_A` (**never** `--write` on the personal ledger):

   ```sh
   nginx -t
   ss -ltn | grep '127.0.0.1:43188'
   HOSTED_WRITER_BASE_URL=https://<personal-api-origin> \
   HOSTED_WRITER_TOKEN_A="$PERSONAL_WRITER_TOKEN_A" \
   node scripts/verify-hosted-writer.mjs --single-principal
   ```

   Success prints `HOSTED_WRITER_SINGLE_PRINCIPAL_READ_ONLY_PASS`. The verifier checks unauthenticated/invalid-token `401 invalid_credential` with no-store/no-CORS/Bearer challenge, path-boundary `404`s, authenticated `/identity`, `/accounts`, `/categories`, `/summary?month=<current-YYYY-MM>`, `/transactions?month=<current-YYYY-MM>&limit=5`, malformed `/summary?month=bad` `400`, nonexistent receipt `404`, and asserts zero `POST` requests. `--single-principal --write` must fail closed with exit code `2`, the message `--write is forbidden with --single-principal (personal ledger protection)`, and zero HTTP requests. Confirm the public `43188` port remains closed.

### 4. Clean rollback (<60s) to the pre-cutover snapshot

Restore the saved `/etc/expense-writer` snapshot and restart the prior HS-09 staging writer configuration:

```sh
SNAP="/root/expense-writer-precutover-<timestamp>"
systemctl stop expense-integration.service
rm -rf /etc/expense-writer
install -d -m 0750 -o root -g expense-writer /etc/expense-writer
cp -a "$SNAP/." /etc/expense-writer/
systemctl start expense-integration.service
systemctl is-active expense-integration.service
```

The snapshot restores the previous staging CA PEM, `writer.env` and permissions (`0750 root:expense-writer` directory, `0640 root:expense-writer` `writer.env`, `0400 expense-writer:expense-writer` CA). Leave Nginx, unrelated Host 1 services, the personal Supabase project and the frozen synthetic staging project untouched. Verify the restored service returns active; if not, stop and inspect the journal instead of widening access.

## Repeatable hosted verification

### Historical two-principal HS-09 verification (synthetic staging only)

From an operator workstation on the staging network, with a private environment file exposing the two synthetic staging tokens without printing them:

```sh
set -a
. "$HOME/.config/supabase/staging-tokens.env"
set +a
HOSTED_WRITER_BASE_URL=https://expenses-api.dptstack.com \
HOSTED_WRITER_TOKEN_A="$TOKEN_A" \
HOSTED_WRITER_TOKEN_B="$TOKEN_B" \
npm run verify:hosted-writer -- --write
```

Omit `--write` for read-only auth/discovery/path checks; `--write` adds synthetic create, replay, conflict, stale-generation, foreign-resource, receipt and concurrent same-key checks. Default mode without `--single-principal` remains the two-principal check and still requires both `HOSTED_WRITER_TOKEN_A` and `HOSTED_WRITER_TOKEN_B`. Never run the default two-principal mode or `--write` against a personal ledger.

### Personal single-principal read-only verification

After the cutover (executed 2026-12-26 per HA docs), set `HOSTED_WRITER_BASE_URL` and `HOSTED_WRITER_TOKEN_A` (no token B) and run:

```sh
node scripts/verify-hosted-writer.mjs --single-principal
```

Use `--write` only on disposable synthetic staging data. On Host 1 also check `systemctl is-active expense-integration.service`, `nginx -t`, `ss -ltn | grep '127.0.0.1:43188'`, `certbot renew --dry-run`, certificate expiry and that the public writer port is closed.

## Historical HS-09 staging teardown (separate operator decision)

Stop and disable `expense-integration.service`, remove `/etc/systemd/system/expense-integration.service`, run `systemctl daemon-reload`, remove the staging Nginx vhost and reload Nginx, then remove `/etc/expense-writer` and `/opt/expense-writer`. Leave unrelated host services, Host 1 database, R2 backups, Cloudflare Pages origin and staging Supabase project untouched. Do not revoke staging credentials as part of a rollback; `HS-08` teardown is a separate operator decision.

## Secrets and evidence

Keep `writer.env` and the CA private to the host/operator, redact tokens/passwords/project references/UUIDs from evidence, and remove temporary deployment credentials after verification. See [the Expense Integration spec](../specs/expense-integration.md#hosted-https-staging-profile-deployed-and-verified-hs-09) for the contract and acceptance boundary.
