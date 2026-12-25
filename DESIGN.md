# Expense Tracker — Design Decisions

## Visual Design — "Lavender Passbook" Token System *(Implemented — v0.28.0)*

> **Design Consolidation (2026-12-25, v0.28.0):** Replaced all competing legacy `blue-*` / raw palette utilities and retired `--semantic-plum` across all UI components (`0` raw palette classes in `src/**/*.tsx`). The app now uses **one brand/interactive accent (Lavender Iris)**, **light alabaster-lavender surfaces by default** (replacing pitch-black `#0b0d10` with soft **Twilight Slate-Plum** via an Appearance selector in Settings: `Light` [default] / `Twilight` / `System`), and **strictly separated financial status colors**.

### 1. Surface & Ink Architecture (No Pitch-Black Canvas)
Pure/near-black (`#0b0d10`) crushes subtle card elevation and forces harsh neon contrast on tabular numbers. The app uses a **light-first alabaster-lavender canvas** and replaces `#0b0d10` in dark mode with an elevated **Twilight Slate** palette (with an optional Light / Twilight / System preference in Settings, defaulting to Light-first or Twilight when dark is active):

| Token | Light Mode (Primary) | Twilight Mode (Dark) | Role |
| --- | --- | --- | --- |
| `--surface-canvas` | `#f7f6fb` *(Whisper Lavender)* | `#161522` *(Deep Twilight Slate)* | Page background (never `#000` / `#0b0d10`) |
| `--surface-card` | `#ffffff` *(Passbook White)* | `#1f1d2e` *(Elevated Twilight)* | Primary cards, tables, modals, bottom nav |
| `--surface-subtle` | `#f1eff9` *(Soft Lavender Mist)* | `#29263c` *(Muted Twilight)* | Table headers, secondary containers, hover fills |
| `--border-hairline` | `#e4e0f2` *(Muted Lilac Hairline)* | `#35324d` *(Soft Slate Border)* | 1px card borders, row dividers |
| `--ink-primary` | `#1b1829` *(Deep Plum-Charcoal)* | `#f3f1fb` *(Crisp Alabaster)* | Headings, primary figures, normal spending & transfers |
| `--ink-secondary` | `#524d6b` | `#b5b0cc` | Labels, metadata, table headers |
| `--ink-muted` | `#787391` | `#8b85a6` | Placeholders, helper text, timestamps |

### 2. Single Interactive Accent — Lavender Iris (`--accent-*`)
**One and only one** interactive accent color across the entire application. **All legacy `blue-*` / `indigo-*` interactive classes (`Button.tsx`, `Input.tsx` focus rings, links, selected chips, FAB, active tabs) are retired in favor of `--accent-*`:**

| Token | Light Mode | Twilight Mode | Role |
| --- | --- | --- | --- |
| `--accent-primary` | `#6d5ce7` *(Deep Lavender-Iris)* | `#6d5ce7` *(Deep Lavender-Iris, 4.84:1)* | Primary buttons (`Button variant="primary"`), `[+]` Quick Add FAB, active toggles (WCAG AA with white text in both modes) |
| `--accent-primary-hover` | `#5b49d6` | `#5b49d6` | Hover/pressed state for primary buttons & FAB |
| `--accent-text` | `#5541d8` | `#b4a6ff` | Active nav labels, text links, selected tab text |
| `--accent-soft` | `#eeecfd` | `rgba(157, 141, 248, 0.16)` | Active tab pills, selected chip fills, subtle highlight badges |
| `--accent-ring` | `#8b7cf0` | `#a596ff` | Keyboard & input focus rings (`focus:ring-[var(--accent-ring)]`) |

### 3. Strictly Separated Financial Semantic Colors (Zero Overlap with Lavender)
Because **Lavender** owns interactive chrome, **Plum/Purple is retired as a separate financial status color** so buttons and credit-card debt never look identical. Color in financial figures carries meaning **only** for directional / exception states:

| Token | Light Mode | Twilight Mode | Strict Financial Meaning |
| --- | --- | --- | --- |
| Neutral Ink (`--ink-primary`) | `#1b1829` | `#f3f1fb` | Normal in-budget spending, internal transfers, neutral balances, and standard liability `Amount Owed` |
| `--semantic-positive` *(Sage-Jade)* | `#0f766e` / soft `#eefaf7` | `#34d399` / soft `rgba(52, 211, 153, 0.14)` | Inflows (`+`), Contra-expense Refunds, under-budget surplus, reconciliation surplus, liability credit overpayment (`Credit ₱...`), completed checkmarks |
| `--semantic-warning` *(Warm Amber)* | `#b45309` / soft `#fef9eb` | `#fbbf24` / soft `rgba(251, 191, 36, 0.14)` | 80%+ budget pacing, reconciliation adjustments, moderate credit utilization (`50–79%`), read-only/sync notices |
| `--semantic-danger` *(Signal Crimson)* | `#be123c` / fill `#be123c` / soft `#fff1f3` | `#fb7185` / fill `#dc2626` / soft `rgba(251, 113, 133, 0.14)` | Over-budget alerts, negative net cash flow, reconciliation shortage, high credit utilization (`>=80%`), destructive buttons (`--semantic-danger-fill`, WCAG AA with white text) |

