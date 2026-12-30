# Design Decisions Register

**Read this first, before any design/UX review or visual change.**

This file is the authoritative, append-only record of accepted design and UX
decisions for the Expense Tracker PWA. It complements [DESIGN.md](DESIGN.md),
which owns tokens, typography, and component rules. Feature specs own detailed
behavior; `docs/design-audit.md` owns the repeatable visual-audit harness.

## Mandatory read-first protocol

1. Read this register and [DESIGN.md](DESIGN.md) before reviewing, editing, or
   proposing a design/UX change. Then read the feature spec(s) for the route.
2. Find every active (`Accepted`) decision that touches the surface or behavior
   you are about to change.
3. If a finding or proposal conflicts with an `Accepted` decision, **do not
   implement or recommend it silently**. Record the conflict first: add a new
   decision row with `Supersedes: DD-xxx`, mark the old row `Superseded by:
   DD-yyy`, and state the rationale/evidence and approval. A Design Checker
   must cite the decision ID when recommending a supersession.
4. Add a new `DD-xxx` entry for any new durable design/UX rule accepted in a
   change; update it in the same checkpoint as the code and docs.
5. Design Checker reports must begin with the decision IDs consulted and any
   supersession recommendations; findings that do not conflict cite the
   applicable constraints. Never use this register to block a change that
   already has an explicit supersession entry.

Status values: `Accepted`, `Superseded`. Dates use `YYYY-MM-DD`. IDs are stable;
do not renumber or delete entries (mark them `Superseded`).

---

## Active decisions

### DD-001 — Tokens-only color system
- **Status:** Accepted (2026-12-29, v0.29.0)
- **Scope:** All `src/**/*.tsx`
- **Decision:** Use only CSS custom-property tokens (`--surface-*`, `--ink-*`,
  `--accent-*`, `--semantic-*`, `--border-hairline`) or shared primitives. No raw
  Tailwind palette utilities (`blue-*`, `indigo-*`, `red-*`, `amber-*`, etc.).
  Semantic tokens mean what DESIGN.md says: positive = jade, warning = amber,
  danger = crimson, neutral ink otherwise.
- **Source:** `DESIGN.md` §4; `specs/ui-ux-accessibility-revamp.md`.

### DD-002 — Financial typography
- **Status:** Accepted (2026-12-29, v0.29.0)
- **Scope:** All money, dates, and running balances
- **Decision:** `--font-sans` for UI labels; `.tabular-money` (`JetBrains Mono` +
  tabular numerals) for every `₱` amount, date, and running balance. Never break
  a figure mid-number, never strip `-` signs with `Math.abs`, and respect
  `hideAmounts` (`****`) on every amount surface including new copy and pacing.
- **Source:** `DESIGN.md` §4; `specs/ui-ux-accessibility-revamp.md`.

### DD-003 — Touch targets and compact desktop
- **Status:** Accepted (2026-12-29, v0.32.0)
- **Scope:** Interactive controls
- **Decision:** Interactive controls are ≥44px below `lg` (320/390/768) and
  compact on `lg+` (`min-h-11 … lg:min-h-9`, `h-11 w-11 lg:h-9 lg:w-9`). Keep
  `--accent-ring` focus-visible rings. Minimum body/metadata text is `text-xs`
  (12px).
- **Source:** `DESIGN.md` §4; `specs/overview-trend-charts.md` v0.32.0 notes.

### DD-004 — Locked Overview order and desktop pairing
- **Status:** Accepted (2026-12-29, v0.32.0)
- **Scope:** `/` Overview only
- **Decision:** DOM/mobile reading order is **Hero → Due & Payday (conditional)
  → Budget/editor → CashFlowTrendChart → RecentTransactionsStrip →
  BalanceSheetSummary → AccountsSnapshot → CategoryBreakdown**. Desktop pairs
  Budget/editor + Trend in the left `lg:col-span-7` column and Recent + Balance
  Sheet in the right `lg:col-span-5` column, with Accounts and Breakdown
  full-width below. Loading skeleton mirrors the layout. Budget-slot internals
  may change without altering this order.
