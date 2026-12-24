// ============================================================
// passbook.test.ts — Tests for passbook statement & headers
// ============================================================

import {
  getPassbookHeaders,
  buildAccountPassbook,
  toDisplayLiabilityBalance,
} from './passbook';
import { tx } from './test-utils';
import type { Account, Transaction } from '@/types';

const GOTYME: Account = {
  id: 'gotyme',
  name: 'GoTyme',
  startingBalance: 1000,
  createdAt: 0,
  updatedAt: 0,
};

const CASH: Account = {
  id: 'cash',
  name: 'Cash',
  startingBalance: 500,
  createdAt: 0,
  updatedAt: 0,
};

const ACCOUNTS: Account[] = [GOTYME, CASH];

describe('getPassbookHeaders', () => {
  it('returns consumer asset headers by default', () => {
    expect(getPassbookHeaders('consumer')).toEqual({
      outLabel: 'OUT (-)',
      inLabel: 'IN (+)',
      balanceLabel: 'Balance',
    });
  });

  it('returns consumer liability headers', () => {
    expect(getPassbookHeaders('consumer', true)).toEqual({
      outLabel: 'Charge',
      inLabel: 'Payment',
      balanceLabel: 'Owed',
    });
  });

  it('returns accounting asset headers with legend', () => {
    expect(getPassbookHeaders('accounting', false)).toEqual({
      outLabel: 'Credit (Out)',
      inLabel: 'Debit (In)',
      balanceLabel: 'Balance',
      legend:
        'Asset account: Debit increases balance, Credit decreases balance.',
    });
  });

  it('returns accounting liability headers with legend', () => {
    expect(getPassbookHeaders('accounting', true)).toEqual({
      outLabel: 'Credit (Charge)',
      inLabel: 'Debit (Pay)',
      balanceLabel: 'Owed',
      legend:
        'Liability account: Credit increases amount owed, Debit decreases amount owed.',
    });
  });
});