### 4. Color Hygiene, Cursor Affordance & Component Rules
- **Zero raw Tailwind palette drift:** Do not use raw `blue-*`, `indigo-*`, `purple-*`, `violet-*`, `green-*`, `emerald-*`, `teal-*`, `red-*`, `rose-*`, or `amber-*` utilities in `src/**/*.tsx`; consume CSS variables (`--accent-*`, `--semantic-*`, `--surface-*`, `--ink-*`, `--border-hairline`) or shared primitive variants (`Button`, `Input`, `Badge`).
- **Tailwind v4 interactive cursor policy (`@layer base` in `globals.css`, v0.28.1):** Because Tailwind CSS v4 removed `cursor: pointer` from default `button` preflight, `@layer base` restores `cursor: pointer` on enabled interactive controls (`a[href]`, `button`, `[role="button|tab|radio|switch|menuitem|option"]`, `summary`, `select`, checkbox/radio/file inputs and their wrapping `<label>`s) and `cursor: not-allowed` on `:disabled` / `[aria-disabled="true"]` controls, while preserving `cursor: text` on text inputs and `cursor: default` on plain labels, modal backdrops, and static (non-clickable) table rows. Clickable rows (`AccountPassbookTable`) explicitly show `cursor: pointer` + hover tint.
- **Typography:** `Plus Jakarta Sans` (`--font-sans`) for UI labels and `JetBrains Mono` (`--font-mono`, `.tabular-money` with `tabular-nums`) for every `₱` amount, date, and running balance.
- **Layout:** Unified `max-w-6xl mx-auto px-4 sm:px-6` across header and every `<main>` container (desktop and mobile).
- **Navigation:** Persistent client-side `<Link>` navigation (zero full-page reloads, preserving shared `TransactionContext.monthYear`): `Overview` (`/`), `Accounts` (`/accounts`, static-export `/accounts/detail/?id=<uuid>`, nesting Reconcile & Stocks), center `[+]` `QuickAddSheet`, `Ledger` (`/transactions`), and `Plan` (`/plan`, nesting Budgets, Payout & Bills/CC), plus top-right header gear `Settings` (`/settings`). Obsolete hidden `localStorage.tab_prefs` toggles removed.
- **Tables & Passbook:** Split `OUT (-) | IN (+) | Balance` consumer headers by default with optional `Debit | Credit | Balance` accounting-mode toggle + legend (`usePassbookMode`). Never strip `-` signs with `Math.abs`.

## Typed Accounts, Balance Sheet & Pay Card (Phase 2A — v0.25.0)
- **Canonical signed ledger, consumer-friendly display:** Every account keeps `ending = starting + inflow - outflow` internally (`positive` = value owned, `negative` = amount owed). Liability accounts (`credit_card`, `bnpl`, `loan`) display positive `Amount Owed` in primary ink with utilization-driven color escalation (neutral `<50%`, amber `50–79%`, crimson `>=80%`), show an explicit positive `Credit ₱...` pill when overpaid (`ending > 0`), and switch passbook headers to `Charge | Payment | Owed` (`Credit (Charge) | Debit (Pay) | Owed` in accounting mode) with a liability legend.
- **Balance Sheet strip & Custodial exclusion:** Overview and `/accounts` separate **Spendable Cash** (`includeInSpendableTotal === true`), **Credit & Payables** (utilization computed from `creditOwedWithLimit / creditLimitTotal` so unlimited loans do not distort card utilization), **Savings & Goals** (`savings | investment | receivable`), conditional **Custodial / Shared** (`custodial`, strictly excluded from spendable cash and personal Net Worth), signed **Net Worth**, and **Saved** this month memo.
- **Custom Rollup Groups & Internal Transfers:** Optional `rollupGroup` labels aggregate related accounts (e.g., bank + custodial sub-bucket) into summary rows without duplicating transactions or distorting Net Worth. Aggregate `TOTAL` inflow/outflow excludes internal transfers.
- **1-Tap Pay Card & Retired Expense Destination:** Liability cards/detail pages pre-fill `QuickAddSheet` as a `Pay Card / Debt` transfer (`fromAccount -> toAccount`) while preventing sticky self-transfer collisions. Legacy `category.hasDestinationAccount` writes are retired; IDB v17 migrates historical `expense` + `toAccount` rows to `transaction` with a one-time `scopeKey`-safe notice banner and enqueues sync updates.