- **Source:** `DESIGN.md` Overview sections; `specs/overview-trend-charts.md`.

### DD-005 — Shared `BudgetWatchlist` with Overview-only health treatment
- **Status:** Accepted (v0.31.0)
- **Scope:** `/` Overview and `/plan?tab=budgets`
- **Decision:** One shared `BudgetWatchlist` renders both routes. Overview opts
  into health-count pills and alert-first ordering (`over → warn → unbudgeted
  with spend → ok`, stable); `/plan` keeps category order and shows no health
  pills. Preserve exactly one `Edit Budgets` button per watchlist.
- **Source:** `specs/overview-redesign.md`; `src/components/summary/BudgetWatchlist.tsx`.

### DD-006 — Budget editor lives in the watchlist slot
- **Status:** Accepted (v0.31.0; extended to `/plan` in DD-101)
- **Scope:** Overview budget editing (and `/plan` via DD-101)
- **Decision:** Opening `Edit Budgets` replaces the watchlist inline in the same
  slot rather than adding a second copy or pushing a modal. Initial focus moves
  to the editor heading; Cancel/Save restores focus to the `Edit Budgets`
  button. Saving is explicit; no silent writes.
- **Source:** `specs/overview-redesign.md`; `src/components/summary/MonthlySummaryCard.tsx`.

### DD-007 — Shared dialog and confirmation behavior
- **Status:** Accepted (2026-12-29, v0.29.0)
- **Scope:** Modals and destructive/blocked confirmations
- **Decision:** Use `useDialogBehavior` + shared `ConfirmDialog` (portal
  `role="alertdialog"`, Cancel focused first, explicit verb, loading lock, focus
  trap/restore, body scroll lock). No blocking `window.confirm()` in `src/**`.
- **Source:** `DESIGN.md` §4; `specs/ui-ux-accessibility-revamp.md`.

### DD-008 — Signed money and hide-amounts contract
- **Status:** Accepted (2026-12-29, v0.29.0)
- **Scope:** Financial displays and ledgers
- **Decision:** Accounts persist canonical signed values (`positive` owned,
  `negative` owed); consumer liability displays use neutral `Amount Owed` /
  `Credit ₱...`. Ledger signs are preserved. When `hideAmounts` is on, every
  amount is masked as `****` and proportional chart geometry is withheld.
- **Source:** `DESIGN.md` typed-accounts sections; `specs/overview-trend-charts.md`.

### DD-009 — AA text and no opacity dimming for inactive rows
- **Status:** Accepted (2026-12-29, v0.32.0)
- **Scope:** Zero/inactive budget, category, and installment rows
- **Decision:** Use AA `--ink-muted` / `--ink-secondary` text tokens for inactive
  or zero rows; never use wrapper `opacity-*` to dim meaningful content or rely
  on color alone for status (text badges/labels accompany color).
- **Source:** `DESIGN.md` §4; `specs/ui-ux-accessibility-revamp.md`.

### DD-101 — One shared `BudgetEditor` with explicit monthly/default scope
- **Status:** Accepted (2026-12-30)
- **Scope:** `/` Overview and `/plan?tab=budgets` budget editing
- **Decision:** Both routes use one shared `BudgetEditor` that replaces the
  `Monthly Budget` watchlist while editing. It exposes an explicit two-way scope
  (`This month` override vs `Monthly default` global), source badges (`Default`,
  `Override`, `Not set`), `Copy last month` (fills drafts only), separate draft
  state per scope, inline validation, draft total/change count, a mobile-safe
  sticky action footer above BottomNav, and focus management (heading or
  `Set budget` category input; Cancel/Save returns focus to `Edit Budgets`).
  Only changed rows are written, and scope/generation fencing remains in the
  parent. This supersedes DD-006's Overview-only implementation and the
  implicit scope behavior in `specs/budget-target-persistence.md`.
- **Rationale:** Removes two divergent editors, fixes focus and duplicate-list
  scroll, and makes the existing hybrid persistence model usable. Approved in
  the 2026-12-30 Design Checker review.
