# Spec: Overview Tab Redesign

**Status:** ✅ Done (`v0.31.0`; section order/layout/grid/loading **superseded in `v0.32.0`** by [`overview-trend-charts.md`](./overview-trend-charts.md))
**Scope:** Overview route (`/`) only — visual/UX hierarchy and responsive layout. No IndexedDB schema/version, sync, auth, storage, dependency, or aggregation-math changes.

> **v0.35.0 Budget UX note (DD-101–DD-108):** The budget slot now renders the shared `BudgetEditor` (Overview and `/plan?tab=budgets`) while editing and the renamed `Monthly Budget` watchlist (`BudgetWatchlist`) otherwise; its summary is `Planned`/`Spent`/`Left` or `Over` with an exception line, budgeted rows use simplified `₱spent of ₱planned` + real over-budget ARIA + pacing, unbudgeted rows offer `Set budget`, and inactive rows collapse by default on both routes. The `Budget Targets` h2, `Save Budgets`, focus behavior, Overview-only health pills/alert-first ordering, and locked Overview DOM order/desktop pairing are preserved; the old signed-`Difference` summary/row parent and `/plan` `showAllByDefault` are superseded. See [`budget-ux-improvements.md`](./budget-ux-improvements.md).
>
> **v0.32.0 superseding note:** The locked DOM/mobile order and desktop grid placement below were superseded by the trend-chart layout in [`overview-trend-charts.md`](./overview-trend-charts.md). Current order is **Hero → Due & Payday (conditional, v0.34.0) → BudgetWatchlist/editor → CashFlowTrendChart → RecentTransactionsStrip → BalanceSheetSummary → AccountsSnapshot → CategoryBreakdown**. Desktop now pairs Budget/editor + Cash Flow Trend in the left column (`lg:col-span-7` flex column) with Recent + Balance Sheet in the right column (`lg:col-span-5` flex column), followed by full-width AccountsSnapshot and CategoryBreakdown rows; old explicit `row-start`/`col-start` placement was removed and the loading skeleton mirrors the new layout. All v0.31.0 Hero, Budget watchlist/editor, AccountsSnapshot, Recent, Balance Sheet, unified Breakdown, hidden-amount, liability, archive, and accessibility contracts remain in force.

---

## 1. Purpose

Turn Overview from a stacked accounting dashboard into a decision-first home screen:

**headline → budget attention → compact accounts snapshot → recent activity → compressed balance sheet → breakdown.**

The redesign keeps the existing `MonthlySummaryCard` data/orchestration container (month state, budget loading/editor, migration banner, auth/scope fences, loading skeleton, and empty-data gate) while extracting presentational sections into focused components under `src/components/summary/`. The sum-accounting tables and desktop-only Income Breakdown table are replaced by responsive sections with the same data contracts and accessible labels.

---

## 2. Data model

No data model, IndexedDB, SQL, sync, or aggregation changes.

New presentational components consume the existing shapes:

| Source | Used by |
|---|---|
| `useTransactions()` — `summary`, `monthTransactions`, `sortedTransactions`, `accountBalances`, `balanceSheet` | `MonthlySummaryCard`, `OverviewHero`, `AccountsSnapshot`, `BalanceSheetSummary`, `RecentTransactionsStrip`, `CategoryBreakdown` |
| `useTransactionContext()` — `transactions`, `accounts`, `categories`, `monthYear`, `setMonthYear`, `hideAmounts`, scope state | `MonthlySummaryCard` + sections |
| `buildBudgetProgress(...)` rows/totals | `BudgetWatchlist` |
| `filterTransactionsByMonth` + `calculateMonthlySummary` + `getPreviousMonthYear` | `OverviewHero` previous-month spending context (local derivation, no new lib helper) |

The prior-month context line is shown only when the previous month has at least one transaction. It compares the selected month's spending (`summary.totalExpenses`) against the previous month's spending using centavo-quantized subtraction and masks the amount with `hideAmounts`.

