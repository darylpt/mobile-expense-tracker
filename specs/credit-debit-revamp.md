# Credit/Debit Passbook & Cashflow Revamp

Status: **All planned phases implemented & locally verified (`Phase 0` locked; `Phase 1 v0.24.0`, `Phase 2A v0.25.0`, `Phase 2B v0.26.0`, and `Phase 3 v0.27.0`, IDB v19, reviewable local migrations `016`–`018` + Household Assistant Phase 3 `contract-change` `/summary` & `/ledger` support). NONE of `014`–`018` is applied to frozen `homelog-expense-staging` (`001–013`) or any hosted database; hosted deployment remains separately gated.**
Recorded: 2026-12-24 (Phases 1, 2A, 2B completed 2026-12-24; Phase 3 completed 2026-12-25). Owning repository: `mobile-expense-tracker`. Program coordination: Household Assistant
[`docs/implementation-plan.md`](../../../household-assistant/docs/implementation-plan.md) (workspace
"Continue Expense Tracker bot development").

This spec folds the product/accounting/design audit and 2026 spreadsheet parity findings into the Expense Tracker plan.
Phase 1 (`v0.24.0`) shipped on IndexedDB v16 with zero schema/sync/bot changes; Phase 2A (`v0.25.0`) shipped typed
asset/liability/custodial accounts, custom rollups, 1-tap Pay Card, IDB v17, and reviewable local migration `016`;
Phase 2B (`v0.26.0`) shipped the rolling `PayoutPlan` board, CC/BNPL `InstallmentBill` tracker, IDB v18, and reviewable
local migration `017` (non-managed revision-RPC tables); and Phase 3 (`v0.27.0`) ships contra-expense refunds, atomic
transfer fees, explicit reconciliation adjustments, category UUID identity (`categoryId`/`feeCategoryId`), IDB v19,
reviewable local migration `018_phase3_ledger_semantics.sql`, and coordinated Household Assistant `/summary` & `/ledger`
contract updates (`POST /expenses` unchanged, zero new bot write commands). The isolated Expense Tracker pilot/writer,
the frozen `homelog-expense-staging` project (migrations `001–013` applied, `014–018` unapplied), and `R4`–`R8` release
gates remain unchanged. `P1`–`P3` and `HS-01`–`HS-09` evidence remains as recorded in Household Assistant.

## 1. Purpose

The current app is a flat 7-column spreadsheet port: every account is untyped, every transaction is a positive scalar
moving linearly between accounts, the ledger has no running balance, and key workflows from the operator's real 2026
workbook are broken or missing:

1. **Untyped accounts & distorted totals:** Credit cards, BNPL, custodial/shared buckets and savings accounts all collapse
   into one flat `TOTAL` row; internal transfers inflate total inflow/outflow; custom account rollups (e.g., main bank +
   custodial sub-bucket, or total designated savings) do not exist.
2. **Import blockers & Cash denomination bugs:** `csv-import.ts` hard-caps `MAX_ROWS = 2000` (truncating full-year
   2,100+ row ledgers), drops opening `Carry over` balances for accounts created mid-year, rejects negative-amount
   edge-case rows, and `/available-balance` hardcodes `CASH_ACCOUNT_ID = 'cash'` (broken on UUID-migrated Cash accounts).
3. **Passbook, budget & reconciliation UX defects:** Mobile hides planned budgets (`hidden md:block`), budget saving
   omits `monthStr` (overwriting global defaults), `CategoryBreakdown` uses `'transfer'` instead of `'transaction'`
   (dropping transfers) and yields `NaN%` on empty months, reconciliation inverts shortage/surplus colors
   (`expected - current`), `Math.abs` strips minus signs, navigation triggers full document reloads, and normal spending
   uses alarm red.
4. **Disconnected Payout & Bill-Tracking workflow:** The current `/payout` screen is a standalone percentage splitter
   disconnected from accounts and bills, whereas the target workflow requires a rolling multi-payout paycheck allocation
   and bill-sinking planner (income sources, account-grouped bills with fractional splits & due days, auto-split savings
   targets across real accounts, transfer checklist with completion checkmarks) paired with a Credit Card / BNPL
   installment tracker feeding weekly sinking allocations.
