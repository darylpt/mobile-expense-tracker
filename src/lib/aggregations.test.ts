// ============================================================
// aggregations.test.ts — Pure-function tests for the aggregation helpers
// ============================================================

import {
  calculateAccountBalances,
  calculateBalanceSheet,
  calculateIncomeBreakdown,
  calculateExpenseBreakdown,
} from './aggregations';
import { tx } from './test-utils';
import type {
  Account,
  AccountBalanceRow,
  MonthYear,
  Transaction,
} from '@/types';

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

const JUNE_2026: MonthYear = { month: 5, year: 2026 };

// ---------------------------------------------------------------------------
// calculateAccountBalances
// ---------------------------------------------------------------------------

describe('calculateAccountBalances', () => {
  it('shows all accounts even with no activity and zero starting balances', () => {
    const result = calculateAccountBalances([], [], ACCOUNTS, JUNE_2026);
    // All accounts included + TOTAL row. Order follows accounts array (sortOrder from IndexedDB).
    expect(result).toHaveLength(ACCOUNTS.length + 1);
    const total = result.find((r) => r.accountId === 'TOTAL');
    expect(total).toMatchObject({
      accountId: 'TOTAL',
      startingBalance: 0,
      inflow: 0,
      outflow: 0,
      endingBalance: 0,
    });
  });

  it('includes accounts with non-zero starting balance even with no activity', () => {
    const accts: Account[] = [
      { id: 'gotyme', name: 'GoTyme', startingBalance: 5000, createdAt: 0, updatedAt: 0 },
      { id: 'cash', name: 'Cash', startingBalance: 0, createdAt: 0, updatedAt: 0 },
    ];
    const result = calculateAccountBalances([], [], accts, JUNE_2026);
    // All accounts shown regardless of starting balance — user decides what to keep via Settings
    // Order follows accounts array (GoTyme first, then Cash)
    expect(result).toHaveLength(3);
    expect(result[0].accountId).toBe('gotyme');
    expect(result[0].startingBalance).toBe(5000);
    expect(result[0].inflow).toBe(0);
    expect(result[0].outflow).toBe(0);
    expect(result[0].endingBalance).toBe(5000);
    expect(result[1].accountId).toBe('cash');
    // TOTAL
    expect(result[2].startingBalance).toBe(5000);
  });

  it('computes starting balance from prior period transactions', () => {
    // One prior income to GoTyme (before June)
    const priorTxs: Transaction[] = [
      tx({ date: '2026-05-01', type: 'income', amount: 10000, toAccount: 'gotyme' }),
    ];
    const currentTxs: Transaction[] = [];
    const result = calculateAccountBalances(currentTxs, priorTxs, ACCOUNTS, JUNE_2026);

    const gotyme = result.find((r) => r.accountId === 'gotyme');
    expect(gotyme).toBeDefined();
    expect(gotyme!.startingBalance).toBe(10000); // 0 + 10000 prior
    expect(gotyme!.inflow).toBe(0);
    expect(gotyme!.outflow).toBe(0);
    expect(gotyme!.endingBalance).toBe(10000);
  });

  it('computes prior net correctly for multiple transaction types', () => {
    const priorTxs: Transaction[] = [
      // May income → GoTyme
      tx({ date: '2026-05-01', type: 'income', amount: 45000, toAccount: 'gotyme' }),
      // May expense from cash
      tx({ date: '2026-05-02', type: 'expense', amount: 500, fromAccount: 'cash' }),
      // May expense from GoTyme to DragonFi (Savings/Investment style)
      tx({ date: '2026-05-15', type: 'expense', amount: 1500, fromAccount: 'gotyme', toAccount: 'dragonfi' }),
      // May internal transfer GoTyme → Landbank
      tx({ date: '2026-05-30', type: 'transaction', amount: 5000, fromAccount: 'gotyme', toAccount: 'landbank' }),
    ];

    const result = calculateAccountBalances([], priorTxs, ACCOUNTS, JUNE_2026);

    // GoTyme: +45000 (income) -1500 (expense from) -5000 (transfer from) = 38500
    const gotyme = result.find((r) => r.accountId === 'gotyme');
    expect(gotyme!.startingBalance).toBe(38500);

    // Cash: -500 (expense from)
    const cash = result.find((r) => r.accountId === 'cash');
    expect(cash!.startingBalance).toBe(-500);

    // DragonFi: +1500 (expense to)
    const df = result.find((r) => r.accountId === 'dragonfi');
    expect(df!.startingBalance).toBe(1500);

    // Landbank: +5000 (transfer to)
    const lb = result.find((r) => r.accountId === 'landbank');
    expect(lb!.startingBalance).toBe(5000);
  });

  it('computes inflow and outflow for current month', () => {
    const currentTxs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 45000, toAccount: 'gotyme' }),
      tx({ date: '2026-06-02', type: 'expense', amount: 200, fromAccount: 'gcash' }),
      tx({ date: '2026-06-05', type: 'expense', amount: 1500, fromAccount: 'gotyme', toAccount: 'dragonfi' }),
      tx({ date: '2026-06-10', type: 'transaction', amount: 3000, fromAccount: 'gotyme', toAccount: 'landbank' }),
    ];

    const result = calculateAccountBalances(currentTxs, [], ACCOUNTS, JUNE_2026);

    const gotyme = result.find((r) => r.accountId === 'gotyme');
    // inflow: 45000 (income) ; outflow: 1500 (expense from) + 3000 (transfer from) = 4500
    // starting: 0, ending: 0 + 45000 - 4500 = 40500
    expect(gotyme!.inflow).toBe(45000);
    expect(gotyme!.outflow).toBe(4500);
    expect(gotyme!.endingBalance).toBe(40500);

    const gcash = result.find((r) => r.accountId === 'gcash');
    expect(gcash!.outflow).toBe(200);
    expect(gcash!.endingBalance).toBe(-200);

    const dragonfi = result.find((r) => r.accountId === 'dragonfi');
    expect(dragonfi!.inflow).toBe(1500); // expense toAccount
    expect(dragonfi!.endingBalance).toBe(1500);

    const landbank = result.find((r) => r.accountId === 'landbank');
    expect(landbank!.inflow).toBe(3000); // transfer toAccount
  });

  it('computes correct ending balance = starting + inflow - outflow with prior + current', () => {
    const priorTxs: Transaction[] = [
      tx({ date: '2026-05-01', type: 'income', amount: 45000, toAccount: 'gotyme' }),
    ];
    const currentTxs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 5000, toAccount: 'gotyme' }),
      tx({ date: '2026-06-02', type: 'expense', amount: 1000, fromAccount: 'gotyme' }),
    ];

    const result = calculateAccountBalances(currentTxs, priorTxs, ACCOUNTS, JUNE_2026);
    const gotyme = result.find((r) => r.accountId === 'gotyme');
    expect(gotyme!.startingBalance).toBe(45000); // prior income
    expect(gotyme!.inflow).toBe(5000);            // current income
    expect(gotyme!.outflow).toBe(1000);           // current expense
    expect(gotyme!.endingBalance).toBe(49000);    // 45000 + 5000 - 1000
  });

  it('includes orphaned accounts in a "Deleted accounts" catch-all row', () => {
    const orphanId = 'orphan-uuid-123';
    const txs = [
      { id: '1', date: '2026-06-15', type: 'income' as const, amount: 1000, fromAccount: null, toAccount: orphanId, category: 'Salary', description: '', createdAt: 0, updatedAt: 0 },
      { id: '2', date: '2026-06-20', type: 'expense' as const, amount: 300, fromAccount: orphanId, toAccount: null, category: 'Food', description: '', createdAt: 0, updatedAt: 0 },
    ];
    const result = calculateAccountBalances(txs, [], ACCOUNTS, JUNE_2026);
    const orphanRow = result.find((r) => r.accountId === '_orphaned');
    expect(orphanRow).toBeDefined();
    expect(orphanRow!.accountName).toBe('Deleted accounts');
    expect(orphanRow!.inflow).toBe(1000);
    expect(orphanRow!.outflow).toBe(300);
    expect(orphanRow!.endingBalance).toBe(700);
    // TOTAL should include orphaned amounts
    const totalRow = result.find((r) => r.accountId === 'TOTAL');
    expect(totalRow!.inflow).toBe(1000);
    expect(totalRow!.outflow).toBe(300);
  });

  it('includes orphan prior-period flows in starting balance', () => {
    const orphanId = 'orphan-prior-456';
    // Prior-period income to orphan (before the month)
    const priorTxs = [
      { id: 'p1', date: '2026-05-15', type: 'income' as const, amount: 5000, fromAccount: null, toAccount: orphanId, category: 'Salary', description: '', createdAt: 0, updatedAt: 0 },
    ];
    // Current-month expense from orphan
    const currentTxs = [
      { id: 'c1', date: '2026-06-10', type: 'expense' as const, amount: 2000, fromAccount: orphanId, toAccount: null, category: 'Food', description: '', createdAt: 0, updatedAt: 0 },
    ];
    const result = calculateAccountBalances(currentTxs, priorTxs, ACCOUNTS, JUNE_2026);
    const orphanRow = result.find((r) => r.accountId === '_orphaned');
    expect(orphanRow).toBeDefined();
    expect(orphanRow!.startingBalance).toBe(5000); // prior income
    expect(orphanRow!.inflow).toBe(0);
    expect(orphanRow!.outflow).toBe(2000);
    expect(orphanRow!.endingBalance).toBe(3000); // 5000 - 2000
    // TOTAL should reflect the orphan's prior + current activity
    const totalRow = result.find((r) => r.accountId === 'TOTAL');
    expect(totalRow!.startingBalance).toBe(5000);
    expect(totalRow!.outflow).toBe(2000);
    expect(totalRow!.endingBalance).toBe(3000);
  });

  it('shows orphan row for prior-only activity with no current-month transactions', () => {
    const orphanId = 'orphan-prior-only-789';
    const priorTxs = [
      { id: 'p1', date: '2026-05-20', type: 'transaction' as const, amount: 3000, fromAccount: ACCOUNTS[0].id, toAccount: orphanId, category: 'Transfer', description: '', createdAt: 0, updatedAt: 0 },
    ];
    const result = calculateAccountBalances([], priorTxs, ACCOUNTS, JUNE_2026);
    const orphanRow = result.find((r) => r.accountId === '_orphaned');
    expect(orphanRow).toBeDefined();
    expect(orphanRow!.startingBalance).toBe(3000);
    expect(orphanRow!.inflow).toBe(0);
    expect(orphanRow!.outflow).toBe(0);
    expect(orphanRow!.endingBalance).toBe(3000);
  });

  it('TOTAL row sums all columns', () => {
    const currentTxs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 45000, toAccount: 'gotyme' }),
      tx({ date: '2026-06-02', type: 'expense', amount: 200, fromAccount: 'gcash' }),
    ];

    const result = calculateAccountBalances(currentTxs, [], ACCOUNTS, JUNE_2026);
    const total = result.find((r) => r.accountId === 'TOTAL')!;

    const nonTotal = result.filter((r) => r.accountId !== 'TOTAL');
    const sumStart = nonTotal.reduce((s, r) => s + r.startingBalance, 0);
    const sumIn = nonTotal.reduce((s, r) => s + r.inflow, 0);
    const sumOut = nonTotal.reduce((s, r) => s + r.outflow, 0);

    expect(total.startingBalance).toBe(sumStart);
    expect(total.inflow).toBe(sumIn);
    expect(total.outflow).toBe(sumOut);
    expect(total.endingBalance).toBe(sumStart + sumIn - sumOut);
  });

  it('excludes internal transfers from TOTAL inflow/outflow while keeping per-account rows intact', () => {
    const currentTxs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 10000, toAccount: 'gotyme' }),
      tx({ date: '2026-06-02', type: 'expense', amount: 400, fromAccount: 'gcash' }),
      tx({ date: '2026-06-03', type: 'transaction', amount: 3000, fromAccount: 'gotyme', toAccount: 'landbank' }),
    ];

    const result = calculateAccountBalances(currentTxs, [], ACCOUNTS, JUNE_2026);
    const gotyme = result.find((r) => r.accountId === 'gotyme')!;
    const landbank = result.find((r) => r.accountId === 'landbank')!;
    const gcash = result.find((r) => r.accountId === 'gcash')!;
    const total = result.find((r) => r.accountId === 'TOTAL')!;

    // Per-account rows still show the transfer legs.
    expect(gotyme.outflow).toBe(3000);
    expect(landbank.inflow).toBe(3000);
    expect(gcash.outflow).toBe(400);

    // TOTAL excludes the 3000 internal transfer from both inflow and outflow.
    expect(total.inflow).toBe(10000);
    expect(total.outflow).toBe(400);

    // Ending balance still reflects the true sum of all account endings.
    const nonTotal = result.filter((r) => r.accountId !== 'TOTAL');
    const sumEnding = nonTotal.reduce((s, r) => s + r.endingBalance, 0);
    expect(total.endingBalance).toBe(sumEnding);
    expect(total.endingBalance).toBe(10000 - 400);
  });

  it('avoids floating-point drift across fractional centavo entries', () => {
    const accts: Account[] = [
      { id: 'gotyme', name: 'GoTyme', startingBalance: 0.1, createdAt: 0, updatedAt: 0 },
    ];
    const currentTxs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 0.2, toAccount: 'gotyme' }),
    ];
    const result = calculateAccountBalances(currentTxs, [], accts, JUNE_2026);
    expect(result[0].endingBalance).toBe(0.3);
  });
});

