# Expense Integration pilot

The command-only Household Assistant pilot records ordinary PHP expenses in the sender's own disposable ledger. The integration is separate from the static PWA and portfolio server. It is not deployed or approved for personal ledgers.

## Run on disposable data

From the app directory on a non-root Linux account with Python 3, Node.js 22+ and PostgreSQL server tools (`pg_config`, `initdb`, `pg_ctl`, `psql`), install locked dependencies with `npm ci`, then run:

```sh
npm run test:expense-integration
```

This starts a fresh PostgreSQL cluster on a private Unix socket, applies the existing ledger migrations, generates two independent credentials, launches the real HTTP writer on `127.0.0.1:43188`, exercises its public routes and disposes of its processes and data. Use `-- --port <free-port>` if the default API port is occupied. To keep the writer running for the Telegram pilot, run `npm run test:expense-integration -- --serve`. Source the printed private `expense.env` path in the bot's shell; it exports `PILOT_EXPENSES_BASE_URL` and `PILOT_EXPENSE_TOKEN_A/B`. The balances and categories are synthetic. Stop with Ctrl-C. Never apply the fixture's migrations or seed data to a normal database.

The writer alone runs with `npm run server:expenses`. `EXPENSE_INTEGRATION_DATABASE_URL` is a writer-only credential for a restricted PostgreSQL login granted membership in `expense_integration_api`; never give it to the bot or browser. The writer binds to loopback and `EXPENSE_INTEGRATION_PORT` defaults to `43188`. Use the disposable harness for this pilot, not a production connection string.

## Contract and data model

- The [consumer HTTP contract](../../../household-assistant/docs/integrations.md#5-expense-tracker-api) defines `/api/integrations/v1/identity`, `/accounts`, `/categories`, `POST /expenses`, and `/operations/{operation_id}`. Requests use a ledger-bound bearer token, never a caller-supplied owner ID. POST requires an operation UUID and RFC 8785 request fingerprint semantics.
- The private integration schema stores SHA-256 credential digests, revocation timestamps, and successful receipts scoped by principal and operation ID. The restricted writer login executes the integration dispatcher and does not get direct ledger-table privileges. A ledger owner is a Supabase Auth user; the local harness reproduces the Postgres auth schema/role boundary with disposable users, not the live Auth service.
- Receipt replay precedes mutable-field and generation validation. For new work the writer serializes with replacement on the ledger's generation row. Ownership, positive PHP amount, current expense category and account are validated before inserting a transaction and its success receipt atomically. Budget targets are unchanged. A later replacement may supersede the row; replay still returns the original receipt.
- A committed ledger row is not evidence of PWA visibility. The next successful independent PWA sync must be exercised separately.

## File map and acceptance

- `server/expense-integration.ts`: separate loopback HTTP service; authenticates each route and maps database results to the documented envelopes.
- `supabase/migrations/010_expense_integration.sql`: private schema, scoped credential and receipt records, generation-aware transactional dispatcher.
- `supabase/tests/expense-pilot.py`: disposable two-ledger HTTP verification and development launch.

Required pilot proof: isolated identity and discovery; foreign account/category/receipt and revoked credentials refused; one stored expense per key including simultaneous replay; conflicting payload refused; invalid amounts/dates/generations rejected without a receipt; stale generation writes nothing; and replacement can supersede a row without changing the original receipt. Hosted Supabase/PWA sync and production activation are not covered by the local pass.
