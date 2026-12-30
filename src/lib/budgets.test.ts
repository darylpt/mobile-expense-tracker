// ============================================================
// budgets.test.ts — Tests for buildBudgetProgress
// ============================================================

import {
  buildBudgetProgress,
  getBudgetPacingNote,
  getDailyAllowance,
  getMonthPacing,
  getPreviousMonthEffectiveTargets,
  getPreviousMonthKey,
  formatBudgetSaveMessage,
  getAggregatePacingLine,
  getPreviousMonthSpendingByCategory,
  hasPreviousMonthBudgetHistory,
  parseBudgetTargetInput,
  resolveBudgetTargetsForMonth,
  selectBudgetTargetForScope,
} from './budgets';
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

describe('Phase 3 budget semantics', () => {
  it('nets refunds, clamps percent at 0, excludes adjustments, and resolves category/fee category ids', () => {
    const categories: Category[] = [
      cat('Food', { id: 'cat-food', sortOrder: 1 }),
      cat('Bank Fees', { id: 'cat-fee', sortOrder: 2 }),
      cat('Transport', { id: 'cat-transport', sortOrder: 3 }),
    ];
    const targets: BudgetTarget[] = [
      target('Old Food', '2026-12', 1000, { id: 'bt-food', categoryId: 'cat-food' }),
      target('Old Fees', '2026-12', 100, { id: 'bt-fee', categoryId: 'cat-fee' }),
      target('Transport', null, 500),
    ];
    const txs: Transaction[] = [
      tx({
        date: '2026-12-02',
        type: 'expense',
        amount: 1200,
        category: 'Old Food',
        categoryId: 'cat-food',
      }),
      tx({
        date: '2026-12-03',
        type: 'expense',
        entryKind: 'refund',
        amount: 500,
        category: 'Old Food',
        categoryId: 'cat-food',
        toAccount: 'bank',
      }),
      tx({
        date: '2026-12-04',
        type: 'transaction',
        amount: 2000,
        category: 'Transfer',
        fromAccount: 'bank',
        toAccount: 'savings',
        feeAmount: 30,
        feeCategory: 'Old Fees',
        feeCategoryId: 'cat-fee',
      }),
      tx({
        date: '2026-12-05',
        type: 'expense',
        entryKind: 'reconciliation_adjustment',
        amount: 9999,
        category: 'Reconciliation Adjustment',
        fromAccount: 'bank',
      }),
    ];

    const summary = buildBudgetProgress(txs, categories, targets, '2026-12');
    expect(summary.rows.map((r) => r.category)).toEqual([
      'Food',
      'Bank Fees',
      'Transport',
    ]);
    expect(summary.rows.find((r) => r.category === 'Food')).toEqual({
      category: 'Food',
      planned: 1000,
      spent: 700,
      difference: 300,
      percentUsed: 70,
      status: 'ok',
      hasActivity: true,
    });
    expect(summary.rows.find((r) => r.category === 'Bank Fees')).toEqual({
      category: 'Bank Fees',
      planned: 100,
      spent: 30,
      difference: 70,
      percentUsed: 30,
      status: 'ok',
      hasActivity: true,
    });
    expect(summary.rows.find((r) => r.category === 'Reconciliation Adjustment')).toBeUndefined();
    expect(summary.totalSpent).toBe(730);
    expect(summary.totalPlanned).toBe(1600);
    expect(summary.totalDifference).toBe(870);
  });

  it('marks fully refunded categories ok with zero percent and keeps activity true', () => {
    const categories = [cat('Food', { id: 'cat-food', sortOrder: 1 })];
    const targets = [target('Food', '2026-12', 1000)];
    const txs = [
      tx({ date: '2026-12-01', type: 'expense', amount: 200, category: 'Food', categoryId: 'cat-food' }),
      tx({
        date: '2026-12-02',
        type: 'expense',
        entryKind: 'refund',
        amount: 300,
        category: 'Food',
        categoryId: 'cat-food',
        toAccount: 'bank',
      }),
    ];
    const summary = buildBudgetProgress(txs, categories, targets, '2026-12');
    const food = summary.rows[0];
    expect(food).toEqual({
      category: 'Food',
      planned: 1000,
      spent: -100,
      difference: 1100,
      percentUsed: 0,
      status: 'ok',
      hasActivity: true,
    });
  });

  it('falls back to target.category when target.categoryId is unmatched', () => {
    const categories = [cat('Food', { id: 'cat-food', sortOrder: 1 })];
    const targets = [
      target('Food', '2026-12', 300, { categoryId: 'missing-category' }),
    ];
    const summary = buildBudgetProgress([], categories, targets, '2026-12');
    expect(summary.rows[0].planned).toBe(300);
  });

  it('lets a legacy monthly override beat a categoryId-linked global default', () => {
    const categories = [cat('Food', { id: 'cat-food', sortOrder: 1 })];
    const targets: BudgetTarget[] = [
      target('Food', null, 777, {
        id: 'bt-global-linked',
        categoryId: 'cat-food',
        updatedAt: 500,
      }),
      target('Food', '2026-12', 111, {
        id: 'bt-month-legacy',
        categoryId: null,
        updatedAt: 100,
      }),
    ];
    const summary = buildBudgetProgress([], categories, targets, '2026-12');
    expect(summary.rows[0].planned).toBe(111);
  });

  it('lets a categoryId-linked target beat a newer legacy name-only target in the same scope', () => {
    const categories = [cat('Food', { id: 'cat-food', sortOrder: 1 })];

    const globalSummary = buildBudgetProgress([], categories, [
      target('Food', null, 300, {
        id: 'bt-global-linked',
        categoryId: 'cat-food',
        updatedAt: 100,
      }),
      target('Food', null, 999, {
        id: 'bt-global-legacy-newer',
        categoryId: null,
        updatedAt: 900,
      }),
    ], '2026-12');
    expect(globalSummary.rows[0].planned).toBe(300);

    const monthlySummary = buildBudgetProgress([], categories, [
      target('Food', '2026-12', 320, {
        id: 'bt-month-linked',
        categoryId: 'cat-food',
        updatedAt: 100,
      }),
      target('Food', '2026-12', 999, {
        id: 'bt-month-legacy-newer',
        categoryId: null,
        updatedAt: 900,
      }),
    ], '2026-12');
    expect(monthlySummary.rows[0].planned).toBe(320);
  });
});

