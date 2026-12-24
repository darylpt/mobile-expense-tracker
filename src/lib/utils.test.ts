// ============================================================
// utils.test.ts — Pure-function tests
// ============================================================

import {
  calculateAccountBreakdown,
  calculateCategoryBreakdown,
  calculateMonthlySummary,
  filterTransactionsByMonth,
  formatImportError,
} from './utils';
import { tx } from './test-utils';

describe('calculateCategoryBreakdown', () => {
  it('returns an empty array for no transactions', () => {
    expect(calculateCategoryBreakdown([])).toEqual([]);
  });

  it('computes percentage relative to same-type group total, not grand total', () => {
    const txs = [
      tx({ date: '2026-06-01', type: 'income', amount: 8000, category: 'Salary' }),
      tx({ date: '2026-06-02', type: 'income', amount: 2000, category: 'Freelance' }),
      tx({ date: '2026-06-03', type: 'expense', amount: 1000, category: 'Food' }),
    ];
    const result = calculateCategoryBreakdown(txs);
    const salary = result.find((r) => r.category === 'Salary')!;
    const freelance = result.find((r) => r.category === 'Freelance')!;
    const food = result.find((r) => r.category === 'Food')!;

    // Income total = 10000, so Salary is 80% of income (not 80% of grand total 11000)
    expect(salary.percentage).toBeCloseTo(80, 5);
    expect(freelance.percentage).toBeCloseTo(20, 5);
    // Expense total = 1000, Food is the only expense category -> 100% of expenses
    expect(food.percentage).toBeCloseTo(100, 5);
  });

  it('handles transfer ("transaction") type as its own group, separate from income/expense', () => {
    const txs = [
      tx({ date: '2026-06-01', type: 'income', amount: 5000, category: 'Salary' }),
      tx({ date: '2026-06-02', type: 'transaction', amount: 3000, category: 'Savings Transfer' }),
      tx({ date: '2026-06-03', type: 'transaction', amount: 1000, category: 'Investment Transfer' }),
    ];
    const result = calculateCategoryBreakdown(txs);
    const savings = result.find((r) => r.category === 'Savings Transfer')!;
    const investment = result.find((r) => r.category === 'Investment Transfer')!;
    const salary = result.find((r) => r.category === 'Salary')!;

    // Transfer total = 4000 -> Savings is 75% of transfers, Investment is 25%
    expect(savings.percentage).toBeCloseTo(75, 5);
    expect(investment.percentage).toBeCloseTo(25, 5);
    // Salary is the only income category -> 100% of income, unaffected by transfer amounts
    expect(salary.percentage).toBeCloseTo(100, 5);
  });

  it('returns 0% percentage for a zero-amount category without dividing by zero', () => {
    const txs = [
      tx({ date: '2026-06-01', type: 'expense', amount: 0, category: 'Zero Cat' }),
    ];
    const result = calculateCategoryBreakdown(txs);
    expect(result).toHaveLength(1);
    expect(result[0].percentage).toBe(0);
    expect(result[0].totalAmount).toBe(0);
  });

  it('does not divide by zero when a type group total is zero but percentage guard handles it', () => {
    // All amounts are zero across the board — group total is 0, guarded via `data.totalAmount > 0` check
    const txs = [
      tx({ date: '2026-06-01', type: 'expense', amount: 0, category: 'A' }),
      tx({ date: '2026-06-02', type: 'expense', amount: 0, category: 'B' }),
    ];
    const result = calculateCategoryBreakdown(txs);
    expect(result.every((r) => r.percentage === 0)).toBe(true);
    expect(result.every((r) => Number.isFinite(r.percentage))).toBe(true);
  });

  it('aggregates multiple transactions in the same category and counts them', () => {
    const txs = [
      tx({ date: '2026-06-01', type: 'expense', amount: 100, category: 'Food' }),
      tx({ date: '2026-06-02', type: 'expense', amount: 200, category: 'Food' }),
      tx({ date: '2026-06-03', type: 'expense', amount: 300, category: 'Transport' }),
    ];
    const result = calculateCategoryBreakdown(txs);
    const food = result.find((r) => r.category === 'Food')!;
    const transport = result.find((r) => r.category === 'Transport')!;

    expect(food.totalAmount).toBe(300);
    expect(food.count).toBe(2);
    expect(food.percentage).toBeCloseTo(50, 5); // 300 / 600 total expenses
    expect(transport.percentage).toBeCloseTo(50, 5);
  });

  it('sorts results by totalAmount descending', () => {
    const txs = [
      tx({ date: '2026-06-01', type: 'expense', amount: 50, category: 'Small' }),
      tx({ date: '2026-06-02', type: 'expense', amount: 500, category: 'Big' }),
      tx({ date: '2026-06-03', type: 'expense', amount: 200, category: 'Medium' }),
    ];
    const result = calculateCategoryBreakdown(txs);
    expect(result.map((r) => r.category)).toEqual(['Big', 'Medium', 'Small']);
  });

  it('percentages within a type group sum to ~100%', () => {
    const txs = [
      tx({ date: '2026-06-01', type: 'expense', amount: 333, category: 'A' }),
      tx({ date: '2026-06-02', type: 'expense', amount: 333, category: 'B' }),
      tx({ date: '2026-06-03', type: 'expense', amount: 334, category: 'C' }),
    ];
    const result = calculateCategoryBreakdown(txs);
    const sum = result.reduce((s, r) => s + r.percentage, 0);
    expect(sum).toBeCloseTo(100, 5);
  });

  it('keeps identically named categories separate across different transaction types', () => {
    const txs = [
      tx({ date: '2026-06-01', type: 'income', amount: 500, category: 'Adjustments' }),
      tx({ date: '2026-06-02', type: 'expense', amount: 200, category: 'Adjustments' }),
      tx({ date: '2026-06-03', type: 'transaction', amount: 100, category: 'Adjustments' }),
      tx({ date: '2026-06-04', type: 'expense', amount: 300, category: 'Utilities: Water' }),
    ];
    const result = calculateCategoryBreakdown(txs);
    expect(result).toHaveLength(4);

    const incAdj = result.find((r) => r.type === 'income' && r.category === 'Adjustments')!;
    const expAdj = result.find((r) => r.type === 'expense' && r.category === 'Adjustments')!;
    const txAdj = result.find((r) => r.type === 'transaction' && r.category === 'Adjustments')!;
    const water = result.find((r) => r.category === 'Utilities: Water')!;

    expect(incAdj.totalAmount).toBe(500);
    expect(incAdj.percentage).toBeCloseTo(100, 5);
    expect(expAdj.totalAmount).toBe(200);
    expect(expAdj.percentage).toBeCloseTo(40, 5); // 200 / 500 total expenses
    expect(txAdj.totalAmount).toBe(100);
    expect(txAdj.percentage).toBeCloseTo(100, 5);
    expect(water.totalAmount).toBe(300);
    expect(water.percentage).toBeCloseTo(60, 5);
  });
});

