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

### DD-116 — First-run getting-started checklist and actionable empty guidance
- **Status:** Accepted (2026-12-30, v0.37.0)
- **Scope:** Empty Overview state, QuickAdd setup guidance, Settings hub copy, Payout/Installment/QuickAdd discoverability
- **Decision:** The empty Overview keeps the existing `No data yet` heading, explanatory
  sentences, and exact `Open Settings` link (`/settings`), and adds a read-only
  `GettingStartedChecklist` derived from existing accounts/categories: Add an account
  (`/settings?section=accounts`), Add expense categories (`/settings?section=categories`,
  plus import alternative `/settings?section=data`), and Record your first transaction
  as the primary QuickAdd CTA only when account + expense-category prerequisites exist
  (otherwise explains prerequisites); optional budget link `/plan?tab=budgets`. Status
  uses text + icon (not color alone), accessible heading/list, token styles, and ≥44px
  controls below `lg`. QuickAdd shows a setup notice with Settings deep links when
  accounts/categories are missing and appends `Add one in Settings` to missing-selection
  validation copy; missing due-suggestion slots show neutral guidance, never a false
  archived error. Settings mobile hub label is `Categories` (same section URL/testids),
  Payout empty copy is plain-language without raw route/personal account names and keeps
  a clear legacy-calculator link, Installment no-liability link targets
  `/settings?section=accounts`, and saved QuickAdd templates show a polite link to
  `/settings?section=templates` for schedule reminders.
- **Rationale:** Non-exploring/lazy users need a concrete next step and accurate setup
  guidance instead of dead ends or jargon.
- **Source:** `specs/retention-ux-pass.md` §2 W1; `specs/ui-accessibility-onboarding.md`.

### DD-117 — Aggregate current-month pacing line
- **Status:** Accepted (2026-12-30, v0.37.0)
- **Scope:** Shared `BudgetWatchlist` summary (Overview and `/plan?tab=budgets`)
- **Decision:** When the selected month is the current calendar month, at least one
  budgeted row exists, the net remainder is positive, and there are no over-budget or
  unbudgeted-spending exceptions (mirroring DD-102's green rule), show one secondary
  line under the summary strip: `≈ ₱X/day left for N day(s)` using the existing
  `getMonthPacing`/`getDailyAllowance` helpers and masked under `hideAmounts`. Omit for
  past/future months, no budgets, exceptions, or non-positive remainder. Do not alter
  Planned/Spent/Left labels, status colors, or DD-100 slot placement.
- **Rationale:** Per-row pacing is easy to miss; one aggregate line answers "can I spend
  today?" without adding a new card.
- **Clarifies:** DD-002/DD-102/DD-108; additive only (no supersession).
- **Source:** `specs/retention-ux-pass.md` §2 W2.1.

### DD-118 — Scope-keyed persisted non-monetary QuickAdd defaults and Ledger Repeat
- **Status:** Accepted (2026-12-30, v0.37.0)
- **Scope:** `QuickAddSheet` sticky state, Ledger row actions
- **Decision:** Persist only non-monetary sticky selections (`type`, category name,
  `fromAccount`, `toAccount`) in device-local `localStorage`
  (`expense_tracker_quick_add_defaults_v1`) under a record carrying the verified scope
  key (auth state, user id, generation, verification marker). Never persist amount, fee,
  description/note, date, or template selection; storage access is guarded. Restore only
  values that still exist and are active for the current scope; archived/missing account
  or category values clear without a false archived alert. Other scopes' records are
  ignored. When no persisted defaults exist and exactly one active account/category is
  unambiguous, preselect it. Ledger mobile menu and desktop row actions expose `Repeat`
  for non-`reconciliation_adjustment` rows, prefilling QuickAdd from the row (type,
  entryKind, category, accounts, fee, description, amount) with today's date and no write
  until Save; closing QuickAdd restores focus to the row trigger where feasible.
- **Rationale:** Repeated logging should survive reloads without storing private
  amounts/notes or creating silent writes.
- **Clarifies/extends:** `specs/quick-add-sticky-defaults.md`; no supersession.
- **Source:** `specs/retention-ux-pass.md` §2 W3; `specs/quick-add-sticky-defaults.md`.

### DD-119 — Month continuity (`This month`, safe rollover, mobile Ledger control)
- **Status:** Accepted (2026-12-30, v0.37.0)
- **Scope:** Overview hero, Plan budgets selector, Ledger month controls
- **Decision:** Show a compact `This month` control whenever the displayed month is not
  the current calendar month on Overview (`OverviewHero`), Plan Budgets, and Ledger
  (desktop header and mobile month row); it resets via existing month/URL mechanisms. If
  mounted across a month boundary while the selected month equals the month that *was*
  current, advance to the new current month on visibility/focus change only; never
  override deliberate past/future browsing or polling. On `<lg`, Ledger renders a compact
  always-visible month control row (prev/next, month, All time, This month when needed,
  shared-month sync state) with 44px targets rather than hiding month navigation in
  Filters; desktop layout, All time, and Shared Month sync remain.
- **Rationale:** Users returning after a month boundary should not silently log into the
  wrong month or hunt for hidden controls.
- **Source:** `specs/retention-ux-pass.md` §2 W2.3.

### DD-120 — Budget bootstrap from last month's spending and actionable budgetless prompt
- **Status:** Accepted (2026-12-30, v0.37.0)
- **Scope:** Shared `BudgetEditor` / `BudgetWatchlist` (Overview and Plan)
- **Decision:** Add pure `getPreviousMonthSpendingByCategory` using the same
  refund/fee/transfer-fee/categoryId/reconciliation-exclusion semantics as
  `buildBudgetProgress`. In `This month` scope, `Use last month's spending` fills month
  drafts with the previous calendar month's per-category spending (across year
  boundaries; zeros/empty blanks), marks only differing rows dirty per DD-112, respects
  `hideAmounts`, disables while saving, and never writes until explicit Save. When the
  Monthly Budget has categories but no targets or activity, render an inline prompt in
  the budget card (preserving locked Overview slot) with `Set up budgets` opening the
  editor and, when last month has targets or spending, a hint to `Copy last month` /
  `Use last month's spending`; existing health empty hint/testids stay where applicable.
