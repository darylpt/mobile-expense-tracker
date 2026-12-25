// ============================================================
// General utility functions for the Expense Tracker
// ============================================================

import type { Transaction, MonthlySummary, CategoryBreakdownItem, AccountBreakdownItem, MonthYear } from '@/types';
import { fromCentavos, toCentavos } from './money';
import {
  getTransferFeeAmount,
  getTransferFeeCategory,
  isReconciliationAdjustment,
  isRefundTransaction,
} from './transaction-semantics';

/** Generate a UUID v4 via the Web Crypto API. */
export function generateId(): string {
  return crypto.randomUUID();
}

/**
 * Get today's date as "YYYY-MM-DD".
 */
export function getToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Get the current month/year object.
 */
export function getCurrentMonthYear(): MonthYear {
  const now = new Date();
  return { month: now.getMonth(), year: now.getFullYear() };
}

/**
 * Get the month/year for the previous month.
 */
export function getPreviousMonthYear(m: MonthYear): MonthYear {
  if (m.month === 0) {
    return { month: 11, year: m.year - 1 };
  }
  return { month: m.month - 1, year: m.year };
}

/**
 * Get the month/year for the next month.
 */
export function getNextMonthYear(m: MonthYear): MonthYear {
  if (m.month === 11) {
    return { month: 0, year: m.year + 1 };
  }
  return { month: m.month + 1, year: m.year };
}

/**
 * Format a MonthYear as a display string (e.g., "June 2026").
 */
export function formatMonthYear(m: MonthYear): string {
  const date = new Date(m.year, m.month, 1);
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/**
 * Format a number as currency (PHP).
 */
export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

/**
 * Short format currency (no decimals for large numbers, or compact).
 */
export function formatCurrencyShort(amount: number): string {
  if (Math.abs(amount) >= 1_000_000) {
    return `₱${(amount / 1_000_000).toFixed(1)}M`;
  }
  if (Math.abs(amount) >= 1_000) {
    return `₱${(amount / 1_000).toFixed(1)}K`;
  }
  return formatCurrency(amount);
}

export function formatImportError(error: unknown): string {
  if (error instanceof Error) {
    const name = error.name || null;
    const detail = error.message.trim().split('\n')[0].slice(0, 200).trim();
    if (detail) return `Import failed: ${name ? `${name}: ` : ''}${detail}`;
  }
  return 'Import failed. Please try again or check the CSV file.';
}

/**
 * Filter transactions by month/year using a timezone-safe YYYY-MM prefix match.
 */
export function filterTransactionsByMonth(txs: Transaction[], m: MonthYear): Transaction[] {
  const prefix = `${m.year}-${String(m.month + 1).padStart(2, '0')}`;
  return txs.filter((tx) => tx.date.startsWith(prefix));
}

/**
 * Sort transactions by date descending (most recent first).
 */
export function sortTransactionsByDate(txs: Transaction[]): Transaction[] {
  return [...txs].sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) return dateCmp;
    return b.createdAt - a.createdAt;
  });
}

/**
 * Calculate a monthly summary from a list of transactions.
 */
export function calculateMonthlySummary(txs: Transaction[]): MonthlySummary {
  let totalIncomeC = 0;
  let totalExpensesC = 0;
  let incomeCount = 0;
  let expenseCount = 0;
  let transferCount = 0;

  for (const tx of txs) {
    if (isReconciliationAdjustment(tx)) continue;

    if (isRefundTransaction(tx)) {
      // Contra-expense: nets spending without inflating income.
      totalExpensesC -= toCentavos(tx.amount);
      expenseCount++;
      continue;
    }

    switch (tx.type) {
      case 'income':
        totalIncomeC += toCentavos(tx.amount);
        incomeCount++;
        break;
      case 'expense':
        totalExpensesC += toCentavos(tx.amount);
        expenseCount++;
        break;
      case 'transaction': {
        transferCount++;
        const feeC = toCentavos(getTransferFeeAmount(tx));
        if (feeC > 0) totalExpensesC += feeC;
        break;
      }
    }
  }

  return {
    totalIncome: fromCentavos(totalIncomeC),
    totalExpenses: fromCentavos(totalExpensesC),
    netBalance: fromCentavos(totalIncomeC - totalExpensesC),
    incomeCount,
    expenseCount,
    transferCount,
  };
}

