import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AccountsPage from './page';
import type { Account, AccountBalanceRow, Transaction } from '@/types';
import type { BalanceSheetSummary } from '@/lib/aggregations';

let mockSearchParams = new URLSearchParams();
const mockReplace = jest.fn();

const mockGetBalanceSnapshots = jest.fn();
const mockGetAllStockTransactions = jest.fn();
const mockGetAllDividends = jest.fn();
const mockUseTransactionContext = jest.fn();
const mockUseAuth = jest.fn();
const mockUseTransactions = jest.fn();
const mockOpenQuickAdd = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: jest.fn() }),
  useSearchParams: () => mockSearchParams,
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: 'a',
}));

jest.mock('@/components/layout/Header', () => ({
  Header: () => null,
}));

jest.mock('@/components/accounts/ReconcileDrawer', () => ({
  ReconcileDrawer: () => <div data-testid="reconcile-drawer-stub" />,
}));

jest.mock('@/components/summary/PortfolioSummaryCard', () => ({
  PortfolioSummaryCard: () => null,
}));

jest.mock('@/context/QuickAddContext', () => ({
  useQuickAdd: () => ({ openQuickAdd: mockOpenQuickAdd }),
}));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => mockUseTransactionContext(),
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

jest.mock('@/hooks/useTransactions', () => ({
  useTransactions: () => mockUseTransactions(),
}));

jest.mock('@/hooks/useStocks', () => ({
  useStocks: () => ({ stocks: [], isLoading: false }),
}));

jest.mock('@/lib/idb', () => ({
  getBalanceSnapshots: (...args: unknown[]) => mockGetBalanceSnapshots(...args),
  getAllStockTransactions: (...args: unknown[]) => mockGetAllStockTransactions(...args),
  getAllDividends: (...args: unknown[]) => mockGetAllDividends(...args),
}));

const CHECKING: Account = {
  id: 'bank-checking',
  name: 'BPI Checking',
  startingBalance: 1000,
  sortOrder: 0,
  accountClass: 'asset',
  accountType: 'bank',
  includeInSpendableTotal: true,
  createdAt: 1,
  updatedAt: 1,
};

const CARD: Account = {
  id: 'card-bpi',
  name: 'BPI Credit Card',
  startingBalance: -14250,
  sortOrder: 1,
  accountClass: 'liability',
  accountType: 'credit_card',
  includeInSpendableTotal: false,
  creditLimit: 50000,
  statementDay: 5,
  paymentDueDay: 25,
  rollupGroup: null,
  createdAt: 1,
  updatedAt: 1,
};

const MONTH_YEAR = { year: 2026, month: 11 };

const BALANCE_SHEET: BalanceSheetSummary = {
  spendableCash: 1000,
  savingsAndGoals: 0,
  custodialTotal: 0,
  creditOwed: 500,
  creditOwedWithLimit: 500,
  creditLimitTotal: 1000,
  creditOverpayment: 250,
  netWorth: 157250,
  grossTotalWithCustodial: 157250,
  rollups: [],
  monthlySaved: 0,
  internalTransfersTotal: 0,
};

const ACCOUNT_BALANCES: AccountBalanceRow[] = [
  {
    accountId: CHECKING.id,
    accountName: CHECKING.name,
    startingBalance: 1000,
    inflow: 0,
    outflow: 0,
    endingBalance: 1000,
  },
  {
    accountId: CARD.id,
    accountName: CARD.name,
    startingBalance: -14250,
    inflow: 0,
    outflow: 0,
    endingBalance: -14250,
  },
  {
    accountId: 'TOTAL',
    accountName: 'TOTAL',
    startingBalance: -13250,
    inflow: 0,
    outflow: 0,
    endingBalance: -13250,
  },
];

