import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MonthlySummaryCard } from './MonthlySummaryCard';
import { BudgetWatchlist } from './BudgetWatchlist';
import { CategoryBreakdown } from './CategoryBreakdown';
import { BalanceSheetSummary as BalanceSheetSummaryCard } from './BalanceSheetSummary';
import type { BudgetProgressRow } from '@/lib/budgets';
import type { BalanceSheetSummary } from '@/lib/aggregations';
import { SAVINGS_MIGRATION_NOTICE_KEY } from '@/lib/constants';
import type {
  Account,
  AccountBalanceRow,
  AccountBreakdownItem,
  BudgetTarget,
  Category,
  CategoryBreakdownItem,
  MonthlySummary,
  MonthYear,
  Transaction,
} from '@/types';

const mockUseTransactions = jest.fn();
const mockUseTransactionContext = jest.fn();
const mockUseCategories = jest.fn();
const mockUseAccounts = jest.fn();
const mockGetAllBudgetTargets = jest.fn<Promise<BudgetTarget[]>, []>();
const mockSetBudgetTarget = jest.fn<Promise<void>, [string, number, string?]>();

jest.mock('@/hooks/useTransactions', () => ({
  useTransactions: () => mockUseTransactions(),
}));

let mockAuthState: {
  state: 'disabled' | 'authenticated';
  user: { id: string } | null;
  authGeneration: number;
} = { state: 'disabled', user: null, authGeneration: 0 };

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({
    isScopeVerified: true,
    ...mockUseTransactionContext(),
  }),
}));

jest.mock('@/hooks/useCategories', () => ({
  useCategories: () => mockUseCategories(),
}));

jest.mock('@/hooks/useAccounts', () => ({
  useAccounts: () => mockUseAccounts(),
}));

jest.mock('@/lib/idb', () => ({
  getAllBudgetTargets: () => mockGetAllBudgetTargets(),
  setBudgetTarget: (cat: string, amount: number, month?: string) =>
    mockSetBudgetTarget(cat, amount, month),
}));

const SAMPLE_CATEGORIES: Category[] = [
  { id: 'cat-inc-1', name: 'Salary', type: 'income', sortOrder: 0, createdAt: 1, updatedAt: 1 },
  { id: 'cat-exp-1', name: 'Food', type: 'expense', sortOrder: 0, createdAt: 1, updatedAt: 1 },
  { id: 'cat-exp-2', name: 'Utilities', type: 'expense', sortOrder: 1, createdAt: 1, updatedAt: 1 },
  { id: 'cat-exp-3', name: 'Travel', type: 'expense', sortOrder: 2, createdAt: 1, updatedAt: 1 },
  { id: 'cat-tr-1', name: 'Bank Transfer', type: 'transaction', sortOrder: 0, createdAt: 1, updatedAt: 1 },
];

const SAMPLE_ACCOUNTS: Account[] = [
  { id: 'cash', name: 'Cash', startingBalance: 500, sortOrder: 0, createdAt: 1, updatedAt: 1 },
  { id: 'bank-a', name: 'Bank A', startingBalance: 2000, sortOrder: 1, createdAt: 1, updatedAt: 1 },
];

function setupMocks(overrides?: {
  monthYear?: MonthYear;
  summary?: Partial<MonthlySummary>;
  monthTransactions?: Transaction[];
  allTransactions?: Transaction[];
  accountBalances?: AccountBalanceRow[];
  categories?: Category[];
  budgetTargets?: BudgetTarget[];
  categoryBreakdown?: CategoryBreakdownItem[];
  accountBreakdown?: AccountBreakdownItem[];
  balanceSheet?: Partial<BalanceSheetSummary> & { creditOwedWithLimit?: number };
  hideAmounts?: boolean;
  isScopeVerified?: boolean;
  isLoading?: boolean;
  accounts?: Account[];
}) {
  const monthYear = overrides?.monthYear ?? { year: 2026, month: 11 }; // December 2026 -> '2026-12'
  const categories = overrides?.categories ?? SAMPLE_CATEGORIES;
  const monthTransactions = overrides?.monthTransactions ?? [
    {
      id: 'tx-1',
      amount: 1000,
      date: '2026-12-05',
      type: 'income',
      category: 'Salary',
      fromAccount: null,
      toAccount: 'bank-a',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'tx-2',
      amount: 2500,
      date: '2026-12-10',
      type: 'expense',
      category: 'Food',
      fromAccount: 'cash',
      toAccount: null,
      createdAt: 2,
      updatedAt: 2,
    },
  ];
  const allTransactions = overrides?.allTransactions ?? monthTransactions;
  const summary: MonthlySummary = {
    totalIncome: 1000,
    totalExpenses: 2500,
    netBalance: -1500,
    incomeCount: 1,
    expenseCount: 1,
    transferCount: 0,
    ...overrides?.summary,
  };
  const accountBalances: AccountBalanceRow[] = overrides?.accountBalances ?? [
    {
      accountId: 'cash',
      accountName: 'Cash',
      startingBalance: 500,
      inflow: 0,
      outflow: 2500,
      endingBalance: -2000,
    },
    {
      accountId: 'bank-a',
      accountName: 'Bank A',
      startingBalance: 2000,
      inflow: 1000,
      outflow: 0,
      endingBalance: 3000,
    },
    {
      accountId: 'TOTAL',
      accountName: 'TOTAL',
      startingBalance: 2500,
      inflow: 1000,
      outflow: 2500,
      endingBalance: 1000,
    },
  ];

  mockGetAllBudgetTargets.mockResolvedValue(
    overrides?.budgetTargets ?? [
      {
        id: 'bt-1',
        category: 'Food',
        month: '2026-12',
        amount: 2000,
        createdAt: 1,
        updatedAt: 1,
      },
    ]
  );
  mockSetBudgetTarget.mockResolvedValue();

  const balanceSheet: BalanceSheetSummary & { creditOwedWithLimit?: number } = {
    spendableCash: 500,
    savingsAndGoals: 0,
    custodialTotal: 0,
    creditOwed: 0,
    creditOwedWithLimit: 0,
    creditLimitTotal: 0,
    creditOverpayment: 0,
    netWorth: 500,
    grossTotalWithCustodial: 500,
    rollups: [],
    monthlySaved: 0,
    internalTransfersTotal: 0,
    ...overrides?.balanceSheet,
  };

  const setMonthYear = jest.fn();
  const isLoading = overrides?.isLoading ?? false;

  mockUseTransactions.mockReturnValue({
    transactions: allTransactions,
    categories,
    monthTransactions,
    sortedTransactions: monthTransactions,
    isLoading,
    error: null,
    monthYear,
    setMonthYear,
    summary,
    accountBalances,
    balanceSheet,
    categoryBreakdown: overrides?.categoryBreakdown ?? [],
    accountBreakdown: overrides?.accountBreakdown ?? [],
    addTransaction: jest.fn(),
    updateTransaction: jest.fn(),
    deleteTransaction: jest.fn(),
    refreshTransactions: jest.fn(),
  });

  const accounts = overrides?.accounts ?? SAMPLE_ACCOUNTS;

  mockUseTransactionContext.mockReturnValue({
    transactions: allTransactions,
    accounts,
    categories,
    isLoading,
    isScopeVerified: overrides?.isScopeVerified ?? true,
    error: null,
    monthYear,
    setMonthYear,
    addTransaction: jest.fn(),
    updateTransaction: jest.fn(),
    deleteTransaction: jest.fn(),
    refreshTransactions: jest.fn(),
    hideAmounts: overrides?.hideAmounts ?? false,
    toggleHideAmounts: jest.fn(),
  });

  mockUseCategories.mockReturnValue({
    categories,
    isLoading: false,
    error: null,
    getCategoriesByType: (type: Category['type']) =>
      categories.filter((c) => c.type === type),
  });

  mockUseAccounts.mockReturnValue({
    accounts,
    isLoading: false,
    error: null,
  });

  return { setMonthYear };
}

