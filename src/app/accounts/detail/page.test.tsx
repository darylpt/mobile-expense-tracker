import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Account, Category, Transaction } from '@/types';
import { buildAccountPassbook } from '@/lib/passbook';
import AccountDetailPage from './page';

let mockAccounts: Account[] = [];
let mockTransactions: Transaction[] = [];
let mockCategories: Category[] = [];
let mockVersion = 0;
let mockSearchParams = new URLSearchParams('id=acct-bpi');
const mockListeners = new Set<() => void>();
const mockOpenQuickAdd = jest.fn();
const mockGetBalanceSnapshots = jest.fn();
const mockUpsertBalanceSnapshot = jest.fn();

function bumpMockData(): void {
  mockVersion += 1;
  for (const listener of mockListeners) listener();
}

function useMockDataVersion(): void {
  React.useSyncExternalStore(
    (listener) => {
      mockListeners.add(listener);
      return () => {
        mockListeners.delete(listener);
      };
    },
    () => mockVersion,
    () => mockVersion,
  );
}

const mockUpdateTransaction = jest.fn(async (tx: Transaction) => {
  mockTransactions = mockTransactions.map((existing) =>
    existing.id === tx.id ? { ...tx, updatedAt: tx.updatedAt } : existing,
  );
  bumpMockData();
});

jest.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
}));

jest.mock('@/lib/idb', () => ({
  getBalanceSnapshots: (...args: unknown[]) => mockGetBalanceSnapshots(...args),
  upsertBalanceSnapshot: (...args: unknown[]) => mockUpsertBalanceSnapshot(...args),
  getAllCashDenominations: jest.fn().mockResolvedValue([]),
  addCashDenomination: jest.fn(),
  deleteCashDenominationsByDate: jest.fn(),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    children,
    href,
    onClick,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} onClick={onClick} {...rest}>
      {children}
    </a>
  ),
}));

jest.mock('@/components/layout/Header', () => ({
  Header: () => null,
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ state: 'disabled', user: null, authGeneration: 0 }),
}));

jest.mock('@/context/QuickAddContext', () => ({
  useQuickAdd: () => ({ openQuickAdd: mockOpenQuickAdd }),
}));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => {
    useMockDataVersion();
    return {
      accounts: mockAccounts,
      transactions: mockTransactions,
      categories: mockCategories,
      isLoading: false,
      isScopeVerified: true,
      hideAmounts: false,
      monthYear: { year: 2026, month: 11 },
      setMonthYear: jest.fn(),
      refreshTransactions: jest.fn(),
    };
  },
}));

jest.mock('@/hooks/useTransactions', () => ({
  useTransactions: () => {
    useMockDataVersion();
    return {
      transactions: mockTransactions,
      accounts: mockAccounts,
      categories: mockCategories,
      monthYear: { year: 2026, month: 11 },
      setMonthYear: jest.fn(),
      isLoading: false,
      updateTransaction: mockUpdateTransaction,
      addTransaction: jest.fn(),
      deleteTransaction: jest.fn(),
    };
  },
}));

jest.mock('@/hooks/useAccounts', () => ({
  useAccounts: () => {
    useMockDataVersion();
    return { accounts: mockAccounts, isLoading: false };
  },
}));

jest.mock('@/hooks/useCategories', () => ({
  useCategories: () => {
    useMockDataVersion();
    return {
      categories: mockCategories,
      getCategoriesByType: (type: string) =>
        mockCategories.filter((category) => category.type === type),
      refreshCategories: jest.fn(),
      isLoading: false,
    };
  },
}));

const BPI: Account = {
  id: 'acct-bpi',
  name: 'BPI Savings',
  startingBalance: 1000,
  sortOrder: 0,
  accountClass: 'asset',
  accountType: 'bank',
  includeInSpendableTotal: true,
  createdAt: 1,
  updatedAt: 1,
};

const GROCERY_TX: Transaction = {
  id: 'tx-grocery',
  amount: 200,
  date: '2026-12-10',
  type: 'expense',
  category: 'Groceries',
  fromAccount: 'acct-bpi',
  toAccount: null,
  description: 'Weekly groceries',
  createdAt: 100,
  updatedAt: 100,
};