function setup(overrides?: {
  accounts?: Account[];
  transactions?: Transaction[];
  balanceSheet?: Partial<BalanceSheetSummary>;
}) {
  mockUseTransactions.mockReturnValue({
    accountBalances: ACCOUNT_BALANCES,
    monthYear: MONTH_YEAR,
    setMonthYear: jest.fn(),
    isLoading: false,
    balanceSheet: { ...BALANCE_SHEET, ...overrides?.balanceSheet },
  });
  mockUseTransactionContext.mockReturnValue({
    accounts: overrides?.accounts ?? [CHECKING, CARD],
    transactions: overrides?.transactions ?? [],
    categories: [],
    isScopeVerified: true,
    hideAmounts: false,
  });
  mockUseAuth.mockReturnValue({ state: 'disabled', user: null, authGeneration: 0 });
}

beforeEach(() => {
  mockSearchParams = new URLSearchParams();
  mockReplace.mockReset();
  mockOpenQuickAdd.mockReset();
  mockGetBalanceSnapshots.mockReset().mockResolvedValue({});
  mockGetAllStockTransactions.mockReset().mockResolvedValue([]);
  mockGetAllDividends.mockReset().mockResolvedValue([]);
  setup();
});

afterEach(() => {
  cleanup();
  jest.clearAllMocks();
});

test('accounts KPI values are nowrap, use responsive single-column under 360px, and mixed debt is not green', () => {
  render(<AccountsPage />);

  const grid = screen.getByText('Spendable Cash').closest('div.grid') as HTMLElement;
  expect(grid.className).toContain('grid-cols-1');
  expect(grid.className).toContain('min-[360px]:grid-cols-2');
  expect(grid.className).toContain('sm:grid-cols-4');
  for (const label of ['Spendable Cash', 'Credit Owed', 'Savings & Goals', 'Net Worth']) {
    const value = screen.getByText(label).nextElementSibling as HTMLElement;
    expect(value.className).toContain('tabular-money');
    expect(value.className).toContain('whitespace-nowrap');
  }

  // Owed debt with another card overpaid keeps utilization color, not positive green.
  const creditValue = screen.getByText('Credit Owed').nextElementSibling as HTMLElement;
  expect(creditValue.textContent).toBe('₱500.00');
  expect(creditValue.className).toContain('text-[var(--semantic-warning)]');
  expect(creditValue.className).not.toContain('text-[var(--semantic-positive)]');
});

test('accounts KPI Credit Owed is green only when nothing is owed and a card is overpaid', () => {
  setup({
    balanceSheet: {
      creditOwed: 0,
      creditOwedWithLimit: 0,
      creditOverpayment: 250,
    },
  });
  render(<AccountsPage />);
  const creditValue = screen.getByText('Credit Owed').nextElementSibling as HTMLElement;
  expect(creditValue.textContent).toBe('₱0.00');
  expect(creditValue.className).toContain('text-[var(--semantic-positive)]');
});

test('over-limit credit utilization progressbar exposes real valuenow/valuemax/valuetext without amounts', () => {
  setup({
    accounts: [{ ...CARD, creditLimit: 10000 }],
  });
  render(<AccountsPage />);

  const progress = screen.getByRole('progressbar', {
    name: 'BPI Credit Card credit utilization',
  });
  // 14250 owed / 10000 limit = 142.5% -> max 143, rounded now 143.
  expect(progress.getAttribute('aria-valuemax')).toBe('143');
  expect(progress.getAttribute('aria-valuenow')).toBe('143');
  expect(progress.getAttribute('aria-valuetext')).toBe('143% used');
  expect(progress.getAttribute('aria-valuetext')).not.toContain('₱');
  expect(progress.getAttribute('aria-valuetext')).not.toContain('14,250');
  const fill = progress.firstElementChild as HTMLElement;
  expect(fill.style.width).toBe('100%');
});

test('reconcile account rows expose selected state via aria-pressed', async () => {
  mockSearchParams = new URLSearchParams('tab=reconcile');
  render(<AccountsPage />);

  const checkingRow = screen.getByTestId(`reconcile-row-${CHECKING.id}`);
  const cardRow = screen.getByTestId(`reconcile-row-${CARD.id}`);
  expect(checkingRow.getAttribute('aria-pressed')).toBe('true');
  expect(cardRow.getAttribute('aria-pressed')).toBe('false');

  fireEvent.click(cardRow);
  expect(checkingRow.getAttribute('aria-pressed')).toBe('false');
  expect(cardRow.getAttribute('aria-pressed')).toBe('true');
});

