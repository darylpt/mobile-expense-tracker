// ============================================================
// useTransactions.test.ts — Tests for the useTransactions hook
// ============================================================

import { renderHook, act } from '@testing-library/react';
import { useTransactions } from './useTransactions';
import { AuthContext } from '@/context/AuthContext';
import { TransactionProvider } from '@/context/TransactionContext';
import { getCurrentMonthYear } from '@/lib/utils';
import type { Account, Transaction } from '@/types';
import React from 'react';

// ---------------------------------------------------------------------------
// Mock the idb module
// ---------------------------------------------------------------------------
// We use `var` (not let/const) so the variable declaration is hoisted before
// the jest.mock factory runs. The closures capture the variable *reference*,
// so by the time they execute, mockStore/mockAccounts have been initialised.
// eslint-disable-next-line no-var
var mockStore: Transaction[] = [];
// eslint-disable-next-line no-var
var mockAccounts: Account[] = [];

jest.mock('@/lib/idb', () => ({
  getAllTransactions: jest.fn(() => Promise.resolve([...mockStore])),
  getAllAccounts: jest.fn(() => Promise.resolve([...mockAccounts])),
  getAllCategories: jest.fn(() => Promise.resolve([])),
  addTransaction: jest.fn(
    async (
      tx: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>
    ): Promise<string> => {
      const id = `mock-id-${mockStore.length}`;
      const now = Date.now();
      const newTx: Transaction = { ...tx, id, createdAt: now, updatedAt: now };
      mockStore.push(newTx);
      return id;
    }
  ),
  deleteTransaction: jest.fn(async (id: string): Promise<void> => {
    mockStore = mockStore.filter((t) => t.id !== id);
  }),
  updateTransaction: jest.fn(async (): Promise<void> => {}),
  seedTransactionsIfEmpty: jest.fn(async (): Promise<void> => {}),
}));

// ---------------------------------------------------------------------------
// Test wrapper — provides the TransactionContext needed by useTransactions
// ---------------------------------------------------------------------------

function Wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(
    AuthContext.Provider,
    {
      value: {
        state: 'disabled',
        user: null,
        authGeneration: 0,
        signIn: async () => ({}),
        signInWithOAuth: async () => ({}),
        signOut: async () => {},
        isLocked: false,
        hasLock: false,
        unlock: async () => false,
        setPin: async () => {},
        clearPin: () => {},
        verifyPin: async () => false,
      },
    },
    React.createElement(TransactionProvider, null, children)
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  // Reset the mock stores before each test so state is fully isolated
  mockStore = [];
  mockAccounts = [];
});

describe('useTransactions', () => {
  it('should add a transaction and include it in the transactions array', async () => {
    const { result } = renderHook(() => useTransactions(), { wrapper: Wrapper });

    // Wait for the initial fetch (refreshTransactions) to complete
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const newTransaction = {
      description: 'Groceries',
      amount: 50,
      type: 'expense' as const,
      date: '2026-06-26',
      category: 'Food',
      fromAccount: 'gcash',
      toAccount: null,
    };

    await act(async () => {
      await result.current.addTransaction(newTransaction);
    });

    expect(result.current.transactions).toHaveLength(1);
    expect(result.current.transactions[0]).toMatchObject({
      description: 'Groceries',
      amount: 50,
      type: 'expense',
      date: '2026-06-26',
      category: 'Food',
      fromAccount: 'gcash',
      toAccount: null,
    });
    expect(result.current.transactions[0].id).toBeDefined();
  });

  it('should delete a transaction and remove it from the transactions array', async () => {
    const { result } = renderHook(() => useTransactions(), { wrapper: Wrapper });

    // Wait for the initial fetch (refreshTransactions) to complete
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Add a transaction first
    const newTransaction = {
      description: 'Groceries',
      amount: 50,
      type: 'expense' as const,
      date: '2026-06-26',
      category: 'Food',
      fromAccount: 'gcash',
      toAccount: null,
    };

    await act(async () => {
      await result.current.addTransaction(newTransaction);
    });

    expect(result.current.transactions).toHaveLength(1);

    const transactionId = result.current.transactions[0].id;

    // Delete the transaction
    await act(async () => {
      await result.current.deleteTransaction(transactionId);
    });

    expect(result.current.transactions).toHaveLength(0);
  });

  it('exposes a memoized balanceSheet summary computed from accounts and month transactions', async () => {
    const current = getCurrentMonthYear();
    const monthStr = `${current.year}-${String(current.month + 1).padStart(2, '0')}`;
    const day = `${monthStr}-15`;

    mockAccounts = [
      {
        id: 'cash',
        name: 'Cash',
        startingBalance: 1000,
        accountType: 'cash',
        includeInSpendableTotal: true,
        sortOrder: 1,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'bank',
        name: 'Bank',
        startingBalance: 500,
        accountType: 'bank',
        includeInSpendableTotal: true,
        sortOrder: 2,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'savings',
        name: 'Savings',
        startingBalance: 0,
        accountType: 'savings',
        sortOrder: 3,
        rollupGroup: 'Goals',
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'card',
        name: 'Credit Card',
        startingBalance: 0,
        accountType: 'credit_card',
        creditLimit: 10000,
        sortOrder: 4,
        createdAt: 0,
        updatedAt: 0,
      },
    ];
    mockStore = [
      {
        id: 'tx-income',
        date: day,
        type: 'income',
        amount: 2000,
        category: 'Salary',
        fromAccount: null,
        toAccount: 'cash',
        description: '',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'tx-expense',
        date: day,
        type: 'expense',
        amount: 300,
        category: 'Food',
        fromAccount: 'card',
        toAccount: null,
        description: '',
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: 'tx-transfer',
        date: day,
        type: 'transaction',
        amount: 500,
        category: 'Savings Transfer',
        fromAccount: 'cash',
        toAccount: 'savings',
        description: '',
        createdAt: 3,
        updatedAt: 3,
      },
    ];

    const { result, rerender } = renderHook(() => useTransactions(), { wrapper: Wrapper });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(result.current.balanceSheet).toEqual({
      spendableCash: 3000, // cash 1000 + 2000 - 500 + bank 500
      savingsAndGoals: 500, // savings 500
      custodialTotal: 0,
      creditOwed: 300,
      creditOwedWithLimit: 300,
      creditLimitTotal: 10000,
      creditOverpayment: 0,
      netWorth: 3200,
      grossTotalWithCustodial: 3200,
      rollups: [
        {
          groupName: 'Goals',
          accountIds: ['savings'],
          startingBalance: 0,
          inflow: 500,
          outflow: 0,
          endingBalance: 500,
        },
      ],
      monthlySaved: 500,
      internalTransfersTotal: 500,
    });

    const firstBalanceSheet = result.current.balanceSheet;
    rerender();
    expect(result.current.balanceSheet).toBe(firstBalanceSheet);
  });
});
