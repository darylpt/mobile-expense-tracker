// ============================================================
// CashFlowTrendChart — 6-month income vs expenses Overview trend
//
// Pure presentation: paired CSS bars per month, zero baseline
// hairline, selected-month highlight, current-month Net pill,
// accessible <figure>, sr-only summary and data table. No chart
// dependency and no raw palette utilities.
// ============================================================

'use client';

import React, { useId } from 'react';
import type { MonthYear } from '@/types';
import type { OverviewTrendSeries, MonthlyTrendPoint } from '@/lib/trends';
import { formatSignedPhp } from '@/lib/money';

export interface CashFlowTrendChartProps {
  series: OverviewTrendSeries;
  selectedMonthKey: string;
  hideAmounts?: boolean;
  onSelectMonth?: (monthYear: MonthYear) => void;
}

function pctHeight(value: number, max: number, masked: boolean): string {
  if (masked) return '40%';
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(max) || max <= 0) {
    return '0%';
  }
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return `${pct}%`;
}

export function CashFlowTrendChart({
  series,
  selectedMonthKey,
  hideAmounts = false,
  onSelectMonth,
}: CashFlowTrendChartProps): React.JSX.Element {
  const headingId = useId();
  const { points } = series;
  const selectedPoint =
    points.find((point) => point.key === selectedMonthKey) ??
    points[points.length - 1];
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];

  const netColorClass = hideAmounts
    ? 'ink-secondary'
    : selectedPoint && selectedPoint.net >= 0
      ? 'text-semantic-positive'
      : 'text-semantic-danger';

  const summaryText =
    selectedPoint && firstPoint && lastPoint
      ? `Cash flow trend from ${firstPoint.fullLabel} to ${lastPoint.fullLabel}. Selected ${selectedPoint.fullLabel}: income ${formatSignedPhp(selectedPoint.income, { hideAmounts })}, expenses ${formatSignedPhp(selectedPoint.expenses, { hideAmounts })}, net ${formatSignedPhp(selectedPoint.net, { showPlus: true, hideAmounts })}.`
      : 'No cash flow trend data.';

  return (
    <figure
      aria-labelledby={headingId}
      data-testid="cash-flow-trend-chart"
      className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id={headingId}
            className="text-base font-semibold ink-primary"
          >
            Cash Flow Trend
          </h2>
          <p className="mt-0.5 text-xs ink-muted">
            Last {points.length} months · Income vs Expenses
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: 'var(--semantic-positive)' }}
            />
            Income
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: 'var(--semantic-danger)' }}
            />
            Expenses
          </span>
        </div>
      </div>

      {selectedPoint && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium ink-secondary">
            {selectedPoint.fullLabel}
          </span>
          <span
            data-testid="cash-flow-selected-net"
            className={`tabular-money inline-flex items-center rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-semibold ${netColorClass}`}
          >
            Net {formatSignedPhp(selectedPoint.net, { showPlus: true, hideAmounts })}
          </span>
        </div>
      )}

      <p
        data-testid="cash-flow-trend-summary"
        className="sr-only"
      >
        {summaryText}
      </p>

      <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-6 sm:gap-3">
        {points.map((point: MonthlyTrendPoint) => {
          const isSelected = point.key === selectedMonthKey;
          return (
            <button
              key={point.key}
              type="button"
              aria-pressed={isSelected}
              aria-label={`${point.fullLabel}: income ${formatSignedPhp(point.income, { hideAmounts })}, expenses ${formatSignedPhp(point.expenses, { hideAmounts })}`}
              data-testid={`cash-flow-month-${point.key}`}
              onClick={() => onSelectMonth?.(point.monthYear)}
              className={`flex min-w-0 flex-col rounded-lg border px-1 pb-1.5 pt-2 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                isSelected
                  ? 'border-[var(--accent-ring)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'border-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)]'
              }`}
            >
              <span className="text-xs font-medium">
                {point.shortLabel}
              </span>
              <div
                data-testid={`cash-flow-bars-${point.key}`}
                className="mt-1.5 flex h-24 items-end justify-center gap-1 border-b border-[var(--border-hairline)]"
              >
                <div
                  data-testid={`cash-flow-income-bar-${point.key}`}
                  className={`w-2.5 rounded-t sm:w-3 ${
                    hideAmounts
                      ? 'bg-[var(--surface-subtle)]'
                      : 'bg-[var(--semantic-positive)]'
                  }`}
                  style={{
                    height: pctHeight(point.income, series.maxCashFlow, hideAmounts),
                  }}
                />
                <div
                  data-testid={`cash-flow-expense-bar-${point.key}`}
                  className={`w-2.5 rounded-t sm:w-3 ${
                    hideAmounts
                      ? 'bg-[var(--surface-subtle)]'
                      : 'bg-[var(--semantic-danger)]'
                  }`}
                  style={{
                    height: pctHeight(point.expenses, series.maxCashFlow, hideAmounts),
                  }}
                />
              </div>
              <span
                className="sr-only"
              >
                {formatSignedPhp(point.net, { showPlus: true, hideAmounts })}
              </span>
            </button>
          );
        })}
      </div>

      <div className="sr-only">
      <table>
        <caption>Monthly cash flow trend</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Income</th>
            <th scope="col">Expenses</th>
            <th scope="col">Net</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.key}>
              <td>{point.fullLabel}</td>
              <td>{formatSignedPhp(point.income, { hideAmounts })}</td>
              <td>{formatSignedPhp(point.expenses, { hideAmounts })}</td>
              <td>
                {formatSignedPhp(point.net, { showPlus: true, hideAmounts })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </figure>
  );
}