/**
 * Calculate category breakdown from a list of transactions.
 * Refunds net against their expense category, transfer fees appear under
 * their configured expense fee category, and reconciliation adjustments are
 * excluded.
 */
export function calculateCategoryBreakdown(txs: Transaction[]): CategoryBreakdownItem[] {
  interface Accumulator {
    category: string;
    type: Transaction['type'];
    totalAmountC: number;
    count: number;
  }

  const grouped = new Map<string, Accumulator>();
  const typeTotalsC = new Map<string, number>();

  const add = (
    type: Transaction['type'],
    category: string,
    deltaC: number,
    countDelta: number
  ) => {
    const key = `${type}:${category}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.totalAmountC += deltaC;
      existing.count += countDelta;
    } else {
      grouped.set(key, {
        category,
        type,
        totalAmountC: deltaC,
        count: countDelta,
      });
    }
    typeTotalsC.set(type, (typeTotalsC.get(type) ?? 0) + deltaC);
  };

  for (const tx of txs) {
    if (isReconciliationAdjustment(tx)) continue;

    if (isRefundTransaction(tx)) {
      add('expense', tx.category, -toCentavos(tx.amount), 1);
      continue;
    }

    add(tx.type, tx.category, toCentavos(tx.amount), 1);

    if (tx.type === 'transaction') {
      const feeC = toCentavos(getTransferFeeAmount(tx));
      if (feeC > 0) {
        add('expense', getTransferFeeCategory(tx), feeC, 1);
      }
    }
  }

  return Array.from(grouped.values())
    .map((data) => {
      const typeTotal = typeTotalsC.get(data.type) ?? 0;
      return {
        category: data.category,
        type: data.type,
        totalAmount: fromCentavos(data.totalAmountC),
        count: data.count,
        percentage:
          data.totalAmountC > 0 && typeTotal > 0
            ? (data.totalAmountC / typeTotal) * 100
            : 0,
      };
    })
    .sort((a, b) => b.totalAmount - a.totalAmount);
}

/**
 * Calculate account breakdown from a list of transactions.
 * Groups by account, tracking inflows (money in) and outflows (money out).
 * - income / adjustment income → inflow to toAccount
 * - expense / adjustment expense → outflow from fromAccount
 * - refund (expense with toAccount) → inflow to toAccount
 * - transaction → outflow from fromAccount (principal + fee) + inflow to toAccount
 */
export function calculateAccountBreakdown(txs: Transaction[]): AccountBreakdownItem[] {
  const grouped = new Map<string, { totalIncomeC: number; totalExpensesC: number }>();
  const ensure = (account: string) => {
    let entry = grouped.get(account);
    if (!entry) {
      entry = { totalIncomeC: 0, totalExpensesC: 0 };
      grouped.set(account, entry);
    }
    return entry;
  };

  for (const tx of txs) {
    const amountC = toCentavos(tx.amount);
    if (tx.type === 'transaction') {
      const feeC = toCentavos(getTransferFeeAmount(tx));
      if (tx.fromAccount) ensure(tx.fromAccount).totalExpensesC += amountC + feeC;
      if (tx.toAccount) ensure(tx.toAccount).totalIncomeC += amountC;
      continue;
    }

    if (tx.type === 'income') {
      if (tx.toAccount) ensure(tx.toAccount).totalIncomeC += amountC;
      continue;
    }

    if (tx.type === 'expense') {
      if (tx.fromAccount) ensure(tx.fromAccount).totalExpensesC += amountC;
      if (tx.toAccount) ensure(tx.toAccount).totalIncomeC += amountC;
    }
  }

  return Array.from(grouped.entries())
    .map(([account, data]) => ({
      account,
      totalIncome: fromCentavos(data.totalIncomeC),
      totalExpenses: fromCentavos(data.totalExpensesC),
      netFlow: fromCentavos(data.totalIncomeC - data.totalExpensesC),
    }))
    .sort((a, b) => b.netFlow - a.netFlow);
}