- **Rationale:** Setting up budgets and starting a new month should be one deliberate
  action, never silent writes or copy.
- **Clarifies:** DD-101/DD-103/DD-112 (draft-only action); no supersession.
- **Source:** `specs/retention-ux-pass.md` §2 W2.2.

### DD-121 — Reconciliation usability: plain cash default, opt-in full-width denominations, single-cash guard, mobile reconcile visibility
- **Status:** Accepted (2026-12-30, v0.37.0); single-cash guard clause retired by DD-124 in v0.38.0 — all other clauses remain active.
- **Scope:** Available Balance, ReconcileDrawer, `/accounts?tab=reconcile`
- **Decision:** Cash Wallet/Cash accounts default to plain-total entry (auto-saving
  existing snapshot behavior). Denomination mode opens only when a denomination snapshot
  already exists for the selected date or the user explicitly toggles it; the picker
  mounts in a full-width expandable region below the row (desktop table) or card
  (mobile), preserving compact rows. Plain→denominations carries the saved plain total
  into view until counts are entered (no ₱0 versus nonzero-difference mismatch). One
  explicit `Save Breakdown` writes the cash-denomination snapshot and updates the
  reconciled balance snapshot together; editing counts alone does not write conflicting
  balances. Because `cashDenominations` is not per-account scoped, denomination mode is
  offered only when exactly one active cash account exists; multiple active cash accounts
  safely hide/disable denomination mode and use plain totals (schema/accountId migration
  remains parked). On `<lg`, selecting a reconcile row immediately opens an accessible
  mobile sheet/dialog (`useDialogBehavior` focus trap/Escape/focus restore, visible form,
  heading scroll/focus) for the selected account; desktop keeps the side-by-side
  list/drawer layout.
