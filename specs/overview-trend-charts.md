# Spec: Overview Trend Charts

**Status:** ✅ Done (`v0.32.0`)
**Scope:** Overview trend presentation only — no IndexedDB schema/version, SQL, sync, auth, dependency, or aggregation-math changes. Reuses existing centavo-exact helpers.

> **v0.35.0 naming/semantics note:** The locked Overview order and desktop pairing are unchanged. The budget slot's watchlist is now the shared `Monthly Budget` (`BudgetWatchlist`) and its editor is the shared `BudgetEditor` also used by `/plan?tab=budgets`; summary labels/rows/ARIA/inactive defaults and pacing follow [`budget-ux-improvements.md`](./budget-ux-improvements.md) (DD-101–DD-108) and supersede the old `BudgetWatchlist` summary wording in this spec and [`overview-redesign.md`](./overview-redesign.md).

---

## 1. Purpose

Add lightweight, dependency-free history context to Overview:

- a **Cash Flow Trend** chart in the left desktop column below Budget Watchlist/editor showing paired monthly Income vs Expenses bars for the trailing 6 months ending at the selected month, with a current-month Net pill and clickable month selection;
- a compact **6-month Net Worth sparkline** + change delta inside `BalanceSheetSummary`.

The charts respect `hideAmounts`, theme tokens, reduced motion, and accessible figure/table semantics.

---

## 2. Data contract

New pure helper `src/lib/trends.ts`:

```ts
export interface MonthlyTrendPoint {
  monthYear: MonthYear;
  key: string;        // "YYYY-MM" matching Overview month selector
  shortLabel: string; // "Jul"
  fullLabel: string;  // "July 2026"
  income: number;
  expenses: number;
  net: number;
  netWorth: number;
  hasActivity: boolean;
}

export interface OverviewTrendSeries {
  points: MonthlyTrendPoint[]; // oldest → newest, length === months (default 6)
  maxCashFlow: number;
  minNetWorth: number;
  maxNetWorth: number;
  netWorthChange: number;
}

export function calculateOverviewTrends(
  allTransactions: Transaction[],
  accounts: Account[],
  selectedMonth: MonthYear,
  months = 6
): OverviewTrendSeries;
```

Derivation per month:

1. Months are built by walking `getPreviousMonthYear` from `selectedMonth`, then reversed oldest → newest (year rollover supported).
2. `monthTx = filterTransactionsByMonth(allTransactions, monthYear)`.
3. `summary = calculateMonthlySummary(monthTx)` → cash-flow `income`, `expenses`, `net` (centavo-exact). Refunds net spending, transfer fees count as expenses, reconciliation adjustments are excluded.
4. `balances = calculateAccountBalances(monthTx, allTransactions, accounts, monthYear)` and `sheet = calculateBalanceSheet(balances, accounts, monthTx)` (actual 3-argument signature) → month-end `netWorth` (includes liabilities reducing net worth, archived accounts, and reconciliation adjustments).
5. `netWorthChange = subtractMoney(last.netWorth, first.netWorth)`.
6. `maxCashFlow` is the maximum non-negative income/expenses across points (refund-dominant negative monthly expenses clamp to `0`, never `Math.abs`); empty/zero data yields finite `0` values (no `NaN`/`Infinity`).

---

## 3. Chart specifications

### CashFlowTrendChart

File: `src/components/summary/CashFlowTrendChart.tsx`

Props:

```ts
interface CashFlowTrendChartProps {
  series: OverviewTrendSeries;
  selectedMonthKey: string;
  hideAmounts?: boolean;
  onSelectMonth?: (monthYear: MonthYear) => void;
}
```

- Semantic `<figure aria-labelledby>` with heading `Cash Flow Trend`, legend for Income (`var(--semantic-positive)`) and Expenses (`var(--semantic-danger)`), selected-month full label + Net pill, sr-only summary, and sr-only table (`Month / Income / Expenses / Net`, amounts via `formatSignedPhp(..., { hideAmounts })`).
- Six month columns/buttons showing `shortLabel`, paired CSS bars with heights proportional to `maxCashFlow`, and a zero-baseline hairline (`border-b`). The grid uses `grid-cols-3 sm:grid-cols-6` so every month button is at least 44px wide at 320px (two readable rows) without horizontal overflow.
- Selected month uses `--accent-soft`/`--accent-text` highlight (`aria-pressed="true"`); clicking a month calls `onSelectMonth(point.monthYear)` so Overview jumps to that month.
- `maxCashFlow === 0` guards bar heights at `0%` (never `NaN`/`Infinity`); negative monthly values clamp to `0%` height so a refund-dominant month never renders a tall crimson Expenses bar.
- No raw Tailwind palette utilities; only token classes/variables.

### BalanceSheetSummary net-worth sparkline

File: `src/components/summary/BalanceSheetSummary.tsx`

- Optional `trendSeries?: OverviewTrendSeries` prop (backward compatible when absent).
- Renders when `trendSeries.points.length >= 2`: compact inline SVG polyline/area/end dot over the last 6 points.
- Semantics: netWorthChange `> 0` → `var(--semantic-positive)`; `< 0` → `var(--semantic-danger)`; flat `=== 0` → `var(--ink-muted)`.
- Negative and positive values are normalized together via min/max; all-equal values render as a horizontal center line (never divide by zero).
- Visible delta text `${points.length}-mo: ${formatSignedPhp(netWorthChange, { showPlus: netWorthChange > 0, hideAmounts })}` plus sr-only summary and sr-only Month/Net worth table.

---

## 4. `hideAmounts` and accessibility decisions