// ---------------------------------------------------------------------------
// calculateBalanceSheet
// ---------------------------------------------------------------------------

describe('calculateBalanceSheet', () => {
  function balanceRow(
    accountId: string,
    overrides: Partial<AccountBalanceRow> = {}
  ): AccountBalanceRow {
    return {
      accountId,
      accountName: accountId,
      startingBalance: 0,
      inflow: 0,
      outflow: 0,
      endingBalance: 0,
      ...overrides,
    };
  }

  const ACCOUNTS: Account[] = [
    { id: 'cash', name: 'Cash', startingBalance: 0, accountType: 'cash', includeInSpendableTotal: true, sortOrder: 2, rollupGroup: '  Liquid  ', createdAt: 0, updatedAt: 0 },
    { id: 'bank', name: 'BPI', startingBalance: 0, accountType: 'bank', includeInSpendableTotal: true, sortOrder: 1, rollupGroup: 'Liquid', createdAt: 0, updatedAt: 0 },
    { id: 'savings', name: 'Emergency', startingBalance: 0, accountType: 'savings', sortOrder: 3, rollupGroup: 'Savings', createdAt: 0, updatedAt: 0 },
    { id: 'invest', name: 'DragonFi', startingBalance: 0, accountType: 'investment', sortOrder: 4, createdAt: 0, updatedAt: 0 },
    { id: 'recv', name: 'Loan to friend', startingBalance: 0, accountType: 'receivable', sortOrder: 5, createdAt: 0, updatedAt: 0 },
    { id: 'cust', name: 'Shared', startingBalance: 0, accountType: 'custodial', sortOrder: 6, createdAt: 0, updatedAt: 0 },
    { id: 'cc', name: 'Credit Card', startingBalance: 0, accountType: 'credit_card', creditLimit: 50000, sortOrder: 7, createdAt: 0, updatedAt: 0 },
    { id: 'bnpl', name: 'BNPL', startingBalance: 0, accountType: 'bnpl', creditLimit: 10000, sortOrder: 8, createdAt: 0, updatedAt: 0 },
    { id: 'loan', name: 'Loan', startingBalance: 0, accountType: 'loan', sortOrder: 9, createdAt: 0, updatedAt: 0 },
  ];

  const ROWS: AccountBalanceRow[] = [
    balanceRow('cash', { startingBalance: 1000, inflow: 500, outflow: 200, endingBalance: 1300 }),
    balanceRow('bank', { startingBalance: 5000, inflow: 2000, outflow: 1000, endingBalance: 6000 }),
    balanceRow('savings', { startingBalance: 3000, inflow: 500, outflow: 100, endingBalance: 3400 }),
    balanceRow('invest', { startingBalance: 2000, endingBalance: 2000 }),
    balanceRow('recv', { startingBalance: 500, endingBalance: 500 }),
    balanceRow('cust', { startingBalance: 1000, inflow: 100, endingBalance: 1100 }),
    balanceRow('cc', { outflow: 1200.5, endingBalance: -1200.5 }),
    balanceRow('bnpl', { inflow: 200, endingBalance: 200 }),
    balanceRow('loan', { startingBalance: -2500, endingBalance: -2500 }),
    // Aggregate/pseudo rows and unknown account IDs must be ignored.
    balanceRow('TOTAL', { startingBalance: 999999, endingBalance: 999999 }),
    balanceRow('_orphaned', { endingBalance: 777777 }),
    balanceRow('missing-account', { endingBalance: 555555 }),
  ];

  const MONTH_TXS: Transaction[] = [
    tx({ date: '2026-12-01', type: 'transaction', amount: 500, fromAccount: 'bank', toAccount: 'savings' }),
    tx({ date: '2026-12-02', type: 'transaction', amount: 100, fromAccount: 'savings', toAccount: 'invest' }),
    tx({ date: '2026-12-03', type: 'transaction', amount: 200, fromAccount: 'bank', toAccount: 'invest' }),
    tx({ date: '2026-12-04', type: 'transaction', amount: 50, fromAccount: 'invest', toAccount: 'savings' }),
    tx({ date: '2026-12-05', type: 'transaction', amount: 75, fromAccount: 'savings', toAccount: 'bank' }),
    tx({ date: '2026-12-06', type: 'income', amount: 1000, toAccount: 'bank' }),
    tx({ date: '2026-12-07', type: 'expense', amount: 300, fromAccount: 'cash' }),
    // Legacy expense + destination must not be counted as saved or internal transfer.
    tx({ date: '2026-12-08', type: 'expense', amount: 999, fromAccount: 'bank', toAccount: 'savings' }),
  ];

  it('computes typed totals, net worth, custodial exclusion, credit metrics, and rollups', () => {
    const result = calculateBalanceSheet(ROWS, ACCOUNTS, MONTH_TXS);

    expect(result.spendableCash).toBe(7300); // cash 1300 + bank 6000
    expect(result.savingsAndGoals).toBe(5900); // savings 3400 + invest 2000 + recv 500
    expect(result.custodialTotal).toBe(1100);
    expect(result.creditOwed).toBe(3700.5); // cc 1200.50 + loan 2500
    expect(result.creditOwedWithLimit).toBe(1200.5); // only cc has a credit limit
    expect(result.creditLimitTotal).toBe(60000);
    expect(result.creditOverpayment).toBe(200);
    expect(result.netWorth).toBe(9699.5); // 13200 assets - 3500.50 signed liabilities
    expect(result.grossTotalWithCustodial).toBe(10799.5);
    expect(result.monthlySaved).toBe(700); // bank->savings 500 + bank->invest 200
    expect(result.internalTransfersTotal).toBe(925);
  });

  it('groups rollup rows by trimmed group name in sortOrder', () => {
    const result = calculateBalanceSheet(ROWS, ACCOUNTS, []);
    expect(result.rollups).toEqual([
      {
        groupName: 'Liquid',
        accountIds: ['bank', 'cash'],
        startingBalance: 6000,
        inflow: 2500,
        outflow: 1200,
        endingBalance: 7300,
      },
      {
        groupName: 'Savings',
        accountIds: ['savings'],
        startingBalance: 3000,
        inflow: 500,
        outflow: 100,
        endingBalance: 3400,
      },
    ]);
  });

  it('respects explicit includeInSpendableTotal overrides and ignores blank rollup groups', () => {
    const accounts: Account[] = [
      { id: 'bank', name: 'Bank', startingBalance: 0, accountType: 'bank', includeInSpendableTotal: false, rollupGroup: '   ', createdAt: 0, updatedAt: 0 },
      { id: 'old', name: 'Legacy', startingBalance: 0, rollupGroup: '  ', createdAt: 0, updatedAt: 0 },
    ];
    const rows: AccountBalanceRow[] = [
      balanceRow('bank', { endingBalance: 1000 }),
      balanceRow('old', { endingBalance: 250 }),
    ];
    const result = calculateBalanceSheet(rows, accounts, []);

    // bank is excluded from spendable but still contributes to net worth;
    // legacy untyped account defaults to asset/other/spendable.
    expect(result.spendableCash).toBe(250);
    expect(result.netWorth).toBe(1250);
    expect(result.rollups).toEqual([]);
  });

  it('totals credit owed with limits separately from liabilities without limits', () => {
    const accounts: Account[] = [
      {
        id: 'cc',
        name: 'Credit Card',
        startingBalance: 0,
        accountClass: 'liability',
        accountType: 'credit_card',
        creditLimit: 50000,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'loan',
        name: 'Loan',
        startingBalance: 0,
        accountClass: 'liability',
        accountType: 'loan',
        creditLimit: null,
        createdAt: 0,
        updatedAt: 0,
      },
    ];
    const rows: AccountBalanceRow[] = [
      balanceRow('cc', { endingBalance: -5000 }),
      balanceRow('loan', { endingBalance: -500000 }),
    ];
    const result = calculateBalanceSheet(rows, accounts, []);

    expect(result.creditOwed).toBe(505000);
    expect(result.creditOwedWithLimit).toBe(5000);
    expect(result.creditLimitTotal).toBe(50000);
  });

  it('quantizes balance sheet totals via centavos to avoid float drift', () => {
    const accounts: Account[] = [
      { id: 'a', name: 'A', startingBalance: 0, accountType: 'bank', createdAt: 0, updatedAt: 0 },
      { id: 'b', name: 'B', startingBalance: 0, accountType: 'savings', createdAt: 0, updatedAt: 0 },
      { id: 'cc', name: 'Card', startingBalance: 0, accountType: 'credit_card', creditLimit: 1000, createdAt: 0, updatedAt: 0 },
    ];
    const rows: AccountBalanceRow[] = [
      balanceRow('a', { endingBalance: 0.1 + 0.2 }),
      balanceRow('b', { endingBalance: 0.1 + 0.2 }),
      balanceRow('cc', { endingBalance: -(0.1 + 0.2) }),
    ];
    const result = calculateBalanceSheet(rows, accounts, []);

    expect(result.spendableCash).toBe(0.3);
    expect(result.savingsAndGoals).toBe(0.3);
    expect(result.creditOwed).toBe(0.3);
    expect(result.netWorth).toBe(0.3);
    expect(result.grossTotalWithCustodial).toBe(0.3);
  });
});