test('reconcile account list keeps pristine rows neutral and formats liability expected/current as positive owed', async () => {
  mockSearchParams = new URLSearchParams('tab=reconcile');
  render(<AccountsPage />);

  await waitFor(() => {
    expect(screen.getByTestId(`reconcile-row-${CARD.id}`)).toBeTruthy();
  });
  expect(screen.getByLabelText('Reconciliation overview date').className).toContain('min-h-11');
  expect(screen.getByLabelText('Reconciliation overview date').className).toContain('lg:min-h-9');

  const checkingRow = screen.getByTestId(`reconcile-row-${CHECKING.id}`);
  expect(within(checkingRow).getByTestId(`reconcile-current-${CHECKING.id}`).textContent).toContain(
    'Current: —',
  );
  expect(within(checkingRow).getByTestId(`reconcile-diff-${CHECKING.id}`).textContent).toBe('—');
  expect(within(checkingRow).getByTestId(`reconcile-status-${CHECKING.id}`).textContent).toBe('—');
  expect(within(checkingRow).getByTestId(`reconcile-expected-${CHECKING.id}`).textContent).toContain(
    'Expected: ₱1,000.00',
  );
  expect(checkingRow.textContent).not.toContain('shortage');

  const cardRow = screen.getByTestId(`reconcile-row-${CARD.id}`);
  expect(within(cardRow).getByTestId(`reconcile-expected-${CARD.id}`).textContent).toContain(
    'Expected Owed: ₱14,250.00',
  );
  expect(cardRow.textContent).not.toContain('-₱14,250.00');
  expect(within(cardRow).getByTestId(`reconcile-current-${CARD.id}`).textContent).toContain(
    'Current: —',
  );
  expect(within(cardRow).getByTestId(`reconcile-diff-${CARD.id}`).textContent).toBe('—');
  expect(cardRow.textContent).not.toContain('surplus');
  expect(cardRow.textContent).not.toContain('shortage');
});

test('reconcile account list hydrates saved snapshots with canonical liability signs', async () => {
  mockSearchParams = new URLSearchParams('tab=reconcile');
  mockGetBalanceSnapshots.mockResolvedValue({
    [CHECKING.id]: { value: 1200, updatedAt: 1 },
    [CARD.id]: { value: -15000, updatedAt: 1 },
  });
  render(<AccountsPage />);

  await waitFor(() => {
    expect(
      within(screen.getByTestId(`reconcile-current-${CHECKING.id}`)).getByText(/Current: ₱1,200\.00/)
    ).toBeTruthy();
  });
  const checkingRow = screen.getByTestId(`reconcile-row-${CHECKING.id}`);
  expect(within(checkingRow).getByTestId(`reconcile-diff-${CHECKING.id}`).textContent).toBe(
    '+₱200.00',
  );
  expect(within(checkingRow).getByTestId(`reconcile-status-${CHECKING.id}`).textContent).toBe(
    'surplus',
  );

  await waitFor(() => {
    expect(
      screen.getByTestId(`reconcile-current-${CARD.id}`).textContent,
    ).toContain('Current Owed: ₱15,000.00');
  });
  const cardRow = screen.getByTestId(`reconcile-row-${CARD.id}`);
  expect(within(cardRow).getByTestId(`reconcile-diff-${CARD.id}`).textContent).toBe('-₱750.00');
  expect(within(cardRow).getByTestId(`reconcile-status-${CARD.id}`).textContent).toBe('shortage');
  expect(cardRow.textContent).not.toContain('-₱15,000.00');
});

