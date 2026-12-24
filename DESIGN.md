# Expense Tracker — Design Decisions

## Visual Design ("Precision Passbook", Phase 1 — v0.24.0)
- **Typography:** `Plus Jakarta Sans` (`--font-sans`) for UI labels and `JetBrains Mono` (`--font-mono`, `.tabular-money` with `tabular-nums`) for every `₱` amount, date, and running balance.
- **Calm Semantic Colors:** Warm ledger canvas (`#f8f9fb` light / `#0b0d10` dark) with crisp card surfaces (`--surface-card`) and hairline borders (`--border-hairline`). Normal in-budget spending renders in primary neutral ink (`--ink-primary`), never error red. Reserve **Jade** (`--semantic-jade`) for inflows/surplus, **Plum** (`--semantic-plum`) for credit/transfers, **Amber** (`--semantic-amber`) for 80%+ budget pacing, and **Crimson** (`--semantic-crimson`) strictly for true exceptions (over-budget, negative net cash flow, reconciliation shortage).
- **Layout:** Unified `max-w-6xl mx-auto px-4 sm:px-6` across header and every `<main>` container (desktop and mobile).
- **Navigation:** Persistent client-side `<Link>` navigation (zero full-page reloads, preserving shared `TransactionContext.monthYear`): `Overview` (`/`), `Accounts` (`/accounts`, static-export `/accounts/detail/?id=<uuid>`, nesting Reconcile & Stocks), center `[+]` `QuickAddSheet`, `Ledger` (`/transactions`), and `Plan` (`/plan`, nesting Budgets & Payout), plus top-right header gear `Settings` (`/settings`). Obsolete hidden `localStorage.tab_prefs` toggles removed.
- **Tables & Passbook:** Split `OUT (-) | IN (+) | Balance` consumer headers by default with optional `Debit | Credit | Balance` accounting-mode toggle + legend (`usePassbookMode`). Never strip `-` signs with `Math.abs`.

## Typed Accounts, Balance Sheet & Pay Card (Phase 2A — v0.25.0)
- **Canonical signed ledger, consumer-friendly display:** Every account keeps `ending = starting + inflow - outflow` internally (`positive` = value owned, `negative` = amount owed). Liability accounts (`credit_card`, `bnpl`, `loan`) display positive `Amount Owed` in plum (`--semantic-plum`), show an explicit `Credit ₱...` pill when overpaid (`ending > 0`), and switch passbook headers to `Charge | Payment | Owed` (`Credit (Charge) | Debit (Pay) | Owed` in accounting mode) with a liability legend.
- **Balance Sheet strip & Custodial exclusion:** Overview and `/accounts` separate **Spendable Cash** (`includeInSpendableTotal === true`), **Credit & Payables** (utilization computed from `creditOwedWithLimit / creditLimitTotal` so unlimited loans do not distort card utilization), **Savings & Goals** (`savings | investment | receivable`), conditional **Custodial / Shared** (`custodial`, strictly excluded from spendable cash and personal Net Worth), signed **Net Worth**, and **Saved** this month memo.
- **Custom Rollup Groups & Internal Transfers:** Optional `rollupGroup` labels aggregate related accounts (e.g., bank + custodial sub-bucket) into summary rows without duplicating transactions or distorting Net Worth. Aggregate `TOTAL` inflow/outflow excludes internal transfers.
- **1-Tap Pay Card & Retired Expense Destination:** Liability cards/detail pages pre-fill `QuickAddSheet` as a `Pay Card / Debt` transfer (`fromAccount -> toAccount`) while preventing sticky self-transfer collisions. Legacy `category.hasDestinationAccount` writes are retired; IDB v17 migrates historical `expense` + `toAccount` rows to `transaction` with a one-time `scopeKey`-safe notice banner and enqueues sync updates.

