import type { Account, BudgetTarget, Category, Transaction } from '@/types';
import {
  LOCAL_DATASET_OWNER,
  MANAGED_STORES,
  isManagedStore,
  nextDatasetGeneration,
  normalizeAccountName,
  retainExistingAccountIds,
  retainExistingCategoryIds,
  type DatasetReplacementMarker,
} from './dataset-replacement';
import type { ParsedCsv } from './csv-import';

function account(overrides: Partial<Account> & Pick<Account, 'id' | 'name'>): Account {
  return {
    startingBalance: 0,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function parsed(overrides: Partial<ParsedCsv> = {}): ParsedCsv {
  return {
    accounts: [
      {
        id: 'parsed-cash',
        name: 'Cash',
        startingBalance: 0,
        sortOrder: 0,
        archived: false,
        createdAt: 10,
        updatedAt: 10,
      },
      {
        id: 'parsed-bank',
        name: 'Bank',
        startingBalance: 0,
        sortOrder: 1000,
        archived: false,
        createdAt: 10,
        updatedAt: 10,
      },
    ],
    categories: [],
    transactions: [
      {
        id: 'tx-1',
        amount: 100,
        date: '2026-01-05',
        type: 'transaction',
        category: 'Transfer',
        fromAccount: 'parsed-cash',
        toAccount: 'parsed-bank',
        description: 'Move money',
        createdAt: 10,
        updatedAt: 10,
      },
    ],
    errors: [],
    summary: {
      totalRows: 1,
      validRows: 1,
      errorRows: 0,
      accountCount: 2,
      categoryCount: 0,
      incomeCount: 0,
      expenseCount: 0,
      transferCount: 1,
      carryOverCount: 0,
      totalAmount: 100,
      truncated: false,
    },
    ...overrides,
  };
}

function marker(
  overrides: Partial<DatasetReplacementMarker> = {}
): DatasetReplacementMarker {
  return {
    userId: LOCAL_DATASET_OWNER,
    generation: 1,
    snapshotId: 'snapshot-1',
    status: 'applied',
    snapshot: null,
    remoteGeneration: null,
    attempts: 0,
    lastError: null,
    updatedAt: 1,
    ...overrides,
  };
}

describe('normalizeAccountName', () => {
  it('normalizes unicode, trims, collapses whitespace, and lowercases', () => {
    expect(normalizeAccountName('  ＧｏＴｙｍｅ   Sona  ')).toBe('gotyme sona');
  });
});

describe('retainExistingAccountIds', () => {
  it('keeps the id of the single existing account with the same normalized name', () => {
    const result = retainExistingAccountIds(parsed(), [
      account({ id: 'existing-cash', name: ' cash ' }),
    ]);

    expect(result.accounts.find((a) => a.name === 'Cash')?.id).toBe('existing-cash');
    expect(result.accounts.find((a) => a.name === 'Cash')?.createdAt).toBe(1);
  });

  it('remaps transaction references to retained account ids', () => {
    const result = retainExistingAccountIds(parsed(), [
      account({ id: 'existing-cash', name: 'Cash' }),
    ]);

    expect(result.transactions[0].fromAccount).toBe('existing-cash');
    expect(result.transactions[0].toAccount).toBe('parsed-bank');
  });

  it('does not match when two existing accounts share a normalized name', () => {
    const result = retainExistingAccountIds(parsed(), [
      account({ id: 'cash-a', name: 'Cash' }),
      account({ id: 'cash-b', name: 'cash ' }),
    ]);

    expect(result.accounts.find((a) => a.name === 'Cash')?.id).toBe('parsed-cash');
    expect(result.transactions[0].fromAccount).toBe('parsed-cash');
  });

  it('does not reuse one existing id for two parsed names that normalize alike', () => {
    const result = retainExistingAccountIds(
      parsed({
        accounts: [
          account({ id: 'parsed-cash', name: 'Cash', createdAt: 10, updatedAt: 10 }),
          account({ id: 'parsed-cash-upper', name: 'CASH', createdAt: 10, updatedAt: 10 }),
        ],
        transactions: [
          {
            id: 'tx-1',
            amount: 100,
            date: '2026-01-05',
            type: 'transaction',
            category: 'Transfer',
            fromAccount: 'parsed-cash',
            toAccount: 'parsed-cash-upper',
            description: 'Move money',
            createdAt: 10,
            updatedAt: 10,
          },
        ],
      }),
      [account({ id: 'existing-cash', name: ' cash ' })]
    );

    const ids = result.accounts.map((a) => a.id);
    expect(ids).toEqual(['parsed-cash', 'parsed-cash-upper']);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain('existing-cash');
    expect(result.transactions[0].fromAccount).toBe('parsed-cash');
    expect(result.transactions[0].toAccount).toBe('parsed-cash-upper');
  });

  it('leaves unmatched accounts with their parser-generated ids and canonical metadata defaults', () => {
    const result = retainExistingAccountIds(parsed(), []);
    expect(result.accounts.map((a) => a.id)).toEqual(['parsed-cash', 'parsed-bank']);
    expect(result.accounts[0]).toMatchObject({
      accountClass: 'asset',
      accountType: 'other',
      includeInSpendableTotal: true,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      archived: false,
    });
  });

  it('retains all typed metadata fields from matched existing accounts during CSV replacement', () => {
    const result = retainExistingAccountIds(parsed(), [
      account({
        id: 'existing-cash',
        name: '  cash ',
        accountClass: 'asset',
        accountType: 'custodial',
        includeInSpendableTotal: false,
        creditLimit: null,
        statementDay: null,
        paymentDueDay: null,
        rollupGroup: 'Shared Pool',
        archived: true,
      }),
      account({
        id: 'existing-bank',
        name: 'BANK',
        accountClass: 'liability',
        accountType: 'credit_card',
        includeInSpendableTotal: false,
        creditLimit: 100000,
        statementDay: 14,
        paymentDueDay: 4,
        rollupGroup: 'BPI 1145 total',
      }),
    ]);

    const cash = result.accounts.find((a) => a.name === 'Cash');
    const bank = result.accounts.find((a) => a.name === 'Bank');

    expect(cash).toMatchObject({
      id: 'existing-cash',
      accountClass: 'asset',
      accountType: 'custodial',
      includeInSpendableTotal: false,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: 'Shared Pool',
      archived: true,
    });
    expect(bank).toMatchObject({
      id: 'existing-bank',
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 100000,
      statementDay: 14,
      paymentDueDay: 4,
      rollupGroup: 'BPI 1145 total',
      archived: false,
    });
  });

  it('keeps matched archived accounts archived while new CSV accounts start active', () => {
    const result = retainExistingAccountIds(parsed(), [
      account({ id: 'existing-cash', name: 'Cash', archived: true }),
    ]);

    expect(result.accounts.find((a) => a.name === 'Cash')).toMatchObject({
      id: 'existing-cash',
      archived: true,
    });
    expect(result.accounts.find((a) => a.name === 'Bank')).toMatchObject({
      id: 'parsed-bank',
      archived: false,
    });
  });
});

describe('nextDatasetGeneration', () => {
  it('starts at 1 with no prior marker', () => {
    expect(nextDatasetGeneration(null)).toBe(1);
  });

  it('increments the prior local generation', () => {
    expect(nextDatasetGeneration(marker({ generation: 4 }))).toBe(5);
  });

  it('supersedes the remote generation after a conflict', () => {
    expect(
      nextDatasetGeneration(
        marker({ status: 'conflict', generation: 3, remoteGeneration: 9 })
      )
    ).toBe(10);
  });
});

describe('managed stores', () => {
  it('names the six replaced stores and no others', () => {
    expect([...MANAGED_STORES]).toEqual([
      'accounts',
      'categories',
      'transactions',
      'cashDenominations',
      'payouts',
      'budgetTargets',
    ]);
    expect(isManagedStore('accounts')).toBe(true);
    expect(isManagedStore('balanceSnapshots')).toBe(false);
    expect(isManagedStore('stocks')).toBe(false);
  });
});

describe('retainExistingCategoryIds', () => {
  function category(
    id: string,
    name: string,
    type: Category['type'] = 'expense',
    overrides: Partial<Category> = {}
  ): Category {
    return {
      id,
      name,
      type,
      sortOrder: 0,
      createdAt: 10,
      updatedAt: 10,
      ...overrides,
    };
  }

  function transaction(
    id: string,
    categoryId: string | null | undefined,
    categoryName = 'Food'
  ): Transaction {
    return {
      id,
      amount: 100,
      date: '2026-01-05',
      type: 'expense',
      category: categoryName,
      fromAccount: 'acct-1',
      toAccount: null,
      entryKind: 'standard',
      feeAmount: 0,
      feeCategory: null,
      categoryId,
      feeCategoryId: null,
      createdAt: 10,
      updatedAt: 10,
    };
  }

  function parsedWithCategories(
    categories: Category[],
    transactions: Transaction[],
    budgetTargets: BudgetTarget[] = []
  ) {
    return {
      accounts: [],
      categories,
      transactions,
      budgetTargets,
      errors: [],
      summary: parsed().summary,
    };
  }

  it('retains an existing category UUID on unambiguous normalized name + type and remaps references', () => {
    const parsedData = parsedWithCategories(
      [
        category('parsed-food', 'Food'),
        category('parsed-fee', 'Bank Fees'),
      ],
      [
        transaction('tx-1', 'parsed-food'),
        {
          ...transaction('tx-2', 'parsed-food'),
          type: 'transaction',
          feeAmount: 10,
          feeCategory: 'Bank Fees',
          feeCategoryId: 'parsed-fee',
        },
      ],
      [
        {
          id: 'bt-1',
          category: 'Food',
          categoryId: 'parsed-food',
          month: null,
          amount: 100,
          createdAt: 1,
          updatedAt: 1,
        },
      ]
    );

    const result = retainExistingCategoryIds(parsedData, [
      category('existing-food', '  food ', 'expense', { createdAt: 1 }),
      category('existing-fee', 'BANK FEES', 'expense', { createdAt: 2 }),
    ]);

    expect(result.categories.find((c) => c.name === 'Food')?.id).toBe('existing-food');
    expect(result.categories.find((c) => c.name === 'Food')?.createdAt).toBe(1);
    expect(result.categories.find((c) => c.name === 'Bank Fees')?.id).toBe('existing-fee');
    expect(result.transactions[0].categoryId).toBe('existing-food');
    expect(result.transactions[0].feeCategoryId).toBeNull();
    expect(result.transactions[1].categoryId).toBe('existing-food');
    expect(result.transactions[1].feeCategoryId).toBe('existing-fee');
    expect(result.budgetTargets[0].categoryId).toBe('existing-food');
  });

  it('does not match ambiguous duplicate names or mismatched types', () => {
    const parsedData = parsedWithCategories(
      [
        category('parsed-food', 'Food'),
        category('parsed-salary', 'Salary', 'income'),
        category('parsed-dupe', 'Dupe'),
      ],
      [
        transaction('tx-food', 'parsed-food'),
        { ...transaction('tx-salary', 'parsed-salary', 'Salary'), type: 'income' },
        transaction('tx-dupe', 'parsed-dupe', 'Dupe'),
      ]
    );

    const result = retainExistingCategoryIds(parsedData, [
      category('dup-a', 'Dupe'),
      category('dup-b', 'Dupe'),
      category('existing-salary-expense', 'Salary', 'expense'),
    ]);

    expect(result.categories.find((c) => c.id === 'parsed-food')?.id).toBe('parsed-food');
    expect(result.categories.find((c) => c.id === 'parsed-salary')?.id).toBe('parsed-salary');
    expect(result.categories.find((c) => c.id === 'parsed-dupe')?.id).toBe('parsed-dupe');
    expect(result.transactions.map((t) => t.categoryId)).toEqual([
      'parsed-food',
      'parsed-salary',
      'parsed-dupe',
    ]);
  });

  it('does not reuse one existing id for two parsed categories that normalize alike', () => {
    const parsedData = parsedWithCategories(
      [
        category('parsed-a', 'Food'),
        category('parsed-b', 'FOOD'),
      ],
      [transaction('tx-a', 'parsed-a'), transaction('tx-b', 'parsed-b')]
    );

    const result = retainExistingCategoryIds(parsedData, [
      category('existing-food', ' food '),
    ]);

    expect(result.categories.map((c) => c.id)).toEqual(['parsed-a', 'parsed-b']);
    expect(result.transactions.map((t) => t.categoryId)).toEqual(['parsed-a', 'parsed-b']);
  });
});
