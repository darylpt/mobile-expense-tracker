// ============================================================
// reconciliation.test.ts — Tests for calculateExpectedBalances
// ============================================================

import {
  calculateExpectedBalances,
  calculateReconciliationDiff,
  isCashAccount,
} from './reconciliation';
import { tx } from './test-utils';
import type { Account, Transaction } from '@/types';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ACCOUNTS: Account[] = [
  { id: 'gotyme', name: 'GoTyme', startingBalance: 0, createdAt: 0, updatedAt: 0 },
  { id: 'cash', name: 'Cash', startingBalance: 0, createdAt: 0, updatedAt: 0 },
  { id: 'gcash', name: 'Gcash', startingBalance: 0, createdAt: 0, updatedAt: 0 },
  { id: 'landbank', name: 'Landbank', startingBalance: 0, createdAt: 0, updatedAt: 0 },
  { id: 'dragonfi', name: 'DragonFi', startingBalance: 0, createdAt: 0, updatedAt: 0 },
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('calculateExpectedBalances', () => {
  it('returns startingBalance for all accounts when there are no transactions', () => {
    const result = calculateExpectedBalances([], ACCOUNTS, '2026-06-28');
    expect(result).toHaveLength(ACCOUNTS.length);
    for (const row of result) {
      expect(row.expected).toBe(0);
    }
  });

  it('accounts with non-zero starting balance show that balance with no transactions', () => {
    const accts: Account[] = [
      { id: 'gotyme', name: 'GoTyme', startingBalance: 5000, createdAt: 0, updatedAt: 0 },
      { id: 'cash', name: 'Cash', startingBalance: 0, createdAt: 0, updatedAt: 0 },
    ];
    const result = calculateExpectedBalances([], accts, '2026-06-28');
    expect(result).toHaveLength(2);
    expect(result.find((r) => r.accountId === 'gotyme')!.expected).toBe(5000);
    expect(result.find((r) => r.accountId === 'cash')!.expected).toBe(0);
  });

  it('single income to an account', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 45000, toAccount: 'gotyme' }),
    ];
    const result = calculateExpectedBalances(txs, ACCOUNTS, '2026-06-28');
    expect(result.find((r) => r.accountId === 'gotyme')!.expected).toBe(45000);
    // Other accounts should be 0
    expect(result.find((r) => r.accountId === 'cash')!.expected).toBe(0);
  });

  it('expense from an account reduces its expected balance', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'expense', amount: 500, fromAccount: 'cash' }),
    ];
    const result = calculateExpectedBalances(txs, ACCOUNTS, '2026-06-28');
    expect(result.find((r) => r.accountId === 'cash')!.expected).toBe(-500);
  });

  it('expense with toAccount credits the destination', () => {
    const txs: Transaction[] = [
      tx({
        date: '2026-06-01',
        type: 'expense',
        amount: 1500,
        fromAccount: 'gotyme',
        toAccount: 'dragonfi',
      }),
    ];
    const result = calculateExpectedBalances(txs, ACCOUNTS, '2026-06-28');
    expect(result.find((r) => r.accountId === 'gotyme')!.expected).toBe(-1500);
    expect(result.find((r) => r.accountId === 'dragonfi')!.expected).toBe(1500);
  });

  it('internal transfer debits source and credits destination', () => {
    const txs: Transaction[] = [
      tx({
        date: '2026-06-01',
        type: 'transaction',
        amount: 5000,
        fromAccount: 'gotyme',
        toAccount: 'landbank',
      }),
    ];
    const result = calculateExpectedBalances(txs, ACCOUNTS, '2026-06-28');
    expect(result.find((r) => r.accountId === 'gotyme')!.expected).toBe(-5000);
    expect(result.find((r) => r.accountId === 'landbank')!.expected).toBe(5000);
  });

  it('multiple transaction types compound correctly', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 45000, toAccount: 'gotyme' }),
      tx({ date: '2026-06-02', type: 'expense', amount: 200, fromAccount: 'gcash' }),
      tx({
        date: '2026-06-05',
        type: 'expense',
        amount: 1500,
        fromAccount: 'gotyme',
        toAccount: 'dragonfi',
      }),
      tx({
        date: '2026-06-10',
        type: 'transaction',
        amount: 3000,
        fromAccount: 'gotyme',
        toAccount: 'landbank',
      }),
    ];
    const result = calculateExpectedBalances(txs, ACCOUNTS, '2026-06-28');

    // GoTyme: +45000 (income) -1500 (expense) -3000 (transfer) = 40500
    expect(result.find((r) => r.accountId === 'gotyme')!.expected).toBe(40500);
    // Gcash: -200
    expect(result.find((r) => r.accountId === 'gcash')!.expected).toBe(-200);
    // DragonFi: +1500 (expense to)
    expect(result.find((r) => r.accountId === 'dragonfi')!.expected).toBe(1500);
    // Landbank: +3000 (transfer to)
    expect(result.find((r) => r.accountId === 'landbank')!.expected).toBe(3000);
    // Cash: 0 (no transactions)
    expect(result.find((r) => r.accountId === 'cash')!.expected).toBe(0);
  });

  it('only includes transactions on or before asOfDate', () => {
    // Transactions that all happen after the asOfDate
    const txs: Transaction[] = [
      tx({ date: '2026-07-01', type: 'income', amount: 50000, toAccount: 'gotyme' }),
      tx({ date: '2026-07-05', type: 'expense', amount: 1000, fromAccount: 'cash' }),
    ];
    const result = calculateExpectedBalances(txs, ACCOUNTS, '2026-06-28');
    // All should be 0 — no transactions are on/before 2026-06-28
    for (const row of result) {
      expect(row.expected).toBe(0);
    }
  });

  it('includes transactions on the asOfDate itself', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-28', type: 'income', amount: 10000, toAccount: 'gotyme' }),
    ];
    const result = calculateExpectedBalances(txs, ACCOUNTS, '2026-06-28');
    expect(result.find((r) => r.accountId === 'gotyme')!.expected).toBe(10000);
  });

  it('returns rows sorted by sortOrder', () => {
    const accounts: Account[] = [
      { id: 'b', name: 'Zulu', startingBalance: 0, sortOrder: 2, createdAt: 0, updatedAt: 0 },
      { id: 'a', name: 'Alpha', startingBalance: 0, sortOrder: 1, createdAt: 0, updatedAt: 0 },
      { id: 'c', name: 'Beta', startingBalance: 0, sortOrder: 3, createdAt: 0, updatedAt: 0 },
    ];
    const result = calculateExpectedBalances([], accounts, '2026-06-28');
    // Should be Alpha (sortOrder 1), Zulu (2), Beta (3) — not alphabetical
    expect(result.map((r) => r.accountId)).toEqual(['a', 'b', 'c']);
  });

  it('includes ALL accounts even if they have zero expected balance', () => {
    const result = calculateExpectedBalances([], ACCOUNTS, '2026-06-28');
    const ids = result.map((r) => r.accountId).sort();
    const expectedIds = ACCOUNTS.map((a) => a.id).sort();
    expect(ids).toEqual(expectedIds);
  });


  it('populates ExpectedBalanceRow.accountType and classifies a typed Cash Wallet', () => {
    const accounts: Account[] = [
      {
        id: 'uuid-cash-wallet',
        name: 'Main Wallet',
        startingBalance: 250,
        sortOrder: 0,
        accountClass: 'asset',
        accountType: 'cash',
        includeInSpendableTotal: true,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'uuid-card',
        name: 'Credit Card',
        startingBalance: -500,
        sortOrder: 1,
        accountClass: 'liability',
        accountType: 'credit_card',
        includeInSpendableTotal: false,
        createdAt: 0,
        updatedAt: 0,
      },
    ];
    const result = calculateExpectedBalances([], accounts, '2026-06-28');
    const cashRow = result.find((r) => r.accountId === 'uuid-cash-wallet')!;
    const cardRow = result.find((r) => r.accountId === 'uuid-card')!;

    expect(cashRow.accountType).toBe('cash');
    expect(cardRow.accountType).toBe('credit_card');
    expect(
      isCashAccount({
        id: cashRow.accountId,
        name: cashRow.accountName,
        accountType: cashRow.accountType,
      })
    ).toBe(true);
    expect(
      isCashAccount({
        id: cardRow.accountId,
        name: cardRow.accountName,
        accountType: cardRow.accountType,
      })
    ).toBe(false);
  });
  it('uses centavo rounding so fractional sums do not drift', () => {
    const accts: Account[] = [
      { id: 'gotyme', name: 'GoTyme', startingBalance: 0.1, createdAt: 0, updatedAt: 0 },
    ];
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 0.2, toAccount: 'gotyme' }),
    ];
    const result = calculateExpectedBalances(txs, accts, '2026-06-28');
    expect(result[0].expected).toBe(0.3);
  });
});