- **Updated (2026-12-31, v0.38.0):** The single-cash guard clause is retired by DD-124
  now that `cashDenominations.accountId` is live and scoped per account; plain-total
  default, opt-in/existing-snapshot auto-entry, full-width region, coherent Save
  Breakdown/carry behavior, and mobile reconcile sheet remain active.
- **Rationale:** Plain totals fit most cash checks, denomination counts are an explicit
  opt-in breakdown, and the single-cash guard prevents cross-account corruption until a
  schema change is approved.
- **Parked (resolved by DD-124):** per-account `cashDenominations.accountId` schema/CSV/sync migration.
- **Source:** `specs/retention-ux-pass.md` §2 W4; `specs/available-balance.md`.

### DD-122 — Mobile/tablet polish: wrap identities, scannable tables, touch targets, payout rail, broken templates, compact bills
- **Status:** Accepted (2026-12-30, v0.37.0)
- **Scope:** Settings mobile cards, passbook/Ledger/Recent headlines, Templates desktop
  table, Installment bills panel, Payout mobile cycle rail, QuickAdd template chips
- **Decision:** Names/descriptions wrap (or line-clamp-2) instead of identity truncation
  on mobile Settings account/category cards, AccountPassbookTable mobile headline,
  Ledger mobile headline, and Overview `RecentTransactionsStrip` secondary line, keeping
  figures nowrap. Templates desktop action buttons stay single-line/scannable at `lg+`
  (no stacked wrapped buttons). All inline Installment bill action buttons are ≥44px
  below `lg`. Payout mobile cycle tabs wrap so every cycle is discoverable at 320/390
  while keeping keyboard roving/ARIA selected. QuickAdd template chips whose
  account/category is archived/missing show a visible + accessible warning indicator
  (not color alone) while selection guidance remains. Bills summary at 320/390 is a
  compact 2/3-column grid so the bills list stays near the fold; figures nowrap, AA and
  44px targets unchanged. No overflow/AA regressions.
- **Rationale:** Lazy/mobile users lose context when identities truncate, controls hide,
  or tables/cards push content below the fold.
- **Source:** `specs/retention-ux-pass.md` §2 W5.

### DD-123 — Overview liability-row inline Pay action (narrow DD-110/DD-111 exception)
- **Status:** Accepted (2026-12-31, v0.38.0)
- **Scope:** Overview `AccountsSnapshot` liability rows only
- **Decision:** Add a compact inline `Pay` action to an Overview `AccountsSnapshot`
  row only when the referenced account exists, is not archived, is a liability
  (`credit_card`/`bnpl`/`loan`), and its displayed liability has
  `toDisplayLiabilityBalance(endingBalance).amountOwed > 0`. Hide it for assets,
  archived accounts, paid-off/zero, overpaid (`Credit`), orphan/rollup/TOTAL rows,
  and rows without an account record. The visible label uses the existing
  `getPayLiabilityLabel` (`Pay Card` / `Pay BNPL` / `Pay Loan`) with a label-in-name-friendly accessible name
  `${visibleLabel} for <account name>` (for example `Pay Card for BPI Visa`, containing
  the visible `Pay Card` text). Clicking opens the shared `QuickAddSheet` prefilled through the
  shared helper `{ type: 'transaction', toAccount: account.id, category: transferCategory,
  description: 'Pay <name>' }` (same helper as Accounts hub/detail); no write occurs
  until explicit Save, Cancel writes nothing, and existing QuickAdd sanitization clears
  a sticky source equal to the destination. Keep the row's existing structure, locked
  Overview section order and section density (DD-004/DD-110/DD-111) unchanged; the
  action sits alongside the account link/secondary line, uses tokens/focus ring,
  ≥44px height below `lg`, compact `lg:min-h-9` desktop, and no nested interactive
  elements.
- **Rationale:** Active owed liabilities are the actionable Overview accounts; a
  narrow inline shortcut removes navigation friction without reopening the deferred
  Overview density/reorder proposal.
- **Clarifies/exception:** Narrow exception to DD-110/DD-111; no supersession of
  DD-004/DD-110/DD-111 outside this inline row action.
