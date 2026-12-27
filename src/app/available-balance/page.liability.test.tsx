import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Account } from '@/types';
import AvailableBalancePage from '@/app/available-balance/page';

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

jest.mock('@/components/layout/Header', () => ({
  Header: () => null,
}));

jest.mock('@/components/available-balance/CashDenominationInput', () => ({
  CashDenominationInput: ({ accountId }: { accountId?: string }) => (
    <div data-testid="cash-denomination-input">{accountId}</div>
  ),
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
  startingBalance: -1500,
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

function setupPage(account: Account) {
  mockUseTransactionContext.mockReturnValue({
    transactions: [],
    accounts: [account],
    isLoading: false,
    isScopeVerified: true,
    hideAmounts: false,
    addTransaction: jest.fn().mockResolvedValue(undefined),
    refreshTransactions: jest.fn().mockResolvedValue(undefined),
  });
  mockUseAuth.mockReturnValue({
    state: 'authenticated',
    user: { id: 'user-1' },
    authGeneration: 0,
  });
}

beforeEach(() => {
  window.localStorage.clear();
  mockGetBalanceSnapshots.mockReset().mockResolvedValue({});
  mockUpsertBalanceSnapshot.mockReset().mockResolvedValue(undefined);
  setupPage(CARD);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  jest.clearAllMocks();
});

describe('AvailableBalancePage liability and cash-wallet presentation', () => {
  test('shows owed-positive liability values and saves canonical signed snapshots with status', async () => {
    let resolveFirstSave: () => void = () => {};
    mockUpsertBalanceSnapshot.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveFirstSave = resolve;
        }),
    );

    render(<AvailableBalancePage />);

    const inputs = (await screen.findAllByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement[];
    expect(inputs.length).toBeGreaterThan(0);
    expect(screen.getAllByText('Expected Owed').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₱1,500.00').length).toBeGreaterThan(0);
    expect(screen.queryByText('-₱1,500.00')).toBeNull();

    fireEvent.change(inputs[0], { target: { value: '5000' } });
    expect(screen.getByTestId('save-status').textContent).toBe('Saving…');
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
    await waitFor(() => expect(screen.getByTestId('save-status').textContent).toBe('Saved'));

    fireEvent.change(inputs[0], { target: { value: '-500' } });
    await waitFor(() => {
      const lastCall = mockUpsertBalanceSnapshot.mock.calls.at(-1);
      expect(lastCall?.[0]).toBe('card-1');
      expect(lastCall?.[1]).toEqual(expect.objectContaining({ value: 500 }));
    });
    expect(inputs[0].value).toBe('-500');

    fireEvent.change(inputs[0], { target: { value: '-0' } });
    await waitFor(() => {
      const lastCall = mockUpsertBalanceSnapshot.mock.calls.at(-1);
      expect(lastCall?.[1]?.value).toBe(0);
      expect(Object.is(lastCall?.[1]?.value, 0)).toBe(true);
    });

    mockUpsertBalanceSnapshot.mockRejectedValueOnce(new Error('write failed'));
    fireEvent.change(inputs[0], { target: { value: '100' } });
    await waitFor(() =>
      expect(screen.getByTestId('save-status').textContent).toBe('Save failed'),
    );
  });

  test('renders CashDenominationInput for a typed cash account whose name is not Cash', async () => {
    setupPage(CASH_WALLET);
    render(<AvailableBalancePage />);

    const inputs = await screen.findAllByTestId('cash-denomination-input');
    expect(inputs.length).toBeGreaterThan(0);
    expect(inputs[0].textContent).toBe('uuid-cash-wallet');
    expect(screen.queryByLabelText('Current balance for Main Wallet')).toBeNull();
  });
});