- **Supersedes:** DD-011 (partial; implicit scope behavior), extends DD-006.
- **Source:** `specs/budget-ux-improvements.md` §4.1.

### DD-102 — Summary separates exceptions from net remainder
- **Status:** Accepted (2026-12-30)
- **Scope:** `Monthly Budget` summary strip (both routes)
- **Decision:** Labels are `Planned`, `Spent`, and `Left`/`Over`. Net remainder
  uses magnitude under its label (no signed math sign). If any category is over
  budget or any spending is unbudgeted, the summary shows a neutral `Left`
  (never green) plus an exception line (`₱X unbudgeted · N over budget` variants,
  masked under `hideAmounts`). Green `Left` is reserved for months with no
  over/unbudgeted exceptions. On mobile, the three metrics are compact
  label-left/value-right rows; `sm+` uses a three-column grid. No truncation or
  ellipsis; values stay `nowrap`.
- **Rationale:** The prior green net difference could hide over-budget and
  unbudgeted spending.
- **Supersedes:** DD-012.
- **Source:** `specs/budget-ux-improvements.md` §4.2.

### DD-103 — Budget persistence UI writes explicit scopes
- **Status:** Accepted (2026-12-30)
- **Scope:** Budget target saving (`budgetTargets`, `setBudgetTarget`)
- **Decision:** `This month` saves/updates `month: "YYYY-MM"` targets; `Monthly
  default` saves `month: null` targets. New months with no override inherit the
  global default. Saving only changed rows; blank/`0` means no budget in that
  scope. In `Monthly default`, saving `0` over an existing global target updates
  it to `0`; clearing a row with no target creates nothing. In `This month`,
  clearing an inherited global default creates an explicit zero override for
  that month (needed to suppress the inherited default); that row keeps an
  `Override` source badge with a blank input while it suppresses the default.
  Source badges describe target presence in the active scope, not positive
  amount. No schema, sync, backup, or CSV-store change is required; existing
  global rows already round-trip.
- **Rationale:** Actual UI previously always wrote `monthStr`, contrary to the
  documented hybrid model. Explicit scope makes default vs override legible.
- **Supersedes:** DD-011.
- **Source:** `specs/budget-ux-improvements.md` §4.1; update
  `specs/budget-target-persistence.md`.

### DD-104 — Simplified budget rows and unbudgeted `Set budget`
- **Status:** Accepted (2026-12-30)
- **Scope:** `BudgetWatchlist` category rows
- **Decision:** A budgeted row shows category + status badge (where applicable),
  `₱spent of ₱planned`, progress bar, then status/percent and a plain-language
  outcome (`₱X left` / `₱X over` / `₱0.00 left`). An unbudgeted row with spending
  drops the empty progress bar, `No target set`, and signed difference; it shows
  `₱X spent`, `No budget set`, and a one-tap `Set budget` action (≥44px below
  `lg`) opening the editor focused on that category. At 100% (`warn`), the badge
  reads `At limit`; below 100% it reads `Near limit`. Status thresholds and
  refund/fee rules in `buildBudgetProgress` are unchanged.
- **Rationale:** Removes four redundant signals and gives users a direct path
  from unbudgeted spending to creating a target.
- **Source:** `specs/budget-ux-improvements.md` §4.2.

### DD-105 — Real over-budget values for progress bars
- **Status:** Accepted (2026-12-30)
- **Scope:** Budget progressbar ARIA
- **Decision:** Keep the visual fill capped at 100%, but expose the real
  percentage: `aria-valuemax={Math.max(100, ceil(percentUsed))}`,
  `aria-valuenow={round(percentUsed)}`, and an `aria-valuetext` such as
  `113% used, ₱400.00 over budget` (masking amounts under `hideAmounts`). Keep
  `aria-label={`${category} budget usage`}`.
- **Rationale:** Capped `aria-valuenow=100` misreported over-budget rows to
  assistive technology.
- **Supersedes:** DD-012's progressbar contract.
- **Source:** `specs/budget-ux-improvements.md` §4.2.

