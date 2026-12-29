// ============================================================
// trends.ts — Pure helpers for Overview cash-flow and net-worth trends
//
// Builds a trailing multi-month series ending at the selected month
// using the existing centavo-exact summary/balance helpers.
// ============================================================

import type { Account, MonthYear, Transaction } from '@/types';
import {
  calculateAccountBalances,
  calculateBalanceSheet,
} from './aggregations';
import { subtractMoney } from './money';
import {
  calculateMonthlySummary,
  filterTransactionsByMonth,
  formatMonthYear,
  getPreviousMonthYear,
} from './utils';

export interface MonthlyTrendPoint {
  monthYear: MonthYear;
  /** Stable YYYY-MM key matching the Overview month selector. */
  key: string;
  /** Compact month label, e.g. "Jul". */
  shortLabel: string;
  /** Full month label, e.g. "July 2026". */
  fullLabel: string;
  income: number;
  expenses: number;
  net: number;
  netWorth: number;
  hasActivity: boolean;
}

export interface OverviewTrendSeries {
  /** Points ordered oldest → newest, length === months. */
  points: MonthlyTrendPoint[];
  maxCashFlow: number;
  minNetWorth: number;
  maxNetWorth: number;
  netWorthChange: number;
}

function monthKey(m: MonthYear): string {
  return `${m.year}-${String(m.month + 1).padStart(2, '0')}`;
}

function shortMonthLabel(m: MonthYear): string {
  return new Date(m.year, m.month, 1).toLocaleDateString('en-US', {
    month: 'short',
  });
}

/**
 * Build the trailing `months` trend series (default 6) ending at
 * `selectedMonth`, oldest → newest.
 *
 * Cash flow uses `calculateMonthlySummary` semantics (refunds net
 * spending, transfer fees count as expenses, reconciliation
 * adjustments are excluded). Month-end net worth uses the account
 * balance sheet and includes every account (including archived and
 * reconciliation adjustments).
 */
export function calculateOverviewTrends(
  allTransactions: Transaction[],
  accounts: Account[],
  selectedMonth: MonthYear,
  months = 6
): OverviewTrendSeries {
  const count = Math.max(0, Math.floor(months));
  const monthYears: MonthYear[] = [];
  let cursor = selectedMonth;
  for (let i = 0; i < count; i += 1) {
    monthYears.push(cursor);
    cursor = getPreviousMonthYear(cursor);
  }
  monthYears.reverse();

  const points: MonthlyTrendPoint[] = monthYears.map((monthYear) => {
    const monthTx = filterTransactionsByMonth(allTransactions, monthYear);
    const summary = calculateMonthlySummary(monthTx);
    const balances = calculateAccountBalances(
      monthTx,
      allTransactions,
      accounts,
      monthYear
    );
    const sheet = calculateBalanceSheet(balances, accounts, monthTx);
    return {
      monthYear,
      key: monthKey(monthYear),
      shortLabel: shortMonthLabel(monthYear),
      fullLabel: formatMonthYear(monthYear),
      income: summary.totalIncome,
      expenses: summary.totalExpenses,
      net: summary.netBalance,
      netWorth: sheet.netWorth,
      hasActivity: monthTx.length > 0,
    };
  });

  let maxCashFlow = 0;
  let minNetWorth = 0;
  let maxNetWorth = 0;

  if (points.length > 0) {
    minNetWorth = points[0].netWorth;
    maxNetWorth = points[0].netWorth;
    for (const point of points) {
      const income = Number.isFinite(point.income)
        ? Math.max(0, point.income)
        : 0;
      const expenses = Number.isFinite(point.expenses)
        ? Math.max(0, point.expenses)
        : 0;
      maxCashFlow = Math.max(maxCashFlow, income, expenses);
      if (Number.isFinite(point.netWorth)) {
        minNetWorth = Math.min(minNetWorth, point.netWorth);
        maxNetWorth = Math.max(maxNetWorth, point.netWorth);
      }
    }
  }

  const first = points[0];
  const last = points[points.length - 1];
  const netWorthChange =
    first && last ? subtractMoney(last.netWorth, first.netWorth) : 0;

  return {
    points,
    maxCashFlow,
    minNetWorth,
    maxNetWorth,
    netWorthChange,
  };
}