describe('buildAccountPassbook', () => {
  it('returns opening === closing and empty rows when no transactions affect the account', () => {
    const txs: Transaction[] = [
      tx({
        id: 'tx-1',
        date: '2026-12-05',
        type: 'expense',
        amount: 200,
        fromAccount: 'cash',
      }),
    ];

    const stmt = buildAccountPassbook(txs, GOTYME, ACCOUNTS, '2026-12');
    expect(stmt.accountId).toBe('gotyme');
    expect(stmt.accountName).toBe('GoTyme');
    expect(stmt.monthStr).toBe('2026-12');
    expect(stmt.openingBalance).toBe(1000);
    expect(stmt.closingBalance).toBe(1000);
    expect(stmt.totalInflow).toBe(0);
    expect(stmt.totalOutflow).toBe(0);
    expect(stmt.rows).toEqual([]);
  });

  it('computes chronological running balances and returns rows newest-first', () => {
    const txs: Transaction[] = [
      // Deliberately out of order
      tx({
        id: 'tx-3',
        date: '2026-12-10',
        type: 'expense',
        amount: 250.25,
        category: 'Food',
        fromAccount: 'gotyme',
        description: 'Lunch',
        createdAt: 300,
      }),
      tx({
        id: 'tx-1',
        date: '2026-12-02',
        type: 'income',
        amount: 500.5,
        category: 'Salary',
        toAccount: 'gotyme',
        description: 'Bonus',
        createdAt: 100,
      }),
      tx({
        id: 'tx-2',
        date: '2026-12-02',
        type: 'transaction',
        amount: 100.1,
        category: 'Transfer',
        fromAccount: 'gotyme',
        toAccount: 'cash',
        description: 'ATM',
        createdAt: 200,
      }),
    ];

    const stmt = buildAccountPassbook(txs, GOTYME, ACCOUNTS, '2026-12');
    expect(stmt.openingBalance).toBe(1000);
    // 1000 + 500.50 = 1500.50; - 100.10 = 1400.40; - 250.25 = 1150.15
    expect(stmt.closingBalance).toBe(1150.15);
    expect(stmt.totalInflow).toBe(500.5);
    expect(stmt.totalOutflow).toBe(350.35);

    // Newest-first order: tx-3, tx-2, tx-1
    expect(stmt.rows.map((r) => r.id)).toEqual(['tx-3', 'tx-2', 'tx-1']);
    expect(stmt.rows[0].runningBalance).toBe(1150.15);
    expect(stmt.rows[0].outflow).toBe(250.25);
    expect(stmt.rows[0].inflow).toBeNull();
    expect(stmt.rows[0].counterpartyAccountId).toBeNull();
    expect(stmt.rows[0].counterpartyAccountName).toBeNull();

    expect(stmt.rows[1].runningBalance).toBe(1400.4);
    expect(stmt.rows[1].outflow).toBe(100.1);
    expect(stmt.rows[1].inflow).toBeNull();
    expect(stmt.rows[1].counterpartyAccountId).toBe('cash');
    expect(stmt.rows[1].counterpartyAccountName).toBe('Cash');

    expect(stmt.rows[2].runningBalance).toBe(1500.5);
    expect(stmt.rows[2].inflow).toBe(500.5);
    expect(stmt.rows[2].outflow).toBeNull();
  });

  it('folds prior-month transactions into openingBalance and excludes future months', () => {
    const txs: Transaction[] = [
      tx({
        id: 'prior-in',
        date: '2026-11-15',
        type: 'income',
        amount: 2000,
        toAccount: 'gotyme',
        createdAt: 1,
      }),
      tx({
        id: 'prior-out',
        date: '2026-11-30',
        type: 'expense',
        amount: 300,
        fromAccount: 'gotyme',
        createdAt: 2,
      }),
      tx({
        id: 'dec-tx',
        date: '2026-12-01',
        type: 'expense',
        amount: 200,
        fromAccount: 'gotyme',
        createdAt: 3,
      }),
      tx({
        id: 'jan-tx',
        date: '2027-01-01',
        type: 'income',
        amount: 9999,
        toAccount: 'gotyme',
        createdAt: 4,
      }),
    ];

    const stmt = buildAccountPassbook(txs, GOTYME, ACCOUNTS, '2026-12');
    // 1000 starting + 2000 - 300 = 2700
    expect(stmt.openingBalance).toBe(2700);
    expect(stmt.rows).toHaveLength(1);
    expect(stmt.rows[0].id).toBe('dec-tx');
    expect(stmt.rows[0].runningBalance).toBe(2500);
    expect(stmt.closingBalance).toBe(2500);
    expect(stmt.totalInflow).toBe(0);
    expect(stmt.totalOutflow).toBe(200);
  });

  it('includes all-time transactions when monthStr is omitted or null', () => {
    const txs: Transaction[] = [
      tx({
        id: 't1',
        date: '2026-11-15',
        type: 'income',
        amount: 100,
        toAccount: 'gotyme',
        createdAt: 1,
      }),
      tx({
        id: 't2',
        date: '2026-12-15',
        type: 'expense',
        amount: 40,
        fromAccount: 'gotyme',
        createdAt: 2,
      }),
    ];

    const stmt = buildAccountPassbook(txs, GOTYME, ACCOUNTS, null);
    expect(stmt.monthStr).toBeNull();
    expect(stmt.openingBalance).toBe(1000);
    expect(stmt.closingBalance).toBe(1060);
    expect(stmt.rows.map((r) => r.id)).toEqual(['t2', 't1']);
  });

  it('breaks ties by (date ASC, createdAt ASC, id ASC)', () => {
    const txs: Transaction[] = [
      tx({
        id: 'b',
        date: '2026-12-05',
        type: 'expense',
        amount: 100,
        fromAccount: 'gotyme',
        createdAt: 50,
      }),
      tx({
        id: 'a',
        date: '2026-12-05',
        type: 'income',
        amount: 200,
        toAccount: 'gotyme',
        createdAt: 50,
      }),
    ];

    const stmt = buildAccountPassbook(txs, GOTYME, ACCOUNTS, '2026-12');
    // Chronologically: 'a' (1000 + 200 = 1200) then 'b' (1200 - 100 = 1100)
    // Returned newest-first: ['b', 'a']
    expect(stmt.rows.map((r) => r.id)).toEqual(['b', 'a']);
    expect(stmt.rows[0].runningBalance).toBe(1100);
    expect(stmt.rows[1].runningBalance).toBe(1200);
  });

  it('resolves incoming transfer counterparty and handles unknown counterparty safely', () => {
    const txs: Transaction[] = [
      tx({
        id: 'in-transfer',
        date: '2026-12-03',
        type: 'transaction',
        amount: 300,
        fromAccount: 'cash',
        toAccount: 'gotyme',
        createdAt: 1,
      }),
      tx({
        id: 'orphan-transfer',
        date: '2026-12-04',
        type: 'transaction',
        amount: 50,
        fromAccount: 'deleted-acct',
        toAccount: 'gotyme',
        createdAt: 2,
      }),
    ];

    const stmt = buildAccountPassbook(txs, GOTYME, ACCOUNTS, '2026-12');
    const orphanRow = stmt.rows[0];
    const cashRow = stmt.rows[1];

    expect(cashRow.counterpartyAccountId).toBe('cash');
    expect(cashRow.counterpartyAccountName).toBe('Cash');
    expect(orphanRow.counterpartyAccountId).toBe('deleted-acct');
    expect(orphanRow.counterpartyAccountName).toBeNull();
  });

  it('avoids float drift across many fractional centavo entries', () => {
    const txs: Transaction[] = [
      tx({ id: '1', date: '2026-12-01', type: 'income', amount: 0.1, toAccount: 'gotyme', createdAt: 1 }),
      tx({ id: '2', date: '2026-12-02', type: 'income', amount: 0.2, toAccount: 'gotyme', createdAt: 2 }),
      tx({ id: '3', date: '2026-12-03', type: 'expense', amount: 0.3, fromAccount: 'gotyme', createdAt: 3 }),
    ];
    const stmt = buildAccountPassbook(txs, GOTYME, ACCOUNTS, '2026-12');
    expect(stmt.totalInflow).toBe(0.3);
    expect(stmt.totalOutflow).toBe(0.3);
    expect(stmt.closingBalance).toBe(1000);
    expect(stmt.rows[1].runningBalance).toBe(1000.3);
  });

  it('marks asset statements as non-liability', () => {
    const stmt = buildAccountPassbook([], GOTYME, ACCOUNTS, '2026-12');
    expect(stmt.isLiability).toBe(false);
  });

  it('marks liability statements and keeps signed running balances (negative = owed)', () => {
    const card: Account = {
      id: 'card-1',
      name: 'Credit Card',
      startingBalance: 0,
      accountClass: 'liability',
      accountType: 'credit_card',
      createdAt: 0,
      updatedAt: 0,
    };
    const bank: Account = {
      id: 'bank-1',
      name: 'Bank',
      startingBalance: 10000,
      accountClass: 'asset',
      accountType: 'bank',
      createdAt: 0,
      updatedAt: 0,
    };
    const txs: Transaction[] = [
      tx({
        id: 'charge',
        date: '2026-12-03',
        type: 'expense',
        amount: 250.25,
        category: 'Food',
        fromAccount: 'card-1',
        createdAt: 1,
      }),
      tx({
        id: 'payment',
        date: '2026-12-10',
        type: 'transaction',
        amount: 100,
        category: 'Card payment',
        fromAccount: 'bank-1',
        toAccount: 'card-1',
        createdAt: 2,
      }),
    ];

    const stmt = buildAccountPassbook(txs, card, [card, bank], '2026-12');
    expect(stmt.isLiability).toBe(true);
    expect(stmt.totalInflow).toBe(100);
    expect(stmt.totalOutflow).toBe(250.25);
    expect(stmt.closingBalance).toBe(-150.25);
    expect(stmt.rows.map((r) => r.id)).toEqual(['payment', 'charge']);
    expect(stmt.rows[0].runningBalance).toBe(-150.25);
    expect(stmt.rows[0].inflow).toBe(100);
    expect(stmt.rows[1].runningBalance).toBe(-250.25);
    expect(stmt.rows[1].outflow).toBe(250.25);
  });
});