- **Source:** `specs/cash-scope-paycard-pwa-pass.md` Track B; `src/components/summary/AccountsSnapshot.tsx`.

### DD-124 — Per-account cash denomination scope (IDB v22, migration 022 adoption)
- **Status:** Accepted (2026-12-31, v0.38.0)
- **Scope:** `cashDenominations` storage, backup/import, sync, `/available-balance`,
  `CashDenominationInput`, `ReconcileDrawer`, `/accounts?tab=reconcile`
- **Decision:** `CashDenomination` gains `accountId: string | null` (nullable only for
  unresolved legacy rows; new writes always require non-null `accountId`). IndexedDB
  updates to **v22** with a compound `by-account-date` index on `['accountId', 'date']`
  (existing `date` index retained); the v21→v22 upgrade deterministically backfills
  missing legacy scopes to `'cash'` when that account id exists, otherwise to the single
  local cash-type account (including archived), otherwise leaves `accountId: null`
  without touching other fields or the sync queue. Reads/writes/deletes are scoped by
  account+date; plain-total saves clear only that row's account+date denomination rows.
  Legacy `accountId: null` rows stay preserved in storage/backup/resync but are never
  attributed to an account or shown in any per-account picker/save/delete. All cash
  accounts (including archived cash, per archived reconciliation rules) get their own
  scoped opt-in/auto-open picker; the DD-121 single-cash guard is retired (other DD-121
  clauses stay active). `ensureUuids()` remaps legacy denom `accountId`, queue payloads
  and marker snapshots; backup import preserves explicit null/missing legacy rows with
  safe single-cash fallback; CSV replacement continues clearing denominations (`[]`).
  Sync omits null/undefined `account_id` from cash-denomination payloads (never clearing
  remote scope), excludes cash denominations from the balance-snapshot payload shape, and
  pull merge adopts remote `account_id` onto unresolved unqueued local rows while
  preserving local non-null/queued rows. Migration `022_cash_denomination_account_scope.sql`
  (operator-reported applied to live Supabase 2026-12-31: column/index/FK/functions
  present, anon revoked, 0 legacy rows backfilled) remains unchanged.
- **Rationale:** The live migration unlocks independent, non-corrupting reconciliation
  of multiple cash accounts and archived cash history; deterministic backfill keeps old
  single-cash data useful without guessing ambiguous multi-cash attribution.
- **Supersedes:** DD-121 single-cash-account guard clause only (plain-cash default,
  opt-in full-width picker, coherent Save Breakdown/carry behavior and mobile reconcile
  sheet remain Accepted).
- **Source:** `specs/cash-scope-paycard-pwa-pass.md` Track A; `specs/available-balance.md`.

### DD-125 — PWA install hint and versioned offline app-shell service worker (push declined)
- **Status:** Accepted (2026-12-31, v0.38.0)
- **Scope:** Shared app shell (`InstallHint`, `LayoutWithError`, `ServiceWorkerRegistration`,
  `layout.tsx`), build (`scripts/generate-sw.mjs`, explicit `npm run build` chain), offline app shell