Budget health counts are derived locally from `budgetSummary.rows`:

- **over:** `status === 'over'`
- **near limit:** `status === 'warn'`
- **unbudgeted:** `status === 'unbudgeted' && spent > 0`
- **on track:** `status === 'ok' && (planned > 0 || spent !== 0)`

When none match, the health area shows a calm empty hint instead of zero-count pills.

---

## 3. Key decisions

| Decision | Reason |
|---|---|
| Keep `MonthlySummaryCard` as the single Overview orchestrator | Preserves existing month/budget/migration/scope/loading/empty contracts and export name while sections become focused presentational components. |
| `page.tsx` renders Header, `<main id="main-content">` with `<MonthlySummaryCard />`, footer | `RecentTransactionsStrip` and `CategoryBreakdown` move inside the orchestrator so loading, empty-state, migration, and scope gates cover the whole Overview. |
| Loaded DOM order *(v0.32.0 superseded — see note above)*: Hero → BudgetWatchlist/editor → CashFlowTrendChart → RecentTransactionsStrip → BalanceSheetSummary → AccountsSnapshot → CategoryBreakdown | Current order/layout lives in [`overview-trend-charts.md`](./overview-trend-charts.md): mobile one column in this DOM order; desktop left column Budget/editor + Trend, right column Recent + Balance Sheet, full-width AccountsSnapshot and Breakdown below. |
| Mobile/tablet single column; desktop `lg+` 12-column grid | Top pair: left Budget/editor `lg:col-span-7 xl:col-span-8`; right Recent + compact Balance Sheet `lg:col-span-5 xl:col-span-4`. `AccountsSnapshot` moves to full-width `lg:col-span-12` below that pair, followed by full-width Breakdown. Removes the desktop right-rail void while preserving the locked mobile order. |
| Budget Targets editor replaces `BudgetWatchlist` in the top-left slot | Editing opens the editor exactly where the Edit Budgets button was (right after Hero on mobile), keeping `h2 Budget Targets` as the parent of numeric inputs. Opening focuses the heading (`tabIndex={-1}`); Cancel/Save restore focus to Edit Budgets. |
| Design Checker legibility and accessibility fixes | 320px-safe typography (stacked budget totals with no ellipsis, wrapping category rows, nowrap financial figures, wrapped Ending blocks right-aligned via `ml-auto`, wrapping liability credit badges), 44px mobile account links, left-aligned wrapping mobile Net Cash Flow, named `Breakdown` region + named groups, inactive-toggle focus ring, and non-truncating Recent date sibling. |
| Single Hero card with integrated month nav + Net Cash Flow + divided metric strip | Removes duplicate Net/Transactions stat cards; 4 compact metrics (`Income`, `Expenses`, `Transfers`, `Saved`) use stable `data-testid` hooks (`overview-metric-*`). |
| Overview-only `BudgetWatchlist` props (`showHealthSummary`, `prioritizeAlerts`) default to `false` | `/plan` keeps its existing watchlist behavior and row order; Overview opts into health pills and alert-first ordering (over → warn → unbudgeted-with-spend → ok, stable). |
| Replace the wide Overview table with `AccountsSnapshot` at all breakpoints | Every account row shows Ending prominently plus Starting, Inflow, Outflow, so all four values remain visible at 320/390/desktop with zero horizontal page overflow. Liability rows keep neutral owed/credit semantics via `toDisplayLiabilityBalance`/`LiabilityBalanceValue`. |
| Move `RecentTransactionsStrip` into `src/components/summary/RecentTransactionsStrip.tsx` | Keeps selected-month `slice(0, 5)`, aria/heading/View all, empty-month Add CTA, refund/adjustment/fee pills, and hideAmounts behavior inside the Overview gate. |
| Compact `BalanceSheetSummary` without the `Saved this month: Inflow − Spending − Saved = Unallocated` memo | Hero `Saved` (`this month`) carries the signal; removes redundant accounting formula from Overview. Net Worth stays prominent; utilization/overpayment/negative Net Worth colors and label-to-amount proximity are preserved. |
| Unified `CategoryBreakdown` on every viewport, Expense-first (`Expenses → Income → Transfers`) | Removes desktop `IncomeBreakdownTable` duplication; phones and desktops share one accessible category/account breakdown. Breakdown math and empty-month `null` behavior are unchanged. |
| Touch-friendly controls (`min-h-11` mobile, compact `sm:` sizing) | Maintains accessibility targets on Overview month nav, Breakdown tabs, and inactive-category toggle without changing DOM labels or aria contracts. |

