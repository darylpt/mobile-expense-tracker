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

let mockCashTotalChange:
  | ((total: number, meta?: { source: 'load' | 'edit' }) => void)
  | null = null;

jest.mock('@/components/available-balance/CashDenominationInput', () => ({
  CashDenominationInput: ({
    onTotalChange,
  }: {
    onTotalChange: (total: number, meta?: { source: 'load' | 'edit' }) => void;
  }) => {
    mockCashTotalChange = onTotalChange;
    return <div data-testid="cash-denomination-input" />;
  },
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
  mockCashTotalChange = null;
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
  test('pristine load is neutral, hides Post Adjustment, and writes nothing', async () => {
    render(<ReconcileDrawer account={CARD} />);

    const input = (await screen.findByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement;
    await waitFor(() => expect(input.placeholder).toBe('Enter owed'));
    expect(input.value).toBe('');
    expect(screen.getByTestId('reconcile-current-value').textContent).toBe('—');
    expect(screen.getByTestId('reconcile-difference-value').textContent).toBe('—');
    expect(screen.getByText('—', { selector: 'span' })).toBeTruthy();
    expect(screen.queryByTestId('btn-post-adjustment')).toBeNull();
    expect(screen.queryByText('Shortage')).toBeNull();
    expect(screen.queryByText('Balanced')).toBeNull();
    expect(mockUpsertBalanceSnapshot).not.toHaveBeenCalled();
  });

  test('allows intermediate drafts; a persisted explicit 0 retains its saved value after clearing', async () => {
    render(<ReconcileDrawer account={CARD} />);
    const input = (await screen.findByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement;

    // Never-persisted draft returns to pristine neutral on clear.
    fireEvent.change(input, { target: { value: '-' } });
    expect(input.value).toBe('-');
    expect(screen.getByTestId('reconcile-current-value').textContent).toBe('—');
    expect(screen.getByTestId('reconcile-difference-value').textContent).toBe('—');
    expect(mockUpsertBalanceSnapshot).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '' } });
    expect(input.value).toBe('');
    expect(screen.getByTestId('reconcile-current-value').textContent).toBe('—');
    expect(screen.getByTestId('reconcile-difference-value').textContent).toBe('—');
    expect(mockUpsertBalanceSnapshot).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '0.' } });
    expect(input.value).toBe('0.');
    await waitFor(() =>
      expect(mockUpsertBalanceSnapshot).toHaveBeenCalledWith(
        'card-1',
        expect.objectContaining({ value: 0 }),
      ),
    );
    expect(screen.getByTestId('reconcile-difference-value').textContent).toBe('+₱1,000.00');
    expect(screen.getByTestId('btn-post-adjustment')).toBeTruthy();

    const callsBeforeClear = mockUpsertBalanceSnapshot.mock.calls.length;
    fireEvent.change(input, { target: { value: '' } });
    // Already persisted: empty draft keeps the saved 0 and its difference/Post
    // Adjustment state, with no 0 overwrite.
    expect(input.value).toBe('');
    expect(screen.getByTestId('reconcile-current-value').textContent).toContain('₱0.00');
    expect(screen.getByTestId('reconcile-difference-value').textContent).toBe('+₱1,000.00');
    expect(screen.getByTestId('btn-post-adjustment')).toBeTruthy();
    expect(mockUpsertBalanceSnapshot.mock.calls.length).toBe(callsBeforeClear);
  });

  test('preserves cash denomination hydration when the snapshot read resolves later with no snapshot', async () => {
    let resolveSnapshots: (value: Record<string, never>) => void = () => {};
    mockGetBalanceSnapshots.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSnapshots = resolve;
      }),
    );
    mockUseTransactionContext.mockReturnValue({
      transactions: [],
      accounts: [CASH_WALLET],
      isScopeVerified: true,
      hideAmounts: false,
      addTransaction: jest.fn(),
      refreshTransactions: jest.fn(),
    });

    render(<ReconcileDrawer account={CASH_WALLET} />);
    await waitFor(() => expect(mockCashTotalChange).not.toBeNull());
    await act(async () => {
      mockCashTotalChange?.(750, { source: 'load' });
    });
    expect(screen.getByTestId('reconcile-current-value').textContent).toContain('₱750.00');
    expect(mockUpsertBalanceSnapshot).not.toHaveBeenCalled();

    await act(async () => {
      resolveSnapshots({});
      await Promise.resolve();
    });
    expect(screen.getByTestId('reconcile-current-value').textContent).toContain('₱750.00');
    expect(screen.getByTestId('reconcile-difference-value').textContent).not.toBe('—');
  });

  test('inline Post Adjustment confirm focuses Cancel first and restores focus on cancel', async () => {
    mockGetBalanceSnapshots.mockResolvedValue({
      'card-1': { value: -1500, updatedAt: 1_700_000_000_000 },
    });
    render(<ReconcileDrawer account={CARD} />);
    const input = (await screen.findByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe('1500'));

    const postButton = screen.getByTestId('btn-post-adjustment') as HTMLButtonElement;
    postButton.focus();
    fireEvent.click(postButton);

    const cancelButton = screen.getByTestId('btn-cancel-adjustment') as HTMLButtonElement;
    const confirmButton = screen.getByTestId('btn-confirm-adjustment') as HTMLButtonElement;
    expect(document.activeElement).toBe(cancelButton);
    expect(
      cancelButton.compareDocumentPosition(confirmButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    fireEvent.click(cancelButton);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId('btn-post-adjustment'))
    );
  });

  test('preserves an early user edit when the saved snapshot resolves later', async () => {
    let resolveSnapshots: (
      value: Record<string, { value: number; updatedAt: number }>,
    ) => void = () => {};
    mockGetBalanceSnapshots.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSnapshots = resolve;
      }),
    );

    render(<ReconcileDrawer account={CARD} />);
    const input = (await screen.findByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '500' } });
    await waitFor(() =>
      expect(mockUpsertBalanceSnapshot).toHaveBeenCalledWith(
        'card-1',
        expect.objectContaining({ value: -500 }),
      ),
    );

    await act(async () => {
      resolveSnapshots({ 'card-1': { value: -1500, updatedAt: 1 } });
      await Promise.resolve();
    });
    expect(input.value).toBe('500');
    expect(screen.getByTestId('reconcile-current-value').textContent).toContain('₱500.00');
  });

  test('clearing a saved snapshot shows an empty draft without overwriting 0 until valid input', async () => {
    mockGetBalanceSnapshots.mockResolvedValue({
      'card-1': { value: -1500, updatedAt: 1_700_000_000_000 },
    });
    render(<ReconcileDrawer account={CARD} />);
    const input = (await screen.findByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe('1500'));
    expect(screen.getByTestId('btn-post-adjustment')).toBeTruthy();
    mockUpsertBalanceSnapshot.mockClear();

    fireEvent.change(input, { target: { value: '' } });
    expect(input.value).toBe('');
    expect(screen.getByTestId('reconcile-current-value').textContent).toContain('₱1,500.00');
    expect(mockUpsertBalanceSnapshot).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '3000' } });
    await waitFor(() =>
      expect(mockUpsertBalanceSnapshot).toHaveBeenCalledWith(
        'card-1',
        expect.objectContaining({ value: -3000 }),
      ),
    );
  });

  test('masks the current balance input under hideAmounts, reveals on focus, re-masks on blur, and saves raw values', async () => {
    mockUseTransactionContext.mockReturnValue({
      transactions: [],
      accounts: [CARD],
      isScopeVerified: true,
      hideAmounts: true,
      addTransaction: jest.fn().mockResolvedValue(undefined),
      refreshTransactions: jest.fn().mockResolvedValue(undefined),
    });
    mockGetBalanceSnapshots.mockResolvedValue({
      'card-1': { value: -1500, updatedAt: 1_700_000_000_000 },
    });
    render(<ReconcileDrawer account={CARD} />);
    const input = (await screen.findByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe(''));
    expect(input.placeholder).toBe('****');

    fireEvent.focus(input);
    expect(input.value).toBe('1500');
    expect(input.placeholder).toBe('Enter owed');
    fireEvent.change(input, { target: { value: '5000' } });
    expect(input.value).toBe('5000');
    fireEvent.blur(input);
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('****');
    await waitFor(() =>
      expect(mockUpsertBalanceSnapshot).toHaveBeenCalledWith(
        'card-1',
        expect.objectContaining({ value: -5000 }),
      ),
    );
    // Reference to suppress unused in-memory old snapshot assertion if any.
    expect(screen.getByLabelText('Reconciliation date for BPI Card')).toBeTruthy();
  });

});
