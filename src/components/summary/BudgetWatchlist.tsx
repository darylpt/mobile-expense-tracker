// ============================================================
// BudgetWatchlist — Shared Mobile + Desktop Monthly Budget Tracker
//
// Displays Planned / Actual / Difference totals and per-category
// progress bars with calm Precision Passbook semantic inks.
// Visible on all viewports (mobile and desktop).
// ============================================================

'use client';

import React, { useMemo, useState } from 'react';
import type { BudgetProgressRow } from '@/lib/budgets';
import { formatSignedPhp } from '@/lib/money';
import { Button } from '@/components/common/Button';

export interface BudgetWatchlistProps {
  rows: BudgetProgressRow[];
  totalPlanned: number;
  totalSpent: number;
  totalDifference: number;
  hideAmounts?: boolean;
  monthLabel?: string;
  onEditBudgets?: () => void;
  editButtonRef?: React.Ref<HTMLButtonElement>;
  showAllByDefault?: boolean;
  /** Overview-only budget health pills derived from row statuses. */
  showHealthSummary?: boolean;
  /** Overview-only alert-first ordering (over, warn, unbudgeted spend, ok). */
  prioritizeAlerts?: boolean;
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

function getDifferenceColorClass(row: BudgetProgressRow): string {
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
  monthLabel,
  onEditBudgets,
  editButtonRef,
  showAllByDefault = false,
  showHealthSummary = false,
  prioritizeAlerts = false,
}: BudgetWatchlistProps): React.JSX.Element {
  const [showInactive, setShowInactive] = useState(showAllByDefault);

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

  const totalDiffColor =
    totalDifference < 0
      ? 'text-semantic-danger'
      : totalDifference > 0
        ? 'text-semantic-positive'
        : 'ink-secondary';

  return (
    <section
      aria-label="Budget Watchlist"
      className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
    >
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold ink-primary">Budget Watchlist</h2>
          {monthLabel && (
            <p className="mt-0.5 text-xs ink-muted">{monthLabel}</p>
          )}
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

      {/* Planned / Actual / Difference summary strip */}
      <div className="surface-subtle border-hairline mb-5 grid grid-cols-1 gap-2 rounded-lg border p-3 sm:grid-cols-3">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide ink-muted">Planned</p>
          <p className="tabular-money mt-0.5 break-words text-sm font-semibold ink-primary">
            {formatSignedPhp(totalPlanned, { hideAmounts })}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide ink-muted">Actual</p>
          <p className="tabular-money mt-0.5 break-words text-sm font-semibold ink-primary">
            {formatSignedPhp(totalSpent, { hideAmounts })}
          </p>
        </div>
        <div className="min-w-0 sm:text-right">
          <p className="text-xs font-medium uppercase tracking-wide ink-muted">Difference</p>
          <p className={`tabular-money mt-0.5 break-words text-sm font-semibold ${totalDiffColor}`}>
            {formatSignedPhp(totalDifference, {
              showPlus: totalDifference > 0,
              hideAmounts,
            })}
          </p>
        </div>
      </div>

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
        <div className="space-y-4">
          {visibleRows.map((row) => {
            const barWidth = getSafeBarWidth(row.percentUsed);
            const barColor = getBarColorClass(row.status);
            const diffColor = getDifferenceColorClass(row);
            const isInactive = !row.hasActivity;

            return (
              <div key={row.category}>
                {/* Row top line: Category + status badge | Spent / Planned */}
                <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-sm">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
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
                        {Math.round(row.percentUsed)}%
                      </span>
                    )}
                    {row.status === 'unbudgeted' && row.spent > 0 && (
                      <span className="surface-subtle ink-muted shrink-0 rounded-full px-2 py-0.5 text-xs font-medium">
                        Unbudgeted
                      </span>
                    )}
                  </div>
                  <div className="tabular-money shrink-0 text-right text-xs sm:text-sm">
                    <span className="font-semibold ink-primary">
                      {formatSignedPhp(row.spent, { hideAmounts })}
                    </span>
                    <span className="ink-muted">
                      {' / '}
                      {formatSignedPhp(row.planned, { hideAmounts })}
                    </span>
                  </div>
                </div>

                {/* Progress bar */}
                <div
                  role="progressbar"
                  aria-label={`${row.category} budget usage`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(barWidth)}
                  className="surface-subtle h-2 w-full overflow-hidden rounded-full"
                >
                  <div
                    className={`h-full rounded-full transition-[width] duration-300 ${barColor}`}
                    style={{ width: `${barWidth}%` }}
                  />
                </div>

                {/* Row bottom metadata: % used | signed difference */}
                <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                  <span className="ink-muted">
                    {row.planned > 0
                      ? `${Number.isFinite(row.percentUsed) ? row.percentUsed.toFixed(0) : '0'}% used`
                      : 'No target set'}
                  </span>
                  <span className={`tabular-money font-medium ${diffColor}`}>
                    {formatSignedPhp(row.difference, {
                      showPlus: row.difference > 0,
                      hideAmounts,
                    })}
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