### Preserved contracts

- Month state remains `TransactionContext.monthYear`; budget target loading/saving (`monthStr`, scope/generation fence, `sync-complete` refresh, `setBudgetTarget`) is unchanged.
- Budget editor DOM keeps `h2 Budget Targets` in the same card as numeric inputs, plus `Cancel` / `Save Budgets` and the single `Edit Budgets` button.
- Savings migration banner (`savings-migration-notice`, `role="status"`, Dismiss, scope reset) is unchanged.
- Empty state copy and `Open Settings` link (`/settings`), loading skeleton, hidden amounts, liability neutral semantics, archived-account visibility, no raw palette classes, no `window.confirm`, static export/client-only architecture, and no new dependencies are preserved.

---

## 4. Layout / component map

| Area | File | Role |
|---|---|---|
| Page shell | `src/app/page.tsx` | Header, `<main id="main-content">` with `<MonthlySummaryCard />`, footer only. |
| Orchestrator | `src/components/summary/MonthlySummaryCard.tsx` | Owns month/budget/migration/loading/empty/scope logic; renders loaded order/layout, budget editor, and unified Breakdown. |
| Hero | `src/components/summary/OverviewHero.tsx` | Month nav, month/meta, single Net Cash Flow, 4 metrics (`overview-metric-income\|expenses\|transfers\|saved`), optional prior-month context (`overview-prior-month-context`). |
| Budget | `src/components/summary/BudgetWatchlist.tsx` | Shared with `/plan`; optional health summary (`budget-health-*`) and alert-first ordering; single Edit Budgets button and inactive toggle remain. v0.35.0 (`budget-ux-improvements.md`, DD-102/104/105/107) supersedes the row spent/planned/diff parent, signed summary, capped progressbar ARIA, and inactive defaults; both routes use the shared `BudgetEditor`. |
| Accounts | `src/components/summary/AccountsSnapshot.tsx` | Compact list rows (`account-snapshot-row-<id>`, field testids), all 4 values, links, liability badge/neutral values, rollups, orphan row/link, `TOTAL`, internal-transfer footnote, empty message; no table. |
| Recent | `src/components/summary/RecentTransactionsStrip.tsx` | Moved unchanged in behavior from `page.tsx`; latest 5 selected-month transactions, aria/heading/View all, empty-month CTA, Phase 3 semantics. |
| Balance Sheet | `src/components/summary/BalanceSheetSummary.tsx` | Prominent Net Worth + compact divided blocks (`Spendable Cash`, `Credit & Payables`, `Savings & Goals`, conditional `Custodial / Shared`), utilization/overpayment/negative colors, no formula memo. |
| Breakdown | `src/components/summary/CategoryBreakdown.tsx` | Unified responsive Expense → Income → Transfers groups; Category/Account `aria-pressed` tabs; zero-width no-NaN bars, empty-month null, orphan review link, touch sizing. |
| Tests | `src/components/summary/MonthlySummaryCard.test.tsx`, `e2e/overview-redesign.spec.ts`, updated `e2e/quick-add-summary.spec.ts`, `e2e/phase3-ledger-semantics.spec.ts`, `e2e/accessibility-revamp.spec.ts` | Jest + Playwright coverage listed below. |
| Docs | `specs/overview-redesign.md`, `specs/summary-accounts-mobile.md`, `specs/ui-ux-accessibility-revamp.md`, `DESIGN.md`, `specs/project-spec.md`, `specs/README.md`, `README.md`, `specs/state.yaml` | Feature spec, superseded note, cross-references, version/metrics. |

