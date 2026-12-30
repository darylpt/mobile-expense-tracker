# Expense Tracker PWA

A local-first personal finance tracker with optional Supabase cloud sync.
Data lives in IndexedDB on your device — the app works fully offline.
When Supabase is configured, changes sync across devices automatically.

**Status:** Phase 1 and Phase 2 complete. Active use since June 2026. Current release: [`APP_VERSION`](src/lib/version.ts).

---

## Tech Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router) |
| UI | React 19, Tailwind CSS 4 |
| Storage | IndexedDB via [`idb`](https://github.com/jakearchibald/idb) v8 |
| Cloud Sync | Supabase (Postgres + Auth + REST API) |
| Auth | Supabase Auth (Google OAuth + magic link, invite-only) + local PIN app lock |
| Language | TypeScript strict |
| Testing | Jest 30 (unit) + Playwright 1.61 (E2E) |
| Linting | ESLint 9 with `eslint-config-next` |

Everything is `'use client'` — no server components, API routes, or server actions.

The separate [Expense Integration pilot](specs/expense-integration.md) runs on loopback against disposable PostgreSQL. A hardened WSL local-only writer profile keeps that loopback listener and connects only outbound to the separate synthetic Supabase staging database with pinned verified TLS and a project-reference check; `P3` synthetic staging passed `HS-01`–`HS-07`. The hosted synthetic staging `HS-09` writer was deployed on Host 1 on 2026-12-23 using the `deploy/` package (non-root systemd unit, loopback upstream, restricted-path Nginx TLS proxy, protected environment and production runtime packaging), passed hosted HTTPS route, auth-isolation, replay/conflict, stale-generation, foreign-resource, concurrency and path-boundary checks, and has a repeatable `npm run verify:hosted-writer` check; a 2026-12-24 simulated-Telegram bot path over the hosted writer passed confirm/duplicate/restart recovery. Live staging-bot HTTPS delivery and PWA re-sync remain follow-up checks. A scoped data-only restore drill into a new socket-only disposable local PostgreSQL cluster is shipped, and the synthetic `P3` run verified encrypted R2 backup/restore plus operation-key replay (`HS-07`); production recovery remains a separate gate. Household Assistant docs record the Host 1 single-household personal cutover passed `G1`–`G12` on 2026-12-26, and the personal PWA is live at `v0.33.0` (PR #22/#23/#24 merged 2026-12-29; verified public origin + `/manifest.json`); operator applied `020_lockdown_non_managed_writes.sql` on 2026-12-29 with SELECT-only grants verified, and migration `021_templates_and_occurrence_resolutions.sql` is local/reviewable pending rollout. Authenticated live sync and Host 1 bot smoke remain operator follow-ups (not verified here). It does not change the PWA's static deployment or use the portfolio server.

---

## Architecture

```
src/
├── app/                    # Next.js App Router pages
│   ├── page.tsx            # /          – Summary / Dashboard
│   ├── login/
│   │   └── page.tsx        # /login     – Google OAuth + magic-link sign-in
│   ├── transactions/
│   │   └── page.tsx        # /transactions – Full transaction list
│   ├── available-balance/
│   │   └── page.tsx        # /available-balance – Cash reconciliation
│   ├── payout/
│   │   └── page.tsx        # /payout    – Payout calculator
│   └── settings/
│       └── page.tsx        # /settings  – Accounts, Categories, Cloud Sync, Backup
├── components/
│   ├── auth/               # AuthGuard (route gate), PinScreen (PIN entry overlay)
│   ├── common/             # Button, Input, Dropdown
│   ├── forms/              # QuickAddSheet, EditTransactionModal, TransactionFormFields
│   ├── layout/             # Header (tab nav, user email, sign-out, version badge, sync status, mobile bottom nav)
│   ├── summary/            # MonthlySummaryCard orchestrator, OverviewHero, BudgetWatchlist, AccountsSnapshot, RecentTransactionsStrip, BalanceSheetSummary, CategoryBreakdown, TransactionList
│   └── available-balance/  # CashDenominationInput
├── context/
│   ├── AuthContext.tsx     # Auth provider, app lock state, OAuth + magic-link sign-in/sign-out
│   └── TransactionContext.tsx  # Global state + auth-aware cache lifecycle
├── hooks/
│   ├── useTransactions.ts     # Derived views from TransactionContext
│   ├── useAccounts.ts         # Account CRUD
│   └── useCategories.ts       # Category CRUD
├── lib/
│   ├── idb.ts                 # IndexedDB CRUD + sync queue + migrations
│   ├── sync.ts                # Outbox sync (processSyncQueue, pullStore, backgroundSync)
│   ├── supabase.ts            # Supabase client (null if env vars missing)
│   ├── utils.ts               # Formatting, date math, aggregations
│   ├── aggregations.ts        # Account balance, income/expense breakdown
│   ├── reconciliation.ts      # Expected balance computation
│   ├── csv-import.ts          # Google Sheets CSV import
│   ├── constants.ts           # DB config, store names
│   └── *.test.ts              # Co-located unit tests
└── types/
    └── index.d.ts             # All TypeScript interfaces
```

### Data flow

```
UI Components → hooks → TransactionContext (in-memory cache)
                            ↕
                      idb.ts (IndexedDB — source of truth)
                            ↕
                    sync.ts (outbox queue → Supabase REST)
```

### Sync architecture (outbox pattern)

Local changes are saved immediately in IndexedDB and queued for background sync. See the [sync contract](specs/local-first-sync-supabase.md) for generation-fenced managed writes, timestamp merging, and conflict recovery.

---

## Routes / Screens

### `/login` — Sign-in (Google OAuth + magic link)

Shown when Supabase is configured and no session exists. **Google OAuth is the
primary action** — a single click redirects to Google via Supabase. Magic link
(email) is the fallback. Invite-only (no sign-up form). When Supabase is not
configured, auth is disabled entirely and the app works fully offline.

### `/` — Summary / Dashboard

Decision-first Overview orchestrated by `MonthlySummaryCard`:

- **Hero:** integrated month navigation (`Previous month` / `Next month`),
  month heading, transaction/transfer count, one `Net Cash Flow` amount, and a
  compact divided metric strip (`Income`, `Expenses`, `Transfers`, `Saved`
  `this month`). When the previous month has transactions, a spending context
  line compares against it (masked when amounts are hidden).
- **Due & Payday (conditional, v0.34.0):** derived suggestions from scheduled templates, payout paydays, and liability billing cycles in a 14-day lookback / 7-day lookahead window; explicit `Review & Log` opens prefilled QuickAdd, `Skip` is reversible, and no ledger writes happen silently.
- **Budget Watchlist:** Overview-only health summary pills (over, near limit,
  unbudgeted, on track) and alert-first ordering, plus Planned/Actual/Difference
  totals, per-category progress bars, inactive-category toggle, and the single
  `Edit Budgets` button with the month-keyed budget targets editor.
- **Accounts Snapshot:** compact rows at every breakpoint (no horizontal-scroll
  table) showing each account's Ending Balance prominently plus Starting,
  Inflow, and Outflow, account link, liability type/owed/credit badge, rollups,
  `_orphaned` row with orphan review link, `TOTAL` footer, and internal-transfer
  footnote. Archived accounts remain visible.
- **Cash Flow Trend:** paired trailing six-month Income/Expense bars with month selection and sr-only table.
- **Recent Transactions:** latest five selected-month transactions with refund,
  reconciliation adjustment, and transfer-fee semantics, or an empty-month
  `Add a transaction` CTA.
- **Balance Sheet:** prominent Net Worth plus compact divided blocks for
  Spendable Cash, Credit & Payables (utilization color), Savings & Goals, and
  conditional Custodial / Shared.
- **Breakdown:** one unified Expense → Income → Transfers grouped
  category/account view with Category/Account tabs on every viewport.

Current locked DOM order: **Hero → Due & Payday (conditional) → Budget Watchlist/editor → Cash Flow Trend → Recent Transactions → Balance Sheet → Accounts Snapshot → Category Breakdown**. Desktop (`lg+`) uses a full-width Hero, the conditional Due & Payday card, a top two-column pair (Budget/editor + Trend left; Recent + Balance right), and full-width Accounts Snapshot + Breakdown below. Mobile/tablet stack in the same DOM order. The
empty state shows `No data yet` setup guidance with an `Open Settings` link. All
amounts respect the header hide-amounts toggle. See the
[overview redesign spec](specs/overview-redesign.md).

### `/transactions` — Transaction List

Full list with URL search-param filtering: type chips (income/expense/transfer),
month range, account, category, text search. Date grouping toggle, pagination
(50/page) when no filters active. Mobile card layout, desktop table layout.
Edit modal and inline delete. Selected filters persist when you leave and return
via the Transactions tab. Shared URL queries take precedence; `Clear all` forgets
the selection. See the [filter persistence contract](specs/transaction-filters.md)
for storage scope and account isolation.

### `/available-balance` — Cash Reconciliation

Per-account expected balance computed from transaction history up to a user-
selected date. Cash account has a denomination breakdown grid (₱1000, ₱500,
… ₱1). Difference column shows variance. Read-only — no adjusting entries.

### `/payout` — Payout Calculator

Standalone calculator for splitting a total amount across people (default:
Savings, Gy, John, Sona, Daryl). Percentage or flat-amount mode. Savings row
has a sub-split (Emergency/Wants/Investment/Motor). Saves to IndexedDB but
does **not** create ledger transactions.

### `/settings` — Settings

**Accounts:** inline add/edit/delete with delete-blocked-if-in-use checks,
drag-and-drop reordering. **Categories:** grouped by type (Income/Expense/Transfer),
same CRUD + reorder. Same-name categories allowed across types. **Templates:**
`?section=templates` manages QuickAdd templates (name, type/entry kind, optional
amount, category/accounts/fee/note, optional cadence/schedule, reorder, delete
with confirmation, broken-reference warnings, read-only scope lock).
**Tab Visibility:** toggle Balances/Payout/Stocks tabs on/off.
**App Lock:** enable/disable a local PIN-based privacy lock, change PIN.
PIN is hashed with PBKDF2 and stored only in localStorage.
**Cloud Sync:** sync status, last sync time, Sync Now, Re-sync All buttons.
**Sign out** (visible when authenticated). **Backup & Restore:** export all data
as JSON, export transactions as CSV, import from JSON or CSV (Google Sheets format).
CSV re-import replaces the managed dataset; Settings shows local/cloud progress and offers explicit conflict recovery. Missing Account Review lets you inspect unknown account IDs and choose a replacement account. See the [CSV import contract](specs/csv-import.md) for replacement scope and repair safeguards.

---

## Data Model

### Stores (IndexedDB)

The current store inventory and database version are owned by the [project data model](specs/project-spec.md#3-data-model).

### Key Types

Full definitions in `src/types/index.d.ts`.

---

## Setup

```bash
npm install
npm run dev              # Start dev server at http://localhost:3000
```

The app starts clean with no seed data. Add accounts and categories in Settings,
then record transactions using Quick Add or the Transactions page’s Add button.
For CSV import or JSON backup restore, open Settings → Data Tools (Import / Export
Data on mobile). Choose Import from Google Sheets for a CSV export.

### Optional: Supabase Cloud Sync

1. Create a Supabase project
2. Copy the project URL and anon key into `.env.local`:
   ```
   NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
   ```
3. Run the migrations in `supabase/migrations/` via Supabase Dashboard →
   SQL Editor (run every file in order: 001 through 021)
   > **Cutover warning:** migration `007_dataset_generation.sql` revokes direct
   > INSERT/UPDATE/DELETE on the six CSV-managed tables (`accounts`,
   > `categories`, `transactions`, `cash_denominations`, `payouts`,
   > `budget_targets`) and routes writes through `apply_managed_write` /
   > `replace_user_dataset`. An older client build that still writes those
   > tables directly fails with an RLS error once 007 runs. Upgrade every
   > active client and run 007 during a coordinated maintenance window.
   >
   > Migration `011_revoke_public_managed_writes.sql` is forward-only: apply
   > it to an existing project (including one already on 007/009) to remove
   > `PUBLIC` execution of `apply_managed_write`, `replace_user_dataset` and
   > `apply_revision_write` while keeping the `authenticated` grants.
   >
   > Migration `012_bind_revision_write_owner.sql` is forward-only too: if 009
   > is already applied, apply 012 to bind revision-protocol creates to
   > `auth.uid()` and repair replay receipt identity. It fails closed if 008/009
   > are absent, and 011/012 must run as the documented `postgres`/function owner.
   >
   > Migration `013_revision_receipt_fingerprint.sql` adds a request fingerprint
   > to revision receipts. Exact retries replay; legacy receipts without a
   > fingerprint and changed payload/revision are flagged for manual
   > reconciliation and are never replayed or applied.
4. **Enable Google OAuth** (optional but recommended):
   - Dashboard → Authentication → Providers → Google → Enable
   - Configure OAuth credentials (Google Cloud Console → Credentials)
   - Add the OAuth callback URL (e.g. `http://localhost:3000/login`) to
     Authentication → URL Configuration → Redirect URLs — the app sends
     Google OAuth callbacks to `${window.location.origin}/login`
   - Magic-link callbacks use the app origin (e.g. `http://localhost:3000`)
     instead; add both URLs if you use both sign-in methods
   - **Disable "Allow new user sign-ups"** to enforce invite-only (OAuth
     cannot pass `shouldCreateUser` on the client, so the dashboard setting
     is the only enforcement for OAuth)
5. Invite users via Supabase Dashboard → Authentication → Users → Invite
6. Restart the dev server — the login page appears on next load

### Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm run start` | Serve production build |
| `npm run lint` | ESLint |
| `npm run check:docs` | Docs/config consistency check (links, migrations, versions, Turbopack root) |
| `npm run audit:seed` | Seed repeatable local design-audit profile (see [docs/design-audit.md](docs/design-audit.md)) |
| `npm test` | Unit tests (Jest) |
| `npm run test:e2e` | E2E tests (Playwright, `next dev`) |
| `npm run test:e2e:prod` | Filter E2E suite against the built static export |
| `npm run server` | Portfolio API Server (port 4000, requires Supabase service_role key) |
| `npm run server:expenses` | Loopback Expense Integration writer (`127.0.0.1:43188`) |
| `npm run start:expenses` | Production dependency entrypoint for the loopback Expense Integration writer |

---

## Portfolio API Server

The `server/` directory contains a local Express API that reads your portfolio
data from Supabase and serves it as JSON. This lets AI assistants (like Hermes
Agent) fetch your latest holdings without needing access to your browser.

### Setup

1. Get your Supabase **service_role key**:
   Dashboard → Settings → API → Project API keys → `service_role` key
2. Get your **auth user UUID**:
   Dashboard → Authentication → Users → find your email → copy the UUID
3. Add both to `.env.local`:
   ```
   SUPABASE_SERVICE_KEY=sbp_yourservice_role_key_here
   PORTFOLIO_USER_ID=your-auth-uuid-here
   ```

### Run

```bash
npm run server
# → http://localhost:4000
```

### Endpoints

| Endpoint | Description |
|---|---|
| `GET /api/holdings` | Computed portfolio — per-ticker breakdown + summary |
| `GET /api/transactions` | Raw buy/sell log, newest first |
| `GET /api/dividends` | Dividend records, newest first |
| `GET /api/portfolio` | Everything bundled (holdings + raw data) |
| `GET /` | Serves the static PWA (`out/`) |

### From Hermes Agent (Docker)

```bash
curl http://host.docker.internal:4000/api/holdings
```

### Clipboard Export (no server needed)

On the Stocks tab in the app, click **📋 Copy Summary** to copy a formatted
portfolio text block to your clipboard — paste it directly into your handoff
doc.

---

## Deployment

Deploy anywhere that serves static files:

```bash
npm run build
# Deploy the .next/ directory to Vercel, Cloudflare Pages, etc.
```

**Recommended:** Vercel (optimized for Next.js), Cloudflare Pages, or any
static host. Zero backend configuration required — auth and sync connect to
your Supabase project at runtime.

---

## Backup & Restore

**This is critical.** All data lives in IndexedDB in your browser — clear site
data, switch devices, or have the PWA evicted for storage pressure and the
ledger is gone. **Export regularly.**

From **Settings → Backup & Restore**:

- **Export All (JSON)** — downloads all 18 stores (14 financial/planning + 4 safety stores) as a single `.json` file.
- **Export Transactions (CSV)** — downloads transactions only for spreadsheet
  analysis.
- **Import from file…** — select a previously exported `.json` file to
  restore all data. Confirms before overwriting.
- **Import CSV (Google Sheets)** — paste Google Sheets CSV data, preview,
  bulk-import accounts, categories, and transactions.

There is no auto-backup. Make it a habit to export after significant data entry.
Cloud sync via Supabase provides cross-device redundancy.

---

## Specs

Detailed specs live in [`specs/`](./specs/). The [index](./specs/README.md)
tracks what's done, in progress, and deferred.