describe('filterTransactionsByMonth', () => {
  it('filters strictly by YYYY-MM prefix without Date timezone shifting', () => {
    const txs = [
      tx({ id: 'dec-31', date: '2025-12-31', type: 'expense', amount: 10 }),
      tx({ id: 'jan-01', date: '2026-01-01', type: 'expense', amount: 20 }),
      tx({ id: 'jan-31', date: '2026-01-31', type: 'income', amount: 30 }),
      tx({ id: 'feb-01', date: '2026-02-01', type: 'expense', amount: 40 }),
      tx({ id: 'dec-01', date: '2026-12-01', type: 'expense', amount: 50 }),
    ];

    const jan = filterTransactionsByMonth(txs, { year: 2026, month: 0 });
    expect(jan.map((t) => t.id)).toEqual(['jan-01', 'jan-31']);

    const feb = filterTransactionsByMonth(txs, { year: 2026, month: 1 });
    expect(feb.map((t) => t.id)).toEqual(['feb-01']);

    const dec2025 = filterTransactionsByMonth(txs, { year: 2025, month: 11 });
    expect(dec2025.map((t) => t.id)).toEqual(['dec-31']);

    const dec2026 = filterTransactionsByMonth(txs, { year: 2026, month: 11 });
    expect(dec2026.map((t) => t.id)).toEqual(['dec-01']);
  });
});

describe('formatImportError', () => {
  it('includes the exception name and message for IndexedDB errors', () => {
    const error = new Error('Key already exists in the object store.');
    error.name = 'ConstraintError';
    expect(formatImportError(error)).toBe(
      'Import failed: ConstraintError: Key already exists in the object store.',
    );
  });

  it('includes the default Error name for a plain Error', () => {
    expect(formatImportError(new Error('Quota exceeded.'))).toBe(
      'Import failed: Error: Quota exceeded.',
    );
  });

  it('falls back to the generic action when the message is empty', () => {
    const error = new Error('');
    error.name = 'ConstraintError';
    expect(formatImportError(error)).toBe(
      'Import failed. Please try again or check the CSV file.',
    );
    expect(formatImportError(new Error('  \n '))).toBe(
      'Import failed. Please try again or check the CSV file.',
    );
  });

  it('returns a generic action for unknown failures', () => {
    expect(formatImportError(undefined)).toBe('Import failed. Please try again or check the CSV file.');
    expect(formatImportError('boom')).toBe('Import failed. Please try again or check the CSV file.');
  });

  it('truncates long details', () => {
    expect(formatImportError(new Error('a'.repeat(300)))).toBe(
      `Import failed: Error: ${'a'.repeat(200)}`,
    );
  });
});