5. **Incomplete ledger entry semantics (Phase 3):** No first-class contra-expense refund, atomic transfer fee, traced
   reconciliation adjustment (replacing `Income/Expense adjustment` inflation), or stable `categoryId` UUID references.

Goals: full parity with the operator's 2026 cashflow/reconciliation workflow plus a typed asset/liability ledger,
derived passbook statements with running balances, mobile-visible budgets, and a calm *"Precision Passbook"* UI.
Non-goals: multi-currency, automated bank feeds, double-entry journal tables, hosted deployment or new external services.

## 2. Locked Decisions (Phase 0 Complete — 2026-12-24)

1. **Phased sequence:** Ship **Phase 1** (UX/passbook/bugfixes/import fixes, zero DB/sync/bot change) → **Phase 2A**
   (Typed asset/liability/custodial accounts, rollups, Pay Card, savings transfers; IDB v17 + Supabase `016`) →
   **Phase 2B** (Rolling `PayoutPlan` + CC/BNPL Installment Tracker; IDB v18 + Supabase `017`, zero bot API impact) →
   **Phase 3** (Refunds, atomic transfer `+ Fee`, reconciliation adjustments, `categoryId` + full bot `contract-change`;
   IDB v19 + Supabase `018+`).
2. **Navigation & static-export routing:** Bottom/top nav consolidates to **`Overview`** (`/`), **`Accounts`**
   (`/accounts` and static-export-safe `/accounts/detail/?id=<uuid>` — never dynamic `/accounts/[id]` because
   `next.config.ts` uses `output: 'export'` and `trailingSlash: true`), center **`[+]` Quick Add** bottom sheet,
   **`Ledger`** (`/transactions`), and **`Plan`** (`/plan` with Budgets, PayoutPlan & CC/BNPL Bills), plus header gear
   **`Settings`** (`/settings`). Reconcile/Cash Denominations and Stocks live inside `Accounts`; remove hidden
   `localStorage.tab_prefs` tab gating while keeping direct `/available-balance`, `/payout`, and `/stocks` routes
   working cleanly (redirecting or hosting their tabbed views).
3. **Passbook column labels:** Default consumer headers **`OUT (-) | IN (+) | Balance`** (credit cards/BNPL:
   `Charge | Payment | Owed`), with an optional **`Debit | Credit | Balance`** accounting-mode toggle + explicit legend.
