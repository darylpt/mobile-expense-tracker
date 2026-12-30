import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Account } from '@/types';
import AvailableBalancePage from '@/app/available-balance/page';

const mockGetBalanceSnapshots = jest.fn();
const mockUpsertBalanceSnapshot = jest.fn();
const mockGetCashDenominationsForAccountDate = jest.fn();
const mockUseTransactionContext = jest.fn();
const mockUseAuth = jest.fn();

jest.mock('@/lib/idb', () => ({
  getBalanceSnapshots: (...args: unknown[]) => mockGetBalanceSnapshots(...args),
  upsertBalanceSnapshot: (...args: unknown[]) => mockUpsertBalanceSnapshot(...args),
  getCashDenominationsForAccountDate: (...args: unknown[]) =>
    mockGetCashDenominationsForAccountDate(...args),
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
  mockGetCashDenominationsForAccountDate.mockReset().mockResolvedValue([]);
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

  test('defaults a typed cash account to plain total and offers opt-in denominations', async () => {
    setupPage(CASH_WALLET);
    render(<AvailableBalancePage />);

    expect(await screen.findAllByLabelText('Current balance for Main Wallet')).not.toHaveLength(0);
    expect(screen.queryAllByTestId('cash-denomination-input')).toHaveLength(0);

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Use denominations' })[0],
    );
    const inputs = await screen.findAllByTestId('cash-denomination-input');
    expect(inputs.length).toBeGreaterThan(0);
    expect(inputs[0].textContent).toBe('uuid-cash-wallet');
  });
  test('pristine load shows neutral difference, empty placeholder, hidden Post Adjustment, and zero writes', async () => {
    render(<AvailableBalancePage />);
    const inputs = (await screen.findAllByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement[];
    expect(inputs.length).toBeGreaterThan(0);
    expect(inputs[0].value).toBe('');
    expect(inputs[0].placeholder).toBe('Enter owed');
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('btn-post-adjustment')).toBeNull();
    expect(screen.queryByTestId('btn-confirm-adjustment')).toBeNull();
    expect(screen.queryByText('-₱1,500.00')).toBeNull();
    expect(screen.queryByText('+₱1,500.00')).toBeNull();
    expect(screen.getByTestId('save-status').textContent).toBe('');
    expect(mockUpsertBalanceSnapshot).not.toHaveBeenCalled();
  });

  test('typing explicit 0 marks the row entered, reveals the difference/Post Adjustment, and preserves 0 in the input', async () => {
    render(<AvailableBalancePage />);
    const inputs = (await screen.findAllByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement[];
    fireEvent.change(inputs[0], { target: { value: '0' } });
    expect(inputs[0].value).toBe('0');
    await waitFor(() =>
      expect(mockUpsertBalanceSnapshot).toHaveBeenCalledWith(
        'card-1',
        expect.objectContaining({ value: 0 }),
      ),
    );
    expect(screen.getAllByText('+₱1,500.00').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('btn-post-adjustment').length).toBeGreaterThan(0);
    expect(screen.queryByText('—')).toBeNull();
  });

  test('Post Adjustment inline confirm focuses Cancel first and restores focus to Post Adjustment on cancel', async () => {
    render(<AvailableBalancePage />);
    const inputs = (await screen.findAllByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement[];
    fireEvent.change(inputs[0], { target: { value: '0' } });
    await waitFor(() =>
      expect(mockUpsertBalanceSnapshot).toHaveBeenCalledWith(
        'card-1',
        expect.objectContaining({ value: 0 }),
      ),
    );

    const postButtons = screen.getAllByTestId('btn-post-adjustment');
    fireEvent.click(postButtons[0]);

    const cancelButtons = screen.getAllByTestId('btn-cancel-adjustment');
    const confirmButtons = screen.getAllByTestId('btn-confirm-adjustment');
    expect(cancelButtons.length).toBeGreaterThan(0);
    expect(document.activeElement?.getAttribute('data-testid')).toBe(
      'btn-cancel-adjustment',
    );
    expect(
      cancelButtons[0].compareDocumentPosition(confirmButtons[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    fireEvent.click(cancelButtons[0]);
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-testid')).toBe(
        'btn-post-adjustment',
      ),
    );
    expect(screen.queryAllByTestId('btn-confirm-adjustment')).toHaveLength(0);
  });

  test('allows intermediate drafts; only never-persisted drafts clear neutral, while a persisted row retains its saved value', async () => {
    render(<AvailableBalancePage />);
    const input = (await screen.findAllByLabelText(
      'Current owed for BPI Card',
    ))[0] as HTMLInputElement;

    // Drafts cannot persist: "-" and clearing it return to pristine neutral.
    fireEvent.change(input, { target: { value: '-' } });
    expect(input.value).toBe('-');
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(mockUpsertBalanceSnapshot).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '' } });
    expect(input.value).toBe('');
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('btn-post-adjustment')).toBeNull();
    expect(mockUpsertBalanceSnapshot).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '0.' } });
    expect(input.value).toBe('0.');
    await waitFor(() =>
      expect(mockUpsertBalanceSnapshot).toHaveBeenCalledWith(
        'card-1',
        expect.objectContaining({ value: 0 }),
      ),
    );

    const callsBeforeClear = mockUpsertBalanceSnapshot.mock.calls.length;
    fireEvent.change(input, { target: { value: '' } });
    // The persisted 0 remains the saved value (empty draft, zero overwrite,
    // difference/Post Adjustment stay visible) matching IDB/sync and sibling views.
    expect(input.value).toBe('');
    expect(screen.getAllByText('+₱1,500.00').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('btn-post-adjustment').length).toBeGreaterThan(0);
    expect(mockUpsertBalanceSnapshot.mock.calls.length).toBe(callsBeforeClear);
    expect(
      mockUpsertBalanceSnapshot.mock.calls.some(
        ([, payload]) => payload.value === 0,
      ),
    ).toBe(true); // the earlier explicit "0." edit, not the clear
  });

  test('hydrates saved snapshots as today and keeps the saved value when a saved row draft is cleared', async () => {
    mockGetBalanceSnapshots.mockResolvedValue({
      'card-1': { value: -2500, updatedAt: 1_700_000_000_000 },
    });
    render(<AvailableBalancePage />);
    const input = (await screen.findAllByLabelText(
      'Current owed for BPI Card',
    ))[0] as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe('2500'));
    expect(screen.getAllByText('-₱1,000.00').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('btn-post-adjustment').length).toBeGreaterThan(0);

    await waitFor(() =>
      expect(mockUpsertBalanceSnapshot).toHaveBeenCalledWith(
        'card-1',
        expect.objectContaining({ value: -2500 }),
      ),
    );
    mockUpsertBalanceSnapshot.mockClear();
    fireEvent.change(input, { target: { value: '' } });
    expect(input.value).toBe('');
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      mockUpsertBalanceSnapshot.mock.calls.some(
        ([, payload]) => payload.value === 0 || payload.value === -0,
      ),
    ).toBe(false);

    fireEvent.change(input, { target: { value: '3000' } });
    await waitFor(() =>
      expect(mockUpsertBalanceSnapshot).toHaveBeenCalledWith(
        'card-1',
        expect.objectContaining({ value: -3000 }),
      ),
    );
  });

  test('scope switch resets draft inputs and pending unentered state', async () => {
    const { rerender } = render(<AvailableBalancePage />);
    const input = (await screen.findAllByLabelText(
      'Current owed for BPI Card',
    ))[0] as HTMLInputElement;
    fireEvent.change(input, { target: { value: '123' } });
    expect(input.value).toBe('123');

    mockUseAuth.mockReturnValue({
      state: 'authenticated',
      user: { id: 'user-2' },
      authGeneration: 1,
    });
    rerender(<AvailableBalancePage />);
    const nextInputs = (await screen.findAllByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement[];
    await waitFor(() => {
      expect(nextInputs.every((el) => el.value === '')).toBe(true);
    });
    expect(nextInputs.every((el) => el.placeholder === 'Enter owed')).toBe(true);
  });

  test('masks current balance and sub-split amount inputs under hideAmounts with focus reveal and raw save', async () => {
    mockUseTransactionContext.mockReturnValue({
      transactions: [],
      accounts: [CARD],
      isLoading: false,
      isScopeVerified: true,
      hideAmounts: true,
      addTransaction: jest.fn().mockResolvedValue(undefined),
      refreshTransactions: jest.fn().mockResolvedValue(undefined),
    });
    mockGetBalanceSnapshots.mockResolvedValue({
      'card-1': { value: -1500, updatedAt: 1_700_000_000_000 },
    });
    render(<AvailableBalancePage />);
    const inputs = (await screen.findAllByLabelText(
      'Current owed for BPI Card',
    )) as HTMLInputElement[];
    expect(inputs.length).toBeGreaterThan(0);
    await waitFor(() => expect(inputs[0].value).toBe(''));
    expect(inputs[0].placeholder).toBe('****');

    fireEvent.focus(inputs[0]);
    expect(inputs[0].value).toBe('1500');
    fireEvent.change(inputs[0], { target: { value: '5000' } });
    expect(inputs[0].value).toBe('5000');
    fireEvent.blur(inputs[0]);
    expect(inputs[0].value).toBe('');
    await waitFor(() =>
      expect(mockUpsertBalanceSnapshot).toHaveBeenCalledWith(
        'card-1',
        expect.objectContaining({ value: -5000 }),
      ),
    );

    // Sub-split amount inputs mask while unfocused; labels stay visible.
    fireEvent.click(screen.getAllByLabelText('Enable sub-split')[0]);
    fireEvent.click(screen.getAllByRole('button', { name: '+ Add sub-split' })[0]);
    const subAmount = screen.getAllByLabelText('Sub-split amount')[0] as HTMLInputElement;
    expect(subAmount.value).toBe('');
    expect(subAmount.placeholder).toBe('****');
    expect((screen.getAllByLabelText('Sub-split label')[0] as HTMLInputElement).placeholder).toBe('Label');
    fireEvent.focus(subAmount);
    expect(subAmount.placeholder).toBe('0.00');
    fireEvent.change(subAmount, { target: { value: '250' } });
    expect(subAmount.value).toBe('250');
    fireEvent.blur(subAmount);
    expect(subAmount.value).toBe('');
  });

});