### DD-106 — `Monthly Budget` naming and reduced repetition
- **Status:** Accepted (2026-12-30)
- **Scope:** Budget card heading and month labeling
- **Decision:** Visible heading and region accessible name are `Monthly Budget`
  (component/file name `BudgetWatchlist` may remain). Remove the duplicate month
  subtitle from the watchlist; month context comes from the Overview hero or
  Plan month selector, and the editor heading/subtitle carries the month once.
  On wide `/plan` viewports, reduce row eye travel via either a two-column
  category grid at `lg+` (DOM order preserved) or a centered capped-width budget
  column; Overview remains single-column in its slot. Verify no overflow at
  320/390/768/1280 before choosing.
- **Rationale:** “Watchlist” is investing jargon and the page repeated month and
  title labels three times.
- **Source:** `specs/budget-ux-improvements.md` §4.2.

### DD-107 — Inactive categories collapsed by default on both routes
- **Status:** Accepted (2026-12-30)
- **Scope:** `Monthly Budget` inactive rows
- **Decision:** Both Overview and `/plan` start with inactive (`hasActivity =
  false`) categories collapsed behind the existing accessible `Show N inactive
  categories` toggle. Overview still applies alert-first ordering when active;
  `/plan` keeps category order. Expanded inactive rows use neutral text and no
  wrapper opacity.
- **Rationale:** Removes inconsistent route defaults without losing access to
  inactive categories.
- **Supersedes:** DD-013.

### DD-108 — Current-month pacing guidance
- **Status:** Accepted (2026-12-30)
- **Scope:** Budgeted rows in the current calendar month
- **Decision:** For current-month budgeted rows with positive remainder, show a
  compact secondary note `· ₱{perDay}/day left for {days} day(s)` computed from
  the local date (`days = daysInMonth - dayOfMonth + 1`). Omit pacing in past or
  future months and for over/unbudgeted rows; mask amounts with `hideAmounts`.
  Pacing is guidance only; it does not change status thresholds or totals.
- **Rationale:** A fixed 80% threshold alone cannot tell whether spending is
  ahead of the month's pace.
- **Source:** `specs/budget-ux-improvements.md` §4.3.

### DD-109 — Design Checker consults this register first
- **Status:** Accepted (2026-12-30)
- **Scope:** All design/UX reviews, audits, and changes
- **Decision:** The mandatory read-first protocol at the top of this file applies
  to every Design Checker review and any agent changing UI/UX. Findings that
  conflict with an `Accepted` decision must be framed as a proposed supersession
  with decision IDs and rationale; no silent reversals. Repository instructions
  in `AGENTS.md`, `DESIGN.md`, `docs/design-audit.md`, `.agents/workflow.md`,
  and `ARCHITECTURE_MAP.md` point here.
- **Source:** 2026-12-30 user decision; `specs/budget-ux-improvements.md` §3.

### DD-110 — Overview density reduction deferred
- **Status:** Accepted (2026-12-30)
- **Scope:** Overview sections outside the budget slot
- **Decision:** Collapsing or reordering Accounts, Balance Sheet, or Breakdown
  is not part of the budget UX pass and must not alter DD-004. Revisit only with
  a separate proposal and explicit supersession if needed.
- **Source:** 2026-12-30 Design Checker review (low-priority item deferred).

### DD-111 — Overview budget slot preserves locked order
- **Status:** Accepted (2026-12-30)
- **Scope:** `/` Overview budget area
- **Decision:** Budget watchlist/editor remains immediately after Hero (and
  conditional Due & Payday) and before Cash Flow Trend, inside the left desktop
  column paired with Trend; internal redesign must not move or resize these
  relationships beyond responsive content height. Existing Overview-only health
  pills/order (DD-005) remain.
- **Source:** DD-004; `specs/budget-ux-improvements.md` §2.