const CATEGORIES: Category[] = [
  { id: 'cat-grocery', name: 'Groceries', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-transfer', name: 'Transfer', type: 'transaction', createdAt: 1, updatedAt: 1 },
  {
    id: 'cat-recon',
    name: 'Reconciliation Adjustment',
    type: 'income',
    createdAt: 1,
    updatedAt: 1,
  },
];

const GCASH: Account = {
  id: 'acct-gcash',
  name: 'GCash',
  startingBalance: 2000,
  sortOrder: 1,
  accountClass: 'asset',
  accountType: 'ewallet',
  includeInSpendableTotal: true,
  createdAt: 1,
  updatedAt: 1,
};

describe('AccountDetailPage passbook editing', () => {
  beforeEach(() => {
    mockAccounts = [BPI];
    mockTransactions = [GROCERY_TX];
    mockCategories = CATEGORIES;
    mockVersion = 0;
    mockSearchParams = new URLSearchParams('id=acct-bpi');
    mockGetBalanceSnapshots.mockReset().mockResolvedValue({});
    mockUpsertBalanceSnapshot.mockReset().mockResolvedValue(undefined);
    mockOpenQuickAdd.mockClear();
    mockUpdateTransaction.mockClear();
  });

  afterEach(() => {
    cleanup();
    document.body.style.overflow = '';
  });

  test('opens EditTransactionModal from an expanded passbook row and saving refreshes passbook and ending balance without reload', async () => {
    render(<AccountDetailPage />);

    // Starting 1000 - 200 = 800 ending balance.
    expect(screen.getAllByText('₱800.00').length).toBeGreaterThan(0);

    const table = screen.getByRole('table');
    fireEvent.click(
      within(table).getByRole('button', { name: 'Toggle details for Weekly groceries' }),
    );
    fireEvent.click(within(table).getByRole('button', { name: 'Edit' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit Transaction' });
    expect(dialog).toBeTruthy();
    const amountInput = within(dialog).getByLabelText('Amount') as HTMLInputElement;
    expect(amountInput.value).toBe('200');
    fireEvent.change(amountInput, { target: { value: '500' } });
    fireEvent.change(within(dialog).getByLabelText('Description (optional)'), {
      target: { value: 'Updated groceries' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(mockUpdateTransaction).toHaveBeenCalledTimes(1));
    expect(mockUpdateTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'tx-grocery',
        amount: 500,
        description: 'Updated groceries',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Same SPA render: row updated and ending balance 1000 - 500 = 500.
    expect(screen.getAllByText('Updated groceries').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₱500.00').length).toBeGreaterThan(0);
    expect(screen.queryByText('₱800.00')).toBeNull();
  });

  test('allows editing an archived account row while Add Entry stays disabled', () => {
    mockAccounts = [{ ...BPI, archived: true }];
    render(<AccountDetailPage />);

    expect(
      (screen.getByRole('button', { name: 'Add Entry' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText('Archived — no new entries.')).toBeTruthy();

    const table = screen.getByRole('table');
    fireEvent.click(
      within(table).getByRole('button', { name: 'Toggle details for Weekly groceries' }),
    );
    fireEvent.click(within(table).getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('dialog', { name: 'Edit Transaction' })).toBeTruthy();
  });

  test('Add Entry opens account-scoped Quick Add and Pay uses incoming transfer context', () => {
    const liability: Account = {
      ...BPI,
      id: 'acct-bpi',
      name: 'BPI Card',
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
    };
    mockAccounts = [liability];
    mockTransactions = [{ ...GROCERY_TX, id: 'tx-card', fromAccount: null, toAccount: 'acct-bpi', type: 'expense', entryKind: 'standard' }];
    render(<AccountDetailPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Pay Card' }));
    expect(mockOpenQuickAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'transaction',
        accountContext: { accountId: 'acct-bpi', direction: 'in' },
        description: 'Pay BPI Card',
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add Entry' }));
    expect(mockOpenQuickAdd).toHaveBeenCalledWith({
      accountContext: { accountId: 'acct-bpi' },
    });
  });
});

describe('AccountDetailPage passbook edit invariants', () => {
  beforeEach(() => {
    mockAccounts = [BPI, GCASH];
    mockTransactions = [GROCERY_TX];
    mockCategories = CATEGORIES;
    mockVersion = 0;
    mockSearchParams = new URLSearchParams('id=acct-bpi');
    mockGetBalanceSnapshots.mockReset().mockResolvedValue({});
    mockUpsertBalanceSnapshot.mockReset().mockResolvedValue(undefined);
    mockOpenQuickAdd.mockClear();
    mockUpdateTransaction.mockClear();
  });

  afterEach(() => {
    cleanup();
    document.body.style.overflow = '';
  });

  test('editing a transfer keeps one row and updates both derived account passbooks', async () => {
    mockTransactions = [
      {
        id: 'tx-transfer-out',
        amount: 100,
        date: '2026-12-10',
        type: 'transaction',
        category: 'Transfer',
        fromAccount: 'acct-bpi',
        toAccount: 'acct-gcash',
        description: 'Move funds',
        createdAt: 100,
        updatedAt: 100,
      },
    ];
    render(<AccountDetailPage />);

    const table = screen.getByRole('table');
    fireEvent.click(
      within(table).getByRole('button', { name: 'Toggle details for Move funds' }),
    );
    fireEvent.click(within(table).getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Transaction' });
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '250' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(mockUpdateTransaction).toHaveBeenCalledTimes(1));
    expect(mockUpdateTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'tx-transfer-out',
        amount: 250,
        type: 'transaction',
        fromAccount: 'acct-bpi',
        toAccount: 'acct-gcash',
      }),
    );
    // Still a single transaction row updating both derived ledgers.
    expect(mockTransactions).toHaveLength(1);
    expect(buildAccountPassbook(mockTransactions, BPI, mockAccounts, null).closingBalance).toBe(750);
    expect(buildAccountPassbook(mockTransactions, GCASH, mockAccounts, null).closingBalance).toBe(
      2250,
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getAllByText('₱750.00').length).toBeGreaterThan(0);
  });

  test('editing a reconciliation adjustment keeps immutable fields and refreshes expected/difference without rewriting snapshots', async () => {
    mockSearchParams = new URLSearchParams('id=acct-bpi&reconcile=1');
    mockGetBalanceSnapshots.mockResolvedValue({
      'acct-bpi': { value: 1100, updatedAt: 1 },
    });
    mockTransactions = [
      {
        id: 'tx-adjust',
        amount: 50,
        date: '2026-12-10',
        type: 'income',
        entryKind: 'reconciliation_adjustment',
        category: 'Reconciliation Adjustment',
        fromAccount: null,
        toAccount: 'acct-bpi',
        feeAmount: 0,
        feeCategory: null,
        description: 'Balance fix',
        createdAt: 100,
        updatedAt: 100,
      },
    ];
    render(<AccountDetailPage />);

    await waitFor(() => {
      expect(
        (screen.getByLabelText('Current balance for BPI Savings') as HTMLInputElement).value,
      ).toBe('1100');
    });
    expect(screen.getByTestId('reconcile-difference-value').textContent).toBe('+₱50.00');

    const table = screen.getByRole('table');
    fireEvent.click(
      within(table).getByRole('button', { name: 'Toggle details for Balance fix' }),
    );
    fireEvent.click(within(table).getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Transaction' });
    expect(within(dialog).getByTestId('reconciliation-adjustment-badge')).toBeTruthy();
    expect(within(dialog).queryByLabelText('Type')).toBeNull();
    expect(within(dialog).queryByLabelText('Category')).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '150' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(mockUpdateTransaction).toHaveBeenCalledTimes(1));
    expect(mockUpdateTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'tx-adjust',
        amount: 150,
        type: 'income',
        entryKind: 'reconciliation_adjustment',
        fromAccount: null,
        toAccount: 'acct-bpi',
        category: 'Reconciliation Adjustment',
        feeAmount: 0,
        feeCategory: null,
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('reconcile-difference-value').textContent).toBe('-₱50.00'),
    );
    // Balance snapshots are independent and must not be rewritten by an edit.
    expect(mockUpsertBalanceSnapshot).not.toHaveBeenCalled();
  });

  test('a row that leaves the filtered passbook disappears cleanly without a stale expansion crash', async () => {
    render(<AccountDetailPage />);
    const table = screen.getByRole('table');
    fireEvent.click(
      within(table).getByRole('button', { name: 'Toggle details for Weekly groceries' }),
    );
    fireEvent.click(within(table).getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Transaction' });
    fireEvent.change(within(dialog).getByLabelText('Date'), {
      target: { value: '2026-11-10' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(mockUpdateTransaction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('heading', { name: 'BPI Savings' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Toggle details for Weekly groceries' })).toBeNull();
    // All-time ending balance remains derived from the moved transaction.
    expect(screen.getAllByText('₱800.00').length).toBeGreaterThan(0);
  });
});