4. **Quick Add defaults:** Clear `description`/note after submit while keeping `type`, `category`, and `account` sticky.
5. **Savings history migration (Phase 2A):** Reclassify legacy `type='expense'` + `toAccount != null` rows to
   `type='transaction'` (preserving category label, matching the 2026 workbook's `Transfer: Savings` convention) and
   display a one-time UI/release notice.

## 3. Architecture Decisions

### D1. Keep one signed asset-perspective ledger

Existing `transactions` rows stay the single source of truth: positive `amount`, `type` in
`income | expense | transaction`, `fromAccount`, `toAccount`, `category`, `date`, soft-delete/updated timestamps.
`ending = starting + inflow - outflow` remains the canonical account calculation, with positive = value owned and
negative = amount owed. UI renders liabilities as `Amount Owed = max(0, -endingBalance)` and shows a positive
liability balance as a credit/overpayment balance.

Every new financial calculation quantizes through a shared centavo helper (`Math.round(value * 100)`) and avoids
floating-point drift. Running balances and passbook labels are **derived**, never stored.

### D2. Typed accounts, custodial exclusion & custom rollup groups (Phase 2A)

Add to `accounts` (IDB v17, Supabase migration `016`):

- `accountClass`: `'asset' | 'liability'` (default `'asset'`)
- `accountType`:
  - asset: `cash | bank | ewallet | savings | investment | receivable | custodial | other`
  - liability: `credit_card | bnpl | loan`
- `includeInSpendableTotal`: `boolean` (default `true` for `cash | bank | ewallet | other`; default `false` for
  `savings | investment | receivable | custodial | credit_card | bnpl | loan`; user-overridable on asset accounts so
  custodial/shared buckets stay excluded from liquid spendable cash).
- Optional liability metadata: `creditLimit`, `statementDay`, `paymentDueDay` (1–28, nullable).
- Optional **Account Rollup Groups** (`accountGroups` config or persisted user rollup definitions): allow combining
  specific accounts into named summary rows (e.g., *Main Bank + Custodial Sub-Bucket*, *Total Designated Savings*)
  without duplicating transactions or distorting Net Worth.

Dashboard separates:
- **Spendable Cash**: sum of `includeInSpendableTotal === true` asset balances.
- **Savings & Goals**: `savings | investment | receivable` asset balances.
- **Custodial / Shared**: `custodial` asset balances (shown explicitly, excluded from personal spendable total).
- **Credit & Payables**: sum of negative liability balances as positive "Amount Owed"; utilization = `owed / creditLimit`.
- **Net Worth**: sum of non-custodial asset balances minus liability amounts owed (with optional toggle to view gross
  total including custodial holdings).

Per-account inflow/outflow may include internal transfers; aggregate `TOTAL` inflow/outflow and monthly income/expense
summaries exclude internal and savings transfers.

- **Archived accounts (v0.30.0, IDB v20, migration `019`):** typed accounts can be hidden from new-entry pickers with persisted/synced `archived` metadata; see [account-archive-hide.md](account-archive-hide.md).

### D3. Credit cards and card payments use existing transfer semantics (Phase 2A)

- Credit card purchase: `type='expense'`, `fromAccount=<credit_card>`, `category=<expense category>`.
- Pay card: `type='transaction'`, `fromAccount=<bank/cash>`, `toAccount=<credit_card>`, `amount=<payment>`.
- Account card screen provides 1-tap **Pay Card**, prefilled as that transfer.
- No new transaction type is introduced, keeping `/expense` and the current writer compatible.

### D4. Savings moves are transfers, not expenses (Phase 2A)

Retire `category.hasDestinationAccount` writes. New savings moves use `type='transaction'` (`fromAccount → toAccount`)
with a goal/savings category tag (matching the 2026 workbook's `Transfer: Savings`). Phase 2A migrates historical
`type='expense'` + `toAccount != null` rows to `type='transaction'` with a one-time notice; keep tolerant reads for
legacy backups/CSVs. Monthly summary shows `Inflow − True Spending − Saved = Unallocated`.

### D5. Rolling PayoutPlan & CC/BNPL Installment Tracker (Phase 2B)

Replace the standalone `/payout` splitter with two synced, account-linked stores (IDB v18, Supabase migration `017`,
using the existing `apply_revision_write` CAS + receipt-fingerprint pattern; zero changes to the 6 CSV-managed tables
or bot integration routes):

1. **`payoutPlans` store** (rolling multi-payout cashflow columns):
   - Each payout plan entry holds `payoutDate` (`YYYY-MM-DD`), `incomeSources: { id, label, amount }[]`,
     `allocations: { id, label, accountId, amount, fractionLabel?, dueDay?, checked, includeInTransferChecklist? }[]`,
     `savingsSplits: { id, accountId, pct, checked }[]`, and `transferChecklistAccountId?`.
   - Derived math (centavo-quantized): `totalIncome = Σ(incomeSources)`, `totalExpenses = Σ(allocations)`,
     `netSavings = totalIncome - totalExpenses`, `allocatableSavings = max(0, netSavings)`, each savings bucket =
     `roundCentavos(allocatableSavings * pct / 100)`, and `transferChecklistTotal = Σ(allocations where includeInTransferChecklist)`.
   - Supports cloning a payout column to the next cycle (advancing fractional labels like `2/4 → 3/4`) and optional
     1-tap "Create Transfer" shortcut that pre-fills Quick Add (never auto-posting silently).
2. **`installmentBills` store** (CC & BNPL statement/installment tracker):
   - Linked to a `liability` account (`accountId`, e.g., credit card or BNPL), with `billingDay` (e.g., 5th / 10th),
     `purchaseDate`, `product`, `totalAmount?`, `paidTerms?`, `totalTerms?`, `monthlyBill`, `sharedSplitRatio?`
     (default `1.0`, optional `0.5` for 50/50 household share), and `active` flag.
   - Computes per-account monthly bill total, household-split share (`Half`), and exposes weekly sinking share
     (`monthlyTotal / 4`) that a `payoutPlans` allocation line can link to dynamically.
   - Existing legacy `payouts` store remains readable for backup compatibility during migration.

### D6. Refunds, atomic transfer fees, reconciliation adjustments & category identity (Phase 3)

- **`entryKind`** on `transactions`: `standard | refund | reconciliation_adjustment` (default `standard`), keeping
  `type` in `('income', 'expense', 'transaction')`.
- **Refund:** `type='expense'`, `entryKind='refund'`, `toAccount=<asset or card>`, `fromAccount=null`; credits
  account / lowers card owed and nets the expense category without inflating income.
- **Transfer fee:** atomic `feeAmount` (>= 0, default `0`) and `feeCategory` on the same `transaction` row so one
  sync-queue entry and one `apply_managed_write` commit source `-(amount + feeAmount)`, destination `+amount`, and
  expense `feeAmount` under `feeCategory`.
- **Reconciliation adjustment:** explicit "Post adjustment" action in Reconcile creating one row with
  `entryKind='reconciliation_adjustment'`, updating account/passbook balances while excluded from monthly
  income/expense/budgets.
- **Category identity:** `categoryId` UUID references on transactions and budget targets (with legacy name fallback).
- **Direct `.xlsx` import & round-trip CSV export** (optional Phase 3 enhancement).

### D7. Passbook presentation, budgets, reconciliation & CSV import fixes (Phase 1)

- **Passbook selector (`src/lib/passbook.ts`):** Pure chronological `(date ASC, createdAt ASC, id ASC)` running-balance
  calculator with opening-balance row (`startingBalance + prior deltas`), rendered newest-first; transfers appear once
  in each affected account statement and once in global Ledger; supports `consumer` (`OUT (-) | IN (+) | Balance`,
  credit-card `Charge | Payment | Owed`) and `accounting` (`Debit | Credit | Balance` + legend) label modes.
- **Shared month-aware budgets (`src/lib/budgets.ts` + shared component):** Rendered on *every* viewport (mobile and
  desktop), always loading `(category, monthStr)` with `(category, null)` fallback, always passing `monthStr` on save,
  guarding `maxAmount === 0` (0% width, never `NaN%`), and fixing `CategoryBreakdown`'s `'transaction'` type filter.
- **Reconciliation & Cash denominations:** `difference = current - expected` (positive = surplus emerald, negative =
  shortage amber/crimson); remove all `Math.abs` sign stripping; match Cash account by normalized name/type helper
  instead of hardcoded legacy `'cash'` slug; expose inline Cash denomination reconciliation under Accounts/Reconcile.
- **CSV import (`src/lib/csv-import.ts`):** Raise `MAX_ROWS` from `2000` to `20000`; record each account's first
  `Carry over` row regardless of which month the account first appeared (skipping subsequent monthly carry-overs for
  that same account); preserve explicit validation warnings/errors for non-positive or malformed rows without silently
  truncating full-year sheets.
- **Date filtering (`src/lib/utils.ts`):** Compare `YYYY-MM` string prefix (`tx.date.startsWith(monthStr)`) rather than
  `new Date(tx.date)` to eliminate UTC-to-local timezone boundary bugs.

### D8. Sync, writer & bot compatibility gates

- **Single-row atomicity:** Every new field on managed tables stays on one row; update `FIELD_MAP`, outbox payloads,
  revision fingerprints, `apply_managed_write`, `replace_user_dataset`, dataset replacement ID retention, CSV
  import/export and backup/restore together.
- **Migration numbering:** Phase 2A = IDB v17 + Supabase `016`; Phase 2B = IDB v18 + Supabase `017` (non-managed
  revision-RPC tables); Phase 3 = IDB v19 + Supabase `018+`. None is applied to frozen `homelog-expense-staging`
  (`001–013`; `014–015` unapplied) without separate operator approval.
- **Bot compatibility:**
  - **Phase 1 & Phase 2B:** Zero bot API changes (run existing Household Assistant test suite as regression only).
  - **Phase 2A:** `POST /expenses` body unchanged; prove charging a typed `credit_card` account locally on disposable
    PostgreSQL; optional additive `account_class` / `account_type` discovery metadata requires an additive contract
    update.
  - **Phase 3:** Requires full `contract-change` updating `docs/integrations.md`, `specs/expense-integration.md`,
    writer `/summary` & `/transactions` SQL/HTTP, bot handlers/tests, and acceptance criteria together.

## 4. Phased Delivery Roadmap

| Phase | Scope | Schema / Bot Impact | Exit Gate |
| --- | --- | --- | --- |
| **Phase 0 — Plan lock** *(Complete)* | Lock operator decisions, static-export routing, 2026 workbook parity scope | Docs only | Decisions recorded in §2 |
| **Phase 1 — Precision Passbook UX, Budgets, Reconcile & Import Fixes** *(Implemented & Verified 2026-12-24, v0.24.0)* | Consolidated IA & client-side nav, static-export `/accounts/detail/?id=`, shared mobile+desktop month-keyed budgets, derived passbook with running balance & label toggle, bottom-sheet Quick Add (numeric keypad, `+/-` math, auto-clear note), fixed reconcile sign/colors & Cash UUID denomination fix, `Math.abs` sign fix, `csv-import.ts` `20000` row cap & earliest-date mid-year carry-over fix, calm semantic typography/colors | **None** (IDB v16, Supabase unchanged, zero bot API change) | Passed: `tsc --noEmit` (0), `eslint` (0 errors), Jest (`45/45` suites, `591/591` tests), static `next build` (13/13 routes), prod static E2E (`6/6`), Chromium E2E (`24/24` passed, 2 skipped incl. desktop/phone Phase 1 suite), `test:expense-integration` passed, independent diff review `APPROVE` |
| **Phase 2A — Typed Accounts, Custodial Exclusion, Rollups & Pay Card** *(Implemented & Verified 2026-12-24, v0.25.0)* | IDB v17 + reviewable local Supabase `016_typed_accounts_and_rollups.sql`, asset/liability/custodial types, `includeInSpendableTotal` (enforced `false` for liabilities & custodial), custom `rollupGroup` rollups, Spendable Cash / Savings / Custodial / Credit Owed (`creditOwedWithLimit` utilization) / Net Worth cards, 1-tap `Pay Card`, v16→v17 savings transfer migration + sync queue enqueue retiring `hasDestinationAccount` | IDB v17 + local reviewable migration `016`; `POST /expenses` body unchanged (credit-card charge & savings-transfer `/summary` exclusion verified locally on disposable PG); optional additive discovery metadata not yet added; **staging frozen (`001–013`)** | Passed: `tsc --noEmit` (0), `eslint` (0 errors), Jest (`47/47` suites, `648/648` tests), static `next build` (13/13 routes), `test:expense-integration`, `test:expense-migration-roles`, `test:staging-db` (`78/78`), prod static E2E (`6/6`), Chromium E2E (`30/30` passed, 2 skipped incl. desktop/phone Phase 2A suite), independent diff review `APPROVE` |
| **Phase 2B — Rolling PayoutPlan & CC/BNPL Installment Tracker** *(Implemented & Verified 2026-12-24, v0.26.0)* | IDB v18 (`payoutPlans`, `installmentBills` + backup/restore + `ensureUuids` account-ID remapping) + reviewable local Supabase `017_payout_plans_and_installments.sql` (`apply_revision_write` CAS w/ monotonic `updated_at`, server-owned create fields, tombstone protection, native JSONB updates), `/plan?tab=payout` multi-payout rolling board with account-grouped bills, fractional tags (`+7d` clone), clamped `max(0, net)` savings splits, transfer checklist + 1-tap `Prefill Transfer`, and `/plan?tab=bills` CC/BNPL installment tracker (`+1 Paid`, half/shared totals, dynamic `÷4` weekly sinking link); legacy `/payout` preserved | IDB v18 + local reviewable migration `017` (non-managed tables); **zero changes to 6 CSV-managed tables or bot API**; **staging frozen (`001–013`)** | Passed: `tsc --noEmit` (0), `eslint` (0 errors, 0 warnings), Jest (`53/53` suites, `729/729` tests), `test:expense-integration` (Migration `017` conformance), `test:expense-migration-roles`, `test:staging-db` (`78/78`), static `next build` (13/13 routes), prod static E2E (`6/6`), Chromium E2E (`35/35` passed, 2 skipped incl. Phase 2B `5/5` desktop/phone), Household Assistant Python `104/104` OK, independent diff review `APPROVE` |
| **Phase 3 — Refunds, Transfer Fees, Adjustments & Category Identity** *(Implemented & Verified 2026-12-25, v0.27.0)* | IDB v19 + reviewable local Supabase `018_phase3_ledger_semantics.sql` (`entryKind`, `feeAmount`, `feeCategory`, `categoryId`, `feeCategoryId`), Refund toggle (contra-expense), `+ Fee` atomic transfer chip, inline-confirmed `Post Adjustment` in Reconcile, atomic category-rename propagation + UUID-safe delete guard, aligned SQL/PWA budget target precedence, and Household Assistant `/summary` + `/ledger` contract update (optional `.xlsx` import deferred as separate enhancement) | Full **`contract-change`** completed across Expense Tracker + Household Assistant (`POST /expenses` body unchanged, persists `category_id`; zero new bot write commands or DB privileges); **staging frozen (`001–013`)** | Passed: `tsc --noEmit` (0), `eslint` (0 errors, 0 warnings), Jest (`55/55` suites, `793/793` tests), `test:expense-integration` (incl. `018_phase3_ledger_semantics_test.sql` & HTTP conformance), `test:expense-migration-roles` (`24/24`), `test:staging-db` (`78/78`), static `next build` (13/13 routes), prod static E2E (`6/6`), Chromium E2E (`40/40` passed, 2 skipped incl. Phase 3 `5/5` desktop/phone), Household Assistant Python `107/107` OK, cross-repo independent diff review `APPROVE` |

## 5. Acceptance Criteria (Proposed)

| ID | Criterion |
| --- | --- |
| REV-01 | Mobile (`<768px`) and desktop both render Planned, Actual, and Difference for every budgeted category using the selected month; saving writes `(category, monthStr)`; empty months render `0%` width (never `NaN%`); mobile breakdown includes `transaction` transfers. |
| REV-02 | Every `₱` amount, running balance, and date uses tabular monospace (`JetBrains Mono`); normal in-budget spending renders in primary ink (not error red); crimson flags only true exceptions (over-budget, deficit, reconciliation shortage). |
| REV-03 | Account detail (`/accounts/detail/?id=<uuid>`, static-export safe) renders a derived chronological passbook statement from opening balance through `(date, createdAt, id)` order; transfers appear once per affected account; backdated edits recompute all subsequent balances; supports `OUT(-)/IN(+)/Balance` default and optional `Debit/Credit/Balance` toggle with legend; no running balance is stored. |
| REV-04 | Reconcile computes `difference = current - expected` with emerald for surplus and amber/crimson for shortage; `Math.abs` never strips negative signs; Cash denomination counter works on UUID-migrated Cash accounts (no hardcoded `'cash'` slug). |
| REV-05 | CSV import parses `>2,000` rows (up to `20,000`) without truncating a full-year 2,186-row ledger, preserves opening `Carry over` balances for accounts that first appear mid-year, and reports non-positive/malformed rows explicitly; `filterTransactionsByMonth` uses TZ-safe `YYYY-MM` prefix matching. |
| REV-06 | Navigation uses client-side Next.js routing without full document reloads, preserves selected month across views, unifies header/main container width (`max-w-6xl`), exposes `Overview`, `Accounts` (Reconcile + Stocks), `[+]` Quick Add, `Ledger`, `Plan`, and header `Settings` without hidden `localStorage.tab_prefs` toggles, and clears Quick Add note after submit while keeping type/category/account sticky. |
| REV-07 | (Phase 2A) Typed accounts (`asset`, `liability`, `custodial`) separate Spendable Cash, Savings & Goals, Custodial/Shared, Credit Owed/Utilization, and Net Worth; custom account rollups compute accurately; credit-card purchase hits expense category and increases owed without reducing spendable cash; 1-tap `Pay Card` reduces cash and owed with zero income/expense/budget double-count. |
| REV-08 | (Phase 2A) Savings transfers increase destination assets and report as Saved, not spending; legacy `expense`+`toAccount` rows migrate to `transaction` with a one-time UI notice; `hasDestinationAccount` writes are retired. |
| REV-09 | (Phase 2B) Rolling `PayoutPlan` computes multi-source income, account-grouped fractional bill allocations, clamped `max(0, income - expenses)` savings splits across real accounts, transfer checklist totals, and per-item completion checkmarks; CC/BNPL `InstallmentBill` tracker computes per-card monthly totals, household half-share, and dynamically feeds weekly sinking allocations; both sync via revision CAS and round-trip in JSON backups. |
| REV-10 | (Phase 3) Refunds net category spending and credit the asset/card without inflating income; transfer fees commit atomically on one row; reconciliation adjustments update balances only and stay excluded from monthly income/expense/budgets; category renames preserve `categoryId` links. |
| REV-11 | IDB v16→v17→v18→v19 migrations, Supabase `016`/`017`/`018+` migrations, CSV import/export, dataset replacement, and managed/revision RPCs preserve IDs, grants, generation fences, and existing bot writer routes. |
| REV-12 | Existing `/expense`, `/summary`, `/ledger`, receipt/duplicate/restart/replacement and cross-user test suites pass before and after each applicable phase; Phase 3 `contract-change` updates bot behavior and acceptance evidence together. |

## 6. Bot Workstream Boundary (Household Assistant)

The bot stays a narrow, sender-bound Telegram front end (`POST /expenses`, `GET /summary`, `GET /transactions`,
`/status`, `/cancel`, `/recheck`). The revamp adds **no new bot write commands** (`/transfer`, `/paycard`, `/refund`,
`/fee`, `/adjust`, payout planning, and installment tracking remain in the PWA).

- **Phase 1 & Phase 2B:** No bot API changes; run Household Assistant's existing test suite (`104/104`) as regression.
- **Phase 2A:** `POST /expenses` body stays identical; verify charging a typed `credit_card` account on disposable
  PostgreSQL; optional additive `account_class`/`account_type` discovery fields require an additive contract update.
- **Phase 3:** Full `contract-change` before implementation so `/summary` nets refunds, includes transfer fees, and
  excludes adjustments/transfers, and `/ledger` renders `entry_kind` and fees clearly.

Bot release gates remain unchanged: `HS-09` live 1-sender staging-bot HTTPS delivery and staging PWA cloud-to-device
re-sync passed on 2026-12-24, while the second live Telegram sender, `HS-08` teardown decision, `OPS-04` automated host
backups, `R4` Pantry Plan standalone acceptance, and `R5`–`R8` remain open. Frozen `homelog-expense-staging` (`001–013`;
`014–018` unapplied) is not modified by any revamp phase without separate operator approval.