describe('calculateReconciliationDiff', () => {
  it('returns balanced when current equals expected (even across float boundaries)', () => {
    expect(calculateReconciliationDiff(0.3, 0.1 + 0.2)).toEqual({
      difference: 0,
      status: 'balanced',
    });
    expect(calculateReconciliationDiff(0, 0)).toEqual({
      difference: 0,
      status: 'balanced',
    });
  });

  it('returns surplus with positive difference when current > expected', () => {
    expect(calculateReconciliationDiff(1500.5, 1000.25)).toEqual({
      difference: 500.25,
      status: 'surplus',
    });
  });

  it('returns shortage with negative difference when current < expected', () => {
    expect(calculateReconciliationDiff(950.1, 1000.3)).toEqual({
      difference: -50.2,
      status: 'shortage',
    });
  });
});

describe('isCashAccount', () => {
  it('matches legacy cash id slug regardless of case or display name', () => {
    expect(isCashAccount({ id: 'cash', name: 'Wallet' })).toBe(true);
    expect(isCashAccount({ id: 'CASH', name: 'Pocket' })).toBe(true);
  });

  it('matches UUID-migrated accounts named Cash (case- and whitespace-insensitive)', () => {
    expect(
      isCashAccount({ id: '550e8400-e29b-41d4-a716-446655440000', name: 'Cash' })
    ).toBe(true);
    expect(
      isCashAccount({ id: '550e8400-e29b-41d4-a716-446655440000', name: '  cash  ' })
    ).toBe(true);
  });

  it('returns false for non-cash accounts', () => {
    expect(isCashAccount({ id: 'gcash', name: 'Gcash' })).toBe(false);
    expect(isCashAccount({ id: 'uuid-1', name: 'Petty Cash' })).toBe(false);
    expect(isCashAccount({ id: 'gotyme', name: 'GoTyme' })).toBe(false);
  });

  it('matches explicit accountType cash regardless of id or name', () => {
    expect(
      isCashAccount({ id: '550e8400-e29b-41d4-a716-446655440000', name: 'Wallet', accountType: 'cash' })
    ).toBe(true);
    expect(
      isCashAccount({ id: 'uuid-2', name: 'Pocket Fund', accountType: 'cash' })
    ).toBe(true);
  });

  it('does not match other explicit account types when id/name are not cash', () => {
    expect(
      isCashAccount({ id: 'uuid-3', name: 'Petty Cash', accountType: 'bank' })
    ).toBe(false);
    expect(
      isCashAccount({ id: 'uuid-4', name: 'Main Wallet', accountType: 'ewallet' })
    ).toBe(false);
  });

  it('still matches a normalized cash name even when another account type is set', () => {
    expect(
      isCashAccount({ id: 'uuid-5', name: '  cash ', accountType: 'ewallet' })
    ).toBe(true);
  });

  it('trims and normalizes the legacy cash id slug', () => {
    expect(isCashAccount({ id: '  CASH  ', name: 'Wallet' })).toBe(true);
  });
});