function expectSnapshotField(
  row: HTMLElement,
  field: 'starting' | 'inflow' | 'outflow' | 'ending',
  expected: string
) {
  const el = within(row).getByTestId(`account-snapshot-${field}`);
  expect(el.textContent).toContain(expected);
}

function expectLabeledAmountIn(root: HTMLElement, label: string, amount: string) {
  const labelEl = within(root).getByText(label, { exact: true });
  let node: HTMLElement | null = labelEl;
  for (let depth = 0; depth <= 6 && node; depth += 1) {
    if ((node.textContent ?? '').includes(amount)) return;
    node = node.parentElement;
  }
  throw new Error(`Expected ${label} to be within 6 ancestors of ${amount}`);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuthState = { state: 'disabled', user: null, authGeneration: 0 };
  window.localStorage.removeItem(SAVINGS_MIGRATION_NOTICE_KEY);
});

describe('BudgetWatchlist', () => {
  test('renders planned, actual, and signed difference without hidden mobile classes', () => {
    const rows: BudgetProgressRow[] = [
      {
        category: 'Food',
        planned: 2000,
        spent: 2500,
        difference: -500,
        percentUsed: 125,
        status: 'over',
        hasActivity: true,
      },
      {
        category: 'Utilities',
        planned: 1000,
        spent: 850,
        difference: 150,
        percentUsed: 85,
        status: 'warn',
        hasActivity: true,
      },
      {
        category: 'Travel',
        planned: 0,
        spent: 0,
        difference: 0,
        percentUsed: 0,
        status: 'unbudgeted',
        hasActivity: false,
      },
    ];

    const { container } = render(
      <BudgetWatchlist
        rows={rows}
        totalPlanned={3000}
        totalSpent={3350}
        totalDifference={-350}
        monthLabel="December 2026"
      />
    );

    const section = screen.getByRole('region', { name: 'Budget Watchlist' });
    expect(section).toBeTruthy();

    // Must never be hidden on mobile viewports
    let node: HTMLElement | null = section;
    while (node && node !== container.parentElement) {
      expect(node.className).not.toMatch(/\bhidden\b/);
      node = node.parentElement;
    }

    // Plan-compatible default behavior: no Overview health summary.
    expect(screen.queryByTestId('budget-health-summary')).toBeNull();

    // Header totals with exact signed difference; values must not truncate.
    const plannedTotal = screen.getByText('₱3,000.00');
    expect(plannedTotal).toBeTruthy();
    expect(plannedTotal.className).not.toContain('truncate');
    const actualTotal = screen.getByText('₱3,350.00');
    expect(actualTotal).toBeTruthy();
    expect(actualTotal.className).not.toContain('truncate');
    const diffTotal = screen.getByText('-₱350.00');
    expect(diffTotal).toBeTruthy();
    expect(diffTotal.className).not.toContain('truncate');

    // Category names wrap instead of truncating, and top lines can wrap.
    const foodLabel = screen.getByText('Food');
    expect(foodLabel.className).not.toContain('truncate');
    expect(foodLabel.parentElement?.className).toContain('flex-wrap');

    // Over-budget row displays negative difference with '-' sign and clamped 100% width
    expect(screen.getByText('-₱500.00')).toBeTruthy();
    const foodBar = screen.getByRole('progressbar', { name: 'Food budget usage' });
    expect((foodBar.firstElementChild as HTMLElement).style.width).toBe('100%');

    // Warning row displays 85% width
    const utilitiesBar = screen.getByRole('progressbar', { name: 'Utilities budget usage' });
    expect((utilitiesBar.firstElementChild as HTMLElement).style.width).toBe('85%');

    // Inactive ₱0 unbudgeted category collapsed behind toggle
    expect(screen.queryByText('Travel')).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Show 1 inactive category' });
    expect(toggle.className).toContain('focus-visible:ring-2');
    expect(toggle.className).toContain('focus-visible:ring-[var(--accent-ring)]');
    fireEvent.click(toggle);
    expect(screen.getByText('Travel')).toBeTruthy();
  });

  test('renders 0% progress bar width (never NaN%) on empty months', () => {
    const emptyRows: BudgetProgressRow[] = [
      {
        category: 'Food',
        planned: 0,
        spent: 0,
        difference: 0,
        percentUsed: 0,
        status: 'unbudgeted',
        hasActivity: false,
      },
      {
        category: 'Utilities',
        planned: 1000,
        spent: 0,
        difference: 1000,
        percentUsed: 0,
        status: 'ok',
        hasActivity: true,
      },
    ];

    render(
      <BudgetWatchlist
        rows={emptyRows}
        totalPlanned={1000}
        totalSpent={0}
        totalDifference={1000}
        showAllByDefault
      />
    );

    const bars = screen.getAllByRole('progressbar');
    expect(bars.length).toBe(2);
    for (const bar of bars) {
      const fill = bar.firstElementChild as HTMLElement;
      expect(fill.style.width).toBe('0%');
      expect(fill.style.width).not.toContain('NaN');
    }
  });

  test('renders health counts, alerts-first row order, and a single Edit Budgets button when Overview props are enabled', () => {
    const rows: BudgetProgressRow[] = [
      {
        category: 'Groceries',
        planned: 1000,
        spent: 100,
        difference: 900,
        percentUsed: 10,
        status: 'ok',
        hasActivity: true,
      },
      {
        category: 'Travel',
        planned: 0,
        spent: 200,
        difference: -200,
        percentUsed: 0,
        status: 'unbudgeted',
        hasActivity: true,
      },
      {
        category: 'Utilities',
        planned: 1000,
        spent: 850,
        difference: 150,
        percentUsed: 85,
        status: 'warn',
        hasActivity: true,
      },
      {
        category: 'Food',
        planned: 2000,
        spent: 2500,
        difference: -500,
        percentUsed: 125,
        status: 'over',
        hasActivity: true,
      },
    ];

    render(
      <BudgetWatchlist
        rows={rows}
        totalPlanned={4000}
        totalSpent={3650}
        totalDifference={350}
        showHealthSummary
        prioritizeAlerts
        onEditBudgets={jest.fn()}
      />
    );

    expect(screen.getByTestId('budget-health-summary')).toBeTruthy();
    expect(screen.getByTestId('budget-health-over').textContent).toBe('1 over');
    expect(screen.getByTestId('budget-health-warn').textContent).toBe('1 near limit');
    expect(screen.getByTestId('budget-health-unbudgeted').textContent).toBe('1 unbudgeted');
    expect(screen.getByTestId('budget-health-ok').textContent).toBe('1 on track');

    const order = screen
      .getAllByRole('progressbar')
      .map((bar) => bar.getAttribute('aria-label'));
    expect(order).toEqual([
      'Food budget usage',
      'Utilities budget usage',
      'Travel budget usage',
      'Groceries budget usage',
    ]);

    expect(screen.getAllByRole('button', { name: 'Edit Budgets' })).toHaveLength(1);
  });

  test('shows a calm health hint when there are no targets or activity and preserves Plan order without Overview props', () => {
    const rows: BudgetProgressRow[] = [
      {
        category: 'Groceries',
        planned: 1000,
        spent: 100,
        difference: 900,
        percentUsed: 10,
        status: 'ok',
        hasActivity: true,
      },
      {
        category: 'Food',
        planned: 2000,
        spent: 2500,
        difference: -500,
        percentUsed: 125,
        status: 'over',
        hasActivity: true,
      },
      {
        category: 'Travel',
        planned: 0,
        spent: 0,
        difference: 0,
        percentUsed: 0,
        status: 'unbudgeted',
        hasActivity: false,
      },
    ];

    const { rerender } = render(
      <BudgetWatchlist
        rows={rows}
        totalPlanned={3000}
        totalSpent={2600}
        totalDifference={400}
      />
    );
    expect(screen.queryByTestId('budget-health-summary')).toBeNull();
    expect(
      screen
        .getAllByRole('progressbar')
        .map((bar) => bar.getAttribute('aria-label'))
    ).toEqual(['Groceries budget usage', 'Food budget usage']);

    rerender(
      <BudgetWatchlist
        rows={[rows[2]]}
        totalPlanned={0}
        totalSpent={0}
        totalDifference={0}
        showHealthSummary
        prioritizeAlerts
        showAllByDefault
      />
    );
    expect(screen.getByTestId('budget-health-empty').textContent).toBe(
      'No budgets or spending yet for this month.'
    );
  });
});