test('multi-cash accounts each get an independent denomination toggle and scope', async () => {
  const secondCash: Account = {
    ...CASH_WALLET,
    id: 'uuid-petty-cash',
    name: 'Petty Cash',
  };
  mockUseTransactionContext.mockReturnValue({
    transactions: [],
    accounts: [CASH_WALLET, secondCash],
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
  render(<AvailableBalancePage />);
  expect(await screen.findAllByLabelText('Current balance for Main Wallet')).not.toHaveLength(0);
  expect(await screen.findAllByLabelText('Current balance for Petty Cash')).not.toHaveLength(0);
  expect(screen.getAllByTestId('cash-mode-toggle-uuid-cash-wallet').length).toBeGreaterThan(0);
  expect(screen.getAllByTestId('cash-mode-toggle-uuid-petty-cash').length).toBeGreaterThan(0);
  expect(screen.queryAllByTestId('cash-denomination-input')).toHaveLength(0);

  fireEvent.click(screen.getAllByTestId('cash-mode-toggle-uuid-cash-wallet')[0]);
  const mainInputs = await screen.findAllByTestId('cash-denomination-input');
  expect(mainInputs.length).toBeGreaterThan(0);
  expect(mainInputs.every((el) => el.textContent === 'uuid-cash-wallet')).toBe(true);
  expect(screen.queryAllByTestId('cash-denomination-region-uuid-petty-cash')).toHaveLength(0);

  fireEvent.click(screen.getAllByTestId('cash-mode-toggle-uuid-petty-cash')[0]);
  const bothInputs = await screen.findAllByTestId('cash-denomination-input');
  expect(bothInputs.some((el) => el.textContent === 'uuid-petty-cash')).toBe(true);
  expect(bothInputs.some((el) => el.textContent === 'uuid-cash-wallet')).toBe(true);
});

test('existing today breakdown snapshot auto-opens denomination mode only for its scoped account', async () => {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  mockGetCashDenominationsForAccountDate.mockImplementation(async (accountId: string) =>
    accountId === CASH_WALLET.id
      ? [{ id: 'd1', accountId: CASH_WALLET.id, date: today, denomination: 100, count: 4 }]
      : [],
  );
  setupPage(CASH_WALLET);
  render(<AvailableBalancePage />);
  expect((await screen.findAllByTestId('cash-denomination-input')).length).toBeGreaterThan(0);
  expect(
    screen
      .getAllByTestId('cash-denomination-input')
      .every((el) => el.textContent === CASH_WALLET.id),
  ).toBe(true);
});

test('legacy null accountId rows never auto-open or attribute to a cash account', async () => {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // Defensive: even if a caller/mocked read returns unscoped legacy rows, the
  // page ignores anything whose accountId does not match the scoped account.
  mockGetCashDenominationsForAccountDate.mockResolvedValue([
    { id: 'legacy', accountId: null, date: today, denomination: 100, count: 4 },
  ]);
  setupPage(CASH_WALLET);
  render(<AvailableBalancePage />);
  expect(await screen.findAllByLabelText('Current balance for Main Wallet')).not.toHaveLength(0);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryAllByTestId('cash-denomination-input')).toHaveLength(0);
});

test('archived cash account keeps its own scoped denomination picker alongside an active cash account', async () => {
  const activeCash: Account = {
    ...CASH_WALLET,
    id: 'uuid-active-cash',
    name: 'Active Wallet',
  };
  const archivedCash: Account = {
    ...CASH_WALLET,
    id: 'uuid-archived-cash',
    name: 'Old Cash',
    archived: true,
  };
  mockUseTransactionContext.mockReturnValue({
    transactions: [],
    accounts: [activeCash, archivedCash],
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
  render(<AvailableBalancePage />);
  expect(await screen.findAllByLabelText('Current balance for Active Wallet')).not.toHaveLength(0);
  expect(await screen.findAllByLabelText('Current balance for Old Cash')).not.toHaveLength(0);
  expect(screen.getAllByTestId('cash-mode-toggle-uuid-active-cash').length).toBeGreaterThan(0);
  expect(screen.getAllByTestId('cash-mode-toggle-uuid-archived-cash').length).toBeGreaterThan(0);

  fireEvent.click(screen.getAllByTestId('cash-mode-toggle-uuid-active-cash')[0]);
  const activeInputs = await screen.findAllByTestId('cash-denomination-input');
  expect(activeInputs.length).toBeGreaterThan(0);
  expect(activeInputs.every((el) => el.textContent === 'uuid-active-cash')).toBe(true);
  expect(screen.queryAllByTestId('cash-denomination-region-uuid-archived-cash')).toHaveLength(0);

  fireEvent.click(screen.getAllByTestId('cash-mode-toggle-uuid-archived-cash')[0]);
  const allInputs = await screen.findAllByTestId('cash-denomination-input');
  expect(allInputs.some((el) => el.textContent === 'uuid-archived-cash')).toBe(true);
  expect(screen.queryAllByTestId('cash-denomination-region-uuid-archived-cash').length).toBeGreaterThan(0);
});