describe('budget target resolution, previous-month copy, and pacing helpers', () => {
  const categories: Category[] = [
    cat('Food', { id: 'cat-food', sortOrder: 1 }),
    cat('Utilities', { id: 'cat-utilities', sortOrder: 2 }),
    cat('Transport', { id: 'cat-transport', sortOrder: 3 }),
  ];

  it('resolves default, override, and not-set sources with existing precedence', () => {
    const targets: BudgetTarget[] = [
      target('Food', null, 1000, { categoryId: 'cat-food', updatedAt: 1 }),
      target('Food', '2026-12', 1500, { id: 'bt-food-dec', categoryId: 'cat-food', updatedAt: 2 }),
      target('Utilities', null, 2000, { categoryId: 'cat-utilities', updatedAt: 1 }),
      target('Transport', '2026-11', 500, { id: 'bt-transport-nov' }),
    ];
    const resolved = resolveBudgetTargetsForMonth(categories, targets, '2026-12');
    expect(resolved.get('Food')).toMatchObject({
      source: 'override',
      effectiveAmount: 1500,
      defaultAmount: 1000,
      monthOverrideAmount: 1500,
    });
    expect(resolved.get('Utilities')).toMatchObject({
      source: 'default',
      effectiveAmount: 2000,
      defaultAmount: 2000,
      monthOverrideAmount: null,
    });
    expect(resolved.get('Transport')).toMatchObject({
      source: 'not-set',
      effectiveAmount: 0,
      defaultAmount: null,
      monthOverrideAmount: null,
    });
  });

  it('copies previous calendar month effective targets across a year boundary', () => {
    expect(getPreviousMonthKey('2026-01')).toBe('2025-12');
    expect(getPreviousMonthKey('2026-12')).toBe('2026-11');

    const targets: BudgetTarget[] = [
      target('Food', null, 800, { categoryId: 'cat-food' }),
      target('Food', '2025-12', 900, { id: 'bt-food-dec25', categoryId: 'cat-food' }),
      target('Utilities', null, 1000, { categoryId: 'cat-utilities' }),
      target('Transport', '2025-12', 400, { id: 'bt-transport-dec25' }),
      target('Transport', '2026-01', 700, { id: 'bt-transport-jan26' }),
    ];
    const previous = getPreviousMonthEffectiveTargets(categories, targets, '2026-01');
    expect(previous.get('Food')).toBe(900); // previous month override wins
    expect(previous.get('Utilities')).toBe(1000); // global default inherits
    expect(previous.get('Transport')).toBe(400); // current month override ignored
  });

  it('parses blank/zero drafts and rejects negative/non-finite input', () => {
    expect(parseBudgetTargetInput('')).toEqual({ valid: true, amount: 0 });
    expect(parseBudgetTargetInput('   ')).toEqual({ valid: true, amount: 0 });
    expect(parseBudgetTargetInput('0')).toEqual({ valid: true, amount: 0 });
    expect(parseBudgetTargetInput('12.3')).toEqual({ valid: true, amount: 12.3 });
    expect(parseBudgetTargetInput('-5').valid).toBe(false);
    expect(parseBudgetTargetInput('abc').valid).toBe(false);
    expect(parseBudgetTargetInput('Infinity').valid).toBe(false);
  });

  it('computes month pacing for current, last-day, leap, past, future, and year-boundary dates', () => {
    expect(getMonthPacing('2026-12', '2026-12-10')).toEqual({
      isCurrentMonth: true,
      dayOfMonth: 10,
      daysInMonth: 31,
      daysRemaining: 22,
    });
    expect(getMonthPacing('2026-12', '2026-12-31')).toEqual({
      isCurrentMonth: true,
      dayOfMonth: 31,
      daysInMonth: 31,
      daysRemaining: 1,
    });
    expect(getMonthPacing('2028-02', '2028-02-29')).toEqual({
      isCurrentMonth: true,
      dayOfMonth: 29,
      daysInMonth: 29,
      daysRemaining: 1,
    });
    expect(getMonthPacing('2026-11', '2026-12-10')).toEqual({
      isCurrentMonth: false,
      dayOfMonth: 0,
      daysInMonth: 30,
      daysRemaining: 0,
    });
    expect(getMonthPacing('2027-01', '2026-12-30')).toEqual({
      isCurrentMonth: false,
      dayOfMonth: 0,
      daysInMonth: 31,
      daysRemaining: 0,
    });
    expect(getMonthPacing('2027-01', '2027-01-01')).toEqual({
      isCurrentMonth: true,
      dayOfMonth: 1,
      daysInMonth: 31,
      daysRemaining: 31,
    });
  });

  it('computes daily allowance and current-month pacing notes with masking', () => {
    expect(getDailyAllowance(1000, 10)).toBe(100);
    expect(getDailyAllowance(1000, 0)).toBe(0);
    expect(getDailyAllowance(0, 10)).toBe(0);

    expect(
      getBudgetPacingNote({
        remaining: 1100,
        monthStr: '2026-12',
        todayIso: '2026-12-10',
      })
    ).toBe('· ₱50.00/day left for 22 days');
    expect(
      getBudgetPacingNote({
        remaining: 50,
        monthStr: '2026-12',
        todayIso: '2026-12-31',
      })
    ).toBe('· ₱50.00/day left for 1 day');
    expect(
      getBudgetPacingNote({
        remaining: 1100,
        monthStr: '2026-12',
        todayIso: '2026-12-10',
        hideAmounts: true,
      })
    ).toBe('· ****/day left for 22 days');
    expect(
      getBudgetPacingNote({
        remaining: 0,
        monthStr: '2026-12',
        todayIso: '2026-12-10',
      })
    ).toBeNull();
    expect(
      getBudgetPacingNote({
        remaining: 500,
        monthStr: '2026-11',
        todayIso: '2026-12-10',
      })
    ).toBeNull();
    expect(
      getBudgetPacingNote({
        remaining: 500,
        monthStr: '2027-01',
        todayIso: '2026-12-10',
      })
    ).toBeNull();
  });
});