describe('toDisplayLiabilityBalance', () => {
  it('converts a negative signed balance into a positive amount owed', () => {
    expect(toDisplayLiabilityBalance(-150.25)).toEqual({
      amountOwed: 150.25,
      isOverpayment: false,
      overpaymentAmount: 0,
    });
  });

  it('reports a positive signed liability balance as an overpayment', () => {
    expect(toDisplayLiabilityBalance(75.5)).toEqual({
      amountOwed: 0,
      isOverpayment: true,
      overpaymentAmount: 75.5,
    });
  });

  it('returns all-zero values for zero and negative zero balances', () => {
    const expected = {
      amountOwed: 0,
      isOverpayment: false,
      overpaymentAmount: 0,
    };
    expect(toDisplayLiabilityBalance(0)).toEqual(expected);
    expect(toDisplayLiabilityBalance(-0)).toEqual(expected);
  });

  it('quantizes fractional values to centavos without drift', () => {
    expect(toDisplayLiabilityBalance(-(0.1 + 0.2))).toEqual({
      amountOwed: 0.3,
      isOverpayment: false,
      overpaymentAmount: 0,
    });
    expect(toDisplayLiabilityBalance(0.1 + 0.2)).toEqual({
      amountOwed: 0,
      isOverpayment: true,
      overpaymentAmount: 0.3,
    });
  });
});