describe('Phase 3 monthly summary & breakdown semantics', () => {
  it('nets refunds, includes transfer fees, and excludes reconciliation adjustments', () => {
    const txs = [
      tx({ date: '2026-12-01', type: 'income', amount: 1000, category: 'Salary' }),
      tx({ date: '2026-12-02', type: 'expense', amount: 300, category: 'Food' }),
      tx({
        date: '2026-12-03',
        type: 'expense',
        entryKind: 'refund',
        amount: 350,
        category: 'Food',
        toAccount: 'bank',
      }),
      tx({
        date: '2026-12-04',
        type: 'transaction',
        amount: 500,
        category: 'Transfer',
        fromAccount: 'bank',
        toAccount: 'savings',
        feeAmount: 25,
        feeCategory: 'Bank Fees',
      }),
      tx({
        date: '2026-12-05',
        type: 'income',
        entryKind: 'reconciliation_adjustment',
        amount: 999,
        category: 'Reconciliation Adjustment',
        toAccount: 'bank',
      }),
      tx({
        date: '2026-12-06',
        type: 'expense',
        entryKind: 'reconciliation_adjustment',
        amount: 111,
        category: 'Reconciliation Adjustment',
        fromAccount: 'bank',
      }),
    ];

    expect(calculateMonthlySummary(txs)).toEqual({
      totalIncome: 1000,
      totalExpenses: -25,
      netBalance: 1025,
      incomeCount: 1,
      expenseCount: 2,
      transferCount: 1,
    });
  });

  it('nets refunds against the category and adds transfer fee category rows', () => {
    const txs = [
      tx({ date: '2026-12-01', type: 'expense', amount: 100, category: 'Food' }),
      tx({
        date: '2026-12-02',
        type: 'expense',
        entryKind: 'refund',
        amount: 40,
        category: 'Food',
        toAccount: 'bank',
      }),
      tx({ date: '2026-12-03', type: 'expense', amount: 60, category: 'Transport' }),
      tx({
        date: '2026-12-04',
        type: 'transaction',
        amount: 500,
        category: 'Transfer',
        fromAccount: 'bank',
        toAccount: 'savings',
        feeAmount: 20,
        feeCategory: 'Bank Fees',
      }),
      tx({
        date: '2026-12-05',
        type: 'expense',
        entryKind: 'reconciliation_adjustment',
        amount: 999,
        category: 'Reconciliation Adjustment',
        fromAccount: 'bank',
      }),
    ];

    const result = calculateCategoryBreakdown(txs);
    expect(result.find((r) => r.category === 'Food')).toMatchObject({
      type: 'expense',
      totalAmount: 60,
      count: 2,
    });
    expect(result.find((r) => r.category === 'Transport')).toMatchObject({
      type: 'expense',
      totalAmount: 60,
      count: 1,
    });
    expect(result.find((r) => r.category === 'Bank Fees')).toMatchObject({
      type: 'expense',
      totalAmount: 20,
      count: 1,
    });
    expect(result.find((r) => r.category === 'Transfer')).toMatchObject({
      type: 'transaction',
      totalAmount: 500,
    });
    expect(result.find((r) => r.category === 'Reconciliation Adjustment')).toBeUndefined();
  });

  it('applies transfer fees, refunds, and adjustments to account breakdown', () => {
    const txs = [
      tx({
        date: '2026-12-01',
        type: 'transaction',
        amount: 100,
        fromAccount: 'bank',
        toAccount: 'savings',
        feeAmount: 10,
      }),
      tx({
        date: '2026-12-02',
        type: 'expense',
        entryKind: 'refund',
        amount: 25,
        fromAccount: null,
        toAccount: 'bank',
      }),
      tx({
        date: '2026-12-03',
        type: 'expense',
        entryKind: 'reconciliation_adjustment',
        amount: 5,
        fromAccount: 'bank',
        toAccount: null,
      }),
    ];
    const result = calculateAccountBreakdown(txs);
    expect(result.find((r) => r.account === 'bank')).toMatchObject({
      totalIncome: 25,
      totalExpenses: 115,
      netFlow: -90,
    });
    expect(result.find((r) => r.account === 'savings')).toMatchObject({
      totalIncome: 100,
      totalExpenses: 0,
      netFlow: 100,
    });
  });
});