describe('budget save status and scoped target selection helpers', () => {
  it('formats single-scope and combined save status messages accurately', () => {
    expect(
      formatBudgetSaveMessage([{ scope: 'month', count: 2 }], 'December 2026')
    ).toBe('Saved 2 budget targets for December 2026.');
    expect(
      formatBudgetSaveMessage([{ scope: 'month', count: 1 }], 'December 2026')
    ).toBe('Saved 1 budget target for December 2026.');
    expect(
      formatBudgetSaveMessage([{ scope: 'default', count: 1 }], 'December 2026')
    ).toBe('Saved 1 monthly default target.');
    expect(
      formatBudgetSaveMessage([{ scope: 'default', count: 3 }], 'December 2026')
    ).toBe('Saved 3 monthly default targets.');
    expect(
      formatBudgetSaveMessage(
        [
          { scope: 'month', count: 2 },
          { scope: 'default', count: 1 },
        ],
        'December 2026'
      )
    ).toBe('Saved 2 budget targets for December 2026 and 1 monthly default target.');
  });

  it('selects the winning row per scope with categoryId precedence and latest updatedAt', () => {
    const categories = [cat('Food', { id: 'cat-food' })];
    const targets: BudgetTarget[] = [
      target('Food', null, 100, { id: 'legacy-global', updatedAt: 99 }),
      target('Food', null, 200, {
        id: 'linked-global',
        categoryId: 'cat-food',
        updatedAt: 1,
      }),
      target('Food', '2026-12', 300, { id: 'legacy-month', updatedAt: 99 }),
      target('Food', '2026-12', 400, {
        id: 'linked-month',
        categoryId: 'cat-food',
        updatedAt: 1,
      }),
    ];
    expect(selectBudgetTargetForScope(categories, targets, 'Food', '2026-12')?.id).toBe(
      'linked-month'
    );
    expect(selectBudgetTargetForScope(categories, targets, 'Food', null)?.id).toBe(
      'linked-global'
    );
    expect(selectBudgetTargetForScope(categories, targets, 'Food', '2026-11')).toBeNull();
  });
});