### DD-112 — BudgetEditor saves all dirty scopes with combined status and safe retry
- **Status:** Accepted (2026-12-30, v0.35.1)
- **Scope:** Shared `BudgetEditor` on `/` Overview and `/plan?tab=budgets`
- **Decision:** Saving writes every dirty scope draft in deterministic order
  (`This month`, then `Monthly default`) instead of discarding the non-active
  scope; the editor validates all scopes before any write, closes only after all
  scopes succeed, and shows a combined status (for example `Saved 2 budget
  targets for December 2026 and 1 monthly default target.`). The zero-change
  path keeps `No budget changes to save.` Partial failure keeps the editor open
  with a `role="alert"` message, preserves unsaved drafts, refreshes persisted
  targets, and retries only still-unsaved changes without double-writing rows
  already persisted. `Copy last month` marks only rows whose copied value
  differs from the current scope value dirty.
- **Rationale:** Closes silent data loss when users edited both scopes in one
  editor session and makes partial-write recovery safe.
- **Clarifies:** DD-101/DD-103 save flow (no supersession of scope semantics).
- **Source:** `specs/ux-quality-pass.md` W2; `specs/budget-ux-improvements.md`.

### DD-113 — `hideAmounts` masks unfocused BudgetEditor target values
- **Status:** Accepted (2026-12-30, v0.35.1)
- **Scope:** `BudgetEditor` target inputs on `/` and `/plan?tab=budgets`
- **Decision:** Under `hideAmounts`, an unfocused target input exposes no raw
  target amount in its `value`, placeholder, or DOM text: it renders an empty
  value with a `****` placeholder and no currency prefix. Focusing the input
  reveals the draft value for editing (keeping numeric `type="number"`,
  `inputMode="decimal"` semantics); blur re-masks; saving still uses the draft
  state. Totals, delta, pacing, `Spent this month`, and ARIA copy remain masked.
- **Rationale:** The prior editor rendered raw target amounts in input values
  while hidden, leaking private amounts.
- **Clarifies:** DD-002/DD-008 masking contract (no supersession).
- **Source:** `specs/ux-quality-pass.md` W1.6.

### DD-114 — `hideAmounts` persists as a device-local viewing preference
- **Status:** Accepted (2026-12-30, v0.36.0)
- **Scope:** `TransactionContext` `hideAmounts` state/toggle (global viewing preference)
- **Decision:** Persist the viewing preference only in device-local `localStorage`
  under `expense_tracker_hide_amounts_v1` (`'true'` / `'false'`; default visible
  `false` on first use). Initial state stays `false` for SSR/hydration parity and
  the stored value restores after mount via an isomorphic layout effect before
  paint. Missing, corrupt, or storage-unavailable reads safely fall back to
  `false`; storage reads/writes are wrapped in `try/catch`; toggling persists the
  next boolean and still works in memory if storage writes fail. The preference
  survives reloads, route and month changes, and auth/scope transitions because
  it is device-level. It is never sent to Supabase, stored in IndexedDB, tied to
  per-user records, or allowed to alter scope/data fences.
- **Rationale:** A privacy viewing preference resetting on every reload forced
  users to re-hide amounts constantly; device-local storage keeps the preference
  useful without creating a synced privacy setting or data-model change.
- **Source:** `specs/ux-decisions-pass.md` §2; `src/context/TransactionContext.tsx`,
  `src/lib/constants.ts`.