## Rolling PayoutPlan & CC/BNPL Installment Tracker (Phase 2B — v0.26.0)
- **Plan Hub (`/plan?tab=budgets|payout|bills`):** Three client-side tabs inside `<Suspense>`: **Budgets** (month-keyed watchlist + editor), **Payout** (`PayoutPlanBoard` rolling up to 4 columns on desktop / chip selector on mobile, with legacy standalone `/payout` kept accessible via deep link), and **Bills & CC** (`InstallmentBillsPanel` grouped by liability account with ordinal billing-day badges e.g. `Every 5th`, `Every 10th`).
- **Centavo-Exact Sinking & Non-Auto-Posting Transfer Prefill:** Multi-source income, account-grouped bill allocations (fixed or live-linked to a liability account's `monthlyTotal / 4` weekly sinking share), clamped `max(0, income - expenses)` auto-split savings across real accounts, `+7d` cycle cloning (advancing fractional tags `2/4 → 3/4` and resetting checkboxes), inline per-plan-array locked checkmarks, and a highlighted **Transfer Checklist** whose **Prefill Transfer** button opens `QuickAddSheet` without auto-posting silently.
- **CC/BNPL Installments:** Tracks purchase date, product, total amount, `paidTerms / totalTerms`, monthly bill, and household split ratio (`100%` / `50%` / custom), with 1-tap `+1 Paid` term advancement (auto-deactivating on final term), inline `Confirm / Cancel` delete, per-bill in-flight mutation guards, and sync via non-managed `apply_revision_write` CAS.

## Complete Ledger Semantics & Category Identity (Phase 3 — v0.27.0)
- **Contra-Expense Refunds (`entryKind: 'refund'`):** Expense-type toggle (`Refund / Reimbursement`) in `QuickAddSheet` and `EditTransactionModal` credits `toAccount` (or lowers credit-card owed) and subtracts from the expense category's net spending without inflating income; rendered with a calm Jade `Refund` pill and signed `+₱` in Ledger and Passbook.
- **Atomic Transfer Fees (`feeAmount` / `feeCategory`):** 1-tap `+ Fee` chip on Transfers (`QuickAddSheet` & `EditTransactionModal`, with `₱15`/`₱25` quick presets and custom/legacy fee-category preservation) commits one atomic row that debits `amount + fee` from `fromAccount`, credits `amount` to `toAccount`, and attributes `fee` to expense spending/budgets under `feeCategory`.
- **Explicit Reconciliation Adjustments (`entryKind: 'reconciliation_adjustment'`):** `Post Adjustment` with inline `Confirm / Cancel` (never blocking `window.confirm`) in `ReconcileDrawer` and `/available-balance` posts a signed adjustment that converges expected balance immediately while staying strictly excluded from monthly income, spending, budgets, and bot `/summary`.
- **Category Identity & Rename Safety (`categoryId` / `feeCategoryId`):** IDB v19 backfills UUID links on transactions and budget targets without flooding `syncQueue`; renaming a category atomically updates linked transactions/budgets (guarding legacy duplicate-name sweeps) and Settings delete protection checks `countTransactionsForCategory` across `categoryId`, `feeCategoryId`, and legacy names.

## UX Decisions
- **Quick Add sticky defaults (updated v0.24.0):** `QuickAddSheet` (slide-up bottom sheet on mobile, centered modal on desktop, inline `+`/`−` `NumericKeypad`, 1-tap account/category chips) and `QuickAddForm` keep `type`, `category`, and `account` sticky while **clearing `description`/note and `amount` after submit**.
- **Shared mobile & desktop budgets:** `BudgetWatchlist` renders Planned/Actual/Difference on every viewport (`<768px` and desktop) and saves to the selected `monthStr` (`setBudgetTarget(cat, amount, monthStr)`).
- **Mobile row headlines:** When `description` is empty, mobile transaction and passbook rows display `category` as the bold headline (never `"No description"`).
- **Reconciliation sign & Cash UUID denominations:** `difference = current - expected` (positive = emerald surplus, negative = crimson shortage); Cash denomination counter matches both legacy `'cash'` and UUID-migrated `'Cash'` accounts via `isCashAccount`.
- **Sub-split toggle (layers icon):** Available on every account in Available Balance; preserved across inline `ReconcileDrawer` updates.
- **Copy Summary button:** One-click portfolio text copy for AI assistant handoff. No server needed.
- **Settings mobile card layout:** Accounts & Categories switch from tables to stacked cards on mobile.

## Data Model Decisions
- **Net dividend calculation:** `qty × rate − fee` instead of gross. Matches brokerage statements. Legacy records keep old `amount` field.
- **Stocks vs. Funds:** `type` field separates PSE-listed stocks (Phisix price) from UITF/mutual funds (manual NAVPU).
- **Balance snapshots:** One per account, keyed by `accountId`. Synced across devices. No per-date history.
- **Category compound-key:** `name|type` dedup prevents same-name categories of different types from being silently dropped.
- **LWW trigger on all synced tables:** `prevent_older_update()` skips stale writes. All `updated_at` values must be newer than existing.

## Architecture Decisions
- **Zero server code in `src/`:** All `'use client'`. No API routes, no server components, no server actions.
- **Outbox sync:** Every local CRUD atomically enqueues a sync entry. Monotonic counter ensures FIFO.
- **Portfolio API Server** (`server/`): Separate Express app using service_role key (bypasses RLS). Localhost-only. For AI assistant integration.
- **Service_role JWT must include `updated_at`:** The LWW trigger on Supabase tables silently skips updates with stale timestamps.