describe('MonthlySummaryCard', () => {
  test('renders negative Net Cash Flow with leading minus sign and visible BudgetWatchlist', async () => {
    setupMocks({
      monthYear: { year: 2026, month: 11 }, // December 2026
      summary: {
        totalIncome: 1000,
        totalExpenses: 2500,
        netBalance: -1500,
        incomeCount: 1,
        expenseCount: 1,
        transferCount: 0,
      },
    });

    const { container } = render(<MonthlySummaryCard />);

    await waitFor(() => {
      expect(mockGetAllBudgetTargets).toHaveBeenCalled();
    });

    // Negative Net Cash Flow must show leading '-' (never stripped via Math.abs)
    const negativeNetMatches = screen.getAllByText('-₱1,500.00');
    expect(negativeNetMatches).toHaveLength(1); // Hero only; no duplicate Net stat card
    expect(screen.queryByText('Net')).toBeNull();
    expect(screen.queryByText('Transactions')).toBeNull();

    // BudgetWatchlist is mounted without hidden class
    const watchlist = screen.getByRole('region', { name: 'Budget Watchlist' });
    let node: HTMLElement | null = watchlist;
    while (node && node !== container.parentElement) {
      expect(node.className).not.toMatch(/\bhidden\b/);
      node = node.parentElement;
    }

    // Over-budget difference for Food (2000 planned - 2500 spent = -500) preserves '-' sign
    await waitFor(() => {
      expect(screen.getAllByText('-₱500.00').length).toBeGreaterThanOrEqual(1);
    });

    // Account links point to static passbook detail route with query param
    const cashLink = screen.getByRole('link', { name: 'Cash' });
    expect(cashLink.getAttribute('href')).toMatch(/^\/accounts\/detail\/?\?id=cash$/);
    const bankLink = screen.getByRole('link', { name: 'Bank A' });
    expect(bankLink.getAttribute('href')).toMatch(/^\/accounts\/detail\/?\?id=bank-a$/);
    expect(screen.getByTestId('account-snapshot-row-cash')).toBeTruthy();
    expect(screen.getByTestId('account-snapshot-row-bank-a')).toBeTruthy();
  });

  test('renders Hero metrics with stable testids and no wide Accounts table', async () => {
    setupMocks({
      summary: {
        totalIncome: 1000,
        totalExpenses: 2500,
        netBalance: -1500,
        incomeCount: 1,
        expenseCount: 1,
        transferCount: 0,
      },
      balanceSheet: { monthlySaved: 250 },
    });
    const { container } = render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    const income = screen.getByTestId('overview-metric-income');
    expect(within(income).getByText('Income')).toBeTruthy();
    expect(within(income).getByText('₱1,000.00')).toBeTruthy();
    expect(within(income).getByText('1 entry')).toBeTruthy();

    const expenses = screen.getByTestId('overview-metric-expenses');
    expect(within(expenses).getByText('Expenses')).toBeTruthy();
    expect(within(expenses).getByText('₱2,500.00')).toBeTruthy();

    const transfers = screen.getByTestId('overview-metric-transfers');
    expect(within(transfers).getByText('Transfers')).toBeTruthy();
    expect(within(transfers).getByText('0 transfers')).toBeTruthy();

    const saved = screen.getByTestId('overview-metric-saved');
    expect(within(saved).getByText('Saved')).toBeTruthy();
    expect(within(saved).getByText('₱250.00')).toBeTruthy();
    expect(within(saved).getByText('this month')).toBeTruthy();

    // Overview uses the compact accounts snapshot instead of any wide table.
    expect(container.querySelector('table')).toBeNull();
    expect(screen.queryByText('Income Breakdown')).toBeNull();
    expect(screen.queryByText('Saved this month:')).toBeNull();
    expect(container.textContent).not.toContain('Unallocated');
  });

  test('renders liability ending balances as neutral Amount Owed and emerald Credit when overpaid', async () => {
    const card: Account = {
      id: 'card-1',
      name: 'BPI Card',
      startingBalance: -1500,
      sortOrder: 2,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 10000,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      createdAt: 1,
      updatedAt: 1,
    };
    const overpaidCard: Account = {
      ...card,
      id: 'card-2',
      name: 'Overpaid Card',
      startingBalance: 500,
    };
    setupMocks({
      accounts: [...SAMPLE_ACCOUNTS, card, overpaidCard],
      accountBalances: [
        {
          accountId: 'cash',
          accountName: 'Cash',
          startingBalance: 500,
          inflow: 0,
          outflow: 0,
          endingBalance: 500,
        },
        {
          accountId: 'card-1',
          accountName: 'BPI Card',
          startingBalance: -1500,
          inflow: 0,
          outflow: 0,
          endingBalance: -1500,
        },
        {
          accountId: 'card-2',
          accountName: 'Overpaid Card',
          startingBalance: 500,
          inflow: 0,
          outflow: 0,
          endingBalance: 500,
        },
        {
          accountId: 'TOTAL',
          accountName: 'TOTAL',
          startingBalance: -500,
          inflow: 0,
          outflow: 0,
          endingBalance: -500,
        },
      ],
    });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    const owedRow = screen.getByTestId('account-snapshot-row-card-1');
    expect(within(owedRow).getByText(/Credit Card · Owed ₱1,500\.00/)).toBeTruthy();
    const owedStarting = within(owedRow).getByTestId('account-snapshot-starting');
    expect(owedStarting.textContent).toContain('₱1,500.00');
    expect(owedStarting.textContent).not.toContain('-₱');
    const owedEnding = within(owedRow).getByTestId('account-snapshot-ending');
    expect(owedEnding.textContent).toContain('₱1,500.00');
    expect(owedEnding.textContent).not.toContain('-₱');
    expect(owedEnding.className).not.toContain('text-semantic-danger');

    const overpaidRow = screen.getByTestId('account-snapshot-row-card-2');
    const overpaidStarting = within(overpaidRow).getByTestId('account-snapshot-starting');
    expect(overpaidStarting.textContent).toContain('Credit ₱500.00');
    const overpaidEnding = within(overpaidRow).getByTestId('account-snapshot-ending');
    expect(overpaidEnding.textContent).toContain('₱0.00');
    expect(overpaidEnding.textContent).toContain('Credit ₱500.00');
    const creditBadge = within(overpaidEnding).getByText('Credit ₱500.00');
    expect(creditBadge.className).toContain('text-semantic-positive');
  });

  test('renders compact AccountsSnapshot with all four values, rollups, TOTAL, orphan link, archived accounts, and internal transfer note', async () => {
    const archivedAccount: Account = {
      ...SAMPLE_ACCOUNTS[1],
      id: 'old-archived',
      name: 'Archived Old',
      startingBalance: 900,
      archived: true,
      sortOrder: 2,
    };
    setupMocks({
      accounts: [...SAMPLE_ACCOUNTS, archivedAccount],
      accountBalances: [
        {
          accountId: 'cash',
          accountName: 'Cash',
          startingBalance: 500,
          inflow: 100,
          outflow: 50,
          endingBalance: 550,
        },
        {
          accountId: 'bank-a',
          accountName: 'Bank A',
          startingBalance: 2000,
          inflow: 1000,
          outflow: 0,
          endingBalance: 3000,
        },
        {
          accountId: 'old-archived',
          accountName: 'Archived Old',
          startingBalance: 900,
          inflow: 0,
          outflow: 0,
          endingBalance: 900,
        },
        {
          accountId: '_orphaned',
          accountName: 'Deleted accounts',
          startingBalance: 10,
          inflow: 5,
          outflow: 2,
          endingBalance: 13,
        },
        {
          accountId: 'TOTAL',
          accountName: 'TOTAL',
          startingBalance: 3410,
          inflow: 1105,
          outflow: 52,
          endingBalance: 4463,
        },
      ],
      balanceSheet: {
        rollups: [
          {
            groupName: 'BPI Total',
            accountIds: ['bank-a'],
            startingBalance: 2000,
            inflow: 1000,
            outflow: 0,
            endingBalance: 3000,
          },
        ],
        internalTransfersTotal: 500,
      },
    });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText(/Swipe left/)).toBeNull();

    const cashRow = screen.getByTestId('account-snapshot-row-cash');
    expectSnapshotField(cashRow, 'starting', '₱500.00');
    expectSnapshotField(cashRow, 'inflow', '₱100.00');
    expectSnapshotField(cashRow, 'outflow', '₱50.00');
    expectSnapshotField(cashRow, 'ending', '₱550.00');

    // Archived accounts remain visible on Overview with all values.
    const archivedRow = screen.getByTestId('account-snapshot-row-old-archived');
    expect(within(archivedRow).getByRole('link', { name: 'Archived Old' })).toBeTruthy();
    expectSnapshotField(archivedRow, 'starting', '₱900.00');
    expectSnapshotField(archivedRow, 'inflow', '₱0.00');
    expectSnapshotField(archivedRow, 'outflow', '₱0.00');
    expectSnapshotField(archivedRow, 'ending', '₱900.00');

    const orphanRow = screen.getByTestId('account-snapshot-row-_orphaned');
    expect(within(orphanRow).getByText('Deleted accounts')).toBeTruthy();
    expectSnapshotField(orphanRow, 'starting', '₱10.00');
    expectSnapshotField(orphanRow, 'inflow', '₱5.00');
    expectSnapshotField(orphanRow, 'outflow', '₱2.00');
    expectSnapshotField(orphanRow, 'ending', '₱13.00');
    const orphanLink = screen.getByRole('link', { name: 'Review deleted-account transactions' });
    expect(orphanLink.getAttribute('href')).toBe('/settings#orphan-review');

    const rollupRow = screen.getByTestId('account-snapshot-rollup-BPI Total');
    expect(within(rollupRow).getByText('Rollup')).toBeTruthy();
    expect(within(rollupRow).getByText('BPI Total')).toBeTruthy();
    expectSnapshotField(rollupRow, 'starting', '₱2,000.00');
    expectSnapshotField(rollupRow, 'inflow', '₱1,000.00');
    expectSnapshotField(rollupRow, 'outflow', '₱0.00');
    expectSnapshotField(rollupRow, 'ending', '₱3,000.00');

    const totalRow = screen.getByTestId('account-snapshot-total');
    expect(within(totalRow).getByText('TOTAL')).toBeTruthy();
    expectSnapshotField(totalRow, 'starting', '₱3,410.00');
    expectSnapshotField(totalRow, 'inflow', '₱1,105.00');
    expectSnapshotField(totalRow, 'outflow', '₱52.00');
    expectSnapshotField(totalRow, 'ending', '₱4,463.00');

    expect(
      screen.getByText(/Internal transfers .* are excluded from TOTAL inflow and outflow/)
    ).toBeTruthy();
  });

  test('masks every AccountsSnapshot amount including liability badges, rollup, orphan, and TOTAL rows when hideAmounts is enabled', async () => {
    const liabilityCard: Account = {
      id: 'card-1',
      name: 'BPI Card',
      startingBalance: -1500,
      sortOrder: 2,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 10000,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      createdAt: 1,
      updatedAt: 1,
    };
    const overpaidCard: Account = {
      ...liabilityCard,
      id: 'card-2',
      name: 'Overpaid Card',
      startingBalance: 500,
    };
    setupMocks({
      hideAmounts: true,
      accounts: [...SAMPLE_ACCOUNTS, liabilityCard, overpaidCard],
      accountBalances: [
        {
          accountId: 'cash',
          accountName: 'Cash',
          startingBalance: 500,
          inflow: 0,
          outflow: 2500,
          endingBalance: -2000,
        },
        {
          accountId: 'card-1',
          accountName: 'BPI Card',
          startingBalance: -1500,
          inflow: 0,
          outflow: 0,
          endingBalance: -1500,
        },
        {
          accountId: 'card-2',
          accountName: 'Overpaid Card',
          startingBalance: 500,
          inflow: 0,
          outflow: 0,
          endingBalance: 500,
        },
        {
          accountId: '_orphaned',
          accountName: 'Deleted accounts',
          startingBalance: 10,
          inflow: 5,
          outflow: 2,
          endingBalance: 13,
        },
        {
          accountId: 'TOTAL',
          accountName: 'TOTAL',
          startingBalance: -490,
          inflow: 5,
          outflow: 2502,
          endingBalance: -2987,
        },
      ],
      balanceSheet: {
        rollups: [
          {
            groupName: 'BPI Total',
            accountIds: ['bank-a'],
            startingBalance: 2000,
            inflow: 1000,
            outflow: 0,
            endingBalance: 3000,
          },
        ],
        internalTransfersTotal: 500,
      },
    });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    const accountsRegion = screen.getByRole('region', { name: 'Accounts' });
    expect(accountsRegion.textContent).toContain('****');
    expect(accountsRegion.textContent).not.toContain('₱');
    expect(accountsRegion.textContent).not.toContain('500.00');
    expect(accountsRegion.textContent).not.toContain('2,500.00');

    const owedRow = screen.getByTestId('account-snapshot-row-card-1');
    expect(within(owedRow).getByText('Credit Card · Owed ****')).toBeTruthy();
    expectSnapshotField(owedRow, 'starting', '****');
    expectSnapshotField(owedRow, 'ending', '****');

    const overpaidRow = screen.getByTestId('account-snapshot-row-card-2');
    expect(within(overpaidRow).getByText('Credit Card · Credit ****')).toBeTruthy();
    expectSnapshotField(overpaidRow, 'ending', 'Credit ****');

    const rollupRow = screen.getByTestId('account-snapshot-rollup-BPI Total');
    expect(within(rollupRow).getAllByText('****').length).toBeGreaterThanOrEqual(4);
    const orphanRow = screen.getByTestId('account-snapshot-row-_orphaned');
    expect(within(orphanRow).getAllByText('****').length).toBeGreaterThanOrEqual(4);
    const totalRow = screen.getByTestId('account-snapshot-total');
    expect(within(totalRow).getAllByText('****').length).toBeGreaterThanOrEqual(4);
  });

  test('shows No accounts configured when the accounts snapshot has no rows', async () => {
    setupMocks({ accountBalances: [] });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());
    const accountsRegion = screen.getByRole('region', { name: 'Accounts' });
    expect(within(accountsRegion).getByText('No accounts configured.')).toBeTruthy();
  });

  test('saving budgets passes the selected monthStr (e.g. "2026-12") to setBudgetTarget', async () => {
    setupMocks({
      monthYear: { year: 2026, month: 11 }, // December 2026 -> "2026-12"
      budgetTargets: [
        {
          id: 'bt-1',
          category: 'Food',
          month: '2026-12',
          amount: 2000,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });

    render(<MonthlySummaryCard />);

    await waitFor(() => {
      expect(mockGetAllBudgetTargets).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit Budgets' }));

    const budgetHeading = screen.getByRole('heading', { name: 'Budget Targets' });
    expect(budgetHeading.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(budgetHeading);
    expect(budgetHeading.parentElement?.querySelector('input[type="number"]')).toBeTruthy();
    // Editor replaces BudgetWatchlist in-place in the left/top slot.
    expect(screen.queryByRole('region', { name: 'Budget Watchlist' })).toBeNull();
    expect(budgetHeading.parentElement?.parentElement?.className).toContain('lg:col-span-7');
    const hero = screen.getByRole('region', { name: 'Monthly overview' });
    const accounts = screen.getByRole('region', { name: 'Accounts' });
    expect(hero.compareDocumentPosition(budgetHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(budgetHeading.compareDocumentPosition(accounts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const foodInput = screen.getByLabelText('Food budget target');
    fireEvent.change(foodInput, { target: { value: '3500' } });

    const utilitiesInput = screen.getByLabelText('Utilities budget target');
    fireEvent.change(utilitiesInput, { target: { value: '1200' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));

    await waitFor(() => {
      expect(mockSetBudgetTarget).toHaveBeenCalledWith('Food', 3500, '2026-12');
      expect(mockSetBudgetTarget).toHaveBeenCalledWith('Utilities', 1200, '2026-12');
      expect(mockSetBudgetTarget).toHaveBeenCalledWith('Travel', 0, '2026-12');
    });

    // Ensure no call omitted monthStr (which would overwrite global defaults)
    for (const call of mockSetBudgetTarget.mock.calls) {
      expect(call[2]).toBe('2026-12');
    }

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Budget Targets' })).toBeNull();
    });
    expect(screen.getByRole('region', { name: 'Budget Watchlist' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Budgets' }));
  });

  test('budget editor Cancel closes the editor and restores Edit Budgets focus', async () => {
    setupMocks();
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Edit Budgets' }));
    const budgetHeading = screen.getByRole('heading', { name: 'Budget Targets' });
    expect(document.activeElement).toBe(budgetHeading);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'Budget Targets' })).toBeNull();
    const editButton = screen.getByRole('button', { name: 'Edit Budgets' });
    expect(editButton).toBeTruthy();
    expect(document.activeElement).toBe(editButton);
    expect(mockSetBudgetTarget).not.toHaveBeenCalled();
  });

  test('renders 0% bar widths on an empty month with no NaN widths', async () => {
    setupMocks({
      monthYear: { year: 2026, month: 0 }, // January 2026
      monthTransactions: [],
      allTransactions: [
        {
          id: 'tx-other',
          amount: 100,
          date: '2026-12-01',
          type: 'expense',
          category: 'Food',
          fromAccount: 'cash',
          toAccount: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      summary: {
        totalIncome: 0,
        totalExpenses: 0,
        netBalance: 0,
        incomeCount: 0,
        expenseCount: 0,
        transferCount: 0,
      },
      budgetTargets: [],
    });

    render(<MonthlySummaryCard />);

    await waitFor(() => {
      expect(mockGetAllBudgetTargets).toHaveBeenCalled();
    });

    // No prior-month spending context for January 2026 (prior is December 2025).
    expect(screen.queryByTestId('overview-prior-month-context')).toBeNull();

    // Expand inactive categories so every progress bar is rendered
    fireEvent.click(screen.getByRole('button', { name: /Show 3 inactive categories/ }));

    const bars = screen.getAllByRole('progressbar');
    expect(bars.length).toBe(3);
    for (const bar of bars) {
      const fill = bar.firstElementChild as HTMLElement;
      expect(fill.style.width).toBe('0%');
      expect(fill.style.width).not.toContain('NaN');
    }
  });

  test('renders Balance Sheet KPIs, rolls ups, internal transfer footnote, and no saved-this-month memo', async () => {
    setupMocks({
      summary: {
        totalIncome: 5000,
        totalExpenses: 2000,
        netBalance: 3000,
        incomeCount: 1,
        expenseCount: 1,
        transferCount: 1,
      },
      balanceSheet: {
        spendableCash: 12000,
        savingsAndGoals: 30000,
        custodialTotal: 4500,
        creditOwed: 8000,
        creditOwedWithLimit: 4000,
        creditLimitTotal: 40000,
        creditOverpayment: 0,
        netWorth: 34000,
        grossTotalWithCustodial: 38500,
        rollups: [
          {
            groupName: 'BPI Total',
            accountIds: ['bank-a'],
            startingBalance: 2000,
            inflow: 1000,
            outflow: 0,
            endingBalance: 3000,
          },
        ],
        monthlySaved: 1000,
        internalTransfersTotal: 500,
      },
    });

    const { container } = render(<MonthlySummaryCard />);

    await waitFor(() => {
      expect(mockGetAllBudgetTargets).toHaveBeenCalled();
    });

    const balanceRegion = screen.getByRole('region', { name: 'Balance Sheet' });
    expect(within(balanceRegion).getByText('Balance Sheet')).toBeTruthy();
    expect(within(balanceRegion).getByText('Spendable Cash')).toBeTruthy();
    expect(within(balanceRegion).getByText('₱12,000.00')).toBeTruthy();
    expect(within(balanceRegion).getByText('Credit & Payables')).toBeTruthy();
    expect(within(balanceRegion).getByText('₱8,000.00')).toBeTruthy();
    expect(within(balanceRegion).getByText('10% utilized')).toBeTruthy();
    expect(within(balanceRegion).getByText('Savings & Goals')).toBeTruthy();
    expect(within(balanceRegion).getByText('₱30,000.00')).toBeTruthy();
    expect(within(balanceRegion).getByText('Custodial / Shared')).toBeTruthy();
    expect(within(balanceRegion).getByText('₱4,500.00')).toBeTruthy();
    expect(within(balanceRegion).getByText('Excluded from Net Worth')).toBeTruthy();
    expect(within(balanceRegion).getByText('Net Worth')).toBeTruthy();
    expect(within(balanceRegion).getByText('+₱34,000.00')).toBeTruthy();

    // Label-to-amount proximity stays within 6 ancestors.
    expectLabeledAmountIn(balanceRegion, 'Spendable Cash', '₱12,000.00');
    expectLabeledAmountIn(balanceRegion, 'Credit & Payables', '₱8,000.00');
    expectLabeledAmountIn(balanceRegion, 'Savings & Goals', '₱30,000.00');
    expectLabeledAmountIn(balanceRegion, 'Custodial / Shared', '₱4,500.00');
    expectLabeledAmountIn(balanceRegion, 'Net Worth', '+₱34,000.00');

    // The formula memo was removed from Overview (Hero Saved carries the signal).
    expect(screen.queryByText('Saved this month:')).toBeNull();
    expect(container.textContent).not.toContain('Unallocated');

    expect(screen.getByText('BPI Total')).toBeTruthy();
    expect(
      screen.getByText(/Internal transfers .* are excluded from TOTAL inflow and outflow/)
    ).toBeTruthy();
  });

  test('renders Overview sections in locked DOM order with an Expense-first unified Breakdown on all viewports', async () => {
    setupMocks();
    const { container } = render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    const hero = screen.getByRole('region', { name: 'Monthly overview' });
    const budget = screen.getByRole('region', { name: 'Budget Watchlist' });
    const accounts = screen.getByRole('region', { name: 'Accounts' });
    const recent = screen.getByRole('region', { name: 'Recent Transactions' });
    const balanceSheet = screen.getByRole('region', { name: 'Balance Sheet' });
    const breakdown = screen.getByRole('region', { name: 'Breakdown' });
    const breakdownHeading = within(breakdown).getByRole('heading', { name: 'Breakdown' });

    const expectBefore = (before: Node, after: Node) => {
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    };
    // Mobile DOM/visual order stays Hero → Budget → Accounts → Recent → Balance → Breakdown.
    expectBefore(hero, budget);
    expectBefore(budget, accounts);
    expectBefore(accounts, recent);
    expectBefore(recent, balanceSheet);
    expectBefore(balanceSheet, breakdown);

    // Desktop grid placement: Budget top-left, Recent+Balance top-right,
    // Accounts full width below the two-column pair, Breakdown below.
    expect(budget.parentElement?.className).toContain('lg:col-span-7');
    expect(budget.parentElement?.className).toContain('lg:row-start-1');
    expect(accounts.parentElement?.className).toContain('lg:col-span-12');
    expect(accounts.parentElement?.className).toContain('lg:row-start-2');
    expect(recent.parentElement?.className).toContain('lg:col-span-5');
    expect(recent.parentElement?.className).toContain('lg:row-start-1');
    expect(recent.parentElement?.className).toContain('space-y-6');
    expect(balanceSheet.parentElement).toBe(recent.parentElement);

    // Unified Breakdown renders on desktop too (no old mobile-only wrapper).
    expect(breakdownHeading.closest('.md\\:hidden')).toBeNull();
    let node: HTMLElement | null = breakdown.parentElement;
    while (node && node !== container) {
      expect(node.className).not.toMatch(/\bhidden\b|\bmd:hidden\b/);
      node = node.parentElement;
    }

    const groupHeadings = screen
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
    expect(groupHeadings).toEqual(['Expenses', 'Income', 'Transfers']);
    expect(screen.getByRole('region', { name: 'Expenses' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Income' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Transfers' })).toBeTruthy();
    expect(screen.queryByText('Income Breakdown')).toBeNull();
  });

  test('shows previous-month spending context only with prior-month transactions and masks amounts', async () => {
    const currentTransactions: Transaction[] = [
      {
        id: 'cur-1',
        amount: 1000,
        date: '2026-12-05',
        type: 'income',
        category: 'Salary',
        fromAccount: null,
        toAccount: 'bank-a',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'cur-2',
        amount: 2500,
        date: '2026-12-10',
        type: 'expense',
        category: 'Food',
        fromAccount: 'cash',
        toAccount: null,
        createdAt: 2,
        updatedAt: 2,
      },
    ];
    const priorExpense = (amount: number): Transaction => ({
      id: `prior-${amount}`,
      amount,
      date: '2026-11-12',
      type: 'expense',
      category: 'Food',
      fromAccount: 'cash',
      toAccount: null,
      createdAt: 0,
      updatedAt: 0,
    });

    setupMocks({
      monthYear: { year: 2026, month: 11 },
      monthTransactions: currentTransactions,
      allTransactions: currentTransactions,
    });
    const { rerender } = render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());
    expect(screen.queryByTestId('overview-prior-month-context')).toBeNull();

    setupMocks({
      monthYear: { year: 2026, month: 11 },
      monthTransactions: currentTransactions,
      allTransactions: [...currentTransactions, priorExpense(2000)],
    });
    rerender(<MonthlySummaryCard />);
    expect(screen.getByTestId('overview-prior-month-context').textContent).toBe(
      'Spending is ₱500.00 higher than November 2026'
    );

    setupMocks({
      monthYear: { year: 2026, month: 11 },
      monthTransactions: currentTransactions,
      allTransactions: [...currentTransactions, priorExpense(2500)],
    });
    rerender(<MonthlySummaryCard />);
    expect(screen.getByTestId('overview-prior-month-context').textContent).toBe(
      'Spending matched November 2026'
    );

    setupMocks({
      monthYear: { year: 2026, month: 11 },
      monthTransactions: currentTransactions,
      allTransactions: [...currentTransactions, priorExpense(3000)],
    });
    rerender(<MonthlySummaryCard />);
    expect(screen.getByTestId('overview-prior-month-context').textContent).toBe(
      'Spending is ₱500.00 lower than November 2026'
    );

    setupMocks({
      monthYear: { year: 2026, month: 11 },
      monthTransactions: currentTransactions,
      allTransactions: [...currentTransactions, priorExpense(2000)],
      hideAmounts: true,
    });
    rerender(<MonthlySummaryCard />);
    const masked = screen.getByTestId('overview-prior-month-context');
    expect(masked.textContent).toBe('Spending is **** higher than November 2026');
    expect(masked.textContent).not.toContain('₱500.00');
  });

  test('month navigation buttons call setMonthYear with previous and next month', async () => {
    const { setMonthYear } = setupMocks({ monthYear: { year: 2026, month: 11 } });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    const hero = screen.getByRole('region', { name: 'Monthly overview' });
    expect(within(hero).getByRole('heading', { name: 'December 2026' })).toBeTruthy();
    expect(within(hero).getByText('2 transactions · 0 transfers')).toBeTruthy();

    fireEvent.click(within(hero).getByRole('button', { name: 'Previous month' }));
    expect(setMonthYear).toHaveBeenLastCalledWith({ year: 2026, month: 10 });

    fireEvent.click(within(hero).getByRole('button', { name: 'Next month' }));
    expect(setMonthYear).toHaveBeenLastCalledWith({ year: 2027, month: 0 });
  });

  test('Recent Transactions shows selected-month items capped at 5 and hides outside onboarding', async () => {
    const manyTransactions: Transaction[] = Array.from({ length: 6 }, (_, index) => {
      const position = 6 - index;
      return {
        id: `tx-${position}`,
        amount: 10 + position,
        date: `2026-12-${String(position).padStart(2, '0')}`,
        type: 'expense',
        category: 'Food',
        fromAccount: 'cash',
        toAccount: null,
        description: `Item ${position}`,
        createdAt: index,
        updatedAt: index,
      };
    });
    setupMocks({
      monthTransactions: manyTransactions,
      allTransactions: manyTransactions,
      summary: {
        totalIncome: 0,
        totalExpenses: 75,
        netBalance: -75,
        incomeCount: 0,
        expenseCount: 6,
        transferCount: 0,
      },
    });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    const recent = screen.getByRole('region', { name: 'Recent Transactions' });
    expect(within(recent).getByRole('heading', { name: 'Recent Transactions' })).toBeTruthy();
    const viewAll = within(recent).getByRole('link', { name: 'View all in Ledger' });
    expect(viewAll.getAttribute('href')).toBe('/transactions');
    expect(within(recent).getAllByRole('listitem')).toHaveLength(5);
    expect(within(recent).getByText('Item 6')).toBeTruthy();
    expect(within(recent).queryByText('Item 1')).toBeNull();
    const dateSpan = within(recent).getByText(/Dec 6/);
    expect(dateSpan.className).toContain('shrink-0');
    expect(dateSpan.className).toContain('whitespace-nowrap');
    expect(dateSpan.className).not.toContain('truncate');
  });

  test('Recent Transactions shows the empty-month message with Add a transaction CTA', async () => {
    setupMocks({
      monthYear: { year: 2026, month: 0 },
      monthTransactions: [],
      allTransactions: [
        {
          id: 'tx-other',
          amount: 100,
          date: '2026-12-01',
          type: 'expense',
          category: 'Food',
          fromAccount: 'cash',
          toAccount: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      summary: {
        totalIncome: 0,
        totalExpenses: 0,
        netBalance: 0,
        incomeCount: 0,
        expenseCount: 0,
        transferCount: 0,
      },
    });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    const recent = screen.getByRole('region', { name: 'Recent Transactions' });
    expect(within(recent).getByText('No transactions recorded for this month.')).toBeTruthy();
    expect(within(recent).getByRole('button', { name: 'Add a transaction' })).toBeTruthy();
  });

  test('shows empty state guidance and hides Overview sections when there are no transactions', async () => {
    setupMocks({
      monthTransactions: [],
      allTransactions: [],
      accountBalances: [],
      summary: {
        totalIncome: 0,
        totalExpenses: 0,
        netBalance: 0,
        incomeCount: 0,
        expenseCount: 0,
        transferCount: 0,
      },
      budgetTargets: [],
    });
    render(<MonthlySummaryCard />);

    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    expect(screen.getByText('No data yet')).toBeTruthy();
    const settingsLink = screen.getByRole('link', { name: 'Open Settings' });
    expect(settingsLink.getAttribute('href')).toBe('/settings');
    expect(screen.queryByRole('heading', { name: 'Breakdown' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Recent Transactions' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Budget Watchlist' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Balance Sheet' })).toBeNull();
  });

  test('renders the loading skeleton instead of loaded Overview content while loading', () => {
    setupMocks({ isLoading: true });
    const { container } = render(<MonthlySummaryCard />);

    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText('Net Cash Flow')).toBeNull();
    expect(screen.queryByText('No data yet')).toBeNull();
  });

  test('shows the one-time savings migration notice and dismisses it permanently', async () => {
    window.localStorage.setItem(SAVINGS_MIGRATION_NOTICE_KEY, '3');
    setupMocks();

    render(<MonthlySummaryCard />);

    await waitFor(() => {
      expect(mockGetAllBudgetTargets).toHaveBeenCalled();
    });

    const banner = await screen.findByTestId('savings-migration-notice');
    expect(banner.textContent).toContain('3');
    expect(banner.textContent).toContain('reclassified as Transfers');
    expect(banner.textContent).toContain('true spending only');

    expect(window.localStorage.getItem(SAVINGS_MIGRATION_NOTICE_KEY)).toBe('3');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(screen.queryByTestId('savings-migration-notice')).toBeNull();
    expect(window.localStorage.getItem(SAVINGS_MIGRATION_NOTICE_KEY)).toBeNull();
  });

  test('clears the savings migration notice when the auth scope changes', async () => {
    window.localStorage.setItem(SAVINGS_MIGRATION_NOTICE_KEY, '2');
    setupMocks();

    const { rerender } = render(<MonthlySummaryCard />);
    await waitFor(() => {
      expect(mockGetAllBudgetTargets).toHaveBeenCalled();
    });
    expect(await screen.findByTestId('savings-migration-notice')).toBeTruthy();

    mockAuthState = {
      state: 'authenticated',
      user: { id: 'user-b' },
      authGeneration: 1,
    };
    rerender(<MonthlySummaryCard />);

    await waitFor(() => {
      expect(screen.queryByTestId('savings-migration-notice')).toBeNull();
    });
  });

  test('reads the savings migration notice on the first locked -> verified transition, then clears it across users', async () => {
    window.localStorage.setItem(SAVINGS_MIGRATION_NOTICE_KEY, '2');
    setupMocks({ isScopeVerified: false });

    const { rerender } = render(<MonthlySummaryCard />);
    // Locked render must not show the banner
    expect(screen.queryByTestId('savings-migration-notice')).toBeNull();

    // First verified scope transition must read localStorage and show the banner once
    setupMocks({ isScopeVerified: true });
    rerender(<MonthlySummaryCard />);
    expect(await screen.findByTestId('savings-migration-notice')).toBeTruthy();

    // Switching to another verified user clears the banner and never re-reads
    mockAuthState = {
      state: 'authenticated',
      user: { id: 'user-b' },
      authGeneration: 2,
    };
    setupMocks({ isScopeVerified: true });
    rerender(<MonthlySummaryCard />);

    await waitFor(() => {
      expect(screen.queryByTestId('savings-migration-notice')).toBeNull();
    });

    rerender(<MonthlySummaryCard />);
    expect(screen.queryByTestId('savings-migration-notice')).toBeNull();
    expect(window.localStorage.getItem(SAVINGS_MIGRATION_NOTICE_KEY)).toBe('2');
  });
});

describe('BalanceSheetSummary', () => {
  test('applies utilization colors, overpayment credit, and negative Net Worth danger styling', () => {
    const base: BalanceSheetSummary = {
      spendableCash: 1000,
      savingsAndGoals: 500,
      custodialTotal: 0,
      creditOwed: 500,
      creditOwedWithLimit: 500,
      creditLimitTotal: 1000,
      creditOverpayment: 0,
      netWorth: -400,
      grossTotalWithCustodial: -400,
      rollups: [],
      monthlySaved: 0,
      internalTransfersTotal: 0,
    };

    const { rerender } = render(<BalanceSheetSummaryCard balanceSheet={base} />);
    const netWorth = screen.getByTestId('balance-sheet-net-worth');
    expect(netWorth.textContent).toBe('-₱400.00');
    expect(netWorth.className).toContain('text-semantic-danger');
    expect(netWorth.className).toContain('whitespace-nowrap');
    const creditRow = screen.getByText('Credit & Payables').closest('div.flex')!;
    expect(creditRow.textContent).toContain('50% utilized');
    const creditValue = creditRow.querySelector('.tabular-money');
    expect(creditValue?.className).toContain('text-semantic-warning');
    expect(creditValue?.className).toContain('whitespace-nowrap');
    expect(creditValue?.className).toContain('shrink-0');
    expect(screen.queryByText('Custodial / Shared')).toBeNull();

    rerender(
      <BalanceSheetSummaryCard
        balanceSheet={{
          ...base,
          creditOwed: 900,
          creditOwedWithLimit: 900,
          netWorth: 1000,
        }}
      />
    );
    const dangerCreditRow = screen.getByText('Credit & Payables').closest('div.flex')!;
    expect(dangerCreditRow.textContent).toContain('90% utilized');
    expect(dangerCreditRow.querySelector('.tabular-money')?.className).toContain(
      'text-semantic-danger'
    );
    expect(screen.getByTestId('balance-sheet-net-worth').textContent).toBe('+₱1,000.00');

    rerender(
      <BalanceSheetSummaryCard
        balanceSheet={{
          ...base,
          creditOwed: 0,
          creditOwedWithLimit: 0,
          creditOverpayment: 250,
        }}
      />
    );
    const positiveCreditRow = screen.getByText('Credit & Payables').closest('div.flex')!;
    expect(positiveCreditRow.querySelector('.tabular-money')?.className).toContain(
      'text-semantic-positive'
    );
  });

  test('masks amounts with hideAmounts and omits the saved-this-month memo', () => {
    const { container } = render(
      <BalanceSheetSummaryCard
        hideAmounts
        balanceSheet={{
          spendableCash: 1000,
          savingsAndGoals: 500,
          custodialTotal: 250,
          creditOwed: 500,
          creditOwedWithLimit: 500,
          creditLimitTotal: 1000,
          creditOverpayment: 0,
          netWorth: 750,
          grossTotalWithCustodial: 1000,
          rollups: [],
          monthlySaved: 300,
          internalTransfersTotal: 0,
        }}
      />
    );
    expect(container.textContent).toContain('****');
    expect(container.textContent).not.toContain('₱');
    expect(screen.queryByText('Saved this month:')).toBeNull();
    expect(container.textContent).not.toContain('Unallocated');
  });
});

describe('CategoryBreakdown', () => {
  test('includes transfer ("transaction") categories and avoids NaN% widths when amounts are zero', () => {
    setupMocks({
      categoryBreakdown: [
        {
          category: 'Bank Transfer',
          type: 'transaction',
          totalAmount: 500,
          count: 1,
          percentage: 100,
        },
      ],
      categories: [
        { id: 'c1', name: 'Food', type: 'expense', sortOrder: 0, createdAt: 1, updatedAt: 1 },
        { id: 'c2', name: 'Bank Transfer', type: 'transaction', sortOrder: 0, createdAt: 1, updatedAt: 1 },
      ],
    });

    const { container } = render(<CategoryBreakdown />);

    // Outer card is a named region, and inner groups are named regions too.
    expect(screen.getByRole('region', { name: 'Breakdown' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Expenses' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Transfers' })).toBeTruthy();

    // Transfer section must be rendered (previously dropped by 'transfer' vs 'transaction' bug)
    expect(screen.getByText('Transfers')).toBeTruthy();
    expect(screen.getByText('Bank Transfer')).toBeTruthy();
    expect(screen.getByText('₱500.00')).toBeTruthy();

    // Zero-amount expense group must produce width: 0%, never NaN%
    const barFills = container.querySelectorAll<HTMLElement>('[style*="width"]');
    expect(barFills.length).toBeGreaterThanOrEqual(2);
    for (const fill of barFills) {
      expect(fill.style.width).not.toContain('NaN');
    }
    const widths = Array.from(barFills).map((el) => el.style.width);
    expect(widths).toContain('0%');
    expect(widths).toContain('100%');

    const groupHeadings = screen
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
    expect(groupHeadings).toEqual(['Expenses', 'Transfers']);
  });

  test('orders groups Expenses, Income, Transfers and keeps Category/Account aria-pressed toggle', () => {
    setupMocks({
      categoryBreakdown: [
        { category: 'Salary', type: 'income', totalAmount: 1000, count: 1, percentage: 100 },
        { category: 'Food', type: 'expense', totalAmount: 500, count: 1, percentage: 100 },
        { category: 'Bank Transfer', type: 'transaction', totalAmount: 250, count: 1, percentage: 100 },
      ],
      categories: [
        { id: 'c1', name: 'Food', type: 'expense', sortOrder: 0, createdAt: 1, updatedAt: 1 },
        { id: 'c2', name: 'Salary', type: 'income', sortOrder: 0, createdAt: 1, updatedAt: 1 },
        { id: 'c3', name: 'Bank Transfer', type: 'transaction', sortOrder: 0, createdAt: 1, updatedAt: 1 },
      ],
    });
    render(<CategoryBreakdown />);

    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
    ).toEqual(['Expenses', 'Income', 'Transfers']);

    const categoryTab = screen.getByRole('button', { name: 'Category' });
    const accountTab = screen.getByRole('button', { name: 'Account' });
    expect(categoryTab.getAttribute('aria-pressed')).toBe('true');
    expect(accountTab.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(accountTab);
    expect(accountTab.getAttribute('aria-pressed')).toBe('true');
    expect(categoryTab.getAttribute('aria-pressed')).toBe('false');
  });

  test('returns null on an empty month without transactions', () => {
    setupMocks({ monthTransactions: [] });
    const { container } = render(<CategoryBreakdown />);
    expect(container.firstChild).toBeNull();
  });
});
