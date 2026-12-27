import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MonthlySummaryCard } from './MonthlySummaryCard';
import { BudgetWatchlist } from './BudgetWatchlist';
import { CategoryBreakdown } from './CategoryBreakdown';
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

  mockUseTransactions.mockReturnValue({
    transactions: allTransactions,
    categories,
    monthTransactions,
    sortedTransactions: monthTransactions,
    isLoading: false,
    error: null,
    monthYear,
    setMonthYear: jest.fn(),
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
    isLoading: false,
    isScopeVerified: overrides?.isScopeVerified ?? true,
    error: null,
    monthYear,
    setMonthYear: jest.fn(),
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

    // Header totals with exact signed difference
    expect(screen.getByText('₱3,000.00')).toBeTruthy();
    expect(screen.getByText('₱3,350.00')).toBeTruthy();
    expect(screen.getByText('-₱350.00')).toBeTruthy();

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
  });


  test('renders Income, Expenses, Transfers, and Saved metrics, table captions, and scoped headers', async () => {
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
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    expect(screen.getByText('Income')).toBeTruthy();
    expect(screen.getByText('Expenses')).toBeTruthy();
    expect(screen.getByText('Transfers')).toBeTruthy();
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(screen.getByText('₱250.00')).toBeTruthy();

    const captionTexts = Array.from(document.querySelectorAll('caption')).map(
      (caption) => caption.textContent,
    );
    expect(captionTexts).toContain('Accounts summary');
    const tables = screen.getAllByRole('table');
    expect(tables.length).toBeGreaterThanOrEqual(2);
    for (const table of tables) {
      for (const header of within(table).getAllByRole('columnheader')) {
        expect(header.getAttribute('scope')).toBe('col');
      }
    }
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

    expect(screen.getByText(/Credit Card · Owed ₱1,500\.00/)).toBeTruthy();
    const owedRow = screen.getByText('BPI Card').closest('tr')!;
    const owedCells = within(owedRow).getAllByRole('cell');
    const owedStarting = owedCells[1];
    expect(owedStarting.textContent).toContain('₱1,500.00');
    expect(owedStarting.textContent).not.toContain('-₱');
    const owedEnding = owedCells[owedCells.length - 1];
    expect(owedEnding.textContent).toContain('₱1,500.00');
    expect(owedEnding.textContent).not.toContain('-₱');
    expect(owedEnding.className).not.toContain('text-semantic-danger');
    expect(owedEnding.textContent).not.toContain('-₱');

    const overpaidRow = screen.getByText('Overpaid Card').closest('tr')!;
    const overpaidCells = within(overpaidRow).getAllByRole('cell');
    expect(overpaidCells[1].textContent).toContain('Credit ₱500.00');
    const overpaidEnding = overpaidCells.slice(-1)[0];
    expect(overpaidEnding.textContent).toContain('₱0.00');
    expect(overpaidEnding.textContent).toContain('Credit ₱500.00');
    const creditBadge = within(overpaidEnding).getByText('Credit ₱500.00');
    expect(creditBadge.className).toContain('text-semantic-positive');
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

  test('renders Balance Sheet KPIs, saved-this-month memo, rollup rows, and internal transfer footnote', async () => {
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

    expect(screen.getByText('Balance Sheet')).toBeTruthy();
    expect(screen.getByText('Spendable Cash')).toBeTruthy();
    expect(screen.getByText('₱12,000.00')).toBeTruthy();
    expect(screen.getByText('Credit & Payables')).toBeTruthy();
    expect(screen.getByText('₱8,000.00')).toBeTruthy();
    expect(screen.getByText('10% utilized')).toBeTruthy();
    expect(screen.getByText('Savings & Goals')).toBeTruthy();
    expect(screen.getByText('₱30,000.00')).toBeTruthy();
    expect(screen.getByText('Custodial / Shared')).toBeTruthy();
    expect(screen.getByText('₱4,500.00')).toBeTruthy();
    expect(screen.getByText('Excluded from Net Worth')).toBeTruthy();
    expect(screen.getByText('Net Worth')).toBeTruthy();
    expect(screen.getByText('+₱34,000.00')).toBeTruthy();
    expect(screen.getByText('Saved this month:')).toBeTruthy();
    expect(container.textContent).toContain('Inflow');
    expect(container.textContent).toContain('Unallocated');

    expect(screen.getByText('BPI Total')).toBeTruthy();
    expect(
      screen.getByText(/Internal transfers .* are excluded from TOTAL inflow and outflow/)
    ).toBeTruthy();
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
  });

  test('returns null on an empty month without transactions', () => {
    setupMocks({ monthTransactions: [] });
    const { container } = render(<CategoryBreakdown />);
    expect(container.firstChild).toBeNull();
  });
});
