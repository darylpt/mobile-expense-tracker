import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Account, CashDenomination } from '@/types';
import AvailableBalancePage from '@/app/available-balance/page';

const mockGetBalanceSnapshots = jest.fn();
const mockUpsertBalanceSnapshot = jest.fn();
const mockGetCashDenominationsForAccountDate = jest.fn();
const mockAddCashDenomination = jest.fn();
const mockDeleteCashDenominationsByDate = jest.fn();
const mockUseTransactionContext = jest.fn();
const mockUseAuth = jest.fn();

jest.mock('@/lib/idb', () => ({
  getBalanceSnapshots: (...args: unknown[]) => mockGetBalanceSnapshots(...args),
  upsertBalanceSnapshot: (...args: unknown[]) => mockUpsertBalanceSnapshot(...args),
  getCashDenominationsForAccountDate: (...args: unknown[]) =>
    mockGetCashDenominationsForAccountDate(...args),
  addCashDenomination: (...args: unknown[]) => mockAddCashDenomination(...args),
  deleteCashDenominationsByDate: (...args: unknown[]) =>
    mockDeleteCashDenominationsByDate(...args),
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

const CASH_WALLET: Account = {
  id: 'acct-cash',
  name: 'Cash Wallet',
  startingBalance: 250,
  sortOrder: 0,
  accountClass: 'asset',
  accountType: 'cash',
  includeInSpendableTotal: true,
  createdAt: 1,
  updatedAt: 1,
};

let balanceStore: Record<string, { value: number; updatedAt: number }>;
let denominationStore: CashDenomination[];

function setupPage() {
  mockUseTransactionContext.mockReturnValue({
    transactions: [],
    accounts: [CASH_WALLET],
    isLoading: false,
    isScopeVerified: true,
    hideAmounts: false,
    addTransaction: jest.fn().mockResolvedValue(undefined),
    refreshTransactions: jest.fn().mockResolvedValue(undefined),
  });
  mockUseAuth.mockReturnValue({
    state: 'disabled',
    user: null,
    authGeneration: 0,
  });
}

function findCashInput(): HTMLInputElement {
  return screen.getAllByLabelText('Current balance for Cash Wallet')[0] as HTMLInputElement;
}

beforeEach(() => {
  window.localStorage.clear();
  balanceStore = {};
  denominationStore = [];
  mockGetBalanceSnapshots.mockReset().mockImplementation(async () =>
    Object.fromEntries(
      Object.entries(balanceStore).map(([id, entry]) => [id, { ...entry }]),
    ),
  );
  mockUpsertBalanceSnapshot.mockReset().mockImplementation(
    async (accountId: string, entry: { value: number; useSubSplit?: boolean; subSplits?: { id: string; label: string; amount: number }[] }) => {
      balanceStore[accountId] = {
        value: entry.value,
        updatedAt: Date.now(),
      };
    },
  );
  mockGetCashDenominationsForAccountDate.mockReset().mockImplementation(
    async (accountId: string, date: string) =>
      denominationStore
        .filter((record) => record.accountId === accountId && record.date === date)
        .map((record) => ({ ...record })),
  );
  mockAddCashDenomination.mockReset().mockImplementation(
    async (record: Omit<CashDenomination, 'id'>) => {
      const id = `denom-${denominationStore.length + 1}`;
      denominationStore.push({ ...record, id });
      return id;
    },
  );
  mockDeleteCashDenominationsByDate.mockReset().mockImplementation(
    async (date: string, accountId: string) => {
      denominationStore = denominationStore.filter(
        (record) => !(record.date === date && record.accountId === accountId),
      );
    },
  );
  setupPage();
});

afterEach(() => {
  cleanup();
  jest.clearAllMocks();
});

test('plain → breakdown → plain edit → toggle back/reload keeps one coherent source', async () => {
  const first = render(<AvailableBalancePage />);
  await waitFor(() => expect(findCashInput()).toBeTruthy());

  // 1. Save a plain total.
  fireEvent.change(findCashInput(), { target: { value: '1000' } });
  await waitFor(() => expect(balanceStore['acct-cash']?.value).toBe(1000));
  await waitFor(() =>
    expect(screen.getAllByRole('button', { name: 'Use denominations' }).length).toBeGreaterThan(0),
  );

  // 2. Enter denomination mode and save a ₱500 breakdown.
  fireEvent.click(screen.getAllByRole('button', { name: 'Use denominations' })[0]);
  const regions = await screen.findAllByTestId('cash-denomination-region-acct-cash');
  expect(regions.length).toBeGreaterThan(0);
  const hundredInputs = screen.getAllByLabelText('₱100') as HTMLInputElement[];
  fireEvent.change(hundredInputs[0], { target: { value: '5' } });
  const saveButtons = screen.getAllByRole('button', { name: 'Save Breakdown' });
  fireEvent.click(saveButtons[0]);
  await waitFor(() => expect(balanceStore['acct-cash']?.value).toBe(500));
  expect(denominationStore).toHaveLength(1);
  expect(denominationStore[0]).toMatchObject({
    accountId: 'acct-cash',
    date: expect.any(String),
    denomination: 100,
    count: 5,
  });

  // 3. Switch back to plain total and save ₱1,234.
  fireEvent.click(screen.getAllByRole('button', { name: 'Enter total instead' })[0]);
  fireEvent.change(findCashInput(), { target: { value: '1234' } });
  await waitFor(() => expect(balanceStore['acct-cash']?.value).toBe(1234));
  await waitFor(() => expect(denominationStore).toHaveLength(0));

  // 4. Toggle denominations again: stale ₱500 must not return.
  fireEvent.click(screen.getAllByRole('button', { name: 'Use denominations' })[0]);
  await screen.findAllByTestId('cash-denomination-region-acct-cash');
  await screen.findAllByTestId('cash-denomination-fallback-note');
  expect(screen.getAllByTestId('cash-denomination-fallback-note').length).toBeGreaterThan(0);
  expect(screen.getAllByText('₱1,234.00').length).toBeGreaterThan(0);
  for (const input of screen.getAllByLabelText('₱100') as HTMLInputElement[]) {
    expect(input.value).toBe('0');
  }
  await act(async () => {
    await Promise.resolve();
  });
  expect(balanceStore['acct-cash']?.value).toBe(1234);

  // 5. Reload: the plain total stays authoritative and stale breakdown does not auto-open.
  first.unmount();
  render(<AvailableBalancePage />);
  await waitFor(() => expect(findCashInput().value).toBe('1234'));
  expect(screen.queryAllByTestId('cash-denomination-input')).toHaveLength(0);
  expect(balanceStore['acct-cash']?.value).toBe(1234);
  expect(denominationStore).toHaveLength(0);

  fireEvent.click(screen.getAllByRole('button', { name: 'Use denominations' })[0]);
  await screen.findAllByTestId('cash-denomination-fallback-note');
  expect(screen.getAllByText('₱1,234.00').length).toBeGreaterThan(0);
});

test('multiple cash accounts and archived cash keep independent scoped breakdowns; legacy null rows are ignored', async () => {
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const pettyCash: Account = {
    ...CASH_WALLET,
    id: 'acct-petty',
    name: 'Petty Cash',
  };
  const archivedCash: Account = {
    ...CASH_WALLET,
    id: 'acct-old-cash',
    name: 'Old Cash',
    archived: true,
  };
  mockUseTransactionContext.mockReturnValue({
    transactions: [],
    accounts: [CASH_WALLET, pettyCash, archivedCash],
    isLoading: false,
    isScopeVerified: true,
    hideAmounts: false,
    addTransaction: jest.fn().mockResolvedValue(undefined),
    refreshTransactions: jest.fn().mockResolvedValue(undefined),
  });
  denominationStore = [
    {
      id: 'legacy-null',
      accountId: null,
      date: todayIso,
      denomination: 100,
      count: 99,
    },
  ];

  render(<AvailableBalancePage />);
  await waitFor(() =>
    expect(screen.getAllByTestId('cash-mode-toggle-acct-cash').length).toBeGreaterThan(0),
  );
  expect(screen.getAllByTestId('cash-mode-toggle-acct-petty').length).toBeGreaterThan(0);
  expect(screen.getAllByTestId('cash-mode-toggle-acct-old-cash').length).toBeGreaterThan(0);
  // Legacy null rows are not attributed to any account, so nothing auto-opens.
  expect(screen.queryAllByTestId('cash-denomination-input')).toHaveLength(0);

  // Each cash account opens its own picker and saves only its own date rows.
  fireEvent.click(screen.getAllByTestId('cash-mode-toggle-acct-cash')[0]);
  const cashRegions = await screen.findAllByTestId('cash-denomination-region-acct-cash');
  expect(cashRegions.length).toBeGreaterThan(0);
  const cashHundred = screen
    .getAllByLabelText('₱100')
    .filter((el) => cashRegions[0].contains(el))[0] as HTMLInputElement;
  fireEvent.change(cashHundred, { target: { value: '5' } });
  fireEvent.click(
    within(cashRegions[0]).getByRole('button', { name: 'Save Breakdown' }),
  );
  await waitFor(() => expect(balanceStore['acct-cash']?.value).toBe(500));
  expect(balanceStore['acct-petty']).toBeUndefined();
  expect(denominationStore.filter((r) => r.accountId === 'acct-cash')).toHaveLength(1);
  expect(denominationStore.find((r) => r.id === 'legacy-null')?.count).toBe(99);
  expect(screen.queryAllByTestId('cash-denomination-region-acct-petty')).toHaveLength(0);

  // Plain total on Cash clears only Cash's breakdown, not other accounts/legacy.
  fireEvent.click(screen.getAllByRole('button', { name: 'Enter total instead' })[0]);
  const cashInput = screen.getAllByLabelText('Current balance for Cash Wallet')[0] as HTMLInputElement;
  fireEvent.change(cashInput, { target: { value: '1234' } });
  await waitFor(() => expect(balanceStore['acct-cash']?.value).toBe(1234));
  await waitFor(() =>
    expect(denominationStore.filter((r) => r.accountId === 'acct-cash')).toHaveLength(0),
  );
  expect(denominationStore.find((r) => r.id === 'legacy-null')?.count).toBe(99);

  // Petty Cash has an independent picker and scope (not affected by Cash).
  fireEvent.click(screen.getAllByTestId('cash-mode-toggle-acct-petty')[0]);
  const pettyRegions = await screen.findAllByTestId('cash-denomination-region-acct-petty');
  expect(pettyRegions.length).toBeGreaterThan(0);
  const pettyHundred = screen
    .getAllByLabelText('₱100')
    .filter((el) => pettyRegions[0].contains(el))[0] as HTMLInputElement;
  fireEvent.change(pettyHundred, { target: { value: '2' } });
  fireEvent.click(
    within(pettyRegions[0]).getByRole('button', { name: 'Save Breakdown' }),
  );
  await waitFor(() => expect(balanceStore['acct-petty']?.value).toBe(200));
  expect(balanceStore['acct-cash']?.value).toBe(1234);
  expect(denominationStore.filter((r) => r.accountId === 'acct-petty')).toHaveLength(1);
  expect(denominationStore.find((r) => r.id === 'legacy-null')?.count).toBe(99);

  // Archived cash accounts remain reconcilable with their own scope.
  await waitFor(() =>
    expect(
      screen.getAllByTestId('cash-mode-toggle-acct-old-cash').some(
        (el) => !el.hasAttribute('disabled'),
      ),
    ).toBe(true),
  );
  fireEvent.click(screen.getAllByTestId('cash-mode-toggle-acct-old-cash')[0]);
  const archivedRegions = await screen.findAllByTestId(
    'cash-denomination-region-acct-old-cash',
  );
  expect(archivedRegions.length).toBeGreaterThan(0);
});

test('conflicting stored snapshot and breakdown do not auto-open the stale breakdown', async () => {
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  balanceStore['acct-cash'] = { value: 1234, updatedAt: 1 };
  denominationStore = [{ id: 'd1', accountId: 'acct-cash', date: todayIso, denomination: 100, count: 5 }];

  render(<AvailableBalancePage />);
  await waitFor(() => expect(findCashInput().value).toBe('1234'));
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryAllByTestId('cash-denomination-region-acct-cash')).toHaveLength(0);
  expect(balanceStore['acct-cash']?.value).toBe(1234);

  // Explicitly opening the picker still prefers the carried plain total.
  fireEvent.click(screen.getAllByRole('button', { name: 'Use denominations' })[0]);
  await screen.findAllByTestId('cash-denomination-fallback-note');
  expect(screen.getAllByText('₱1,234.00').length).toBeGreaterThan(0);
  for (const input of screen.getAllByLabelText('₱100') as HTMLInputElement[]) {
    expect(input.value).toBe('0');
  }
  await act(async () => {
    await Promise.resolve();
  });
  expect(balanceStore['acct-cash']?.value).toBe(1234);
});