### DD-115 — Mask-until-focus for all editable monetary inputs
- **Status:** Accepted (2026-12-30, v0.36.0)
- **Scope:** Every editable monetary input across the app while `hideAmounts` is on
- **Decision:** Generalize DD-113 through one shared mechanism (`Input` opt-in
  `masked` mode, shared `MaskedInput` wrapper for raw `<input>` elements, and the
  shared `useMaskUntilFocus` hook). When `hideAmounts` is on, an unfocused
  monetary input renders an empty value with a `****` placeholder and hides its
  currency prefix, exposing no raw draft in DOM value/attributes/aria/title.
  Focus reveals the raw draft for editing; blur re-masks; toggling `hideAmounts`
  on while focused clears the reveal; disabled/read-only inputs still mask while
  unfocused. Parent state, validation, calculations, and save payloads continue
  using raw drafts (never `****`/empty). Native `required` constraint validation
  is suppressed while masked while `aria-required` is preserved so custom
  validation sees the raw draft; `type`, `min/max/step`, `inputMode`, labels,
  aria names, and focus rings are preserved. Applied app-wide: QuickAdd amount
  and transfer fee; `TransactionFormFields` / `EditTransactionModal` amount and
  fee; shared `BudgetEditor`; `ReconcileDrawer` current balance; Available
  Balance current balance and sub-split amounts; `InstallmentBillModal` total and
  monthly amounts; `StockTransactionForm` amount/price/fees; `DividendForm` and
  `DividendLog` rate/fee; `TransactionLog` price/fees; Settings
  `AccountFormFields` starting balance/owed and credit limit; legacy `/payout`
  total and amount-mode row values; Templates editor default/fee amounts; and
  `PayoutPlanEditorModal` income/allocation amounts. Non-monetary fields stay
  visible and usable: names, dates, share quantities/qty/shares received, terms
  and day counts, payout/savings percentages, custom ratios, cash denomination
  counts/static labels, checkboxes, and selects. `ManageTickers` has no editable
  price input (its display price is already masked).
- **Rationale:** Prefilled/retained amounts in editable monetary fields leaked
  private figures while hidden; generalizing the tested DD-113 behavior closes
  the leak consistently without changing calculations or save semantics.
- **Clarifies:** DD-002/DD-008/DD-113 masking contract; generalizes DD-113 to
  all monetary inputs (no supersession of earlier decisions).
- **Source:** `specs/ux-decisions-pass.md` §3; `src/hooks/useMaskUntilFocus.ts`,
  `src/components/common/Input.tsx`, `src/components/common/MaskedInput.tsx`.

---

## Superseded decisions (history retained)

| ID | Original decision | Superseded by | Date | Reason |
| --- | --- | --- | --- | --- |
| DD-011 | `budget-target-persistence.md` §2.1 implicit editor scope: update month override → global default → create global default; actual UI always saved `monthStr` | DD-103 (and DD-101 scope UX) | 2026-12-30 | Documented behavior was never implemented; explicit scope replaces implicit fallback |
| DD-012 | Summary showed signed `Difference` (mobile 1-col `sm:grid-cols-3`, Difference left-aligned) and progressbar exposed capped `aria-valuenow=100` | DD-102 / DD-105 | 2026-12-30 | Green net difference hid over/unbudgeted spend; capped ARIA misreported over-budget |
| DD-013 | Inactive rows: Overview collapsed by default; `/plan` passed `showAllByDefault` and showed all | DD-107 | 2026-12-30 | Inconsistent route defaults |

---

## Conflict log (append new rows)

| Date | Reviewer/change | Active decision IDs consulted | Conflict found? | Supersession record |
| --- | --- | --- | --- | --- |
| 2026-12-30 | Design Checker budget UX review | DD-001–DD-009, DD-101–DD-111 | Yes: implicit budget scope, summary Difference, Plan editor focus/duplication, inactive defaults, capped progressbar | DD-101→DD-103, DD-102, DD-104→DD-105, DD-106→DD-108, DD-109; old DD-011–DD-013 marked superseded |
| 2026-12-30 | UX quality pass (Builder) | DD-001–DD-009, DD-101–DD-111 | None: clarified both-scope save/partial retry and unfocused BudgetEditor masking without reversing accepted decisions | DD-112, DD-113 (no supersession; DD-001–DD-111 remain Accepted) |
| 2026-12-30 | UX quality pass 2 (Builder) | DD-001–DD-009, DD-101–DD-113 | None: residual `hideAmounts` displays, focus restoration, ARIA IDREF/semantics, touch targets, wrap/labels enforce existing Accepted decisions | No new DD or supersession (DD-001–DD-113 remain Accepted) |
| 2026-12-30 | UX decisions pass (Builder) | DD-001–DD-009, DD-101–DD-113 | None: device-local `hideAmounts` persistence and app-wide mask-until-focus monetary inputs clarify/extend the masking contract without reversing accepted decisions | DD-114, DD-115 (DD-113 generalized; no supersession; DD-001–DD-113 remain Accepted) |