- **Decision:** Add a dismissible, device-local Add-to-Home-Screen hint shown only when
  the app is not standalone (`display-mode: standalone` or `navigator.standalone`), the
  hint was not dismissed in localStorage
  (`expense_tracker_install_hint_dismissed_v1`, try/catch), the verified scope has local
  transaction data, and either a captured `beforeinstallprompt` event is available or
  iOS/iPadOS/Safari-like browser-menu guidance applies. Capture `beforeinstallprompt`
  early at module load, call `prompt()`/handle `userChoice`/unavailable safely, show
  `Install` + `Dismiss` when a captured prompt is available, or browser-menu guidance
  (`Use your browser menu → Add to Home Screen`) with `Dismiss` only on
  iOS/iPadOS/Safari-like fallback (no Install button without a captured prompt); never
  request push permissions. Render the hint as a non-flow fixed/floating toast
  (bottom-right on desktop `md+`, above the mobile `BottomNav`/safe-area on smaller
  screens, constrained max-width, `z-[25]` below `BottomNav`/modals/QuickAdd, pointer
  events on the card only) so showing/dismissing causes zero displacement of
  main/hero content, never covers `BottomNav` or blocks controls, stays dismissible
  with ≥44px targets below `lg`/compact desktop, tokens and focus rings. Add a
  build-time generated versioned offline app-shell service worker at `out/sw.js`
  (`npm run build` runs `next build && node scripts/generate-sw.mjs`; `vercel.json`
  selects plain static mode `framework: null` with `buildCommand: npm run build` +
  `outputDirectory: out` so Vercel deployments include `out/sw.js`): precache all exported route HTML files, `/manifest.json`, `/icons/*`,
  and `/_next/static/*` assets; cache name includes app version + content hash; must withdraw/delete a partial cache and fail install if any precache URL fails
  (bounded-concurrency fetch/retry verifies every URL before `skipWaiting()`, so an
  incomplete cache never activates); on success activates with `clients.claim()` and
  deletes old shell caches; fetch ignores non-GET/cross-origin entirely, never caches
  Supabase/auth/API/RSC/user JSON, keeps `?_rsc`/`.txt` RSC requests network-only (never
  HTML fallback), serves navigations network-first with cached route/`/` fallback, and
  serves same-origin precached static assets cache-first with network fallback/update.
  Register `/sw.js?v=<APP_VERSION>` client-side in production/static builds only
  (no dev/Jest registration), swallow registration errors, expose no UI, and never
  auto-reload open pages mid-form; new shell applies on next navigation/reload.
  Push notifications remain explicitly declined (not parked).
- **Rationale:** Installable/offline access makes the local-first PWA reliable on
  mobile without adding backend infrastructure or notification permissions.
- **Source:** `specs/cash-scope-paycard-pwa-pass.md` Track C; `README.md`; `ARCHITECTURE_MAP.md`.

### DD-126 — QuickAdd active-editing masking, compact keypad/focus, validation targeting, disclosure ARIA
- **Status:** Accepted (2026-12-31, v0.38.2)
- **Scope:** `QuickAddSheet` amount/keypad group, compact/touch focus and keypad layout,
  client-side submission validation, keypad disclosure/visual hierarchy
