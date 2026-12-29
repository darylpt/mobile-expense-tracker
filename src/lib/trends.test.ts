import type { Account, Transaction } from '@/types';
import { calculateOverviewTrends } from './trends';

function tx(overrides: Partial<Transaction> & Pick<Transaction, 'id' | 'amount' | 'date' | 'type' | 'category'>): Transaction {
  return {
    fromAccount: null,
    toAccount: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const BANK: Account = {
  id: 'bank',
  name: 'Bank',
  startingBalance: 5000,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
};

const SAVINGS: Account = {
  id: 'savings',
  name: 'Savings',
  startingBalance: 0,
  sortOrder: 1,
  createdAt: 1,
  updatedAt: 1,
};

describe('calculateOverviewTrends', () => {
  test('builds six months oldest→newest with year rollover and labels', () => {
    const series = calculateOverviewTrends([], [], { year: 2026, month: 1 }, 6);
    expect(series.points.map((p) => p.key)).toEqual([
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
    expect(series.points[0].shortLabel).toBe('Sep');
    expect(series.points[0].fullLabel).toBe('September 2025');
    expect(series.points[5].shortLabel).toBe('Feb');
    expect(series.points[5].fullLabel).toBe('February 2026');
    expect(series.points.every((p) => p.hasActivity === false)).toBe(true);
  });

  test('excludes adjustments from cash flow but includes refunds/fees and includes adjustment in net worth', () => {
    const month = { year: 2026, month: 5 }; // June 2026
    const transactions: Transaction[] = [
      tx({
        id: 'inc',
        amount: 1000,
        date: '2026-06-02',
        type: 'income',
        category: 'Salary',
        toAccount: 'bank',
      }),
      tx({
        id: 'exp',
        amount: 500,
        date: '2026-06-03',
        type: 'expense',
        category: 'Food',
        fromAccount: 'bank',
      }),
      tx({
        id: 'refund',
        amount: 100,
        date: '2026-06-04',
        type: 'expense',
        entryKind: 'refund',
        category: 'Food',
        toAccount: 'bank',
      }),
      tx({
        id: 'transfer',
        amount: 300,
        date: '2026-06-05',
        type: 'transaction',
        category: 'Transfer',
        fromAccount: 'bank',
        toAccount: 'savings',
        feeAmount: 20,
        feeCategory: 'Bank Fees',
      }),
      tx({
        id: 'adjustment',
        amount: 700,
        date: '2026-06-06',
        type: 'income',
        entryKind: 'reconciliation_adjustment',
        category: 'Reconciliation Adjustment',
        toAccount: 'bank',
      }),
    ];

    const series = calculateOverviewTrends(transactions, [BANK, SAVINGS], month, 6);
    const june = series.points[series.points.length - 1];
    expect(june.key).toBe('2026-06');
    expect(june.income).toBe(1000);
    // 500 expense - 100 refund + 20 transfer fee
    expect(june.expenses).toBe(420);
    expect(june.net).toBe(580);
    expect(june.hasActivity).toBe(true);
    // Bank: 5000 + 1000 - 500 + 100 - (300 + 20) + 700 = 5980
    // Savings: 300 -> net worth 6280 (adjustment included).
    expect(june.netWorth).toBe(6280);
    expect(series.maxCashFlow).toBe(1000);
  });

  test('liabilities reduce net worth and archived accounts remain included', () => {
    const accounts: Account[] = [
      {
        id: 'cash',
        name: 'Cash',
        startingBalance: 1000,
        sortOrder: 0,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'card',
        name: 'Card',
        startingBalance: -400,
        sortOrder: 1,
        accountClass: 'liability',
        accountType: 'credit_card',
        includeInSpendableTotal: false,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'archived',
        name: 'Old Savings',
        startingBalance: 200,
        sortOrder: 2,
        archived: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const series = calculateOverviewTrends([], accounts, { year: 2026, month: 11 }, 6);
    for (const point of series.points) {
      expect(point.netWorth).toBe(800);
    }
    expect(series.minNetWorth).toBe(800);
    expect(series.maxNetWorth).toBe(800);
    expect(series.netWorthChange).toBe(0);
  });

  test('empty dataset yields zeroed, finite points with no NaN or Infinity', () => {
    const series = calculateOverviewTrends([], [], { year: 2026, month: 11 }, 6);
    expect(series.points).toHaveLength(6);
    for (const point of series.points) {
      expect(point.income).toBe(0);
      expect(point.expenses).toBe(0);
      expect(point.net).toBe(0);
      expect(point.netWorth).toBe(0);
      expect(Number.isFinite(point.income)).toBe(true);
      expect(Number.isFinite(point.netWorth)).toBe(true);
    }
    expect(series.maxCashFlow).toBe(0);
    expect(series.minNetWorth).toBe(0);
    expect(series.maxNetWorth).toBe(0);
    expect(series.netWorthChange).toBe(0);
  });
  test('clamps negative refund-dominant expenses out of maxCashFlow', () => {
    const transactions: Transaction[] = [
      tx({
        id: 'may-expense',
        amount: 200,
        date: '2026-05-10',
        type: 'expense',
        category: 'Food',
        fromAccount: 'bank',
      }),
      tx({
        id: 'june-expense',
        amount: 100,
        date: '2026-06-02',
        type: 'expense',
        category: 'Food',
        fromAccount: 'bank',
      }),
      tx({
        id: 'june-refund',
        amount: 400,
        date: '2026-06-03',
        type: 'expense',
        entryKind: 'refund',
        category: 'Food',
        toAccount: 'bank',
      }),
    ];
    const series = calculateOverviewTrends(transactions, [BANK], { year: 2026, month: 5 }, 6);
    const june = series.points[series.points.length - 1];
    expect(june.expenses).toBe(-300);
    expect(june.net).toBe(300);
    // May's positive ₱200 expense sets maxCashFlow; the negative June expense
    // must not be Math.abs-clamped into ₱300.
    expect(series.maxCashFlow).toBe(200);
  });

});