describe('Phase 3 passbook semantics', () => {
  it('charges transfer principal + fee to source and credits principal to destination', () => {
    const txs: Transaction[] = [
      tx({
        id: 'transfer-1',
        date: '2026-12-02',
        type: 'transaction',
        amount: 100,
        category: 'Transfer',
        fromAccount: 'gotyme',
        toAccount: 'cash',
        feeAmount: 12.5,
        feeCategory: 'Bank Fees',
        createdAt: 1,
      }),
    ];

    const source = buildAccountPassbook(txs, GOTYME, ACCOUNTS, '2026-12');
    const dest = buildAccountPassbook(txs, CASH, ACCOUNTS, '2026-12');

    expect(source.rows[0]).toMatchObject({
      id: 'transfer-1',
      entryKind: 'standard',
      feeAmount: 12.5,
      feeCategory: 'Bank Fees',
      outflow: 112.5,
      inflow: null,
      runningBalance: 887.5,
    });
    expect(source.totalOutflow).toBe(112.5);
    expect(source.closingBalance).toBe(887.5);

    expect(dest.rows[0]).toMatchObject({
      inflow: 100,
      outflow: null,
      runningBalance: 600,
    });
    expect(dest.closingBalance).toBe(600);
  });

  it('credits refunds to asset accounts and reduces liability owed', () => {
    const card: Account = {
      id: 'card-1',
      name: 'Credit Card',
      startingBalance: 0,
      accountClass: 'liability',
      accountType: 'credit_card',
      createdAt: 0,
      updatedAt: 0,
    };
    const bank: Account = {
      id: 'bank-1',
      name: 'Bank',
      startingBalance: 100,
      createdAt: 0,
      updatedAt: 0,
    };
    const txs: Transaction[] = [
      tx({
        id: 'charge',
        date: '2026-12-01',
        type: 'expense',
        amount: 200,
        category: 'Food',
        fromAccount: 'card-1',
        createdAt: 1,
      }),
      tx({
        id: 'refund',
        date: '2026-12-02',
        type: 'expense',
        entryKind: 'refund',
        amount: 50,
        category: 'Food',
        fromAccount: null,
        toAccount: 'card-1',
        createdAt: 2,
      }),
      tx({
        id: 'bank-refund',
        date: '2026-12-03',
        type: 'expense',
        entryKind: 'refund',
        amount: 25,
        category: 'Food',
        fromAccount: null,
        toAccount: 'bank-1',
        createdAt: 3,
      }),
    ];

    const cardStmt = buildAccountPassbook(txs, card, [card, bank], '2026-12');
    expect(cardStmt.rows[0]).toMatchObject({
      id: 'refund',
      entryKind: 'refund',
      inflow: 50,
      runningBalance: -150,
      feeAmount: 0,
      feeCategory: null,
    });
    expect(cardStmt.closingBalance).toBe(-150);

    const bankStmt = buildAccountPassbook(txs, bank, [card, bank], '2026-12');
    expect(bankStmt.rows[0]).toMatchObject({
      id: 'bank-refund',
      entryKind: 'refund',
      inflow: 25,
      runningBalance: 125,
    });
  });

  it('applies reconciliation adjustment credits and debits and folds prior fees', () => {
    const txs: Transaction[] = [
      tx({
        id: 'prior-fee',
        date: '2026-11-30',
        type: 'transaction',
        amount: 100,
        category: 'Transfer',
        fromAccount: 'gotyme',
        toAccount: 'cash',
        feeAmount: 10,
        createdAt: 1,
      }),
      tx({
        id: 'adj-in',
        date: '2026-12-04',
        type: 'income',
        entryKind: 'reconciliation_adjustment',
        amount: 50,
        category: 'Reconciliation Adjustment',
        fromAccount: null,
        toAccount: 'gotyme',
        createdAt: 2,
      }),
      tx({
        id: 'adj-out',
        date: '2026-12-05',
        type: 'expense',
        entryKind: 'reconciliation_adjustment',
        amount: 20,
        category: 'Reconciliation Adjustment',
        fromAccount: 'gotyme',
        toAccount: null,
        createdAt: 3,
      }),
    ];
    const stmt = buildAccountPassbook(txs, GOTYME, ACCOUNTS, '2026-12');
    expect(stmt.openingBalance).toBe(890); // 1000 - 110 prior transfer
    expect(stmt.rows.map((row) => row.id)).toEqual(['adj-out', 'adj-in']);
    expect(stmt.rows[1]).toMatchObject({
      entryKind: 'reconciliation_adjustment',
      inflow: 50,
    });
    expect(stmt.closingBalance).toBe(920);
  });
});