---

## 5. Acceptance criteria (implemented)

1. Overview loaded layout matches the locked DOM/mobile order (Hero → BudgetWatchlist/editor → AccountsSnapshot → RecentTransactionsStrip → BalanceSheetSummary → CategoryBreakdown); desktop `lg+` shows Hero full width, a top two-column pair with Budget/editor left and Recent + Balance Sheet right, full-width AccountsSnapshot below the pair, and full-width Breakdown below while keeping the same DOM/reading order.
2. Hero is a single card with integrated `Previous month` / `Next month` buttons, `h2` month label, transaction/transfer meta, one `Net Cash Flow` amount (negative danger / positive positive), and 4 compact metrics (`Income`, `Expenses`, `Transfers`, `Saved` with `this month`) using `overview-metric-*` testids and `.tabular-money`.
3. Previous-month spending context appears only when the prior month has transactions; shows lower/higher/matched wording and masks the amount under `hideAmounts`.
4. (Historical v0.31.0; summary/row/ARIA/editor scope superseded by v0.35.0 `budget-ux-improvements.md` / DD-101–DD-108) BudgetWatchlist Overview mode shows health counts (over, near limit, unbudgeted, on-track; calm hint when none), alert-first stable row ordering, and one `Edit Budgets` button; `/plan` default props render without health pills or reordering. Current behavior: `Monthly Budget` summary (`Planned`/`Spent`/`Left` or `Over` + exception line), simplified rows with real over-budget ARIA, `Set budget`, collapsed inactive defaults, and shared `BudgetEditor` replacing watchlist on both routes with heading/input focus and `Edit Budgets` focus restore.
5. AccountsSnapshot replaces the Overview table at all breakpoints; every account row shows Ending prominently plus Starting, Inflow, Outflow with `.tabular-money`; links point to `/accounts/detail/?id=…` with ≥44px mobile touch height; liability badge and neutral owed/credit display (including large overpaid values wrapping safely) are preserved; wrapped Ending blocks align right with `ml-auto`; archived accounts remain visible; rollups, `_orphaned` row + orphan review link, `TOTAL` footer, internal-transfer footnote, `No accounts configured.`, and hidden amounts are preserved; zero horizontal overflow at 320px/390px.
6. `RecentTransactionsStrip` preserves selected-month `slice(0, 5)`, section aria-label/heading, `View all in Ledger`, empty-month `Add a transaction`, refund/adjustment/fee pills, amount/color/dot semantics, account/date formatting, `hideAmounts`, and null guard.
7. BalanceSheetSummary keeps Net Worth emphasis, exact labels/values/proximity, utilization colors (`>=50` warning, `>=80` danger, overpayment positive), negative Net Worth danger/showPlus, conditional `Custodial / Shared` + `Excluded from Net Worth`, `.tabular-money` with nowrap value figures, `hideAmounts`, and removes the `Saved this month` / `Unallocated` memo.
8. CategoryBreakdown renders on desktop and mobile inside a named `<section aria-label="Breakdown">` with `Breakdown` heading, named Expense/Income/Transfer groups, Category/Account `aria-pressed` toggle, group order Expenses → Income → Transfers, zero-width no-NaN bars, empty-month `null`, transfer categories, orphan link, hidden amounts, and no desktop `IncomeBreakdownTable` on Overview.
9. Budget editor DOM (`h2 Budget Targets` parent with numeric inputs, Cancel/Save) appears inline in the BudgetWatchlist slot with focus management, budget persistence, migration banner, empty state/Open Settings, loading skeleton, scope fences, no raw palette utilities, no `window.confirm`, and existing routes/other tabs are unchanged.
10. Jest unit coverage, affected E2E specs, new Overview E2E coverage, version `0.31.0`, and docs/specs/metrics are updated; no schema/SQL/sync changes.
11. Design Checker follow-up fixes are implemented and covered: inline focused editor, 320px financial legibility/no-ellipsis/no-mid-number-wrap, left-aligned mobile wrapping Net Cash Flow, desktop AccountsSnapshot full width below the two-column pair with preserved mobile DOM order, 44px mobile account links, named Breakdown region/groups, inactive-toggle focus ring, and non-truncating Recent date sibling.