## Rolling PayoutPlan & CC/BNPL Installment Tracker (Phase 2B — v0.26.0)
- **Plan Hub (`/plan?tab=budgets|payout|bills`):** Three client-side tabs inside `<Suspense>`: **Budgets** (month-keyed watchlist + editor), **Payout** (`PayoutPlanBoard` rolling up to 4 columns on desktop / chip selector on mobile, with legacy standalone `/payout` kept accessible via deep link), and **Bills & CC** (`InstallmentBillsPanel` grouped by liability account with ordinal billing-day badges e.g. `Every 5th`, `Every 10th`).
- **Centavo-Exact Sinking, Overflow Header Menu & Non-Auto-Posting Transfer Prefill:** Multi-source income, account-grouped bill allocations (fixed or live-linked to a liability account's `monthlyTotal / 4` weekly sinking share), clamped `max(0, income - expenses)` auto-split savings across real accounts, `+7d` cycle cloning (advancing fractional tags `2/4 → 3/4` and resetting checkboxes), inline per-plan-array locked checkmarks, and a highlighted **Transfer Checklist** whose **Prefill Transfer** button opens `QuickAddSheet` without auto-posting silently. Column cards display full wrapping cycle titles (`break-words`, never `truncate`) and house `Edit`, `Clone +7d`, and `Delete` inside a top-right `⋯` WAI-ARIA `role="menu"` popover (`v0.28.1`), with inline full-width delete confirmation (`Cancel` focused by default, never `window.confirm`) and header `Cloning…`/`Deleting…` status pills.
- **CC/BNPL Installments:** Tracks purchase date, product, total amount, `paidTerms / totalTerms`, monthly bill, and household split ratio (`100%` / `50%` / custom), with 1-tap `+1 Paid` term advancement (auto-deactivating on final term), inline `Confirm / Cancel` delete, per-bill in-flight mutation guards, and sync via non-managed `apply_revision_write` CAS.

## Complete Ledger Semantics & Category Identity (Phase 3 — v0.27.0)
- **Contra-Expense Refunds (`entryKind: 'refund'`):** Expense-type toggle (`Refund / Reimbursement`) in `QuickAddSheet` and `EditTransactionModal` credits `toAccount` (or lowers credit-card owed) and subtracts from the expense category's net spending without inflating income; rendered with a calm Jade `Refund` pill and signed `+₱` in Ledger and Passbook.
- **Atomic Transfer Fees (`feeAmount` / `feeCategory`):** 1-tap `+ Fee` chip on Transfers (`QuickAddSheet` & `EditTransactionModal`, with `₱15`/`₱25` quick presets and custom/legacy fee-category preservation) commits one atomic row that debits `amount + fee` from `fromAccount`, credits `amount` to `toAccount`, and attributes `fee` to expense spending/budgets under `feeCategory`.
- **Explicit Reconciliation Adjustments (`entryKind: 'reconciliation_adjustment'`):** `Post Adjustment` with inline `Confirm / Cancel` (never blocking `window.confirm`) in `ReconcileDrawer` and `/available-balance` posts a signed adjustment that converges expected balance immediately while staying strictly excluded from monthly income, spending, budgets, and bot `/summary`.
- **Category Identity & Rename Safety (`categoryId` / `feeCategoryId`):** IDB v19 backfills UUID links on transactions and budget targets without flooding `syncQueue`; renaming a category atomically updates linked transactions/budgets (guarding legacy duplicate-name sweeps) and Settings delete protection checks `countTransactionsForCategory` across `categoryId`, `feeCategoryId`, and legacy names.

## UX Decisions
- **Unified `QuickAddSheet` & sticky defaults (updated v0.28.1):** Legacy inline `QuickAddForm` on Overview is retired; all transaction creation goes through globally mounted `QuickAddSheet` (desktop Header `+ Add`, mobile BottomNav `[+]` FAB, contextual prefills, and `Ctrl/Cmd+Enter` submit), keeping `type`, `category`, and `account` sticky while **clearing `description`/note, `amount`, and transfer fee fields after submit**. Overview's `RecentTransactionsStrip` uses Phase 3 transaction semantics (jade `Refund` badge + destination account, amber `Adjustment` badge, transfer `+₱… fee` pill, and `categoryId`-resolved names).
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