- **Decision:**
  - **Active amount editing remains legible under `hideAmounts`:** track an
    Amount+keypad editing session that starts on native Amount focus/pointer/keyboard
    interaction or keypad key interaction (including Equals/Done) and ends on keypad
    `Done`, user collapse/hide of the keypad, sheet close, focus or pointer/touch
    interaction moving outside the Amount+keypad group (document-level pointerdown/focusin
    remask independent of blur for Safari/touch buttons), or toggling `hideAmounts` on.
    Reveal the raw Amount draft and `₱` prefix only while actively editing; hide the
    prefix while masked; keep the inline evaluated preview `= ****` under
    `hideAmounts`; keep fee inputs/previews on their existing mask-until-focus rules.
    Whenever `hideAmounts` is on (empty amount or non-empty Repeat/template/due prefill)
    or the layout is compact/coarse-pointer, do not autofocus the Amount input; focus
    the dialog heading inside the trap. Only desktop/non-compact with `hideAmounts` off
    autofocuses Amount on open (empty or raw prefill allowed). `Done` clears active
    editing unconditionally even after zero prior keypad interactions.
  - **Compact/mobile keypad and keyboard mutual exclusion:** compact `<md`
    (`max-width: 767px`) bottom-sheet layouts default the custom keypad collapsed on
    open/prefill with toggle label `Keypad`; tablet/desktop (`md+`) keeps it expanded.
    On compact layout or coarse pointer/touch, never autofocus the native Amount input
    on open (focus heading/container); when the custom keypad is open and native Amount
    is focused/tapped, collapse the custom keypad (native keyboard only); when the user
    opens the custom keypad via the toggle, blur native Amount and expand the keypad
    without immediately revealing a masked prefill until keypad interaction begins.
    Opening the keypad scrolls Amount+keypad fully into view inside
    `quick-add-scroll-body` without scrolling page/body or horizontal chip rails,
    respecting reduced motion; collapsed keypad is unmounted. Compact spacing tightens
    the body rhythm so a default open without due banner/setup notice (geometry
    fixture: no templates) at 390×844 shows Amount + From + Category rails and at
    320×640 shows Amount + From fully with Category beginning within the body viewport,
    sticky Save remains visible, keypad opens unclipped, and there is zero overflow
    (due banner/setup notice/templates can push content lower). Desktop pointer/keyboard
    keeps both native and custom keypad usable.
  - **Structured validation targeting:** keep `validateTransactionForm` string API and
    exact messages for Edit/other callers; add field-aware validation
    (`validateTransactionFormWithField`) mapping `{ message, field }` for amount, date,
    category, from/to/refund-to account, fee, both-accounts, and same-account. QuickAdd
    uses it for client-side submit validation only: footer error gets
    `id="quick-add-error"`; errored inputs get `aria-invalid`/`aria-describedby`;
    errored chip rails get `aria-describedby` on the group (never invalid ARIA on
    non-input roles). Scroll inside the body (after footer growth, reduced-motion
    aware) and focus the invalid target: inputs directly; selected/first chip in the
    relevant rail (empty rail/setup fallback focuses the focusable setup notice/group
    container); same-account → To rail; both-accounts → From rail. Neutral due/source
    guidance and async save errors never steal focus; keep alert/status live semantics.
  - **Disclosure ARIA and visual hierarchy:** keypad wrapper id `quick-add-keypad`;
    toggle has `aria-controls="quick-add-keypad"` only while open (no dangling IDREF).
    Keypad `Done` uses neutral operator styling, not `--accent-primary`, while the
    sticky footer Save remains the single primary action and keeps the accessible name
    `Done`. Collapsing via `Done` unmounts the keypad button, so focus moves inside the
    trap to the Keypad toggle (never back to Amount under `hideAmounts`). Programmatic
    focus targets (dialog heading, setup notice, chip-rail wrapper fallback) show a
    visible token focus ring. Chip rails position their scroll track as the containing
    block and the broken-template chip relies on its combined `aria-label` rather than
    an escaping `sr-only` span; the scroll body clips horizontal overflow so broken
    template chips never widen or pan the sheet. Outflow/Inflow rename, template picker
    close-on-select, template chip wrapping, and rail search remain deferred.
- **Rationale:** A hidden prefilled amount must not be auto-revealed or left unmasked
  during active keypad work; mobile first paint must surface required account/category
  controls without a double keyboard; validation errors must take users to the invalid
  control; disclosure ARIA must resolve and footer Save must read as the primary action.
- **Clarifies/extends:** DD-002/DD-003/DD-007/DD-008/DD-009/DD-115/DD-116/DD-118; no
  supersession of accepted decisions.
- **Source:** `specs/quick-add-ux-pass.md`; `src/components/forms/QuickAddSheet.tsx`,
  `NumericKeypad.tsx`, `TransactionFormFields.tsx`.

### DD-127 — Entry transaction-type vocabulary (`Expense`/`Income`/`Transfer`) vs account-flow metrics
- **Status:** Accepted (2026-12-31, v0.39.0)
- **Scope:** QuickAdd type tabs/submit CTA, Settings Templates type labels/options/badges, shared entry-surface label helper; account-flow metrics unchanged
- **Decision:** Entry surfaces use `Expense`/`Income`/`Transfer` (shared `TRANSACTION_TYPE_LABELS`/`getTransactionTypeLabel` from `TransactionFormFields`) and QuickAdd submit labels `Save Expense`/`Save Income`/`Save Transfer`. Settings Templates shows `Expense`/`Income`/`Transfer` type options/badges and `Refund` for refund templates (refund remains under Expense; stored enum values `expense`/`income`/`transaction` and `entryKind: refund` semantics unchanged). Account-flow accounting metrics remain `Inflow`/`Outflow` (and liability `Payments`/`Charges`), passbook OUT/IN headers, and aggregation/passbook math/comments untouched.
- **Rationale:** Entry users think in personal budgeting terms (`Expense`/`Income`) while account statements retain accounting flow terminology (`Inflow`/`Outflow`).
- **Clarifies/extends:** DD-001/DD-009; no supersession of accepted decisions.
- **Source:** `specs/quick-add-polish-pass.md`; `QuickAddSheet.tsx`, `TransactionFormFields.tsx`, `TemplatesSection.tsx`.

