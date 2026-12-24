// ============================================================
// General utility functions for the Expense Tracker
// ============================================================

import type { Transaction, MonthlySummary, CategoryBreakdownItem, AccountBreakdownItem, MonthYear } from '@/types';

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
  let totalIncome = 0;
  let totalExpenses = 0;
  let incomeCount = 0;
  let expenseCount = 0;
  let transferCount = 0;

  for (const tx of txs) {
    switch (tx.type) {
      case 'income':
        totalIncome += tx.amount;
        incomeCount++;
        break;
      case 'expense':
        totalExpenses += tx.amount;
        expenseCount++;
        break;
      case 'transaction':
        transferCount++;
        break;
    }
  }

  return {
    totalIncome,
    totalExpenses,
    netBalance: totalIncome - totalExpenses,
    incomeCount,
    expenseCount,
    transferCount,
  };
}

/**
 * Calculate category breakdown from a list of transactions.
 */
export function calculateCategoryBreakdown(txs: Transaction[]): CategoryBreakdownItem[] {
  const grouped = new Map<
    string,
    { category: string; totalAmount: number; count: number; type: Transaction['type'] }
  >();

  for (const tx of txs) {
    const key = `${tx.type}:${tx.category}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.totalAmount += tx.amount;
      existing.count++;
    } else {
      grouped.set(key, {
        category: tx.category,
        totalAmount: tx.amount,
        count: 1,
        type: tx.type,
      });
    }
  }

  // Compute totals per type so each category's percentage is relative to its type group
  const typeTotals = new Map<string, number>();
  for (const tx of txs) {
    typeTotals.set(tx.type, (typeTotals.get(tx.type) ?? 0) + tx.amount);
  }

  return Array.from(grouped.values())
    .map((data) => {
      const typeTotal = typeTotals.get(data.type) ?? 0;
      return {
        category: data.category,
        type: data.type,
        totalAmount: data.totalAmount,
        count: data.count,
        percentage:
          data.totalAmount > 0 && typeTotal > 0
            ? (data.totalAmount / typeTotal) * 100
            : 0,
      };
    })
    .sort((a, b) => b.totalAmount - a.totalAmount);
}

/**
 * Calculate account breakdown from a list of transactions.
 * Groups by account, tracking inflows (money in) and outflows (money out).
 * - income → inflow to toAccount
 * - expense → outflow from fromAccount
 * - transaction → outflow from fromAccount + inflow to toAccount
 */
export function calculateAccountBreakdown(txs: Transaction[]): AccountBreakdownItem[] {
  const grouped = new Map<string, { totalIncome: number; totalExpenses: number }>();

  for (const tx of txs) {
    if (tx.type === 'income' && tx.toAccount) {
      const entry = grouped.get(tx.toAccount) ?? { totalIncome: 0, totalExpenses: 0 };
      entry.totalIncome += tx.amount;
      grouped.set(tx.toAccount, entry);
    } else if (tx.type === 'expense' && tx.fromAccount) {
      const entry = grouped.get(tx.fromAccount) ?? { totalIncome: 0, totalExpenses: 0 };
      entry.totalExpenses += tx.amount;
      grouped.set(tx.fromAccount, entry);
      // Savings/Investment expenses may also have a toAccount — treat that as inflow to destination
      if (tx.toAccount) {
        const dest = grouped.get(tx.toAccount) ?? { totalIncome: 0, totalExpenses: 0 };
        dest.totalIncome += tx.amount;
        grouped.set(tx.toAccount, dest);
      }
    } else if (tx.type === 'transaction') {
      if (tx.fromAccount) {
        const src = grouped.get(tx.fromAccount) ?? { totalIncome: 0, totalExpenses: 0 };
        src.totalExpenses += tx.amount;
        grouped.set(tx.fromAccount, src);
      }
      if (tx.toAccount) {
        const dest = grouped.get(tx.toAccount) ?? { totalIncome: 0, totalExpenses: 0 };
        dest.totalIncome += tx.amount;
        grouped.set(tx.toAccount, dest);
      }
    }
  }

  return Array.from(grouped.entries())
    .map(([account, data]) => ({
      account,
      totalIncome: data.totalIncome,
      totalExpenses: data.totalExpenses,
      netFlow: data.totalIncome - data.totalExpenses,
    }))
    .sort((a, b) => b.netFlow - a.netFlow);
}
