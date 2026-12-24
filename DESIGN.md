# Expense Tracker — Design Decisions

## Visual Design ("Precision Passbook", Phase 1 — v0.24.0)
- **Typography:** `Plus Jakarta Sans` (`--font-sans`) for UI labels and `JetBrains Mono` (`--font-mono`, `.tabular-money` with `tabular-nums`) for every `₱` amount, date, and running balance.
- **Calm Semantic Colors:** Warm ledger canvas (`#f8f9fb` light / `#0b0d10` dark) with crisp card surfaces (`--surface-card`) and hairline borders (`--border-hairline`). Normal in-budget spending renders in primary neutral ink (`--ink-primary`), never error red. Reserve **Jade** (`--semantic-jade`) for inflows/surplus, **Plum** (`--semantic-plum`) for credit/transfers, **Amber** (`--semantic-amber`) for 80%+ budget pacing, and **Crimson** (`--semantic-crimson`) strictly for true exceptions (over-budget, negative net cash flow, reconciliation shortage).
- **Layout:** Unified `max-w-6xl mx-auto px-4 sm:px-6` across header and every `<main>` container (desktop and mobile).
- **Navigation:** Persistent client-side `<Link>` navigation (zero full-page reloads, preserving shared `TransactionContext.monthYear`): `Overview` (`/`), `Accounts` (`/accounts`, static-export `/accounts/detail/?id=<uuid>`, nesting Reconcile & Stocks), center `[+]` `QuickAddSheet`, `Ledger` (`/transactions`), and `Plan` (`/plan`, nesting Budgets & Payout), plus top-right header gear `Settings` (`/settings`). Obsolete hidden `localStorage.tab_prefs` toggles removed.
- **Tables & Passbook:** Split `OUT (-) | IN (+) | Balance` consumer headers by default with optional `Debit | Credit | Balance` accounting-mode toggle + legend (`usePassbookMode`). Never strip `-` signs with `Math.abs`.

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
