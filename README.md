# Expense Tracker PWA

A local-first personal finance tracker with optional Supabase cloud sync.
Data lives in IndexedDB on your device — the app works fully offline.
When Supabase is configured, changes sync across devices automatically.

**Status:** Active use since June 2026. Current release: [`APP_VERSION`](src/lib/version.ts).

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

The separate [Expense Integration pilot](specs/expense-integration.md) runs on loopback against disposable PostgreSQL. A hardened WSL local-only writer profile keeps that loopback listener and connects only outbound to the separate synthetic Supabase staging database with pinned verified TLS and a project-reference check; `P3` synthetic staging passed `HS-01`–`HS-07`. The hosted synthetic staging `HS-09` writer was deployed on Host 1 on 2026-12-23 using the `deploy/` package (non-root systemd unit, loopback upstream, restricted-path Nginx TLS proxy, protected environment and production runtime packaging), passed hosted HTTPS route, auth-isolation, replay/conflict, stale-generation, foreign-resource, concurrency and path-boundary checks, and has a repeatable `npm run verify:hosted-writer` check; a 2026-12-24 simulated-Telegram bot path over the hosted writer passed confirm/duplicate/restart recovery. Live 1-sender staging-bot HTTPS delivery and Chromium staging PWA cloud-to-device re-sync passed on 2026-12-24. A scoped data-only restore drill into a new socket-only disposable local PostgreSQL cluster is shipped, and the synthetic `P3` run verified encrypted R2 backup/restore plus operation-key replay (`HS-07`); production recovery remains a separate gate. Household Assistant docs record the Host 1 single-household personal cutover passed `G1`–`G12` on 2026-12-26, and the personal PWA production deployment serves `v0.38.0` (PR #26 merged 2026-12-31; `v0.38.1` deployment patch adds `out/sw.js` build/output wiring; earlier PR #22/#23/#24 merged 2026-12-29); operator applied `020_lockdown_non_managed_writes.sql` on 2026-12-29 with SELECT-only grants verified; `021_templates_and_occurrence_resolutions.sql` is local/reviewable pending rollout, and `022_cash_denomination_account_scope.sql` (per-account cash denomination scope) is unchanged and operator-reported applied to live Supabase on 2026-12-31 (column/index/FK/functions OK, anon EXECUTE revoked, 0 legacy rows in table; not independently re-verified from this environment); its client adoption landed in `v0.38.0` (IDB v22). Authenticated live sync and Host 1 bot smoke remain operator follow-ups (not verified here). It does not change the PWA's static deployment or use the portfolio server.

---

## Architecture

```
src/
├── app/                    # Next.js App Router pages
│   ├── page.tsx            # /          – Summary / Dashboard
│   ├── login/
│   │   └── page.tsx        # /login     – Google OAuth + magic-link sign-in
│   ├── accounts/
│   │   ├── page.tsx        # /accounts  – Accounts hub (Accounts / Reconcile / Stocks)
│   │   └── detail/
│   │       └── page.tsx    # /accounts/detail/?id=<uuid> – Account passbook
│   ├── plan/
│   │   └── page.tsx        # /plan      – Budgets / Payout / Bills & CC tabs
│   ├── stocks/
│   │   └── page.tsx        # /stocks    – Holdings / Transactions / Dividends
│   ├── transactions/
│   │   └── page.tsx        # /transactions – Full transaction list
│   ├── available-balance/
│   │   └── page.tsx        # /available-balance – Balance reconciliation
│   ├── payout/
│   │   └── page.tsx        # /payout    – Legacy payout calculator
│   └── settings/
│       └── page.tsx        # /settings  – Accounts, Categories, Templates, Stocks, Sync, Data, App Lock
├── components/
│   ├── auth/               # AuthGuard (route gate), PinScreen (PIN entry overlay)
│   ├── common/             # Button, Input, Dropdown
│   ├── forms/              # QuickAddSheet, EditTransactionModal, TransactionFormFields
│   ├── layout/             # Header (tab nav, user email, sign-out, version badge, sync status, mobile bottom nav), InstallHint, ServiceWorkerRegistration, ThemeSync, AutoBackup, GlobalErrorBanner
│   ├── summary/            # MonthlySummaryCard orchestrator, OverviewHero, BudgetWatchlist, BudgetEditor, AccountsSnapshot, RecentTransactionsStrip, BalanceSheetSummary, PortfolioSummaryCard, CategoryBreakdown, TransactionList
│   ├── plan/               # PayoutPlanBoard/ColumnCard/Editor, InstallmentBillsPanel/Modal
│   ├── stocks/             # HoldingsTable, TransactionLog, DividendLog, ManageTickers
│   ├── accounts/           # AccountPassbookTable, ReconcileDrawer
│   └── available-balance/  # CashDenominationInput (per-account scoped)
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
│   ├── pay-prefill.ts         # Shared liability Pay QuickAdd prefill helper
│   ├── install-prompt.ts      # Device-local A2HS prompt capture/standalone helper
│   ├── csv-import.ts          # Google Sheets CSV import
│   ├── constants.ts           # DB config, store names
│   └── *.test.ts              # Co-located unit tests
├── scripts/generate-sw.mjs    # build step: versioned out/sw.js precache app-shell generator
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
- **Retention & discoverability (v0.37.0):** empty Overview `GettingStartedChecklist` + QuickAdd setup guidance/Settings deep links, aggregate current-month pacing line, draft-only `Use last month's spending`, budgetless prompt + `This month` resets/safe rollover/mobile Ledger month row, scope-keyed non-monetary QuickAdd sticky defaults + Ledger `Repeat`, plain-cash default with opt-in full-width denominations (single-cash guard retired by DD-124 in v0.38.0; other clauses active)/mobile reconcile sheet, wrapping identities/compact mobile bills/template action layout. See [retention plan](specs/retention-ux-pass.md).
- **QuickAdd UX pass (v0.38.2, DD-126):** active Amount+keypad editing under `hideAmounts` reveals the raw draft + `₱` prefix only while editing and re-masks on Done (even with zero prior keypad presses)/Hide pad/outside pointer or focus/close/toggle-on (preview stays `= ****`; any masked open focuses the heading, Done keeps focus on the Keypad toggle inside the dialog); compact `<md` defaults the keypad collapsed, focuses the heading, keeps native/custom keyboards mutually exclusive, scrolls Amount+keypad into view, and meets 390×844/320×640 first-paint hierarchy on a default open without due banner/setup notice; validation errors focus/scroll the invalid field/rail with visible focus ring and wire `#quick-add-error` ARIA; keypad toggle has valid `aria-controls` and neutral `Done`; broken-template chips never widen/pan the scroll body. See [quick-add plan](specs/quick-add-ux-pass.md).
- **QuickAdd deferred polish (v0.39.0, DD-127–DD-130):** entry surfaces use `Expense`/`Income`/`Transfer` + `Save Expense`/`Save Income`/`Save Transfer` (Settings Templates same + `Refund`) while account-flow metrics stay `Inflow`/`Outflow`; `All (N)` template picker closes/clears/unmounts on selection, restores focus by fixed/variable + desktop/compact rules, announces `Selected template “<name>”.`, and collapses on first Escape before the second closes the sheet; template chips keep single-line truncation with masked `title` matching `aria-label` (wrapping rejected); From/To Account and Category rails lead with a `Search` chip/inline searchable panel when ≥7 options (case-insensitive, archived excluded, one panel open at a time, Escape hierarchy, validation ignores Search trigger); setup-notice links are atomic ≥44px rows with ≥8px gaps. See [quick-add polish plan](specs/quick-add-polish-pass.md).
- **Due & Payday (conditional, v0.34.0):** derived suggestions from scheduled templates, payout paydays, and liability billing cycles in a 14-day lookback / 7-day lookahead window; explicit `Review & Log` opens prefilled QuickAdd, `Skip` is reversible, and no ledger writes happen silently.
- **Monthly Budget:** Overview-only health summary pills (over, near limit,
  unbudgeted, on track) and alert-first ordering, plus `Planned` / `Spent` /
  `Left` or `Over` summary with an exception line, simplified category rows with
  real over-budget ARIA and one-tap `Set budget`, current-month pacing, and the
  inactive-category toggle. The single `Edit Budgets` button opens the shared
  `BudgetEditor` (also at `/plan?tab=budgets`) with `This month` / `Monthly
  default` scopes, source badges, draft-only `Copy last month`, and save-all-
  dirty-scopes behavior.
- **Accounts Snapshot:** compact rows at every breakpoint (no horizontal-scroll
  table) showing each account's Ending Balance prominently plus Starting,
  Inflow, and Outflow, account link, liability type/owed/credit badge, rollups,
  `_orphaned` row with orphan review link, `TOTAL` footer, and internal-transfer
  footnote. Archived accounts remain visible. Active owed liability rows include
  the compact inline **Pay** action (`Pay Card`/`Pay BNPL`/`Pay Loan`; accessible
  name `${visibleLabel} for <account name>`, e.g. `Pay Card for BPI Visa`), opening QuickAdd prefilled as a transfer into the
  liability with no write until Save (DD-123).
- **Install hint / offline shell:** a dismissible device-local `Install Expense
  Tracker for faster access` hint renders as a non-flow floating toast (bottom-right
  on desktop, above the mobile BottomNav on smaller viewports) only when
  non-standalone, not dismissed, local transaction data exists, and a
  `beforeinstallprompt` event was captured (`Install` + `Dismiss`) or iOS/Safari-like
  browser-menu guidance applies (guidance + `Dismiss` only). Showing/dismissing never
  shifts page content. Production builds emit a versioned offline app-shell service
  worker (`out/sw.js`) that only activates after every precache URL is confirmed
  cached (failed install deletes the partial cache and retries); open pages are never
  auto-reloaded, stale caches are removed, and push notifications are declined
  (DD-125).
- **Cash Flow Trend:** paired trailing six-month Income/Expense bars with month selection and sr-only table.
- **Recent Transactions:** latest five selected-month transactions with refund,
  reconciliation adjustment, and transfer-fee semantics, or an empty-month
  `Add a transaction` CTA.
- **Balance Sheet:** prominent Net Worth plus compact divided blocks for
  Spendable Cash, Credit & Payables (utilization color), Savings & Goals, and
  conditional Custodial / Shared.
- **Breakdown:** one unified Expense → Income → Transfers grouped
  category/account view with Category/Account tabs on every viewport.

Current locked DOM order: **Hero → Due & Payday (conditional) → Monthly Budget/editor → Cash Flow Trend → Recent Transactions → Balance Sheet → Accounts Snapshot → Category Breakdown**. Desktop (`lg+`) uses a full-width Hero, the conditional Due & Payday card, a top two-column pair (Budget/editor + Trend left; Recent + Balance right), and full-width Accounts Snapshot + Breakdown below. Mobile/tablet stack in the same DOM order. The
empty state shows `No data yet` setup guidance with an `Open Settings` link. All
amounts respect the header hide-amounts toggle. See the
[overview redesign spec](specs/overview-redesign.md).

### `/accounts` (and `/accounts/detail/?id=<uuid>`) — Accounts Hub & Passbooks

Accounts hub with `?tab=accounts|reconcile|stocks` roving-keyboard tabs: account
cards with links to derived passbook statements, inline reconciliation list and
drawer, and an embedded Portfolio summary driven by Stocks holdings. Historical
accounts stay visible (including archived cards); account-scoped `+ Add` / Pay
shortcuts lock the target account across Outflow/Inflow/Refund/Transfer. Detail
pages show the per-account passbook with consumer/accounting header modes and
an explicit Edit action in expanded row/card details using the shared
`EditTransactionModal` (archived accounts stay editable while new entries stay
disabled); `View in Ledger →` opens `/transactions` filtered to that account
across all months. See the
[account entry & passbook editing spec](specs/account-ledger-entry-and-edit.md).

### `/plan` (`?tab=budgets|payout|bills`) — Plan Hub

Three URL-synced client tabs: **Budgets** (shared `Monthly Budget` watchlist and
`BudgetEditor`, month selector), **Payout** (rolling payout-plan board with
cycle chips, income sources, account-grouped allocations, linked installment
sinking, auto-split savings and transfer checklist), and **Bills & CC**
(installment tracker grouped by liability account). Plan and Accounts use
roving keyboard tabs (`ArrowLeft/Right`, `Home/End`); the mobile payout cycle
chips use the same pattern.

### `/stocks` — Stocks Portfolio

Holdings table/cards, transaction log, dividend log, Manage Tickers, Portfolio
summary card, price refresh, and Copy Summary text export. All display amounts
respect the hide-amounts toggle (including Copy Summary clipboard output), and
unfocused monetary inputs show `****` until focused while non-monetary fields
stay visible (DD-115); edit forms stay editable.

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
selected date. Cash accounts have a per-account scoped denomination breakdown
grid (₱1000, ₱500, … ₱1); difference shows `current - expected`. Multiple cash
accounts (including archived cash) reconcile independently, plain-total saves
clear only that account's breakdown for the date, and legacy unresolved
`accountId: null` rows are preserved in storage/backups but ignored by the UI
(DD-124). This is not read-only: valid
balances persist snapshots, and an explicit **Post Adjustment** posts a signed
reconciliation adjustment that converges expected balance while remaining
excluded from monthly income, spending, budgets, and bot summary. Pristine
unentered rows stay neutral until a valid number (including explicit `0`) is
entered; liability rows display neutral Expected Owed / Current Owed / Credit
while persisting canonical signed values.

### `/payout` — Payout Calculator

Standalone calculator for splitting a total amount across people (default:
Savings, Gy, John, Sona, Daryl). Percentage or flat-amount mode. Savings row
has a sub-split (Emergency/Wants/Investment/Motor). Saves to IndexedDB but
does **not** create ledger transactions.

### `/settings` — Settings

Settings sections are URL-synced via `?section=accounts|categories|templates|stocks|preferences|data|applock`
inside `<Suspense>`. **Accounts:** inline add/edit/delete with
delete-blocked-if-in-use checks, drag-and-drop/keyboard reordering, and
`Hide from pickers` / `Archived`. **Categories:** grouped by
type (Income/Expense/Transfer), same CRUD + reorder; same-name categories
allowed across types. **Templates:** manages QuickAdd templates (name,
type/entry kind, optional amount, category/accounts/fee/note, optional
cadence/schedule, reorder, delete with confirmation, broken-reference warnings,
read-only scope lock). **Stocks:** Manage Tickers. **Preferences & Sync:**
Appearance (`Light`/`Twilight`/`System`), Passbook Statement Headers
(consumer/accounting), and Cloud Sync status, last sync time, decision
items, Sync Now, and Re-sync all. **Data Tools:** Backup & Restore (JSON
export/import below), CSV export, import from JSON or CSV (Google Sheets
format) with preview, and Missing Account Review. CSV re-import replaces the
managed dataset; Settings shows local/cloud progress and offers explicit
conflict recovery. Missing Account Review lets you inspect unknown account IDs
and choose a replacement account. See the [CSV import contract](specs/csv-import.md)
for replacement scope and repair safeguards. **App Lock:** enable/disable a
local PIN-based privacy lock, change PIN; the PIN is hashed with PBKDF2 and
stored only in localStorage. **Sign out** is visible when authenticated. Hidden
amounts persist as a device-local viewing preference (DD-114) and mask displayed
account balances, review/preview amounts, ticker prices, and unfocused monetary
inputs (`****` until focus; non-monetary fields stay visible, DD-115) while edit
forms remain usable.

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
   SQL Editor (run every file in order: 001 through 022)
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

### Offline app shell & install hint (v0.38.0)

`npm run build` runs `next build && node scripts/generate-sw.mjs` (an explicit
build chain rather than an npm lifecycle hook), which writes `out/sw.js` with a versioned cache
(`expense-tracker-shell-<app version>-<content hash>`) and a precache manifest
for all exported route HTML files, `/manifest.json`, `/icons/*`, and
`/_next/static/*` assets. The service worker:

- fetches every precache URL with bounded concurrency and retries, verifies all
  entries exist in the cache, and only then calls `skipWaiting()`; if any URL still
  fails it deletes the partial cache and rejects install so the browser retries
  instead of activating an incomplete shell; on activation it claims clients,
  deletes old shell caches, and never auto-reloads open pages (new shell applies
  on next navigation/reload);
- ignores non-GET and cross-origin requests entirely (Supabase/auth/foreign
  origins are never cached), never caches API/JSON user data, and keeps Next
  `_rsc`/`.txt` RSC payload requests network-only without HTML fallback;
- serves navigations network-first with cached route/`/` fallback and
  same-origin precached static assets cache-first with network fallback.

Registration is client-only and production-only at `/sw.js?v=<APP_VERSION>`
(`ServiceWorkerRegistration`); `next dev`/Jest never register. The service worker
requires a production/static build served over HTTPS or localhost, and IndexedDB
remains the source of truth. The install hint is device-local and dismissible
(`expense_tracker_install_hint_dismissed_v1`); push notifications are explicitly
declined (DD-125). See [`specs/cash-scope-paycard-pwa.md`](specs/cash-scope-paycard-pwa.md).

### Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Production build + explicit `node scripts/generate-sw.mjs` generating `out/sw.js` |
| `npm run start` | Serve production build |
| `npm run lint` | ESLint |
| `npm run check:docs` | Docs/config consistency check (links, migrations, versions, Turbopack root) |
| `npm run audit:seed` | Seed repeatable local design-audit profile (see [docs/design-audit.md](docs/design-audit.md)) |
| `npm test` | Unit tests (Jest) |
| `npm run test:e2e` | E2E tests (Playwright, `next dev`) |
| `npm run test:e2e:prod` | Static-export E2E suite (filters/archive/templates/offline app shell) |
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
# Static export is written to out/ — deploy the out/ directory to Vercel, Cloudflare Pages, etc.
```

**Recommended:** Vercel (optimized for Next.js), Cloudflare Pages, or any
static host. Zero backend configuration required — auth and sync connect to
your Supabase project at runtime. The generated `out/sw.js` must be deployed
with the rest of `out/`; service worker registration only happens in production
builds over HTTPS or localhost (not `next dev`), and offline navigation uses the
versioned precache manifest. Push notifications are not implemented.
`vercel.json` selects plain static mode (`framework: null`), pins `buildCommand`
to `npm run build`, and sets `outputDirectory` to `out` so Vercel serves the
static export including `out/sw.js` instead of using the Next.js adapter. Vercel deploys production from pushes to `main`; the static `out/`
directory can also be deployed manually to any static host.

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

Auto-backup exists: on app load the app snapshots data to `localStorage`
(throttled to once per 24 hours), and **Settings → Backup & Restore** offers
**Restore from auto-backup** (`specs/auto-backup.md`). Keep exporting
externally as a habit — localStorage is on-device only and not a substitute for
off-device backups. Cloud sync via Supabase provides cross-device redundancy.

---

## Specs

Detailed specs live in [`specs/`](./specs/). The [index](./specs/README.md)
tracks what's done, in progress, and deferred.
