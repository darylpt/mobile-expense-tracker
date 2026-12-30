import type { Account, Category, TransactionTemplate } from '@/types';
import {
  formatTemplateScheduleSummary,
  inspectTemplateReferences,
  normalizeTemplateNameKey,
  normalizeTemplateSchedule,
  normalizeTransactionTemplate,
  templateToQuickAddForm,
  validateTemplateSchedule,
  validateTransactionTemplate,
} from './templates';

const accounts: Account[] = [
  {
    id: 'acct-checking',
    name: 'BPI Checking',
    startingBalance: 0,
    accountClass: 'asset',
    accountType: 'bank',
    archived: false,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acct-gcash',
    name: 'GCash Wallet',
    startingBalance: 0,
    accountClass: 'asset',
    accountType: 'ewallet',
    archived: false,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acct-old',
    name: 'Old GoTyme Wallet',
    startingBalance: 0,
    accountClass: 'asset',
    accountType: 'bank',
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
];

const categories: Category[] = [
  { id: 'cat-util', name: 'Utilities (Renamed)', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-food', name: 'Food & Dining', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-fees', name: 'Bank Fees', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-salary', name: 'Salary', type: 'income', createdAt: 1, updatedAt: 1 },
];

function template(overrides: Partial<TransactionTemplate> = {}): TransactionTemplate {
  return {
    id: 'tpl-1',
    name: 'Internet Bill',
    type: 'expense',
    entryKind: 'standard',
    amount: 1699,
    category: 'Utilities (Renamed)',
    categoryId: 'cat-util',
    fromAccount: 'acct-checking',
    toAccount: null,
    description: '',
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    schedule: null,
    sortOrder: 0,
    createdAt: 10,
    updatedAt: 20,
    ...overrides,
  };
}

describe('templates helpers', () => {
  test('normalizeTemplateNameKey applies NFKC, collapse and lowercase', () => {
    expect(normalizeTemplateNameKey('  Ｍorning\u00a0  Coffee  ')).toBe('morning coffee');
    expect(normalizeTemplateNameKey('MORNING   COFFEE')).toBe('morning coffee');
  });

  test('normalizeTemplateSchedule handles monthly, last-day and semi-monthly defaults', () => {
    expect(
      normalizeTemplateSchedule({
        cadence: 'monthly',
        dayOfMonth: 15,
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toEqual({
      cadence: 'monthly',
      dayOfMonth: 15,
      isLastDay: false,
      semiMonthlyDays: null,
      anchorDate: '2026-01-01',
      active: true,
    });
    expect(
      normalizeTemplateSchedule({
        cadence: 'monthly',
        isLastDay: true,
        anchorDate: '2026-01-01',
        active: false,
      }),
    ).toMatchObject({
      cadence: 'monthly',
      dayOfMonth: null,
      isLastDay: true,
      active: false,
    });
    expect(
      normalizeTemplateSchedule({
        cadence: 'semi_monthly',
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toMatchObject({ semiMonthlyDays: '15_and_last' });
    expect(normalizeTemplateSchedule({ cadence: 'daily', anchorDate: '2026-01-01', active: true })).toBeNull();
    expect(normalizeTemplateSchedule({ cadence: 'monthly', dayOfMonth: 0, anchorDate: '2026-01-01', active: true })).toBeNull();
    expect(normalizeTemplateSchedule({ cadence: 'monthly', dayOfMonth: 15, anchorDate: '2026-02-30', active: true })).toBeNull();
  });

  test('validateTemplateSchedule checks cadence, anchor and day bounds', () => {
    expect(validateTemplateSchedule(null)).toBeNull();
    expect(
      validateTemplateSchedule({
        cadence: 'monthly',
        dayOfMonth: 31,
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toBeNull();
    expect(
      validateTemplateSchedule({
        cadence: 'monthly',
        dayOfMonth: 32,
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toMatch(/day/i);
    expect(
      validateTemplateSchedule({
        cadence: 'monthly',
        dayOfMonth: 15,
        anchorDate: 'bad',
        active: true,
      }),
    ).toMatch(/anchor/i);
    expect(
      validateTemplateSchedule({
        cadence: 'semi_monthly',
        semiMonthlyDays: '1_and_15',
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toBeNull();
  });

  test('normalizeTransactionTemplate enforces Phase 3 parity and quantizes money', () => {
    const refund = normalizeTransactionTemplate({
      id: 'tpl-refund',
      name: '  Meal Reimb  ',
      type: 'income',
      entryKind: 'refund',
      amount: 123.456,
      category: 'Food & Dining',
      fromAccount: 'acct-checking',
      toAccount: 'acct-gcash',
      feeAmount: 15.555,
      feeCategory: 'Bank Fees',
      feeCategoryId: 'cat-fees',
      description: '  lunch  ',
      schedule: null,
      createdAt: 1,
      updatedAt: 2,
    });
    expect(refund).toMatchObject({
      name: 'Meal Reimb',
      type: 'expense',
      entryKind: 'refund',
      amount: 123.46,
      fromAccount: null,
      toAccount: 'acct-gcash',
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      description: 'lunch',
    });

    const expense = normalizeTransactionTemplate({
      id: 'tpl-expense',
      name: 'Coffee',
      type: 'expense',
      entryKind: 'standard',
      amount: 0,
      category: 'Food & Dining',
      fromAccount: 'acct-checking',
      toAccount: 'acct-gcash',
      feeAmount: 10,
      feeCategory: 'Bank Fees',
      feeCategoryId: 'cat-fees',
    });
    expect(expense.amount).toBeNull();
    expect(expense.toAccount).toBeNull();
    expect(expense.feeAmount).toBe(0);
    expect(expense.feeCategory).toBeNull();
    expect(expense.feeCategoryId).toBeNull();

    const transfer = normalizeTransactionTemplate({
      id: 'tpl-transfer',
      name: 'Top Up',
      type: 'transaction',
      entryKind: 'standard',
      amount: 5000,
      category: 'Moving Money',
      fromAccount: 'acct-checking',
      toAccount: 'acct-gcash',
      feeAmount: 15,
      feeCategory: '',
      feeCategoryId: 'cat-fees',
    });
    expect(transfer.feeAmount).toBe(15);
    expect(transfer.feeCategory).toBe('Bank Fees');
    expect(transfer.feeCategoryId).toBe('cat-fees');
  });

  test('validateTransactionTemplate enforces name uniqueness, bounds and account slots', () => {
    const existing = [{ id: 'tpl-existing', name: 'Morning  Coffee' }];
    expect(
      validateTransactionTemplate(
        { ...template(), name: '  morning coffee ', id: 'tpl-new' },
        existing,
      ),
    ).toBe('A template with this name already exists.');
    expect(
      validateTransactionTemplate(
        { ...template(), name: 'Morning Coffee', id: 'tpl-existing' },
        existing,
      ),
    ).toBeNull();
    expect(validateTransactionTemplate({ ...template(), name: '   ' })).toBe('Template name is required.');
    expect(validateTransactionTemplate({ ...template(), name: 'x'.repeat(41) })).toMatch(/40/);
    expect(validateTransactionTemplate({ ...template(), amount: -1 })).toMatch(/amount/i);
    expect(validateTransactionTemplate({ ...template(), amount: 10_000_000_000_000 })).toMatch(/amount/i);
    expect(validateTransactionTemplate({ ...template(), category: '' })).toMatch(/category/i);
    expect(validateTransactionTemplate({ ...template(), description: 'x'.repeat(161) })).toMatch(/160/);
    expect(
      validateTransactionTemplate({
        ...template(),
        type: 'expense',
        entryKind: 'refund',
        fromAccount: 'acct-checking',
        toAccount: 'acct-gcash',
      }),
    ).toMatch(/source account/i);
    expect(
      validateTransactionTemplate({
        ...template(),
        type: 'expense',
        entryKind: 'standard',
        fromAccount: 'acct-checking',
        toAccount: 'acct-gcash',
      }),
    ).toMatch(/destination account/i);
    expect(
      validateTransactionTemplate({
        ...template(),
        type: 'transaction',
        fromAccount: 'acct-checking',
        toAccount: 'acct-checking',
      }),
    ).toMatch(/differ/i);
    expect(
      validateTransactionTemplate({
        ...template(),
        type: 'transaction',
        fromAccount: 'acct-checking',
        toAccount: 'acct-gcash',
        feeAmount: 15,
      }),
    ).toBeNull();
    expect(
      validateTransactionTemplate({
        ...template(),
        type: 'income',
        fromAccount: 'acct-checking',
        toAccount: 'acct-gcash',
      }),
    ).toMatch(/source account/i);
    expect(
      validateTransactionTemplate({
        ...template(),
        schedule: {
          cadence: 'monthly',
          dayOfMonth: 0,
          anchorDate: '2026-01-01',
          active: true,
        },
      }),
    ).toMatch(/day/i);
  });

  test('inspectTemplateReferences resolves categoryId first then name fallback', () => {
    const renamed = inspectTemplateReferences(
      template({ category: 'Utilities', categoryId: 'cat-util' }),
      accounts,
      categories,
    );
    expect(renamed.categoryState).toBe('ok');
    expect(renamed.resolvedCategoryName).toBe('Utilities (Renamed)');
    expect(renamed.hasBrokenReferences).toBe(false);

    const byName = inspectTemplateReferences(
      template({ category: 'Food & Dining', categoryId: null }),
      accounts,
      categories,
    );
    expect(byName.categoryState).toBe('ok');
    expect(byName.resolvedCategoryName).toBe('Food & Dining');

    const broken = inspectTemplateReferences(
      template({
        fromAccount: 'acct-old',
        toAccount: 'acct-missing',
        category: 'Deleted',
        categoryId: 'missing-cat',
      }),
      accounts,
      categories,
    );
    expect(broken.fromAccountState).toBe('archived');
    expect(broken.toAccountState).toBe('missing');
    expect(broken.categoryState).toBe('missing');
    expect(broken.archivedAccountNames).toEqual(['Old GoTyme Wallet']);
    expect(broken.hasBrokenReferences).toBe(true);
  });

  test('templateToQuickAddForm clears broken refs with recovery alerts', () => {
    const archived = templateToQuickAddForm(
      template({ fromAccount: 'acct-old' }),
      '2026-12-30',
      accounts,
      categories,
    );
    expect(archived.form.fromAccount).toBe('');
    expect(archived.form.category).toBe('Utilities (Renamed)');
    expect(archived.alertMessage).toBe(
      '“Old GoTyme Wallet” is archived. Choose an active account below, or update this template in Settings.',
    );

    const missingCat = templateToQuickAddForm(
      template({ category: 'Removed', categoryId: 'gone', amount: null }),
      '2026-12-30',
      accounts,
      categories,
    );
    expect(missingCat.form.category).toBe('');
    expect(missingCat.form.amount).toBe('');
    expect(missingCat.alertMessage).toBe(
      'This template’s category was removed. Choose a category below.',
    );

    const transfer = templateToQuickAddForm(
      template({
        type: 'transaction',
        category: 'Bank Fees',
        categoryId: 'cat-fees',
        fromAccount: 'acct-checking',
        toAccount: 'acct-gcash',
        amount: 5000,
        feeAmount: 15,
        feeCategory: 'Bank Fees',
        feeCategoryId: 'cat-fees',
      }),
      '2026-12-30',
      accounts,
      categories,
    );
    expect(transfer.form).toMatchObject({
      amount: '5000',
      date: '2026-12-30',
      type: 'transaction',
      fromAccount: 'acct-checking',
      toAccount: 'acct-gcash',
      feeEnabled: 'true',
      feeAmount: '15',
      feeCategory: 'Bank Fees',
    });
    expect(transfer.alertMessage).toBeNull();
  });

  test('formatTemplateScheduleSummary formats every cadence and paused state', () => {
    expect(formatTemplateScheduleSummary(null)).toBe('No reminder');
    expect(
      formatTemplateScheduleSummary({
        cadence: 'monthly',
        dayOfMonth: 15,
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toBe('Monthly · 15th');
    expect(
      formatTemplateScheduleSummary({
        cadence: 'monthly',
        dayOfMonth: 1,
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toBe('Monthly · 1st');
    expect(
      formatTemplateScheduleSummary({
        cadence: 'monthly',
        isLastDay: true,
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toBe('Monthly · Last day');
    expect(
      formatTemplateScheduleSummary({
        cadence: 'semi_monthly',
        semiMonthlyDays: '15_and_last',
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toBe('Semi-monthly · 15th & last day');
    expect(
      formatTemplateScheduleSummary({
        cadence: 'semi_monthly',
        semiMonthlyDays: '1_and_15',
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toBe('Semi-monthly · 1st & 15th');
    expect(
      formatTemplateScheduleSummary({
        cadence: 'weekly',
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toBe('Weekly');
    expect(
      formatTemplateScheduleSummary({
        cadence: 'biweekly',
        anchorDate: '2026-01-01',
        active: true,
      }),
    ).toBe('Bi-weekly');
    expect(
      formatTemplateScheduleSummary({
        cadence: 'monthly',
        dayOfMonth: 15,
        anchorDate: '2026-01-01',
        active: false,
      }),
    ).toBe('Paused');
  });
});
