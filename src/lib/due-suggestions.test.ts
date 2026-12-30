import type {
  Account,
  Category,
  InstallmentBill,
  OccurrenceResolution,
  PayoutPlan,
  TemplateSchedule,
  Transaction,
  TransactionTemplate,
} from '@/types';
import {
  deriveDueSuggestions,
  expandScheduleOccurrences,
  normalizeOccurrenceResolution,
  resolveEffectiveOccurrenceMap,
} from './due-suggestions';

const accounts: Account[] = [
  {
    id: 'acct-checking',
    name: 'BPI Checking',
    startingBalance: 10000,
    accountClass: 'asset',
    accountType: 'bank',
    archived: false,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acct-card',
    name: 'BPI Credit Card',
    startingBalance: 0,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    paymentDueDay: 5,
    archived: false,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acct-card-archived',
    name: 'Old Card',
    startingBalance: 0,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    paymentDueDay: 10,
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acct-card-overpaid',
    name: 'Overpaid Card',
    startingBalance: 1000,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    paymentDueDay: 5,
    archived: false,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acct-card-archived-empty',
    name: 'Archived Empty Card',
    startingBalance: -500,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    paymentDueDay: 5,
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
];

const categories: Category[] = [
  { id: 'cat-util', name: 'Utilities (Renamed)', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-fees', name: 'Bank Fees', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-salary', name: 'Salary', type: 'income', createdAt: 1, updatedAt: 1 },
  { id: 'cat-ccpay', name: 'Credit Card Payment', type: 'transaction', createdAt: 1, updatedAt: 1 },
];

function tpl(overrides: Partial<TransactionTemplate> = {}): TransactionTemplate {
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
    schedule: {
      cadence: 'monthly',
      dayOfMonth: 15,
      anchorDate: '2026-01-01',
      active: true,
    },
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function plan(overrides: Partial<PayoutPlan> = {}): PayoutPlan {
  return {
    id: 'plan-1',
    payoutDate: '2026-03-16',
    label: 'March Payday',
    incomeSources: [{ id: 'inc-1', label: 'Salary', amount: 38000 }],
    allocations: [],
    savingsSplits: [],
    transferChecklistAccountId: 'acct-checking',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function bill(overrides: Partial<InstallmentBill> = {}): InstallmentBill {
  return {
    id: 'bill-1',
    accountId: 'acct-card',
    billingDay: 15,
    purchaseDate: '2026-01-01',
    product: 'Phone',
    totalAmount: 12000,
    paidTerms: 1,
    totalTerms: 12,
    monthlyBill: 1000,
    sharedSplitRatio: 1,
    active: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function tx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 'tx-1',
    amount: 1699,
    date: '2026-03-13',
    type: 'expense',
    category: 'Utilities (Renamed)',
    categoryId: 'cat-util',
    fromAccount: 'acct-checking',
    toAccount: null,
    entryKind: 'standard',
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function schedule(overrides: Partial<TemplateSchedule>): TemplateSchedule {
  return {
    cadence: 'monthly',
    dayOfMonth: 15,
    isLastDay: false,
    semiMonthlyDays: null,
    anchorDate: '2026-01-01',
    active: true,
    ...overrides,
  };
}

describe('expandScheduleOccurrences', () => {
  test('clamps monthly day 29-31 in short and leap months', () => {
    const monthly31 = schedule({ dayOfMonth: 31 });
    expect(
      expandScheduleOccurrences(monthly31, '2026-01-01', '2026-04-30'),
    ).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
    expect(
      expandScheduleOccurrences(monthly31, '2028-02-01', '2028-02-29'),
    ).toEqual(['2028-02-29']);
    const monthly29 = schedule({ dayOfMonth: 29 });
    expect(
      expandScheduleOccurrences(monthly29, '2026-02-01', '2026-02-28'),
    ).toEqual(['2026-02-28']);
  });

  test('supports explicit last-day monthly schedules', () => {
    const lastDay = schedule({ isLastDay: true, dayOfMonth: null });
    expect(
      expandScheduleOccurrences(lastDay, '2026-02-10', '2026-03-05'),
    ).toEqual(['2026-02-28']);
    expect(
      expandScheduleOccurrences(lastDay, '2028-02-01', '2028-02-29'),
    ).toEqual(['2028-02-29']);
  });

  test('never emits occurrences before anchorDate', () => {
    const anchored = schedule({ dayOfMonth: 15, anchorDate: '2026-03-20' });
    expect(
      expandScheduleOccurrences(anchored, '2026-01-01', '2026-04-30'),
    ).toEqual(['2026-04-15']);
    const lastDayAnchored = schedule({
      isLastDay: true,
      dayOfMonth: null,
      anchorDate: '2026-03-31',
    });
    expect(
      expandScheduleOccurrences(lastDayAnchored, '2026-03-01', '2026-03-31'),
    ).toEqual(['2026-03-31']);
  });

  test('expands semi-monthly modes deterministically', () => {
    expect(
      expandScheduleOccurrences(
        schedule({ cadence: 'semi_monthly', dayOfMonth: null, semiMonthlyDays: '15_and_last' }),
        '2026-02-01',
        '2026-02-28',
      ),
    ).toEqual(['2026-02-15', '2026-02-28']);
    expect(
      expandScheduleOccurrences(
        schedule({ cadence: 'semi_monthly', dayOfMonth: null, semiMonthlyDays: '1_and_15' }),
        '2026-02-01',
        '2026-02-28',
      ),
    ).toEqual(['2026-02-01', '2026-02-15']);
  });

  test('expands weekly and biweekly cadences from anchorDate', () => {
    expect(
      expandScheduleOccurrences(
        schedule({ cadence: 'weekly', dayOfMonth: null, anchorDate: '2026-03-01' }),
        '2026-03-10',
        '2026-03-31',
      ),
    ).toEqual(['2026-03-15', '2026-03-22', '2026-03-29']);
    expect(
      expandScheduleOccurrences(
        schedule({ cadence: 'biweekly', dayOfMonth: null, anchorDate: '2026-03-01' }),
        '2026-03-01',
        '2026-04-15',
      ),
    ).toEqual(['2026-03-01', '2026-03-15', '2026-03-29', '2026-04-12']);
  });
});

describe('resolveEffectiveOccurrenceMap', () => {
  function resolution(
    id: string,
    status: 'logged' | 'skipped',
    updatedAt: number,
    overrides: Partial<OccurrenceResolution> = {},
  ): OccurrenceResolution {
    return {
      id,
      occurrenceKey: 'template:tpl-1:2026-03-15',
      sourceKind: 'template',
      sourceId: 'tpl-1',
      dueDate: '2026-03-15',
      status,
      transactionId: status === 'logged' ? `tx-${id}` : null,
      resolvedAt: updatedAt,
      createdAt: updatedAt,
      updatedAt,
      ...overrides,
    };
  }

  test('logged beats skipped regardless of timestamp', () => {
    const map = resolveEffectiveOccurrenceMap([
      resolution('a-skip', 'skipped', 999),
      resolution('b-logged', 'logged', 1),
    ]);
    expect(map.get('template:tpl-1:2026-03-15')?.id).toBe('b-logged');
  });

  test('ties break by updatedAt DESC then id ASC', () => {
    const map = resolveEffectiveOccurrenceMap([
      resolution('b', 'skipped', 50),
      resolution('c', 'skipped', 100),
      resolution('a', 'skipped', 50),
    ]);
    expect(map.get('template:tpl-1:2026-03-15')?.id).toBe('c');
    const tie = resolveEffectiveOccurrenceMap([
      resolution('b', 'skipped', 50),
      resolution('a', 'skipped', 50),
    ]);
    expect(tie.get('template:tpl-1:2026-03-15')?.id).toBe('a');
  });

  test('normalizeOccurrenceResolution canonicalizes fields and downgrades logged without a transaction id', () => {
    const normalized = normalizeOccurrenceResolution({
      id: 'res-1',
      occurrenceKey: '  ',
      sourceKind: 'liability_bill',
      sourceId: ' acct-1 ',
      dueDate: '2026-03-05',
      status: 'logged',
      transactionId: '',
      resolvedAt: 5,
      createdAt: 2,
      updatedAt: 7,
    });
    expect(normalized).toMatchObject({
      occurrenceKey: 'liability_bill:acct-1:2026-03-05',
      sourceId: 'acct-1',
      status: 'skipped',
      transactionId: null,
      resolvedAt: 5,
    });
  });

  test('normalizeOccurrenceResolution validates schema-invalid identity/date fields', () => {
    const base: OccurrenceResolution = {
      id: 'res-valid',
      occurrenceKey: 'template:tpl-1:2026-03-05',
      sourceKind: 'template',
      sourceId: 'tpl-1',
      dueDate: '2026-03-05',
      status: 'logged',
      transactionId: 'tx-1',
      resolvedAt: 5,
      createdAt: 2,
      updatedAt: 7,
    };
    expect(normalizeOccurrenceResolution(base)).toMatchObject({
      status: 'logged',
      transactionId: 'tx-1',
    });
    expect(
      normalizeOccurrenceResolution({
        ...base,
        transactionId: '   ',
      }),
    ).toMatchObject({ status: 'skipped', transactionId: null });
    expect(() =>
      normalizeOccurrenceResolution({ ...base, sourceKind: 'manual' as never }),
    ).toThrow(/source kind/i);
    expect(() =>
      normalizeOccurrenceResolution({ ...base, dueDate: '2026-02-30' }),
    ).toThrow(/due date/i);
    expect(() =>
      normalizeOccurrenceResolution({ ...base, sourceId: '   ' }),
    ).toThrow(/source id/i);
    expect(() =>
      normalizeOccurrenceResolution({ ...base, occurrenceKey: 'x'.repeat(161) }),
    ).toThrow(/160/);
  });
});

describe('deriveDueSuggestions', () => {
  test('derives templates, paydays and one liability card per billing cycle', () => {
    const templates = [
      tpl(),
      tpl({
        id: 'tpl-inactive',
        name: 'Paused Bill',
        schedule: { ...tpl().schedule!, active: false },
      }),
      tpl({
        id: 'tpl-anchored-future',
        name: 'Future Bill',
        schedule: {
          cadence: 'monthly',
          dayOfMonth: 15,
          anchorDate: '2026-03-16',
          active: true,
        },
      }),
    ];
    const bills = [
      bill(),
      bill({ id: 'bill-2', billingDay: 20, product: 'Tablet' }),
      bill({
        id: 'bill-archived',
        accountId: 'acct-card-archived',
        billingDay: 10,
        product: 'Old Phone',
      }),
    ];
    const transactions = [
      // Owed balance on the active card.
      tx({
        id: 'charge-card',
        amount: 5000,
        date: '2026-02-20',
        category: 'Utilities (Renamed)',
        fromAccount: 'acct-card',
      }),
      // Possible match for the Internet Bill occurrence (±2 days).
      tx({ id: 'matched-internet' }),
    ];

    const result = deriveDueSuggestions({
      today: '2026-03-15',
      templates,
      payoutPlans: [plan()],
      installmentBills: bills,
      accounts,
      categories,
      transactions,
      resolutions: [],
    });

    expect(result.active.map((item) => item.occurrenceKey)).toEqual([
      'liability-cycle:acct-card:2026-03',
      'liability-cycle:acct-card-archived:2026-03',
      'template:tpl-1:2026-03-15',
      'payout-payday:plan-1:2026-03-16',
    ]);
    expect(
      result.active.some((item) => item.sourceId === 'acct-card-overpaid'),
    ).toBe(false);
    expect(
      result.active.some((item) => item.sourceId === 'acct-card-archived-empty'),
    ).toBe(false);
    // Exactly one card per liability account per billing cycle.
    expect(
      result.active.filter((item) => item.sourceId === 'acct-card'),
    ).toHaveLength(1);

    const card = result.active[0];
    expect(card).toMatchObject({
      sourceKind: 'liability_bill',
      title: 'Credit Card Bill',
      dueDate: '2026-03-05',
      urgency: 'overdue',
      daysFromToday: -10,
      expectedAmount: 5000,
      type: 'transaction',
      categoryName: 'Credit Card Payment',
      toAccountId: 'acct-card',
      subtitle: 'BPI Credit Card · Includes 2 active installments',
      referenceWarning: null,
    });
    expect(card.prefill).toMatchObject({
      type: 'transaction',
      amount: '5000',
      toAccount: 'acct-card',
      date: '2026-03-15',
      category: 'Credit Card Payment',
      suggestionContext: {
        occurrenceKey: 'liability-cycle:acct-card:2026-03',
        sourceKind: 'liability_bill',
        sourceId: 'acct-card',
        title: 'Credit Card Bill',
        dueDate: '2026-03-05',
        expectedAmount: 5000,
      },
    });

    const archivedCard = result.active[1];
    expect(archivedCard).toMatchObject({
      sourceId: 'acct-card-archived',
      dueDate: '2026-03-10',
      referenceWarning: 'account_archived',
      toAccountId: null,
      expectedAmount: 1000,
    });
    expect(archivedCard.prefill.toAccount).toBe('');
    expect(archivedCard.subtitle).toBe('Old Card · Includes 1 active installment');

    const templateSuggestion = result.active[2];
    expect(templateSuggestion).toMatchObject({
      occurrenceKey: 'template:tpl-1:2026-03-15',
      sourceKind: 'template',
      title: 'Internet Bill',
      urgency: 'today',
      daysFromToday: 0,
      expectedAmount: 1699,
      categoryName: 'Utilities (Renamed)',
      subtitle: 'Utilities (Renamed) · BPI Checking',
      referenceWarning: null,
      linkedTransactionExists: false,
    });
    expect(templateSuggestion.possibleMatch).toEqual({
      transactionId: 'matched-internet',
      date: '2026-03-13',
      amount: 1699,
    });
    expect(templateSuggestion.prefill).toMatchObject({
      templateId: 'tpl-1',
      type: 'expense',
      amount: '1699',
      category: 'Utilities (Renamed)',
      fromAccount: 'acct-checking',
      toAccount: '',
      date: '2026-03-15',
      suggestionContext: {
        occurrenceKey: 'template:tpl-1:2026-03-15',
        sourceKind: 'template',
        sourceId: 'tpl-1',
        title: 'Internet Bill',
        dueDate: '2026-03-15',
        expectedAmount: 1699,
      },
    });

    const payday = result.active[3];
    expect(payday).toMatchObject({
      occurrenceKey: 'payout-payday:plan-1:2026-03-16',
      sourceKind: 'payout_payday',
      title: 'March Payday',
      urgency: 'upcoming',
      daysFromToday: 1,
      expectedAmount: 38000,
      type: 'income',
      categoryName: 'Salary',
      toAccountId: 'acct-checking',
      subtitle: 'Salary · BPI Checking',
      referenceWarning: null,
    });
    expect(payday.prefill).toMatchObject({
      type: 'income',
      amount: '38000',
      category: 'Salary',
      toAccount: 'acct-checking',
      date: '2026-03-15',
    });
    expect(payday.prefill.templateId).toBeUndefined();
  });

  test('surfaces broken template references with cleared prefill values', () => {
    const broken = tpl({
      id: 'tpl-broken',
      name: 'Old Wallet Transfer',
      type: 'transaction',
      category: 'Bank Fees',
      categoryId: 'cat-fees',
      fromAccount: 'acct-checking',
      toAccount: 'acct-missing',
      amount: 500,
      schedule: {
        cadence: 'monthly',
        dayOfMonth: 15,
        anchorDate: '2026-01-01',
        active: true,
      },
    });
    const result = deriveDueSuggestions({
      today: '2026-03-15',
      templates: [broken],
      payoutPlans: [],
      installmentBills: [],
      accounts,
      categories,
      transactions: [],
      resolutions: [],
    });
    expect(result.active[0]).toMatchObject({
      referenceWarning: 'account_missing',
      fromAccountId: 'acct-checking',
      toAccountId: null,
    });
    expect(result.active[0].prefill.toAccount).toBe('');
  });

  test('moves resolved occurrences into handled with logged > skipped and sorted by resolvedAt DESC', () => {
    const loggedKey = 'template:tpl-1:2026-03-15';
    const resolutions: OccurrenceResolution[] = [
      {
        id: 'zzz-old-skipped',
        occurrenceKey: loggedKey,
        sourceKind: 'template',
        sourceId: 'tpl-1',
        dueDate: '2026-03-15',
        status: 'skipped',
        transactionId: null,
        resolvedAt: 500,
        createdAt: 1,
        updatedAt: 900,
      },
      {
        id: 'aaa-logged',
        occurrenceKey: loggedKey,
        sourceKind: 'template',
        sourceId: 'tpl-1',
        dueDate: '2026-03-15',
        status: 'logged',
        transactionId: 'tx-link',
        resolvedAt: 400,
        createdAt: 1,
        updatedAt: 100,
      },
      {
        id: 'second-key-logged',
        occurrenceKey: 'template:tpl-2:2026-03-15',
        sourceKind: 'template',
        sourceId: 'tpl-2',
        dueDate: '2026-03-15',
        status: 'logged',
        transactionId: 'tx-missing',
        resolvedAt: 800,
        createdAt: 1,
        updatedAt: 800,
      },
    ];
    const result = deriveDueSuggestions({
      today: '2026-03-15',
      templates: [
        tpl(),
        tpl({ id: 'tpl-2', name: 'Second Bill' }),
      ],
      payoutPlans: [],
      installmentBills: [],
      accounts,
      categories,
      transactions: [tx({ id: 'tx-link' })],
      resolutions,
    });

    expect(result.active).toEqual([]);
    expect(result.handled.map((item) => item.occurrenceKey)).toEqual([
      'template:tpl-2:2026-03-15',
      'template:tpl-1:2026-03-15',
    ]);
    const first = result.handled[0];
    expect(first.resolution?.status).toBe('logged');
    expect(first.linkedTransactionExists).toBe(false);
    expect(first.possibleMatch).toBeNull();
    const second = result.handled[1];
    expect(second.resolution?.id).toBe('aaa-logged');
    expect(second.linkedTransactionExists).toBe(true);
    expect(second.possibleMatch).toBeNull();
  });

  test('ignores zero-income payout plans and payout dates outside the window', () => {
    const result = deriveDueSuggestions({
      today: '2026-03-15',
      templates: [],
      payoutPlans: [
        plan({ id: 'plan-zero', incomeSources: [{ id: 'x', label: 'Nothing', amount: 0 }] }),
        plan({ id: 'plan-far', payoutDate: '2026-04-30' }),
      ],
      installmentBills: [],
      accounts,
      categories,
      transactions: [],
      resolutions: [],
    });
    expect(result.active).toEqual([]);
    expect(result.handled).toEqual([]);
  });

  test('computes year-boundary urgency and possible matches across Dec/Jan', () => {
    const jan2Template = tpl({
      id: 'tpl-jan2',
      name: 'January 2 Bill',
      schedule: {
        cadence: 'monthly',
        dayOfMonth: 2,
        anchorDate: '2026-12-01',
        active: true,
      },
    });
    const upcoming = deriveDueSuggestions({
      today: '2026-12-30',
      templates: [jan2Template],
      payoutPlans: [],
      installmentBills: [],
      accounts,
      categories,
      transactions: [],
      resolutions: [],
    });
    expect(upcoming.active).toHaveLength(1);
    expect(upcoming.active[0]).toMatchObject({
      occurrenceKey: 'template:tpl-jan2:2027-01-02',
      urgency: 'upcoming',
      daysFromToday: 3,
    });

    const jan1Template = tpl({
      id: 'tpl-jan1',
      name: 'New Year Bill',
      schedule: {
        cadence: 'monthly',
        dayOfMonth: 1,
        anchorDate: '2026-12-01',
        active: true,
      },
    });
    const acrossYear = deriveDueSuggestions({
      today: '2026-12-30',
      templates: [jan1Template],
      payoutPlans: [],
      installmentBills: [],
      accounts,
      categories,
      transactions: [
        tx({
          id: 'tx-newyear-eve',
          amount: 1699,
          date: '2026-12-31',
          category: 'Utilities (Renamed)',
          categoryId: 'cat-util',
          fromAccount: 'acct-checking',
        }),
      ],
      resolutions: [],
    });
    const jan1 = acrossYear.active.find(
      (item) => item.occurrenceKey === 'template:tpl-jan1:2027-01-01',
    )!;
    expect(jan1).toMatchObject({ urgency: 'upcoming', daysFromToday: 2 });
    expect(jan1.possibleMatch).toEqual({
      transactionId: 'tx-newyear-eve',
      date: '2026-12-31',
      amount: 1699,
    });

    const noMatch = deriveDueSuggestions({
      today: '2026-12-30',
      templates: [jan1Template],
      payoutPlans: [],
      installmentBills: [],
      accounts,
      categories,
      transactions: [
        tx({
          id: 'tx-jan5',
          amount: 1699,
          date: '2027-01-05',
          category: 'Utilities (Renamed)',
          categoryId: 'cat-util',
          fromAccount: 'acct-checking',
        }),
      ],
      resolutions: [],
    });
    expect(noMatch.active[0].possibleMatch).toBeNull();
  });

  test('liability possible matches only accept payments into the card, not charges', () => {
    const chargeOnly = deriveDueSuggestions({
      today: '2026-03-15',
      templates: [],
      payoutPlans: [],
      installmentBills: [],
      accounts,
      categories,
      transactions: [
        tx({
          id: 'tx-card-charge',
          amount: 5000,
          date: '2026-03-03',
          type: 'expense',
          category: 'Utilities (Renamed)',
          categoryId: 'cat-util',
          fromAccount: 'acct-card',
          toAccount: null,
        }),
      ],
      resolutions: [],
    });
    const chargeSuggestion = chargeOnly.active.find(
      (item) => item.occurrenceKey === 'liability-cycle:acct-card:2026-03',
    )!;
    expect(chargeSuggestion.expectedAmount).toBe(5000);
    expect(chargeSuggestion.possibleMatch).toBeNull();

    const accountsWithOwedCard = accounts.map((account) =>
      account.id === 'acct-card'
        ? { ...account, startingBalance: -10000 }
        : account,
    );
    const payment = deriveDueSuggestions({
      today: '2026-03-15',
      templates: [],
      payoutPlans: [],
      installmentBills: [],
      accounts: accountsWithOwedCard,
      categories,
      transactions: [
        tx({
          id: 'tx-card-payment',
          amount: 5000,
          date: '2026-03-03',
          type: 'transaction',
          category: 'Credit Card Payment',
          categoryId: 'cat-ccpay',
          fromAccount: 'acct-checking',
          toAccount: 'acct-card',
          entryKind: 'standard',
          feeAmount: 0,
        }),
      ],
      resolutions: [],
    });
    const paymentSuggestion = payment.active.find(
      (item) => item.occurrenceKey === 'liability-cycle:acct-card:2026-03',
    )!;
    expect(paymentSuggestion.expectedAmount).toBe(5000);
    expect(paymentSuggestion.possibleMatch).toEqual({
      transactionId: 'tx-card-payment',
      date: '2026-03-03',
      amount: 5000,
    });
  });
});