### Desktop DOM / keyboard order note

The single DOM order remains the locked mobile order: **Hero → Budget/editor → AccountsSnapshot → RecentTransactionsStrip → BalanceSheetSummary → CategoryBreakdown**. Desktop only changes visual grid placement (`Budget/editor` top-left; `RecentTransactionsStrip` + `BalanceSheetSummary` top-right; `AccountsSnapshot` full-width row below; Breakdown full-width below). Because the DOM is not reordered between breakpoints, screen-reader and keyboard order stays stable and matches the documented mobile order instead of jumping between breakpoints.

### Design Checker fixes (2026-12-28)

Applied after the live audit of the first v0.31.0 implementation:

| Finding | Fix |
|---|---|
| High: Budget Targets editor off-screen below fold | Editor replaces `BudgetWatchlist` inline in the top-left slot (right after Hero on mobile), keeps `h2 Budget Targets` parent with numeric inputs, focuses the heading on open, and restores focus to `Edit Budgets` after Cancel/Save. |
| High: 320px financial legibility | `BalanceSheetSummary` values use `shrink-0 whitespace-nowrap` with wrapping labels; `BudgetWatchlist` summary stacks 1-column at base (`sm:grid-cols-3`) with no `truncate`; category rows use `flex-wrap` + `break-words`; wrapped `AccountsSnapshot` Ending blocks use `ml-auto`. |
| Medium: wrapped mobile Net Cash Flow alignment | `OverviewHero` Net Cash Flow block is `w-full text-left sm:w-auto sm:text-right`. |
| Medium: desktop right-rail void | Top two-column pair (Budget/editor left; Recent + Balance right); `AccountsSnapshot` moved full width below pair; Breakdown below; mobile order preserved via DOM order/grid placement. |
| Medium: account link mobile touch target | `AccountsSnapshot` links use `min-h-11 sm:min-h-6`. |
| Low: Breakdown card landmark | Outer card is `<section aria-label="Breakdown">`; inner groups are named regions (`Expenses`, `Income`, `Transfers`); loading placeholder is also a named section. |
| Low: inactive toggle focus ring | `BudgetWatchlist` inactive toggle adds `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]`. |
| Low: Recent date clipping | Date moved to a `shrink-0 whitespace-nowrap` sibling span so it stays visible while category/account text truncates. |
| v0.32.0 follow-up: Overpaid Credit badge wrapping | `AccountsSnapshot` grids use `grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-3` with nowrap values; overpaid `Credit` badges use `text-xs` (12px floor), a `<wbr>` only before the amount, and no `break-words`, so the badge stays single-line and the figure never breaks mid-number at 320/390. |

---

## 6. Verification (2026-12-28)

- `npm run check:version` — `0.31.0` consistent across 5 version locations.
- `npm run lint` — 0 errors / 0 warnings.
- `npx tsc --noEmit` — clean.
- `npm test -- --runInBand` — **71 suites, 943 tests passed**.
- `NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run build` — static export succeeds (13 routes).
- Playwright dev chromium + mobile (blank Supabase env, `CI=1`, workers=1, retries=0, reporter=list) — targeted affected specs passed, and the full dev run passed **135 tests with 1 pre-existing viewport-conditional skip** (136 total).
- `CI=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run test:e2e:prod -- --workers=1 --retries=0 --reporter=list` — **8/8** existing static-export journeys pass (new Overview coverage lives in the dev suite; no prod test count change).
- No `.env.local` read, no Supabase/Phisix connection, no migration applied, no `server/`/`supabase/` changes.