describe('Phase 3 reconciliation semantics', () => {
  const P3_ACCOUNTS: Account[] = [
    { id: 'bank', name: 'Bank', startingBalance: 1000, createdAt: 0, updatedAt: 0 },
    { id: 'savings', name: 'Savings', startingBalance: 0, createdAt: 0, updatedAt: 0 },
  ];

  it('deducts transfer fees from source and credits only principal to destination', () => {
    const txs: Transaction[] = [
      tx({
        date: '2026-06-01',
        type: 'transaction',
        amount: 100,
        fromAccount: 'bank',
        toAccount: 'savings',
        feeAmount: 10.5,
      }),
    ];
    const result = calculateExpectedBalances(txs, P3_ACCOUNTS, '2026-06-28');
    expect(result.find((r) => r.accountId === 'bank')!.expected).toBe(889.5);
    expect(result.find((r) => r.accountId === 'savings')!.expected).toBe(100);
  });

  it('credits refunds to the destination asset account', () => {
    const txs: Transaction[] = [
      tx({
        date: '2026-06-01',
        type: 'expense',
        entryKind: 'refund',
        amount: 50,
        fromAccount: null,
        toAccount: 'bank',
      }),
    ];
    const result = calculateExpectedBalances(txs, P3_ACCOUNTS, '2026-06-28');
    expect(result.find((r) => r.accountId === 'bank')!.expected).toBe(1050);
  });

  it('converges expected to current after posting a positive or negative reconciliation adjustment', () => {
    const base: Transaction[] = [
      tx({ date: '2026-06-01', type: 'expense', amount: 200, fromAccount: 'bank' }),
    ];
    const before = calculateExpectedBalances(base, P3_ACCOUNTS, '2026-06-30');
    expect(before.find((r) => r.accountId === 'bank')!.expected).toBe(800);

    const surplusDraft = tx({
      date: '2026-06-30',
      type: 'income',
      entryKind: 'reconciliation_adjustment',
      amount: 50,
      category: 'Reconciliation Adjustment',
      fromAccount: null,
      toAccount: 'bank',
    });
    const afterSurplus = calculateExpectedBalances(
      [...base, surplusDraft],
      P3_ACCOUNTS,
      '2026-06-30'
    );
    expect(afterSurplus.find((r) => r.accountId === 'bank')!.expected).toBe(850);
    expect(
      calculateReconciliationDiff(850, afterSurplus.find((r) => r.accountId === 'bank')!.expected)
        .difference
    ).toBe(0);

    const shortageDraft = tx({
      date: '2026-06-30',
      type: 'expense',
      entryKind: 'reconciliation_adjustment',
      amount: 50,
      category: 'Reconciliation Adjustment',
      fromAccount: 'bank',
      toAccount: null,
    });
    const afterShortage = calculateExpectedBalances(
      [...base, shortageDraft],
      P3_ACCOUNTS,
      '2026-06-30'
    );
    expect(afterShortage.find((r) => r.accountId === 'bank')!.expected).toBe(750);
    expect(
      calculateReconciliationDiff(750, afterShortage.find((r) => r.accountId === 'bank')!.expected)
        .difference
    ).toBe(0);
  });
});