// ---------------------------------------------------------------------------
// calculateIncomeBreakdown
// ---------------------------------------------------------------------------

describe('calculateIncomeBreakdown', () => {
  it('returns only Total row when no income transactions', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'expense', amount: 200, fromAccount: 'cash' }),
    ];
    const result = calculateIncomeBreakdown(txs);
    expect(result).toHaveLength(1);
    expect(result[0].category).toBe('Total');
    expect(result[0].amount).toBe(0);
    expect(result[0].percentage).toBe(100);
  });

  it('groups by category and computes percentages', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 45000, category: 'Paycheck', toAccount: 'gotyme' }),
      tx({ date: '2026-06-15', type: 'income', amount: 5000, category: 'Bonus', toAccount: 'gotyme' }),
    ];

    const result = calculateIncomeBreakdown(txs);
    // Two category rows + total
    expect(result).toHaveLength(3);

    const paycheck = result.find((r) => r.category === 'Paycheck')!;
    expect(paycheck.amount).toBe(45000);
    expect(paycheck.percentage).toBeCloseTo(90, 1);

    const bonus = result.find((r) => r.category === 'Bonus')!;
    expect(bonus.amount).toBe(5000);
    expect(bonus.percentage).toBeCloseTo(10, 1);

    const total = result.find((r) => r.category === 'Total')!;
    expect(total.amount).toBe(50000);
    expect(total.percentage).toBe(100);
  });

  it('includes categories with no activity when allCategories is provided', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 45000, category: 'Paycheck', toAccount: 'gotyme' }),
    ];
    const result = calculateIncomeBreakdown(txs, ['Paycheck', 'Bonus', 'Interest']);
    // 3 category rows + Total
    expect(result).toHaveLength(4);

    const paycheck = result.find((r) => r.category === 'Paycheck')!;
    expect(paycheck.amount).toBe(45000);
    expect(paycheck.percentage).toBeCloseTo(100, 1);

    const bonus = result.find((r) => r.category === 'Bonus')!;
    expect(bonus.amount).toBe(0);
    expect(bonus.percentage).toBe(0);

    const interest = result.find((r) => r.category === 'Interest')!;
    expect(interest.amount).toBe(0);
    expect(interest.percentage).toBe(0);
  });

  it('handles single income category', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 1000, category: 'Paycheck', toAccount: 'gotyme' }),
    ];
    const result = calculateIncomeBreakdown(txs);
    expect(result).toHaveLength(2);
    expect(result[0].percentage).toBe(100);
  });

  it('follows allCategories order when provided, otherwise groups by amount', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 1000, category: 'Small', toAccount: 'gotyme' }),
      tx({ date: '2026-06-01', type: 'income', amount: 5000, category: 'Large', toAccount: 'gotyme' }),
      tx({ date: '2026-06-01', type: 'income', amount: 2000, category: 'Medium', toAccount: 'gotyme' }),
    ];
    // Without allCategories — follows insertion order from byCategory map
    const result = calculateIncomeBreakdown(txs);
    const cats = result.filter((r) => r.category !== 'Total');
    expect(cats).toHaveLength(3);

    // With allCategories — follows that order
    const ordered = calculateIncomeBreakdown(txs, ['Small', 'Medium', 'Large']);
    const orderedCats = ordered.filter((r) => r.category !== 'Total');
    expect(orderedCats[0].category).toBe('Small');
    expect(orderedCats[1].category).toBe('Medium');
    expect(orderedCats[2].category).toBe('Large');
  });
});

