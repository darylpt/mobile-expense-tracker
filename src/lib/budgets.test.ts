// ============================================================
// budgets.test.ts — Tests for buildBudgetProgress
// ============================================================

import { buildBudgetProgress } from './budgets';
import { tx } from './test-utils';
import type { BudgetTarget, Category, Transaction } from '@/types';

function cat(
  name: string,
  overrides: Partial<Category> = {}
): Category {
  return {
    id: `cat-${name.toLowerCase().replace(/\s+/g, '-')}`,
    name,
    type: 'expense',
    sortOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function target(
  category: string,
  month: string | null,
  amount: number,
  overrides: Partial<BudgetTarget> = {}
): BudgetTarget {
  return {
    id: `bt-${category}-${month ?? 'global'}`,
    category,
    month,
    amount,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

describe('buildBudgetProgress', () => {
  it('applies month override over global default and supports zero overrides', () => {
    const categories: Category[] = [
      cat('Food', { sortOrder: 1 }),
      cat('Transport', { sortOrder: 2 }),
      cat('Entertainment', { sortOrder: 3 }),
      cat('Salary', { type: 'income', sortOrder: 0 }),
    ];

    const targets: BudgetTarget[] = [
      target('Food', null, 5000),
      target('Food', '2026-12', 6000),
      target('Transport', null, 2000),
      target('Entertainment', null, 1500),
      target('Entertainment', '2026-12', 0), // explicit zero override
      target('Food', '2026-11', 9999), // different month — ignored
    ];

    const txs: Transaction[] = [
      tx({ date: '2026-12-01', type: 'income', amount: 50000, category: 'Salary' }),
      tx({ date: '2026-12-02', type: 'expense', amount: 3000, category: 'Food' }),
      tx({ date: '2026-12-03', type: 'expense', amount: 1600, category: 'Transport' }),
      tx({ date: '2026-12-04', type: 'expense', amount: 400, category: 'Entertainment' }),
    ];

    const summary = buildBudgetProgress(txs, categories, targets, '2026-12');

    // Income category 'Salary' must not appear
    expect(summary.rows.map((r) => r.category)).toEqual([
      'Food',
      'Transport',
      'Entertainment',
    ]);

    const food = summary.rows[0];
    expect(food).toEqual({
      category: 'Food',
      planned: 6000,
      spent: 3000,
      difference: 3000,
      percentUsed: 50,
      status: 'ok',
      hasActivity: true,
    });

    const transport = summary.rows[1];
    expect(transport).toEqual({
      category: 'Transport',
      planned: 2000,
      spent: 1600,
      difference: 400,
      percentUsed: 80,
      status: 'warn',
      hasActivity: true,
    });

    const ent = summary.rows[2];
    expect(ent).toEqual({
      category: 'Entertainment',
      planned: 0,
      spent: 400,
      difference: -400,
      percentUsed: 0,
      status: 'unbudgeted',
      hasActivity: true,
    });

    expect(summary.totalPlanned).toBe(8000);
    expect(summary.totalSpent).toBe(5000);
    expect(summary.totalDifference).toBe(3000);
    expect(summary.warningCount).toBe(1);
    expect(summary.overBudgetCount).toBe(0);
  });

  it('marks over-budget rows with signed negative difference and counts them', () => {
    const categories = [cat('Dining', { sortOrder: 1 }), cat('Coffee', { sortOrder: 2 })];
    const targets = [
      target('Dining', '2026-12', 1000),
      target('Coffee', '2026-12', 500),
    ];
    const txs = [
      tx({ date: '2026-12-05', type: 'expense', amount: 1250.75, category: 'Dining' }),
      tx({ date: '2026-12-06', type: 'expense', amount: 500, category: 'Coffee' }),
    ];

    const summary = buildBudgetProgress(txs, categories, targets, '2026-12');
    const dining = summary.rows[0];
    const coffee = summary.rows[1];

    expect(dining.status).toBe('over');
    expect(dining.difference).toBe(-250.75);
    expect(dining.percentUsed).toBe(125.1);

    // Exactly 100% spent is 'warn', not 'over'
    expect(coffee.status).toBe('warn');
    expect(coffee.difference).toBe(0);
    expect(coffee.percentUsed).toBe(100);

    expect(summary.totalPlanned).toBe(1500);
    expect(summary.totalSpent).toBe(1750.75);
    expect(summary.totalDifference).toBe(-250.75);
    expect(summary.overBudgetCount).toBe(1);
    expect(summary.warningCount).toBe(1);
  });

  it('includes extra/uncategorized expense categories from transactions and targets for monthStr', () => {
    const categories = [
      cat('Utilities', { sortOrder: 2 }),
      cat('Food', { sortOrder: 1 }),
      cat('Dormant', { sortOrder: 3 }),
    ];
    const targets = [
      target('ExtraBudgeted', '2026-12', 1200),
      target('OtherMonthOnly', '2026-11', 500),
    ];
    const txs = [
      tx({ date: '2026-12-10', type: 'expense', amount: 300, category: 'AdHoc' }),
      tx({ date: '2026-12-11', type: 'transaction', amount: 900, category: 'Transfer' }),
    ];

    const summary = buildBudgetProgress(txs, categories, targets, '2026-12');
    expect(summary.rows.map((r) => r.category)).toEqual([
      'Food',
      'Utilities',
      'Dormant',
      'AdHoc',
      'ExtraBudgeted',
    ]);

    const dormant = summary.rows.find((r) => r.category === 'Dormant')!;
    expect(dormant.hasActivity).toBe(false);
    expect(dormant.status).toBe('unbudgeted');
    expect(dormant.percentUsed).toBe(0);

    const adHoc = summary.rows.find((r) => r.category === 'AdHoc')!;
    expect(adHoc.status).toBe('unbudgeted');
    expect(adHoc.spent).toBe(300);
    expect(adHoc.difference).toBe(-300);
    expect(adHoc.percentUsed).toBe(0);
    expect(Number.isFinite(adHoc.percentUsed)).toBe(true);
    expect(adHoc.hasActivity).toBe(true);

    const extraBudgeted = summary.rows.find((r) => r.category === 'ExtraBudgeted')!;
    expect(extraBudgeted.planned).toBe(1200);
    expect(extraBudgeted.spent).toBe(0);
    expect(extraBudgeted.status).toBe('ok');
    expect(extraBudgeted.hasActivity).toBe(true);
  });

  it('eliminates float drift via centavo arithmetic', () => {
    const categories = [cat('Snacks', { sortOrder: 1 })];
    const targets = [target('Snacks', '2026-12', 0.3)];
    const txs = [
      tx({ date: '2026-12-01', type: 'expense', amount: 0.1, category: 'Snacks' }),
      tx({ date: '2026-12-02', type: 'expense', amount: 0.2, category: 'Snacks' }),
    ];

    const summary = buildBudgetProgress(txs, categories, targets, '2026-12');
    expect(summary.rows[0].spent).toBe(0.3);
    expect(summary.rows[0].difference).toBe(0);
    expect(summary.rows[0].status).toBe('warn');
    expect(summary.totalDifference).toBe(0);
  });

  it('sorts tied sortOrder categories alphabetically by name', () => {
    const categories = [
      cat('Zebra', { sortOrder: 10 }),
      cat('Alpha', { sortOrder: 10 }),
      cat('Middle', { sortOrder: 5 }),
    ];
    const summary = buildBudgetProgress([], categories, [], '2026-12');
    expect(summary.rows.map((r) => r.category)).toEqual([
      'Middle',
      'Alpha',
      'Zebra',
    ]);
  });
});