describe('retention budget helpers', () => {
  it('builds an aggregate current-month pacing line and masks amounts', () => {
    expect(
      getAggregatePacingLine({
        remaining: 500,
        monthStr: '2026-12',
        todayIso: '2026-12-21',
      })
    ).toBe('≈ ₱45.45/day left for 11 days');
    expect(
      getAggregatePacingLine({
        remaining: 500,
        monthStr: '2026-12',
        todayIso: '2026-12-31',
      })
    ).toBe('≈ ₱500.00/day left for 1 day');
    expect(
      getAggregatePacingLine({
        remaining: 500,
        monthStr: '2026-12',
        todayIso: '2026-12-21',
        hideAmounts: true,
      })
    ).toBe('≈ ****/day left for 11 days');
    expect(
      getAggregatePacingLine({
        remaining: 500,
        monthStr: '2026-11',
        todayIso: '2026-12-21',
      })
    ).toBeNull();
    expect(
      getAggregatePacingLine({
        remaining: 0,
        monthStr: '2026-12',
        todayIso: '2026-12-21',
      })
    ).toBeNull();
  });

  it('computes previous-month spending with refund/fee/categoryId semantics across year boundaries', () => {
    const categories = [
      cat('Food', { id: 'cat-food' }),
      cat('Bank Fees', { id: 'cat-fees' }),
      cat('Renamed Dining', { id: 'cat-dining' }),
    ];
    const txs: Transaction[] = [
      tx({ date: '2025-12-02', type: 'expense', amount: 100, category: 'Old Food', categoryId: 'cat-food' }),
      tx({ date: '2025-12-03', type: 'expense', amount: 25, category: 'Food', categoryId: 'cat-food', entryKind: 'refund' }),
      tx({
        date: '2025-12-04',
        type: 'transaction',
        amount: 500,
        category: 'Transfer',
        fromAccount: 'a',
        toAccount: 'b',
        feeAmount: 15,
        feeCategory: 'Bank Fees',
        feeCategoryId: 'cat-fees',
      }),
      tx({ date: '2025-12-05', type: 'expense', amount: 999, category: 'Food', entryKind: 'reconciliation_adjustment' }),
      tx({ date: '2026-01-01', type: 'expense', amount: 200, category: 'Food', categoryId: 'cat-food' }),
    ];
    const spending = getPreviousMonthSpendingByCategory(txs, categories, '2026-01');
    expect(spending.get('Food')).toBe(75);
    expect(spending.get('Bank Fees')).toBe(15);
    expect(spending.get('Renamed Dining')).toBeUndefined();
    expect(
      hasPreviousMonthBudgetHistory(categories, [], txs, '2026-01')
    ).toBe(true);
    expect(
      hasPreviousMonthBudgetHistory(
        categories,
        [target('Food', '2025-12', 500)],
        [],
        '2026-01'
      )
    ).toBe(true);
    expect(hasPreviousMonthBudgetHistory(categories, [], [], '2026-01')).toBe(false);
  });
});