// ---------------------------------------------------------------------------
// calculateExpenseBreakdown
// ---------------------------------------------------------------------------

describe('calculateExpenseBreakdown', () => {
  it('returns only Total row when no expense transactions', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 1000, toAccount: 'gotyme' }),
    ];
    const result = calculateExpenseBreakdown(txs);
    expect(result).toHaveLength(1);
    expect(result[0].category).toBe('Total');
    expect(result[0].amount).toBe(0);
  });

  it('groups by category and computes planned / difference / percentage', () => {
    const budgets = { Food: 3000, Transportation: 2000 };

    const txs: Transaction[] = [
      tx({ date: '2026-06-02', type: 'expense', amount: 1500, category: 'Food', fromAccount: 'cash' }),
      tx({ date: '2026-06-05', type: 'expense', amount: 500, category: 'Transportation', fromAccount: 'cash' }),
    ];

    const result = calculateExpenseBreakdown(txs, budgets);
    expect(result).toHaveLength(3);

    const food = result.find((r) => r.category === 'Food')!;
    expect(food.planned).toBe(3000);
    expect(food.amount).toBe(1500);
    expect(food.difference).toBe(1500); // 3000 - 1500 = under budget
    expect(food.percentage).toBeCloseTo(75, 1);

    const transport = result.find((r) => r.category === 'Transportation')!;
    expect(transport.planned).toBe(2000);
    expect(transport.amount).toBe(500);
    expect(transport.difference).toBe(1500);

    const total = result.find((r) => r.category === 'Total')!;
    expect(total.planned).toBe(5000);
    expect(total.amount).toBe(2000);
    expect(total.difference).toBe(3000);
    expect(total.percentage).toBe(100);
  });

  it('includes categories with no activity when allCategories is provided', () => {
    const budgets = { Food: 3000, Transportation: 2000 };
    const txs: Transaction[] = [
      tx({ date: '2026-06-02', type: 'expense', amount: 1500, category: 'Food', fromAccount: 'cash' }),
    ];
    const result = calculateExpenseBreakdown(txs, budgets, ['Food', 'Transportation', 'Entertainment']);
    // 3 category rows + Total
    expect(result).toHaveLength(4);

    const food = result.find((r) => r.category === 'Food')!;
    expect(food.amount).toBe(1500);
    expect(food.planned).toBe(3000);

    const transportation = result.find((r) => r.category === 'Transportation')!;
    expect(transportation.amount).toBe(0);
    expect(transportation.planned).toBe(2000);
    expect(transportation.difference).toBe(2000);

    const entertainment = result.find((r) => r.category === 'Entertainment')!;
    expect(entertainment.amount).toBe(0);
    expect(entertainment.planned).toBe(0);
    expect(entertainment.difference).toBe(0);
  });

  it('counts duplicate current category names once per category record', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-02', type: 'expense', amount: 10, category: 'Shared', fromAccount: 'cash' }),
    ];
    const result = calculateExpenseBreakdown(txs, { Shared: 30 }, ['Shared', 'Shared']);

    expect(result.filter((row) => row.category === 'Shared')).toHaveLength(2);
    const total = result.find((row) => row.category === 'Total')!;
    expect(total.planned).toBe(60);
    expect(total.amount).toBe(10);
    expect(total.difference).toBe(50);
  });

  it('handles budget target not set (defaults to 0)', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-02', type: 'expense', amount: 500, category: 'Food', fromAccount: 'cash' }),
    ];
    const result = calculateExpenseBreakdown(txs, {});
    expect(result[0].planned).toBe(0);
    expect(result[0].difference).toBe(-500); // over budget by 500
  });

  it('shows negative difference when over budget', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-02', type: 'expense', amount: 800, category: 'Food', fromAccount: 'cash' }),
    ];
    const result = calculateExpenseBreakdown(txs, { Food: 500 });
    expect(result[0].difference).toBe(-300);
  });

  it('follows allCategories order when provided', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'expense', amount: 100, category: 'Small', fromAccount: 'cash' }),
      tx({ date: '2026-06-01', type: 'expense', amount: 500, category: 'Large', fromAccount: 'cash' }),
    ];
    // Without allCategories — follows insertion order from byCategory map
    const result = calculateExpenseBreakdown(txs);
    const cats = result.filter((r) => r.category !== 'Total');
    expect(cats).toHaveLength(2);

    // With allCategories — follows that order
    const ordered = calculateExpenseBreakdown(txs, {}, ['Small', 'Large']);
    const orderedCats = ordered.filter((r) => r.category !== 'Total');
    expect(orderedCats[0].category).toBe('Small');
    expect(orderedCats[1].category).toBe('Large');
  });
});

