// ============================================================
// BudgetWatchlist — Shared Monthly Budget watchlist
//
// Shared presentational card for Overview and /plan: summary strip
// (Planned / Spent / Left or Over), simplified category rows with
// real over-budget ARIA, unbudgeted Set budget action, current-month
// pacing, and collapsed inactive categories by default.
// ============================================================

'use client';

import React, { useMemo, useState } from 'react';
import {
  getAggregatePacingLine,
  getBudgetPacingNote,
  getMonthPacing,
  type BudgetProgressRow,
} from '@/lib/budgets';
import { formatSignedPhp, fromCentavos, toCentavos } from '@/lib/money';
import { getToday } from '@/lib/utils';
import { Button } from '@/components/common/Button';

export interface BudgetWatchlistProps {
  rows: BudgetProgressRow[];
  totalPlanned: number;
  totalSpent: number;
  totalDifference: number;
  hideAmounts?: boolean;
  /** Selected month key (YYYY-MM) used for current-month pacing guidance. */
  monthStr?: string;
  /** Optional fixed local date (YYYY-MM-DD) for deterministic tests. */
  todayIso?: string;
  onEditBudgets?: () => void;
  editButtonRef?: React.Ref<HTMLButtonElement>;
  /** Opens the shared editor focused on the selected category's input. */
  onSetBudget?: (category: string) => void;
  /** Overview-only budget health pills derived from row statuses. */
  showHealthSummary?: boolean;
  /** Overview-only alert-first ordering (over, warn, unbudgeted spend, ok). */
  prioritizeAlerts?: boolean;
  /** Opt-in wide /plan presentation: two category columns at lg+. */
  wideLayout?: boolean;
  /** True when last month has targets or spending worth reusing. */
  previousMonthHasHistory?: boolean;
}

function getSafeBarWidth(percentUsed: number): number {
  if (!Number.isFinite(percentUsed) || percentUsed <= 0) return 0;
  return Math.min(100, percentUsed);
}

function getBarColorClass(status: BudgetProgressRow['status']): string {
  switch (status) {
    case 'over':
      return 'bg-[var(--semantic-danger)]';
    case 'warn':
      return 'bg-[var(--semantic-warning)]';
    case 'ok':
      return 'bg-[var(--ink-primary)]';
    case 'unbudgeted':
    default:
      return 'bg-[var(--ink-muted)]';
  }
}

function getRoundedPercent(percentUsed: number): number {
  if (!Number.isFinite(percentUsed)) return 0;
  return Math.round(Math.max(0, percentUsed));
}

function getStatusLabel(row: BudgetProgressRow, percentUsed: number): string {
  if (row.status === 'over') return 'Over';
  if (row.status === 'warn') {
    return percentUsed >= 100 ? 'At limit' : 'Near limit';
  }
  return 'On track';
}

function getOutcomeColorClass(row: BudgetProgressRow): string {
  if (row.status === 'over') return 'text-semantic-danger';
  if (row.status === 'warn') return 'text-semantic-warning';
  if (row.status === 'ok' && row.difference > 0) return 'text-semantic-positive';
  return 'ink-secondary';
}