- **CashFlowTrendChart:** when `hideAmounts` is true, every amount surface is masked (`****` via `formatSignedPhp` and sr-only summary/table), and bars use **flat neutral masked geometry** (`40%` height, `--surface-subtle`) so relative trajectory is not leaked. Legend stays semantic but bar classes no longer use semantic color; Net pill renders neutral.
- **BalanceSheetSummary sparkline:** when `hideAmounts` is true, the delta reads `6-mo: ****`, the table masks every value, and the SVG renders only a flat muted baseline (`--border-hairline` line) with no polyline/area/end dot so shape cannot leak. Net Worth figures remain masked by existing behavior.
- **Motion/accessibility:** charts are static; no animation dependency. Interactive month buttons keep `focus-visible` `--accent-ring` rings; sr-only summary plus data table provide non-visual equivalents. Trend chart hides paid/proportional data when masked.

---

## 5. Overview layout integration

`MonthlySummaryCard` remains the single Overview orchestrator and now renders the locked order:

**Hero → Due & Payday (conditional, v0.34.0) → BudgetWatchlist/editor → CashFlowTrendChart → RecentTransactionsStrip → BalanceSheetSummary → AccountsSnapshot → CategoryBreakdown**

The conditional `DueSuggestionsCard` (v0.34.0) renders directly below Hero/above the 12-col grid only when the current month has active or handled suggestions; with zero suggestions the DOM/order matches the v0.32.0 sequence above. See [templates-and-due-suggestions.md](templates-and-due-suggestions.md).

- Desktop `lg+`: Hero full width; a `grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start` grid with a left column `lg:col-span-7 flex flex-col gap-6` (Budget/editor + CashFlowTrendChart) and right column `lg:col-span-5 flex flex-col gap-6` (RecentTransactionsStrip + BalanceSheetSummary); AccountsSnapshot and CategoryBreakdown span `lg:col-span-12` below. Old explicit `row-start`/`col-start` placement is removed.
- Mobile/tablet keeps the same DOM reading order in one column. Loading skeleton mirrors the new columns/rows.
- `BalanceSheetSummary` receives `trendSeries`; clicking a trend month updates `monthYear` through the existing `setMonthYear` context (and closes the inline budget editor).

---

## 6. File map

| File | Role |
|---|---|
| `src/lib/trends.ts` | Pure trailing-month trend series builder |
| `src/lib/trends.test.ts` | 6-month rollover, Phase 3 cash-flow/net-worth semantics, liabilities/archived, empty finite data |
| `src/components/summary/CashFlowTrendChart.tsx` | Paired bar chart + sr-only table/summary + hideAmounts geometry masking |
| `src/components/summary/CashFlowTrendChart.test.tsx` | Labels, values, selection, hideAmounts masking/flat bars, zero safety |
| `src/components/summary/BalanceSheetSummary.tsx` | Optional 6-month Net Worth sparkline + delta |
| `src/components/summary/BalanceSheetSummary.test.tsx` | Positive/negative/flat sparkline, all-equal line, hideAmounts baseline, absent prop |
| `src/components/summary/MonthlySummaryCard.tsx` | New locked order, desktop column pairing, skeleton, passes trend series |
| `src/components/summary/MonthlySummaryCard.test.tsx` | DOM order, grid classes, loading skeleton, chart/BS integration |
| `e2e/overview-redesign.spec.ts` | Desktop/mobile bounding boxes for new order, chart masking, no overflow 320/390 |
| `specs/overview-redesign.md` | Superseded overview order/layout note |
| `specs/README.md`, `specs/project-spec.md`, `DESIGN.md`, `ARCHITECTURE_MAP.md` | Index, release facts, tokens/accessibility, change map |

---

## 7. Acceptance criteria (implemented)

1. `calculateOverviewTrends` returns trailing 6-month points oldest → newest with year rollover and centavo-exact fields; refunds/fees/reconciliation match Phase 3 cash-flow semantics while net worth includes reconciliations, liabilities, and archived accounts; empty data returns finite zeros.
2. Overview DOM/mobile order is Hero → Budget/editor → Cash Flow Trend → Recent → Balance Sheet → Accounts → Breakdown; desktop pairs Budget+Trend left with Recent+Balance right, full-width Accounts and Breakdown below, with no old explicit grid row placement; loading skeleton mirrors it.
3. Cash Flow Trend renders 6 month labels, semantic legend, selected-month highlight, current Net pill, sr-only summary/table, clickable month selection, zero-safe bar geometry, and hideAmounts masks DOM/table/geometry with flat neutral bars.
4. Balance Sheet shows compact 6-month Net Worth sparkline/area/end dot + delta when `trendSeries` has ≥2 points; positive/negative/flat color semantics; all-equal values center horizontally; hideAmounts masks text and renders flat muted baseline only; absent prop keeps old behavior.
5. No new dependencies, schema/IDB/sync/auth changes, raw palette utilities, or external requests; existing Hero/Budget/Accounts/Recent/Breakdown/hideAmounts/archived/liability contracts remain. Design Checker follow-up: trend month buttons stay ≥44px wide at 320px (`grid-cols-3 sm:grid-cols-6`); AccountsSnapshot overpaid `Credit` badges use `text-xs` (12px floor), offer a `<wbr>` break only before the currency figure and never break mid-figure, and SnapshotValueGrid stacks single-column at 320 then 2 columns from 380px / 3 columns at `sm` so the badge stays single-line at 320/390.
6. Jest + targeted Playwright coverage, docs/index/version `0.32.0` updated; `npx tsc --noEmit`, `npm run lint`, blank-env build, and targeted E2E pass.
