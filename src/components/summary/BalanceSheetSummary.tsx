// ============================================================
// BalanceSheetSummary - Compact Overview balance sheet card
//
// Emphasizes Net Worth with compact divided blocks for Spendable
// Cash, Credit & Payables, Savings & Goals, and optional
// Custodial / Shared. The redundant Saved-this-month memo lives
// in the Hero's Saved metric instead.
// ============================================================

'use client';

import React from 'react';
import type { BalanceSheetSummary as BalanceSheetSummaryData } from '@/lib/aggregations';
import type { OverviewTrendSeries } from '@/lib/trends';
import { formatSignedPhp } from '@/lib/money';

type BalanceSheetWithLimit = BalanceSheetSummaryData & {
  creditOwedWithLimit?: number;
};

export interface BalanceSheetSummaryProps {
  balanceSheet: BalanceSheetSummaryData;
  hideAmounts?: boolean;
  trendSeries?: OverviewTrendSeries;
}

interface BalanceSheetBlock {
  label: string;
  value: string;
  sub: string;
  color: string;
}

export function BalanceSheetSummary({
  balanceSheet,
  hideAmounts = false,
  trendSeries,
}: BalanceSheetSummaryProps): React.JSX.Element {
  const creditOwedWithLimitProp = (balanceSheet as BalanceSheetWithLimit).creditOwedWithLimit;
  const creditOwedWithLimit =
    typeof creditOwedWithLimitProp === 'number'
      ? creditOwedWithLimitProp
      : balanceSheet.creditOwed;
  const utilizationPct =
    balanceSheet.creditLimitTotal > 0
      ? (creditOwedWithLimit / balanceSheet.creditLimitTotal) * 100
      : null;
  const hasCustodial = balanceSheet.custodialTotal !== 0;
  const creditColorClass =
    balanceSheet.creditOwed === 0 && balanceSheet.creditOverpayment > 0
      ? 'text-semantic-positive'
      : utilizationPct !== null && utilizationPct >= 80
        ? 'text-semantic-danger'
        : utilizationPct !== null && utilizationPct >= 50
          ? 'text-semantic-warning'
          : 'ink-primary';
  const netWorthColorClass = balanceSheet.netWorth < 0 ? 'text-semantic-danger' : 'ink-primary';

  const blocks: BalanceSheetBlock[] = [
    {
      label: 'Spendable Cash',
      value: formatSignedPhp(balanceSheet.spendableCash, { hideAmounts }),
      sub: 'Cash, banks & e-wallets',
      color: 'ink-primary',
    },
    {
      label: 'Credit & Payables',
      value: formatSignedPhp(balanceSheet.creditOwed, { hideAmounts }),
      sub:
        utilizationPct !== null
          ? `${Math.round(utilizationPct)}% utilized`
          : balanceSheet.creditOwed > 0
            ? 'Amount owed'
            : 'No credit owed',
      color: creditColorClass,
    },
    {
      label: 'Savings & Goals',
      value: formatSignedPhp(balanceSheet.savingsAndGoals, { hideAmounts }),
      sub: 'Savings, investments & receivables',
      color: 'ink-primary',
    },
  ];

  if (hasCustodial) {
    blocks.push({
      label: 'Custodial / Shared',
      value: formatSignedPhp(balanceSheet.custodialTotal, { hideAmounts }),
      sub: 'Excluded from Net Worth',
      color: 'ink-primary',
    });
  }

  return (
    <section
      aria-label="Balance Sheet"
      className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
    >
      <h2 className="text-base font-semibold ink-primary">Balance Sheet</h2>

      <div className="mt-3">
        <p className="text-xs font-medium uppercase tracking-wider ink-muted">Net Worth</p>
        <p
          data-testid="balance-sheet-net-worth"
          className={`tabular-money mt-1 whitespace-nowrap text-2xl font-bold sm:text-3xl ${netWorthColorClass}`}
        >
          {formatSignedPhp(balanceSheet.netWorth, {
            showPlus: balanceSheet.netWorth > 0,
            hideAmounts,
          })}
        </p>
        <p className="mt-0.5 text-xs ink-secondary">Assets minus liabilities</p>
      </div>

      {trendSeries && trendSeries.points.length >= 2 && (
        <NetWorthSparkline series={trendSeries} hideAmounts={hideAmounts} />
      )}

      <div className="mt-4 space-y-3 border-t border-[var(--border-hairline)] pt-4">
        {blocks.map((block) => (
          <div
            key={block.label}
            className="flex items-start justify-between gap-3 border-t border-[var(--border-hairline)] pt-3 first:border-t-0 first:pt-0"
          >
            <div className="min-w-0">
              <p className="break-words text-xs font-medium ink-secondary">{block.label}</p>
              <p className="mt-0.5 break-words text-xs ink-muted">{block.sub}</p>
            </div>
            <p
              className={`tabular-money shrink-0 whitespace-nowrap text-right text-sm font-semibold ${block.color}`}
            >
              {block.value}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

// ============================================================
// NetWorthSparkline — compact 6-month net-worth trend
// ============================================================

function NetWorthSparkline({
  series,
  hideAmounts,
}: {
  series: OverviewTrendSeries;
  hideAmounts: boolean;
}): React.JSX.Element {
  const { points, minNetWorth, maxNetWorth, netWorthChange } = series;
  const width = 240;
  const height = 44;
  const padX = 4;
  const padY = 6;
  const range = maxNetWorth - minNetWorth;

  const yFor = (value: number): number => {
    if (!Number.isFinite(value)) return height / 2;
    if (!Number.isFinite(range) || range <= 0) return height / 2;
    return padY + ((maxNetWorth - value) / range) * (height - padY * 2);
  };

  const coords = points.map((point, index) => ({
    x: padX + (index / (points.length - 1)) * (width - padX * 2),
    y: yFor(point.netWorth),
  }));
  const colorVar =
    netWorthChange > 0
      ? 'var(--semantic-positive)'
      : netWorthChange < 0
        ? 'var(--semantic-danger)'
        : 'var(--ink-muted)';
  const deltaColorClass =
    netWorthChange > 0
      ? 'text-semantic-positive'
      : netWorthChange < 0
        ? 'text-semantic-danger'
        : 'ink-secondary';
  const polylinePoints = coords
    .map((c) => `${c.x.toFixed(2)},${c.y.toFixed(2)}`)
    .join(' ');
  const areaPath =
    `M ${coords[0].x} ${height} ` +
    coords.map((c) => `L ${c.x} ${c.y}`).join(' ') +
    ` L ${coords[coords.length - 1].x} ${height} Z`;
  const first = points[0];
  const last = points[points.length - 1];
  const delta = formatSignedPhp(netWorthChange, {
    showPlus: netWorthChange > 0,
    hideAmounts,
  });
  const summary = hideAmounts
    ? `Net worth trend over ${points.length} months. Amounts hidden.`
    : `Net worth trend from ${first.fullLabel} (${formatSignedPhp(first.netWorth)}) to ${last.fullLabel} (${formatSignedPhp(last.netWorth)}), a ${points.length}-month change of ${formatSignedPhp(netWorthChange, { showPlus: netWorthChange > 0 })}.`;

  return (
    <div
      data-testid="balance-sheet-net-worth-trend"
      className="mt-3 border-t border-[var(--border-hairline)] pt-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium ink-muted">Net Worth trend</span>
        <span
          data-testid="balance-sheet-net-worth-trend-delta"
          className={`tabular-money whitespace-nowrap text-xs font-medium ${hideAmounts ? 'ink-secondary' : deltaColorClass}`}
        >
          {points.length}-mo: {delta}
        </span>
      </div>
      <p className="sr-only">{summary}</p>
      <svg
        data-testid="balance-sheet-net-worth-sparkline"
        aria-hidden="true"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="mt-1.5 h-11 w-full"
      >
        {hideAmounts ? (
          <line
            x1={padX}
            y1={height / 2}
            x2={width - padX}
            y2={height / 2}
            stroke="var(--border-hairline)"
            strokeWidth="1.5"
          />
        ) : (
          <>
            <path d={areaPath} fill={colorVar} opacity="0.12" />
            <polyline
              points={polylinePoints}
              fill="none"
              stroke={colorVar}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <circle
              cx={coords[coords.length - 1].x}
              cy={coords[coords.length - 1].y}
              r="2.5"
              fill={colorVar}
            />
          </>
        )}
      </svg>
      <div className="sr-only">
      <table>
        <caption>Monthly net worth trend</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Net worth</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.key}>
              <td>{point.fullLabel}</td>
              <td>{formatSignedPhp(point.netWorth, { hideAmounts })}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}
