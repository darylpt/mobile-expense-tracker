import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Account } from '@/types';
import { ReconcileDrawer } from '@/components/accounts/ReconcileDrawer';

const mockGetBalanceSnapshots = jest.fn();
const mockUpsertBalanceSnapshot = jest.fn();
const mockUseTransactionContext = jest.fn();
const mockUseAuth = jest.fn();

jest.mock('@/lib/idb', () => ({
  getBalanceSnapshots: (...args: unknown[]) => mockGetBalanceSnapshots(...args),
  upsertBalanceSnapshot: (...args: unknown[]) => mockUpsertBalanceSnapshot(...args),
  getAllCashDenominations: jest.fn().mockResolvedValue([]),
  addCashDenomination: jest.fn(),
  deleteCashDenominationsByDate: jest.fn(),
}));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => mockUseTransactionContext(),
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    children,
    href,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const CARD: Account = {
  id: 'card-1',
  name: 'BPI Card',
  startingBalance: -1000,
  sortOrder: 0,
  accountClass: 'liability',
  accountType: 'credit_card',
  includeInSpendableTotal: false,
  creditLimit: 20000,
  statementDay: null,
  paymentDueDay: null,
  rollupGroup: null,
  createdAt: 1,
  updatedAt: 1,
};

const CASH_WALLET: Account = {
  id: 'uuid-cash-wallet',
  name: 'Main Wallet',
  startingBalance: 250,
  sortOrder: 0,
  accountClass: 'asset',
  accountType: 'cash',
  includeInSpendableTotal: true,
  createdAt: 1,
  updatedAt: 1,
};

beforeEach(() => {
  mockGetBalanceSnapshots.mockReset().mockResolvedValue({});
  mockUpsertBalanceSnapshot.mockReset().mockResolvedValue(undefined);
  mockUseAuth.mockReturnValue({ state: 'disabled', user: null, authGeneration: 0 });
  mockUseTransactionContext.mockReturnValue({
    transactions: [],
    accounts: [CARD],
    isScopeVerified: true,
    hideAmounts: false,
    addTransaction: jest.fn().mockResolvedValue(undefined),
    refreshTransactions: jest.fn().mockResolvedValue(undefined),
  });
});

afterEach(() => {
  cleanup();
  jest.clearAllMocks();
});

describe('ReconcileDrawer liability presentation and persistence', () => {
  test('maps canonical signed snapshots to positive Amount Owed and stores canonical signed values', async () => {
    mockGetBalanceSnapshots.mockResolvedValue({
      'card-1': { value: -1500, updatedAt: Date.now() },
    });
    let resolveFirstSave: () => void = () => {};
    mockUpsertBalanceSnapshot.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveFirstSave = resolve;
        }),
    );

    render(<ReconcileDrawer account={CARD} />);

    const input = (await screen.findByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe('1500'));
    expect(screen.queryByText('-₱1,500.00')).toBeNull();
    expect(screen.getAllByText('₱1,500.00').length).toBeGreaterThan(0);
    expect(screen.getByText('Expected Owed')).toBeTruthy();
    expect(screen.getByText('₱1,000.00')).toBeTruthy();

    // Positive UI owed persists as canonical negative value.
    fireEvent.change(input, { target: { value: '5000' } });
    expect(screen.getByText('Saving…')).toBeTruthy();
    await waitFor(() =>
      expect(mockUpsertBalanceSnapshot).toHaveBeenCalledWith(
        'card-1',
        expect.objectContaining({ value: -5000 }),
      ),
    );
    await act(async () => {
      resolveFirstSave();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText('Saved to balance snapshot')).toBeTruthy());

    // Negative UI input means overpayment and stores positive canonical value.
    fireEvent.change(input, { target: { value: '-500' } });
    await waitFor(() => {
      const lastCall = mockUpsertBalanceSnapshot.mock.calls.at(-1);
      expect(lastCall?.[0]).toBe('card-1');
      expect(lastCall?.[1]).toEqual(expect.objectContaining({ value: 500 }));
    });
    await waitFor(() => expect(screen.getByText('Credit ₱500.00')).toBeTruthy());

    // -0 is normalized to canonical 0.
    fireEvent.change(input, { target: { value: '-0' } });
    await waitFor(() => {
      const lastCall = mockUpsertBalanceSnapshot.mock.calls.at(-1);
      expect(lastCall?.[1]?.value).toBe(0);
      expect(Object.is(lastCall?.[1]?.value, 0)).toBe(true);
    });
  });

  test('renders cash denominations for a typed Cash Wallet whose name is not Cash', async () => {
    mockUseTransactionContext.mockReturnValue({
      transactions: [],
      accounts: [CASH_WALLET],
      isScopeVerified: true,
      hideAmounts: false,
      addTransaction: jest.fn(),
      refreshTransactions: jest.fn(),
    });

    render(<ReconcileDrawer account={CASH_WALLET} />);

    expect(await screen.findByText('Cash Denomination Breakdown')).toBeTruthy();
    expect(screen.queryByLabelText('Current balance for Main Wallet')).toBeNull();
  });
});