### DD-128 — Template picker close-on-select/focus/Escape/status; single-line chip truncation with masked `title`
- **Status:** Accepted (2026-12-31, v0.39.0)
- **Scope:** QuickAdd `All (N)` template picker and template chips
- **Decision:**
  - Selecting a picker item applies the template, closes/unmounts the picker, clears search, resets list scroll, removes `aria-controls`, announces `Selected template “<name>”.` via the polite status region, and moves focus one-shot inside the dialog: fixed-amount template → `All (N)` trigger; variable-amount (`amount === null`) template → Amount on desktop/non-compact fine pointer, `All (N)` trigger on compact `<md` or coarse pointer. Manual toggle-off closes/clears/resets and keeps focus on `All (N)`.
  - Opening focuses the search input on desktop/fine pointer; on compact/coarse pointer focuses the picker panel container (`tabIndex={-1}`, region label, visible token focus ring) instead of opening the OS keyboard. First Escape collapses the picker, clears search, restores `All (N)` focus, and stops propagation; second Escape closes QuickAdd per DD-007. Search resets on every other close/open/prefill/submit/scope path.
  - Template chips retain single-line truncation (`truncate`, `max-w-[240px]`, name `max-w-[220px]`, amount `shrink-0 whitespace-nowrap`, 44px below `lg` / 36px compact desktop, rail height unchanged). Do not adopt `line-clamp-2`/wrapping (rendered evaluation found ragged vertical chrome and little extra visible text at 240px). Each chip (and picker item) carries `title` equal to its composed accessible label (full name + formatted/masked amount + broken warning), respecting `hideAmounts`; full names remain in picker rows (`break-words`) and Settings Templates.
- **Rationale:** Prevents the picker lingering after selection/search, avoids mobile keyboard/panel focus loss, and makes truncated chip identity available without wrapping regression.
- **Clarifies/extends:** DD-002/DD-003/DD-007/DD-008/DD-009/DD-115/DD-118/DD-122/DD-126; wrapping explicitly evaluated and rejected.
- **Source:** `specs/quick-add-polish-pass.md`; `QuickAddSheet.tsx`.

### DD-129 — Searchable QuickAdd account/category rails
- **Status:** Accepted (2026-12-31, v0.39.0)
- **Scope:** QuickAdd From/To Account and Category chip rails
- **Decision:** When selectable options count is `>= 7` (`QUICK_ADD_RAIL_SEARCH_THRESHOLD`), the rail leads with a `Search` chip inside the existing `ChipStrip` (same chip height, magnifier `aria-hidden`, accessible name `Search accounts`/`Search categories`, `data-picker-trigger`, never selected, `aria-expanded`/`aria-controls` only while open). Opening renders an inline panel below the rail inside `quick-add-scroll-body` with unique panel id/testid, `type="search"` input (`Filter accounts`/`Filter categories`, `Search accounts…`/`Search categories…`), `max-h-52 overflow-y-auto overscroll-contain` result list, full-width result buttons (`min-h-11 lg:min-h-9 break-words aria-pressed` + visible selected token/check), case-insensitive trimmed substring filtering over the same options (archived accounts excluded, categories filtered by current type), and polite `role="status"` no-match copy. At most one picker/search panel (template All, From, To, Category) is open at a time; opening clears/closes others. Open focuses the search input and scrolls the panel into the body view (reduced-motion aware, no page/rail horizontal scroll); toggle-off closes/clears/restores trigger; selecting applies chip handler semantics, closes/clears/resets scroll, and focuses the selected rail chip; first Escape closes only the panel and restores trigger focus, second Escape closes QuickAdd; type/refund/sheet/scope transitions clear panels; validation collapses the panel and targets the selected/first option chip (`data-chip-option`), never the Search trigger. Options below threshold leave rail geometry unchanged.
- **Rationale:** Active pickers with many accounts/categories become unwieldy on a horizontal rail; search stays in-flow and keyboard/touch accessible without a nested modal.
- **Clarifies/extends:** DD-003/DD-007/DD-009/DD-122/DD-126; no supersession.
- **Source:** `specs/quick-add-polish-pass.md`; `QuickAddSheet.tsx`.