test('Accounts workspace tabs support roving keyboard navigation with URL sync', () => {
  render(<AccountsPage />);
  const tablist = screen.getByRole('tablist', { name: 'Accounts workspace sections' });
  const accountsTab = tablist.querySelector('#accounts-tab-accounts') as HTMLButtonElement;
  const reconcileTab = tablist.querySelector('#accounts-tab-reconcile') as HTMLButtonElement;
  const stocksTab = tablist.querySelector('#accounts-tab-stocks') as HTMLButtonElement;
  expect(accountsTab.tabIndex).toBe(0);
  expect(reconcileTab.tabIndex).toBe(-1);
  expect(stocksTab.tabIndex).toBe(-1);
  expect(accountsTab.getAttribute('aria-controls')).toBe('accounts-panel-accounts');

  fireEvent.keyDown(accountsTab, { key: 'ArrowRight' });
  expect(mockReplace).toHaveBeenCalledWith('/accounts?tab=reconcile', { scroll: false });
  expect(reconcileTab.getAttribute('aria-selected')).toBe('true');
  expect(reconcileTab.tabIndex).toBe(0);
  expect(accountsTab.tabIndex).toBe(-1);
  expect(accountsTab.getAttribute('aria-controls')).toBeNull();
  expect(reconcileTab.getAttribute('aria-controls')).toBe('accounts-panel-reconcile');
  expect(document.getElementById('accounts-panel-reconcile')).toBeTruthy();
  expect(document.activeElement).toBe(reconcileTab);

  fireEvent.keyDown(reconcileTab, { key: 'ArrowRight' });
  expect(mockReplace).toHaveBeenCalledWith('/accounts?tab=stocks', { scroll: false });
  expect(stocksTab.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(stocksTab);

  fireEvent.keyDown(stocksTab, { key: 'ArrowLeft' });
  expect(reconcileTab.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(reconcileTab);

  fireEvent.keyDown(reconcileTab, { key: 'Home' });
  expect(accountsTab.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(accountsTab);

  fireEvent.keyDown(accountsTab, { key: 'End' });
  expect(stocksTab.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(stocksTab);

  const tabs = tablist.querySelectorAll('[role="tab"]');
  expect(Array.from(tabs).filter((tab) => (tab as HTMLElement).tabIndex === 0)).toHaveLength(1);
});

test('mobile reconcile selection opens an accessible sheet immediately and restores focus on close', () => {
  mockSearchParams = new URLSearchParams('tab=reconcile');
  const originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: jest.fn().mockImplementation(() => ({
      matches: true,
      media: '(max-width: 1023px)',
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })),
  });
  try {
    render(<AccountsPage />);
    const cardRow = screen.getByTestId(`reconcile-row-${CARD.id}`);
    cardRow.focus();
    fireEvent.click(cardRow);
    const dialog = screen.getByRole('dialog', { name: `Reconcile ${CARD.name}` });
    expect(dialog).toBeTruthy();
    expect(screen.getByTestId('reconcile-drawer-stub')).toBeTruthy();
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(cardRow);
    expect(document.body.style.overflow).toBe('');
  } finally {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  }
});

test('hub Add and Pay shortcuts pass ephemeral account context into Quick Add', () => {
  render(<AccountsPage />);

  const checkingCard = screen
    .getByRole('heading', { name: 'BPI Checking' })
    .closest('article') as HTMLElement;
  fireEvent.click(within(checkingCard).getByRole('button', { name: '+ Add' }));
  expect(mockOpenQuickAdd).toHaveBeenLastCalledWith({
    accountContext: { accountId: CHECKING.id },
  });

  const cardArticle = screen
    .getByRole('heading', { name: 'BPI Credit Card' })
    .closest('article') as HTMLElement;
  fireEvent.click(within(cardArticle).getByRole('button', { name: 'Pay Card' }));
  expect(mockOpenQuickAdd).toHaveBeenLastCalledWith({
    type: 'transaction',
    accountContext: { accountId: CARD.id, direction: 'in' },
    category: 'Transfer',
    description: 'Pay BPI Credit Card',
  });
});
