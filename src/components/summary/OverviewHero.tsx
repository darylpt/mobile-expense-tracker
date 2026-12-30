// ============================================================
// OverviewHero - Overview month navigation, Net Cash Flow,
// compact monthly metrics, and optional prior-month context.
// ============================================================

'use client';

import React, { useMemo } from 'react';
import type { MonthlySummary, MonthYear, Transaction } from '@/types';
import { formatSignedPhp, fromCentavos, toCentavos } from '@/lib/money';
import {
  calculateMonthlySummary,
  filterTransactionsByMonth,
  formatMonthYear,
  getCurrentMonthYear,
  getPreviousMonthYear,
} from '@/lib/utils';
import { Button } from '@/components/common/Button';

export interface OverviewHeroProps {
  summary: MonthlySummary;
  monthYear: MonthYear;
  monthLabel: string;
  transferVolume: number;
  monthlySaved: number;
  hideAmounts: boolean;
  allTransactions: Transaction[];
  onPreviousMonth: () => void;
  onNextMonth: () => void;
  onThisMonth?: () => void;
}

interface HeroMetric {
  label: string;
  value: string;
  sub: string;
  color: string;
  testId: string;
}

export function OverviewHero({
  summary,
  monthYear,
  monthLabel,
  transferVolume,
  monthlySaved,
  hideAmounts,
  allTransactions,
  onPreviousMonth,
  onNextMonth,
  onThisMonth,
}: OverviewHeroProps): React.JSX.Element {
  const currentMonthYear = getCurrentMonthYear();
  const isCurrentMonth =
    monthYear.year === currentMonthYear.year &&
    monthYear.month === currentMonthYear.month;
  const totalTxCount = summary.incomeCount + summary.expenseCount + summary.transferCount;
  const netColorClass = summary.netBalance >= 0 ? 'text-semantic-positive' : 'text-semantic-danger';

  const priorMonthContext = useMemo(() => {
    const previousMonthYear = getPreviousMonthYear(monthYear);
    const previousMonthTransactions = filterTransactionsByMonth(
      allTransactions,
      previousMonthYear
    );
    if (previousMonthTransactions.length === 0) return null;

    const previousSummary = calculateMonthlySummary(previousMonthTransactions);
    const deltaCentavos =
      toCentavos(summary.totalExpenses) - toCentavos(previousSummary.totalExpenses);
    const previousLabel = formatMonthYear(previousMonthYear);

    if (deltaCentavos === 0) {
      return `Spending matched ${previousLabel}`;
    }

    const amount = formatSignedPhp(fromCentavos(Math.abs(deltaCentavos)), { hideAmounts });
    return `Spending is ${amount} ${deltaCentavos < 0 ? 'lower' : 'higher'} than ${previousLabel}`;
  }, [allTransactions, monthYear, summary.totalExpenses, hideAmounts]);

  const metrics: HeroMetric[] = [
    {
      label: 'Income',
      value: formatSignedPhp(summary.totalIncome, { hideAmounts }),
      sub: `${summary.incomeCount} ${summary.incomeCount === 1 ? 'entry' : 'entries'}`,
      color: 'text-semantic-positive',
      testId: 'overview-metric-income',
    },
    {
      label: 'Expenses',
      value: formatSignedPhp(summary.totalExpenses, { hideAmounts }),
      sub: `${summary.expenseCount} ${summary.expenseCount === 1 ? 'entry' : 'entries'}`,
      color: 'ink-primary',
      testId: 'overview-metric-expenses',
    },
    {
      label: 'Transfers',
      value: formatSignedPhp(transferVolume, { hideAmounts }),
      sub: `${summary.transferCount} ${summary.transferCount === 1 ? 'transfer' : 'transfers'}`,
      color: 'ink-secondary',
      testId: 'overview-metric-transfers',
    },
    {
      label: 'Saved',
      value: formatSignedPhp(monthlySaved, { hideAmounts }),
      sub: 'this month',
      color: 'ink-primary',
      testId: 'overview-metric-saved',
    },
  ];

  return (
    <section
      aria-label="Monthly overview"
      className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={onPreviousMonth}
            aria-label="Previous month"
            className="min-h-11 min-w-11 lg:min-h-9 lg:min-w-9"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </Button>
          <div className="min-w-0">
            <h2 className="text-base font-semibold ink-primary">{monthLabel}</h2>
            <p className="mt-0.5 text-xs ink-muted">
              {totalTxCount} {totalTxCount === 1 ? 'transaction' : 'transactions'}
              {' \u00b7 '}
              {summary.transferCount} {summary.transferCount === 1 ? 'transfer' : 'transfers'}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onNextMonth}
            aria-label="Next month"
            className="min-h-11 min-w-11 lg:min-h-9 lg:min-w-9"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </Button>
          {!isCurrentMonth && onThisMonth && (
            <Button
              variant="secondary"
              size="sm"
              onClick={onThisMonth}
              className="min-h-11 lg:min-h-9"
            >
              This month
            </Button>
          )}
        </div>

        <div className="w-full min-w-0 text-left sm:w-auto sm:text-right">
          <p className="text-xs font-medium uppercase tracking-wider ink-muted">
            Net Cash Flow
          </p>
          <p
            data-testid="overview-net-cash-flow"
            className={`tabular-money mt-1 whitespace-nowrap text-2xl font-bold sm:text-3xl ${netColorClass}`}
          >
            {formatSignedPhp(summary.netBalance, {
              showPlus: summary.netBalance > 0,
              hideAmounts,
            })}
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-px overflow-hidden bg-[var(--border-hairline)] min-[380px]:grid-cols-2 sm:grid-cols-4">
        {metrics.map((metric) => (
          <div
            key={metric.label}
            data-testid={metric.testId}
            className="min-w-0 bg-[var(--surface-card)] p-3 sm:p-4"
          >
            <p className="break-words text-xs font-medium ink-muted">{metric.label}</p>
            <p className={`tabular-money mt-1 whitespace-nowrap text-sm font-semibold sm:text-base ${metric.color}`}>
              {metric.value}
            </p>
            <p className="mt-0.5 text-xs ink-secondary">{metric.sub}</p>
          </div>
        ))}
      </div>

      {priorMonthContext && (
        <p
          data-testid="overview-prior-month-context"
          className="mt-3 text-xs ink-muted"
        >
          {priorMonthContext}
        </p>
      )}
    </section>
  );
}