### DD-130 — QuickAdd setup-notice links as atomic 44px action rows
- **Status:** Accepted (2026-12-31, v0.39.0)
- **Scope:** QuickAdd missing-setup notice (`quick-add-setup-notice`)
- **Decision:** Keep exact copy, link labels (`Add an account in Settings`, `Add categories in Settings`), hrefs (`/settings?section=accounts`, `/settings?section=categories`), notice testid, list semantics, and focusable `tabIndex={-1}` notice ring. Each list item is a wrapping action row (sentence span + atomic `inline-flex` link control) with `space-y-2` (≥8px gap), link `min-h-11 lg:min-h-9` (≥44×44 below `lg`, compact desktop), tokens `--accent-text` + `--surface-subtle` ring offset, underline-offset, AA contrast, and no mid-label orphan at 320px. Notice height may grow only in missing-setup state; populated geometry/sticky Save/body scroll remain intact; validation fallback focus to the notice is preserved.
- **Rationale:** Inline prose links were under 44px touch targets and could break labels across lines.
- **Clarifies/extends:** DD-003/DD-009/DD-116; no supersession.
- **Source:** `specs/quick-add-polish-pass.md`; `QuickAddSheet.tsx`.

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
| 2026-12-30 | Retention/discoverability UX pass (Builder) | DD-001–DD-009, DD-101–DD-122 | None: first-run checklist, aggregate pacing, scoped QuickAdd defaults + Repeat, month continuity, budget bootstrap, plain-cash/opt-in reconciliation + schema guard, and mobile polish add UX rules without reversing any accepted decision; DD-004/DD-110/DD-111 locked Overview order/density preserved | DD-116–DD-122 (no supersession; DD-001–DD-115 remain Accepted; cashDenominations per-account schema parked) |
| 2026-12-31 | Cash scope, Pay Card & PWA pass (Builder) | DD-001–DD-009, DD-101–DD-122 | Yes, explicitly approved in plan: Overview liability Pay action touches DD-110/DD-111 deferred density scope; per-account cash scope retires DD-121 single-cash guard; service worker/install hint was previously parked and push was parked/declined | DD-123 (narrow inline Pay exception preserving DD-004/110/111 order/density), DD-124 (retires only DD-121 single-cash guard; other DD-121 clauses remain Accepted), DD-125 (install hint + offline app shell; push notifications remain declined/not implemented). No renumbering/deletion; read-first protocol preserved. |
| 2026-12-31 | QuickAdd UX pass (Builder) | DD-001–DD-009, DD-101–DD-125 | None: active amount-edit reveal, hidden prefix, compact keypad/focus mutual exclusion, validation targeting, and disclosure ARIA clarify/extend the existing masking, dialog, guidance, and sticky-default contracts without reversing accepted decisions | DD-126 (clarifies/extends DD-002/003/007/008/009/115/116/118; no supersession; all earlier accepted decisions remain Accepted; Outflow/Inflow rename, template picker shapes, chip wrap/search deferred) |
| 2026-12-31 | QuickAdd deferred polish pass (Builder) | DD-001–DD-009, DD-101–DD-126 | None: entry-surface Expense/Income terminology while account-flow metrics stay Inflow/Outflow, template picker close/focus/Escape/status + truncation/title, in-flow searchable rails with one-open/ARIA/focus rules, and 44px atomic setup links implement the DD-126 deferred items without reversing any accepted decision; DD-126 historical deferred text preserved | DD-127, DD-128, DD-129, DD-130 (no supersession; all earlier accepted decisions remain Accepted) |