// ---------------------------------------------------------------------------
// Phase 3 ledger semantics
// ---------------------------------------------------------------------------

describe('Phase 3 aggregation semantics', () => {
  const ACCOUNTS_P3: Account[] = [
    { id: 'bank', name: 'Bank', startingBalance: 1000, createdAt: 0, updatedAt: 0 },
    { id: 'savings', name: 'Savings', startingBalance: 0, createdAt: 0, updatedAt: 0 },
    { id: 'cash', name: 'Cash', startingBalance: 0, createdAt: 0, updatedAt: 0 },
  ];

  it('accounts for transfer fees, refunds, adjustments, and keeps TOTAL accounting identity', () => {
    const txs: Transaction[] = [
      tx({
        date: '2026-06-02',
        type: 'transaction',
        amount: 100,
        fromAccount: 'bank',
        toAccount: 'savings',
        feeAmount: 10,
        feeCategory: 'Bank Fees',
      }),
      tx({
        date: '2026-06-03',
        type: 'expense',
        entryKind: 'refund',
        amount: 20,
        category: 'Food',
        fromAccount: null,
        toAccount: 'bank',
      }),
      tx({
        date: '2026-06-04',
        type: 'expense',
        amount: 30,
        category: 'Food',
        fromAccount: 'bank',
      }),
      tx({
        date: '2026-06-05',
        type: 'income',
        entryKind: 'reconciliation_adjustment',
        amount: 5,
        category: 'Reconciliation Adjustment',
        fromAccount: null,
        toAccount: 'cash',
      }),
      tx({
        date: '2026-06-06',
        type: 'expense',
        entryKind: 'reconciliation_adjustment',
        amount: 2,
        category: 'Reconciliation Adjustment',
        fromAccount: 'cash',
        toAccount: null,
      }),
    ];

    const rows = calculateAccountBalances(txs, [], ACCOUNTS_P3, JUNE_2026);
    const bank = rows.find((row) => row.accountId === 'bank')!;
    const savings = rows.find((row) => row.accountId === 'savings')!;
    const cash = rows.find((row) => row.accountId === 'cash')!;
    const total = rows.find((row) => row.accountId === 'TOTAL')!;

    expect(bank).toMatchObject({ inflow: 20, outflow: 140, endingBalance: 880 });
    expect(savings).toMatchObject({ inflow: 100, outflow: 0, endingBalance: 100 });
    expect(cash).toMatchObject({ inflow: 5, outflow: 2, endingBalance: 3 });

    expect(total.startingBalance).toBe(1000);
    expect(total.inflow).toBe(25);
    expect(total.outflow).toBe(42); // 30 expense + 10 fee + 2 adjustment
    expect(total.endingBalance).toBe(983);
    expect(total.startingBalance + total.inflow - total.outflow).toBe(
      total.endingBalance
    );
    expect(total.endingBalance).toBe(bank.endingBalance + savings.endingBalance + cash.endingBalance);
  });

  it('applies prior-period transfer fees to starting balances', () => {
    const prior = [
      tx({
        date: '2026-05-10',
        type: 'transaction',
        amount: 100,
        fromAccount: 'bank',
        toAccount: 'savings',
        feeAmount: 10,
      }),
    ];
    const rows = calculateAccountBalances([], prior, ACCOUNTS_P3, JUNE_2026);
    expect(rows.find((row) => row.accountId === 'bank')!.startingBalance).toBe(890);
    expect(rows.find((row) => row.accountId === 'savings')!.startingBalance).toBe(100);
    const total = rows.find((row) => row.accountId === 'TOTAL')!;
    expect(total.startingBalance).toBe(990);
  });

  it('nets refunds and fee categories in expense breakdown while excluding adjustments', () => {
    const categories = [
      { id: 'cat-food', name: 'Food', type: 'expense' as const, createdAt: 0, updatedAt: 0 },
      { id: 'cat-fee', name: 'Bank Fees', type: 'expense' as const, createdAt: 0, updatedAt: 0 },
    ];
    const txs: Transaction[] = [
      tx({
        date: '2026-06-01',
        type: 'expense',
        amount: 100,
        category: 'Old Food',
        categoryId: 'cat-food',
        fromAccount: 'bank',
      }),
      tx({
        date: '2026-06-02',
        type: 'expense',
        entryKind: 'refund',
        amount: 40,
        category: 'Old Food',
        categoryId: 'cat-food',
        fromAccount: null,
        toAccount: 'bank',
      }),
      tx({
        date: '2026-06-03',
        type: 'transaction',
        amount: 500,
        category: 'Transfer',
        fromAccount: 'bank',
        toAccount: 'savings',
        feeAmount: 15,
        feeCategory: 'Old Fees',
        feeCategoryId: 'cat-fee',
      }),
      tx({
        date: '2026-06-04',
        type: 'expense',
        entryKind: 'reconciliation_adjustment',
        amount: 999,
        category: 'Reconciliation Adjustment',
        fromAccount: 'bank',
      }),
    ];

    const rows = calculateExpenseBreakdown(
      txs,
      { Food: 200, 'Bank Fees': 50 },
      ['Food', 'Bank Fees'],
      categories
    );
    expect(rows.find((row) => row.category === 'Food')).toMatchObject({
      planned: 200,
      amount: 60,
      difference: 140,
    });
    expect(rows.find((row) => row.category === 'Bank Fees')).toMatchObject({
      planned: 50,
      amount: 15,
      difference: 35,
    });
    expect(rows.find((row) => row.category === 'Reconciliation Adjustment')).toBeUndefined();
    expect(rows.find((row) => row.category === 'Total')).toMatchObject({
      planned: 250,
      amount: 75,
      difference: 175,
    });
  });

  it('excludes reconciliation adjustments and refunds from income breakdown', () => {
    const txs: Transaction[] = [
      tx({ date: '2026-06-01', type: 'income', amount: 100, category: 'Salary', toAccount: 'bank' }),
      tx({
        date: '2026-06-02',
        type: 'income',
        entryKind: 'reconciliation_adjustment',
        amount: 50,
        category: 'Reconciliation Adjustment',
        toAccount: 'bank',
      }),
      tx({
        date: '2026-06-03',
        type: 'expense',
        entryKind: 'refund',
        amount: 25,
        category: 'Salary',
        toAccount: 'bank',
      }),
    ];
    const rows = calculateIncomeBreakdown(txs);
    expect(rows.find((row) => row.category === 'Salary')!.amount).toBe(100);
    expect(rows.find((row) => row.category === 'Reconciliation Adjustment')).toBeUndefined();
    expect(rows.find((row) => row.category === 'Total')!.amount).toBe(100);
  });

  it('resolves current income category names by categoryId when categories are supplied', () => {
    const categories = [
      { id: 'cat-salary', name: 'Salary', type: 'income' as const, createdAt: 0, updatedAt: 0 },
    ];
    const txs: Transaction[] = [
      tx({
        date: '2026-06-01',
        type: 'income',
        amount: 100,
        category: 'Old Salary',
        categoryId: 'cat-salary',
        toAccount: 'bank',
      }),
    ];
    const rows = calculateIncomeBreakdown(txs, categories);
    expect(rows.find((row) => row.category === 'Salary')).toMatchObject({
      amount: 100,
      percentage: 100,
    });
    expect(rows.find((row) => row.category === 'Old Salary')).toBeUndefined();

    const ordered = calculateIncomeBreakdown(txs, ['Salary'], categories);
    expect(ordered.find((row) => row.category === 'Salary')!.amount).toBe(100);
  });

  it('keeps TOTAL accounting identity for partial fee-bearing transfers', () => {
    const partialToOnly: Transaction[] = [
      tx({
        date: '2026-06-02',
        type: 'transaction',
        amount: 100,
        fromAccount: null,
        toAccount: 'savings',
        feeAmount: 10,
      }),
    ];
    const rowsToOnly = calculateAccountBalances(
      partialToOnly,
      [],
      ACCOUNTS_P3,
      JUNE_2026
    );
    const totalToOnly = rowsToOnly.find((row) => row.accountId === 'TOTAL')!;
    expect(
      totalToOnly.startingBalance +
        totalToOnly.inflow -
        totalToOnly.outflow
    ).toBe(totalToOnly.endingBalance);

    const partialNeither: Transaction[] = [
      tx({
        date: '2026-06-02',
        type: 'transaction',
        amount: 100,
        fromAccount: null,
        toAccount: null,
        feeAmount: 10,
      }),
    ];
    const rowsNeither = calculateAccountBalances(
      partialNeither,
      [],
      ACCOUNTS_P3,
      JUNE_2026
    );
    const totalNeither = rowsNeither.find((row) => row.accountId === 'TOTAL')!;
    expect(totalNeither.outflow).toBe(0);
    expect(
      totalNeither.startingBalance +
        totalNeither.inflow -
        totalNeither.outflow
    ).toBe(totalNeither.endingBalance);
  });
});