export function BudgetWatchlist({
  rows,
  totalPlanned,
  totalSpent,
  totalDifference,
  hideAmounts = false,
  monthStr,
  todayIso,
  onEditBudgets,
  editButtonRef,
  onSetBudget,
  showHealthSummary = false,
  prioritizeAlerts = false,
  wideLayout = false,
  previousMonthHasHistory = false,
}: BudgetWatchlistProps): React.JSX.Element {
  const [showInactive, setShowInactive] = useState(false);
  const effectiveToday = todayIso ?? getToday();

  const { activeRows, inactiveRows, orderedRows } = useMemo(() => {
    const rankedRows = prioritizeAlerts
      ? rows
          .map((row, index) => {
            const rank =
              row.status === 'over'
                ? 0
                : row.status === 'warn'
                  ? 1
                  : row.status === 'unbudgeted' && row.spent > 0
                    ? 2
                    : 3;
            return { row, index, rank };
          })
          .sort((a, b) => a.rank - b.rank || a.index - b.index)
          .map((entry) => entry.row)
      : rows;

    const active: BudgetProgressRow[] = [];
    const inactive: BudgetProgressRow[] = [];
    for (const row of rankedRows) {
      if (row.hasActivity) {
        active.push(row);
      } else {
        inactive.push(row);
      }
    }
    return { activeRows: active, inactiveRows: inactive, orderedRows: rankedRows };
  }, [rows, prioritizeAlerts]);

  const visibleRows = showInactive ? orderedRows : activeRows;

  const healthCounts = useMemo(() => {
    let onTrack = 0;
    let nearLimit = 0;
    let over = 0;
    let unbudgetedSpending = 0;
    for (const row of rows) {
      if (row.status === 'over') {
        over += 1;
      } else if (row.status === 'warn') {
        nearLimit += 1;
      } else if (row.status === 'unbudgeted' && row.spent > 0) {
        unbudgetedSpending += 1;
      } else if (row.status === 'ok' && (row.planned > 0 || row.spent !== 0)) {
        onTrack += 1;
      }
    }
    return { onTrack, nearLimit, over, unbudgetedSpending };
  }, [rows]);

  const totalHealthCount =
    healthCounts.onTrack + healthCounts.nearLimit + healthCounts.over + healthCounts.unbudgetedSpending;

  const summaryExceptions = useMemo(() => {
    let overCount = 0;
    let unbudgetedCentavos = 0;
    for (const row of rows) {
      if (row.status === 'over') overCount += 1;
      if (row.status === 'unbudgeted') {
        unbudgetedCentavos += toCentavos(row.spent);
      }
    }
    const unbudgetedSpent = fromCentavos(unbudgetedCentavos);
    const overLabel = `${overCount} ${overCount === 1 ? 'category' : 'categories'} over budget`;
    const hasUnbudgetedException = unbudgetedSpent > 0;
    const hasExceptions = hasUnbudgetedException || overCount > 0;
    return {
      overCount,
      unbudgetedSpent,
      unbudgetedAmountText: formatSignedPhp(unbudgetedSpent, { hideAmounts }),
      overLabel,
      hasUnbudgetedException,
      hasExceptions,
      variant: hasUnbudgetedException
        ? overCount > 0
          ? ('both' as const)
          : ('unbudgeted' as const)
        : overCount > 0
          ? ('over' as const)
          : null,
    };
  }, [rows, hideAmounts]);

  const isNetOver = totalDifference < 0;
  const netLabel = isNetOver ? 'Over' : 'Left';
  const netValue = formatSignedPhp(Math.abs(totalDifference), { hideAmounts });
  const netColor = isNetOver
    ? 'text-semantic-danger'
    : totalDifference > 0 && !summaryExceptions.hasExceptions
      ? 'text-semantic-positive'
      : 'ink-primary';

  const isBudgetless =
    rows.length > 0 &&
    totalPlanned <= 0 &&
    rows.every((row) => row.planned <= 0 && row.spent === 0);

  const aggregatePacingLine = useMemo(() => {
    if (!monthStr || !getMonthPacing(monthStr, effectiveToday).isCurrentMonth) {
      return null;
    }
    if (summaryExceptions.hasExceptions) return null;
    if (!rows.some((row) => row.planned > 0)) return null;
    return getAggregatePacingLine({
      remaining: totalDifference,
      monthStr,
      todayIso: effectiveToday,
      hideAmounts,
    });
  }, [monthStr, effectiveToday, summaryExceptions.hasExceptions, rows, totalDifference, hideAmounts]);

  const rowsContainerClass = wideLayout
    ? 'grid grid-cols-1 gap-x-8 gap-y-4 lg:grid-cols-2'
    : 'space-y-4';

  return (
    <section
      aria-label="Monthly Budget"
      className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
    >
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold ink-primary">Monthly Budget</h2>
        </div>
        {onEditBudgets && (
          <Button
            ref={editButtonRef}
            variant="ghost"
            size="sm"
            onClick={onEditBudgets}
            className="min-h-11 lg:min-h-9"
          >
            Edit Budgets
          </Button>
        )}
      </div>

      {showHealthSummary && (
        <div
          data-testid="budget-health-summary"
          className="mb-4 flex flex-wrap items-center gap-2 text-xs"
        >
          {totalHealthCount === 0 ? (
            <p data-testid="budget-health-empty" className="ink-muted">
              No budgets or spending yet for this month.
            </p>
          ) : (
            <>
              {healthCounts.over > 0 && (
                <span
                  data-testid="budget-health-over"
                  className="bg-semantic-danger-soft text-semantic-danger rounded-full px-2 py-0.5 font-semibold"
                >
                  {healthCounts.over} over
                </span>
              )}
              {healthCounts.nearLimit > 0 && (
                <span
                  data-testid="budget-health-warn"
                  className="bg-semantic-warning-soft text-semantic-warning rounded-full px-2 py-0.5 font-semibold"
                >
                  {healthCounts.nearLimit} near limit
                </span>
              )}
              {healthCounts.unbudgetedSpending > 0 && (
                <span
                  data-testid="budget-health-unbudgeted"
                  className="surface-subtle ink-secondary rounded-full px-2 py-0.5 font-medium"
                >
                  {healthCounts.unbudgetedSpending} unbudgeted
                </span>
              )}
              {healthCounts.onTrack > 0 && (
                <span
                  data-testid="budget-health-ok"
                  className="bg-semantic-positive-soft text-semantic-positive rounded-full px-2 py-0.5 font-semibold"
                >
                  {healthCounts.onTrack} on track
                </span>
              )}
            </>
          )}
        </div>
      )}

      {/* Planned / Spent / Left or Over summary strip */}
      <dl
        data-testid="budget-summary"
        className="surface-subtle border-hairline mb-5 grid grid-cols-1 gap-2 rounded-lg border p-3 sm:grid-cols-3"
      >
        <div className="flex min-w-0 items-baseline justify-between gap-2 sm:block">
          <dt
            data-testid="budget-summary-planned-label"
            className="text-xs font-medium uppercase tracking-wide ink-muted"
          >
            Planned
          </dt>
          <dd
            data-testid="budget-summary-planned"
            className="tabular-money whitespace-nowrap text-right text-sm font-semibold ink-primary sm:mt-0.5 sm:text-left"
          >
            {formatSignedPhp(totalPlanned, { hideAmounts })}
          </dd>
        </div>
        <div className="flex min-w-0 items-baseline justify-between gap-2 sm:block">
          <dt
            data-testid="budget-summary-spent-label"
            className="text-xs font-medium uppercase tracking-wide ink-muted"
          >
            Spent
          </dt>
          <dd
            data-testid="budget-summary-spent"
            className="tabular-money whitespace-nowrap text-right text-sm font-semibold ink-primary sm:mt-0.5 sm:text-left"
          >
            {formatSignedPhp(totalSpent, { hideAmounts })}
          </dd>
        </div>
        <div className="flex min-w-0 items-baseline justify-between gap-2 sm:block">
          <dt
            data-testid="budget-summary-net-label"
            className="text-xs font-medium uppercase tracking-wide ink-muted"
          >
            {netLabel}
          </dt>
          <dd
            data-testid="budget-summary-net-value"
            className={`tabular-money whitespace-nowrap text-right text-sm font-semibold sm:mt-0.5 sm:text-left ${netColor}`}
          >
            {netValue}
          </dd>
        </div>
      </dl>
      {aggregatePacingLine && (
        <p
          data-testid="budget-pacing-line"
          className="mb-4 -mt-2 text-xs ink-secondary"
        >
          <span className="tabular-money">{aggregatePacingLine}</span>
        </p>
      )}
      {summaryExceptions.variant && (
        <p
          data-testid="budget-exception-line"
          className="mb-4 -mt-2 text-xs ink-secondary"
        >
          {summaryExceptions.variant === 'both' && (
            <>
              <span className="tabular-money">{summaryExceptions.unbudgetedAmountText}</span>{' '}
              unbudgeted · {summaryExceptions.overLabel}
            </>
          )}
          {summaryExceptions.variant === 'unbudgeted' && (
            <>
              Includes{' '}
              <span className="tabular-money">{summaryExceptions.unbudgetedAmountText}</span>{' '}
              unbudgeted spending
            </>
          )}
          {summaryExceptions.variant === 'over' && summaryExceptions.overLabel}
        </p>
      )}

      {isBudgetless && (
        <div
          data-testid="budget-budgetless-prompt"
          className="mb-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3 py-2.5"
        >
          <p className="text-sm font-medium ink-primary">
            No budget targets set for this month yet.
          </p>
          <p className="mt-0.5 text-xs ink-secondary">
            {previousMonthHasHistory
              ? 'Last month has targets or spending you can reuse with Copy last month or Use last month\u2019s spending.'
              : 'Set monthly targets to track spending and see how much is left.'}
          </p>
          {onEditBudgets && (
            <button
              type="button"
              data-testid="budget-budgetless-setup"
              onClick={onEditBudgets}
              className="mt-2 inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
            >
              Set up budgets
            </button>
          )}
        </div>
      )}

      {/* Category rows */}
      {rows.length === 0 ? (
        <p className="py-4 text-center text-sm ink-muted">
          No expense categories configured.
        </p>
      ) : visibleRows.length === 0 ? (
        <p className="py-3 text-center text-sm ink-muted">
          No spending or budget targets set for this month yet.
        </p>
      ) : (
        <div className={rowsContainerClass}>
          {visibleRows.map((row) => {
            const isInactive = !row.hasActivity;
            const rowTestId = `budget-row-${row.category}`;
            const categoryId = `budget-row-category-${row.category.replace(/[^a-zA-Z0-9_-]+/g, '-')}`;

            if (row.status === 'unbudgeted' || row.planned <= 0) {
              return (
                <div
                  key={row.category}
                  data-testid={rowTestId}
                  data-budget-category={row.category}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-sm">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span
                        id={categoryId}
                        className={`min-w-0 break-words font-medium ${
                          isInactive ? 'ink-secondary' : 'ink-primary'
                        }`}
                      >
                        {row.category}
                      </span>
                      {row.spent > 0 && (
                        <span className="surface-subtle ink-muted shrink-0 rounded-full px-2 py-0.5 text-xs font-medium">
                          Unbudgeted
                        </span>
                      )}
                    </div>
                    {row.spent > 0 && (
                      <div
                        data-testid="budget-row-spent"
                        className="tabular-money shrink-0 whitespace-nowrap text-right text-xs sm:text-sm"
                      >
                        <span className="font-semibold ink-primary">
                          {formatSignedPhp(row.spent, { hideAmounts })}
                        </span>
                        <span className="ink-muted"> spent</span>
                      </div>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="ink-muted">No budget set</span>
                    {onSetBudget && (
                      <button
                        type="button"
                        onClick={() => onSetBudget(row.category)}
                        aria-label={`Set budget for ${row.category}`}
                        aria-describedby={categoryId}
                        className="inline-flex min-h-11 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-xs font-semibold ink-secondary transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                      >
                        Set budget
                      </button>
                    )}
                  </div>
                </div>
              );
            }

            const barWidth = getSafeBarWidth(row.percentUsed);
            const barColor = getBarColorClass(row.status);
            const safePercent = Number.isFinite(row.percentUsed)
              ? Math.max(0, row.percentUsed)
              : 0;
            const roundedPercent = getRoundedPercent(row.percentUsed);
            const valueMax = Math.max(100, Math.ceil(safePercent));
            const overAmount = formatSignedPhp(Math.abs(row.difference), { hideAmounts });
            const progressValueText =
              row.status === 'over'
                ? `${roundedPercent}% used, ${overAmount} over budget`
                : `${roundedPercent}% used`;
            const statusLabel = getStatusLabel(row, safePercent);
            const isOverRow = row.difference < 0;
            const outcomeAmount = formatSignedPhp(Math.abs(row.difference), {
              hideAmounts,
            });
            const outcomeText = isOverRow
              ? `${outcomeAmount} over`
              : `${outcomeAmount} left`;
            const outcomeColor = getOutcomeColorClass(row);
            const pacingNote =
              monthStr && row.planned > 0 && row.difference > 0
                ? getBudgetPacingNote({
                    remaining: row.difference,
                    monthStr,
                    todayIso: effectiveToday,
                    hideAmounts,
                  })
                : null;

            return (
              <div
                key={row.category}
                data-testid={rowTestId}
                data-budget-category={row.category}
              >
                {/* Row top line: Category + status badge | Spent of Planned */}
                <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-sm">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      id={categoryId}
                      className={`min-w-0 break-words font-medium ${
                        isInactive ? 'ink-secondary' : 'ink-primary'
                      }`}
                    >
                      {row.category}
                    </span>
                    {row.status === 'over' && (
                      <span className="bg-semantic-danger-soft text-semantic-danger shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold">
                        Over
                      </span>
                    )}
                    {row.status === 'warn' && (
                      <span className="bg-semantic-warning-soft text-semantic-warning shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold">
                        {safePercent >= 100 ? 'At limit' : 'Near limit'}
                      </span>
                    )}
                  </div>
                  <div
                    data-testid="budget-row-spent-planned"
                    className="tabular-money shrink-0 whitespace-nowrap text-right text-xs sm:text-sm"
                  >
                    <span className="font-semibold ink-primary">
                      {formatSignedPhp(row.spent, { hideAmounts })}
                    </span>
                    <span className="ink-muted">
                      {' of '}
                      {formatSignedPhp(row.planned, { hideAmounts })}
                    </span>
                  </div>
                </div>

                {/* Progress bar */}
                <div
                  role="progressbar"
                  aria-label={`${row.category} budget usage`}
                  aria-valuemin={0}
                  aria-valuemax={valueMax}
                  aria-valuenow={roundedPercent}
                  aria-valuetext={progressValueText}
                  className="surface-subtle h-2 w-full overflow-hidden rounded-full"
                >
                  <div
                    className={`h-full rounded-full transition-[width] duration-300 ${barColor}`}
                    style={{ width: `${barWidth}%` }}
                  />
                </div>

                {/* Row bottom metadata: status/percent/pacing | left/over outcome */}
                <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                  <span data-testid="budget-row-meta" className="ink-muted">
                    {statusLabel} · {roundedPercent}% used
                    {pacingNote ? (
                      <>
                        {' '}
                        <span className="tabular-money">{pacingNote}</span>
                      </>
                    ) : null}
                  </span>
                  <span
                    data-testid="budget-row-outcome"
                    className={`tabular-money whitespace-nowrap font-medium ${outcomeColor}`}
                  >
                    {outcomeText}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Collapse/expand toggle for inactive (₱0 unbudgeted) categories */}
      {inactiveRows.length > 0 && (
        <div className="border-hairline mt-4 border-t pt-3">
          <button
            type="button"
            onClick={() => setShowInactive((prev) => !prev)}
            className="inline-flex min-h-11 items-center rounded-md text-xs font-medium ink-secondary transition-colors hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
          >
            {showInactive
              ? `Hide ${inactiveRows.length} inactive ${inactiveRows.length === 1 ? 'category' : 'categories'}`
              : `Show ${inactiveRows.length} inactive ${inactiveRows.length === 1 ? 'category' : 'categories'}`}
          </button>
        </div>
      )}
    </section>
  );
}
