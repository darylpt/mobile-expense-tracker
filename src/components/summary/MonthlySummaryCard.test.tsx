import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MonthlySummaryCard } from './MonthlySummaryCard';
import { BudgetWatchlist } from './BudgetWatchlist';
import { CategoryBreakdown } from './CategoryBreakdown';
import { BalanceSheetSummary as BalanceSheetSummaryCard } from './BalanceSheetSummary';
import type { BudgetProgressRow } from '@/lib/budgets';
import type { BalanceSheetSummary } from '@/lib/aggregations';
import { SAVINGS_MIGRATION_NOTICE_KEY } from '@/lib/constants';
import { getCurrentMonthYear } from '@/lib/utils';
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
const mockUseTemplates = jest.fn();
const mockGetAllBudgetTargets = jest.fn<Promise<BudgetTarget[]>, []>();
const mockSetBudgetTarget = jest.fn<Promise<void>, [string, number, string?]>();
const mockOpenQuickAdd = jest.fn();

jest.mock('@/context/QuickAddContext', () => ({
  useQuickAdd: () => ({ openQuickAdd: mockOpenQuickAdd }),
}));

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

jest.mock('@/hooks/useTemplates', () => ({
  useTemplates: () => mockUseTemplates(),
}));

jest.mock('@/hooks/usePayoutPlans', () => ({
  usePayoutPlans: () => ({
    payoutPlans: [],
    isLoading: false,
    error: null,
    refreshPayoutPlans: jest.fn(),
    addPayoutPlan: jest.fn(),
    updatePayoutPlan: jest.fn(),
    deletePayoutPlan: jest.fn(),
    clonePayoutPlan: jest.fn(),
  }),
}));

jest.mock('@/hooks/useInstallmentBills', () => ({
  useInstallmentBills: () => ({
    installmentBills: [],
    summary: { byAccount: [], combinedMonthlyTotal: 0, combinedHalfTotal: 0, combinedSharedTotal: 0, activeCount: 0 },
    isLoading: false,
    error: null,
    refreshInstallmentBills: jest.fn(),
    addInstallmentBill: jest.fn(),
    updateInstallmentBill: jest.fn(),
    deleteInstallmentBill: jest.fn(),
    markTermPaid: jest.fn(),
  }),
}));

jest.mock('@/hooks/useOccurrenceResolutions', () => ({
  OCCURRENCE_RESOLUTIONS_CHANGED_EVENT: 'expense-tracker-occurrences-changed',
  useOccurrenceResolutions: () => ({
    resolutions: [],
    isLoading: false,
    error: null,
    refreshOccurrenceResolutions: jest.fn(),
    addConfirmedDueTransaction: jest.fn(),
    skipOccurrence: jest.fn(),
    markOccurrenceAlreadyLogged: jest.fn(),
    restoreOccurrence: jest.fn(),
  }),
}));

jest.mock('@/lib/idb', () => ({
  DuplicateOccurrenceError: class DuplicateOccurrenceError extends Error {},
  getAllBudgetTargets: () => mockGetAllBudgetTargets(),
  setBudgetTarget: (cat: string, amount: number, month?: string) =>
    month === undefined
      ? mockSetBudgetTarget(cat, amount)
      : mockSetBudgetTarget(cat, amount, month),
  getAllOccurrenceResolutions: async () => [],
  skipOccurrence: jest.fn(),
  restoreOccurrence: jest.fn(),
  markOccurrenceAlreadyLogged: jest.fn(),
  addConfirmedDueTransaction: jest.fn(),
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
  mockOpenQuickAdd.mockReset();
  mockAuthState = { state: 'disabled', user: null, authGeneration: 0 };
  mockUseTemplates.mockReturnValue({
    templates: [],
    isLoading: false,
    error: null,
    refreshTemplates: jest.fn(),
    addTemplate: jest.fn(),
    updateTemplate: jest.fn(),
    deleteTemplate: jest.fn(),
    moveTemplateTo: jest.fn(),
  });
  window.localStorage.removeItem(SAVINGS_MIGRATION_NOTICE_KEY);
});

describe('BudgetWatchlist', () => {
  test('renders Monthly Budget summary, exception line, simplified budgeted rows, and collapsed inactive categories', () => {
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
      />
    );

    const section = screen.getByRole('region', { name: 'Monthly Budget' });
    expect(section).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Monthly Budget' })).toBeTruthy();
    expect(screen.queryByText('Budget Watchlist')).toBeNull();
    expect(screen.queryByText('December 2026')).toBeNull();

    // Must never be hidden on mobile viewports
    let node: HTMLElement | null = section;
    while (node && node !== container.parentElement) {
      expect(node.className).not.toMatch(/\bhidden\b/);
      node = node.parentElement;
    }

    // Plan-compatible default behavior: no Overview health summary.
    expect(screen.queryByTestId('budget-health-summary')).toBeNull();

    // Summary labels are Planned / Spent / Over with magnitude under the last label.
    expect(screen.getByTestId('budget-summary-planned-label').textContent).toBe('Planned');
    expect(screen.getByTestId('budget-summary-spent-label').textContent).toBe('Spent');
    expect(screen.getByTestId('budget-summary-net-label').textContent).toBe('Over');
    expect(screen.getByTestId('budget-summary-planned').textContent).toBe('₱3,000.00');
    expect(screen.getByTestId('budget-summary-spent').textContent).toBe('₱3,350.00');
    const netValue = screen.getByTestId('budget-summary-net-value');
    expect(netValue.textContent).toBe('₱350.00');
    expect(netValue.className).toContain('text-semantic-danger');
    expect(netValue.className).toContain('whitespace-nowrap');
    expect(netValue.className).not.toContain('truncate');
    // Compact mobile row (label left / value right), column layout at sm+.
    const plannedCell = screen.getByTestId('budget-summary-planned-label').parentElement!;
    expect(plannedCell.className).toContain('justify-between');
    expect(plannedCell.className).toContain('sm:block');
    expect(screen.getByTestId('budget-exception-line').textContent).toBe(
      '1 category over budget'
    );

    // Budgeted row: category + badge, spent of planned, bar, status/percent, outcome.
    const foodRow = screen.getByTestId('budget-row-Food');
    const foodLabel = screen.getByText('Food');
    expect(foodLabel.className).not.toContain('truncate');
    expect(foodLabel.className).toContain('break-words');
    expect(foodLabel.parentElement?.className).toContain('flex-wrap');
    expect(within(foodRow).getByTestId('budget-row-spent-planned').textContent).toBe(
      '₱2,500.00 of ₱2,000.00'
    );
    expect(within(foodRow).getByText('Over')).toBeTruthy();
    expect(within(foodRow).getByTestId('budget-row-meta').textContent).toBe(
      'Over · 125% used'
    );
    expect(within(foodRow).getByTestId('budget-row-outcome').textContent).toBe(
      '₱500.00 over'
    );
    expect(within(foodRow).queryByText('-₱500.00')).toBeNull();
    const foodBar = screen.getByRole('progressbar', { name: 'Food budget usage' });
    expect((foodBar.firstElementChild as HTMLElement).style.width).toBe('100%');
    expect(foodBar.getAttribute('aria-valuemin')).toBe('0');
    expect(foodBar.getAttribute('aria-valuemax')).toBe('125');
    expect(foodBar.getAttribute('aria-valuenow')).toBe('125');
    expect(foodBar.getAttribute('aria-valuetext')).toBe(
      '125% used, ₱500.00 over budget'
    );
    expect(foodBar.parentElement).toBe(foodRow);

    const utilitiesRow = screen.getByTestId('budget-row-Utilities');
    expect(within(utilitiesRow).getByText('Near limit')).toBeTruthy();
    expect(within(utilitiesRow).getByTestId('budget-row-meta').textContent).toBe(
      'Near limit · 85% used'
    );
    const utilitiesOutcome = within(utilitiesRow).getByTestId('budget-row-outcome');
    expect(utilitiesOutcome.textContent).toBe('₱150.00 left');
    expect(utilitiesOutcome.className).toContain('text-semantic-warning');
    const utilitiesBar = screen.getByRole('progressbar', { name: 'Utilities budget usage' });
    expect((utilitiesBar.firstElementChild as HTMLElement).style.width).toBe('85%');
    expect(utilitiesBar.getAttribute('aria-valuemax')).toBe('100');
    expect(utilitiesBar.getAttribute('aria-valuenow')).toBe('85');
    expect(utilitiesBar.getAttribute('aria-valuetext')).toBe('85% used');

    // Inactive unbudgeted category collapsed behind toggle (default on both routes).
    expect(screen.queryByText('Travel')).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Show 1 inactive category' });
    expect(toggle.className).toContain('focus-visible:ring-2');
    expect(toggle.className).toContain('focus-visible:ring-[var(--accent-ring)]');
    fireEvent.click(toggle);
    const travelLabel = screen.getByText('Travel');
    expect(travelLabel).toBeTruthy();
    expect(travelLabel.className).not.toContain('opacity');
    expect(travelLabel.className).toContain('ink-secondary');
    const travelRow = screen.getByTestId('budget-row-Travel');
    expect(within(travelRow).queryByRole('progressbar')).toBeNull();
    expect(within(travelRow).getByText('No budget set')).toBeTruthy();
    expect(within(travelRow).queryByRole('button', { name: 'Set budget' })).toBeNull();
    expect(screen.queryByText('No target set')).toBeNull();
    let travelNode: HTMLElement | null = travelLabel;
    while (travelNode && travelNode.textContent?.includes('Travel')) {
      expect(travelNode.className).not.toMatch(/opacity-(45|55)/);
      travelNode = travelNode.parentElement;
    }
  });

  test('renders 0% progress bar width (never NaN%) on budgeted empty rows and no progressbar for unbudgeted rows', () => {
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
      />
    );

    const bars = screen.getAllByRole('progressbar');
    expect(bars.length).toBe(1);
    const fill = bars[0].firstElementChild as HTMLElement;
    expect(fill.style.width).toBe('0%');
    expect(fill.style.width).not.toContain('NaN');

    // No exceptions: Left is positive and no exception line renders.
    expect(screen.getByTestId('budget-summary-net-label').textContent).toBe('Left');
    expect(screen.getByTestId('budget-summary-net-value').className).toContain(
      'text-semantic-positive'
    );
    expect(screen.queryByTestId('budget-exception-line')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show 1 inactive category' }));
    const inactiveRow = screen.getByTestId('budget-row-Food');
    expect(within(inactiveRow).queryByRole('progressbar')).toBeNull();
    expect(within(inactiveRow).getByText('No budget set')).toBeTruthy();
  });

  test('shows neutral Left with exception variants for over-budget and unbudgeted spending', () => {
    const overRow: BudgetProgressRow = {
      category: 'Food',
      planned: 1000,
      spent: 1200,
      difference: -200,
      percentUsed: 120,
      status: 'over',
      hasActivity: true,
    };
    const okRow: BudgetProgressRow = {
      category: 'Utilities',
      planned: 3000,
      spent: 500,
      difference: 2500,
      percentUsed: 16.7,
      status: 'ok',
      hasActivity: true,
    };
    const unbudgetedRow: BudgetProgressRow = {
      category: 'Groceries',
      planned: 0,
      spent: 300,
      difference: -300,
      percentUsed: 0,
      status: 'unbudgeted',
      hasActivity: true,
    };

    const { rerender } = render(
      <BudgetWatchlist
        rows={[overRow, okRow, unbudgetedRow]}
        totalPlanned={4000}
        totalSpent={2000}
        totalDifference={2000}
        onSetBudget={jest.fn()}
      />
    );
    expect(screen.getByTestId('budget-summary-net-label').textContent).toBe('Left');
    const netValue = screen.getByTestId('budget-summary-net-value');
    expect(netValue.textContent).toBe('₱2,000.00');
    expect(netValue.className).not.toContain('text-semantic-positive');
    expect(screen.getByTestId('budget-exception-line').textContent).toBe(
      '₱300.00 unbudgeted · 1 category over budget'
    );

    // Unbudgeted row: no progressbar, one-tap Set budget, no signed difference/target text.
    const unbudgetedRowEl = screen.getByTestId('budget-row-Groceries');
    expect(within(unbudgetedRowEl).queryByRole('progressbar')).toBeNull();
    expect(within(unbudgetedRowEl).getByTestId('budget-row-spent').textContent).toBe('₱300.00 spent');
    expect(within(unbudgetedRowEl).getByText('No budget set')).toBeTruthy();
    expect(within(unbudgetedRowEl).getByRole('button', { name: 'Set budget for Groceries' })).toBeTruthy();
    expect(within(unbudgetedRowEl).queryByText('-₱300.00')).toBeNull();
    expect(within(unbudgetedRowEl).queryByText('No target set')).toBeNull();

    // Only unbudgeted exception variant.
    rerender(
      <BudgetWatchlist
        rows={[okRow, unbudgetedRow]}
        totalPlanned={3000}
        totalSpent={800}
        totalDifference={2200}
      />
    );
    expect(screen.getByTestId('budget-exception-line').textContent).toBe(
      'Includes ₱300.00 unbudgeted spending'
    );
    expect(screen.getByTestId('budget-summary-net-value').className).not.toContain(
      'text-semantic-positive'
    );

    // Only over exception variant.
    rerender(
      <BudgetWatchlist
        rows={[overRow, okRow]}
        totalPlanned={4000}
        totalSpent={1700}
        totalDifference={2300}
      />
    );
    expect(screen.getByTestId('budget-exception-line').textContent).toBe(
      '1 category over budget'
    );

    // hideAmounts masks exception line amounts.
    rerender(
      <BudgetWatchlist
        rows={[overRow, okRow, unbudgetedRow]}
        totalPlanned={4000}
        totalSpent={2000}
        totalDifference={2000}
        hideAmounts
      />
    );
    expect(screen.getByTestId('budget-exception-line').textContent).toBe(
      '**** unbudgeted · 1 category over budget'
    );
    expect(screen.getByTestId('budget-summary-net-value').textContent).toBe('****');
    expect(screen.getByTestId('budget-row-Groceries').textContent).toContain('**** spent');
  });

  test('renders health counts, alert-first row order, and a single Edit Budgets button when Overview props are enabled', () => {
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
    const onSetBudget = jest.fn();

    render(
      <BudgetWatchlist
        rows={rows}
        totalPlanned={4000}
        totalSpent={3650}
        totalDifference={350}
        showHealthSummary
        prioritizeAlerts
        onEditBudgets={jest.fn()}
        onSetBudget={onSetBudget}
      />
    );

    expect(screen.getByTestId('budget-health-summary')).toBeTruthy();
    expect(screen.getByTestId('budget-health-over').textContent).toBe('1 over');
    expect(screen.getByTestId('budget-health-warn').textContent).toBe('1 near limit');
    expect(screen.getByTestId('budget-health-unbudgeted').textContent).toBe('1 unbudgeted');
    expect(screen.getByTestId('budget-health-ok').textContent).toBe('1 on track');

    const order = screen
      .getAllByTestId(/^budget-row-/)
      .filter((el) => el.hasAttribute('data-budget-category'))
      .map((el) => el.getAttribute('data-budget-category'));
    expect(order).toEqual(['Food', 'Utilities', 'Travel', 'Groceries']);

    // Unbudgeted spending has no progressbar and exposes Set budget.
    const travelRow = screen.getByTestId('budget-row-Travel');
    expect(within(travelRow).queryByRole('progressbar')).toBeNull();
    fireEvent.click(within(travelRow).getByRole('button', { name: 'Set budget for Travel' }));
    expect(onSetBudget).toHaveBeenCalledWith('Travel');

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
        .getAllByTestId(/^budget-row-/)
        .filter((el) => el.hasAttribute('data-budget-category'))
        .map((el) => el.getAttribute('data-budget-category'))
    ).toEqual(['Groceries', 'Food']);
    expect(screen.getByRole('button', { name: 'Show 1 inactive category' })).toBeTruthy();

    rerender(
      <BudgetWatchlist
        rows={[rows[2]]}
        totalPlanned={0}
        totalSpent={0}
        totalDifference={0}
        showHealthSummary
        prioritizeAlerts
      />
    );
    expect(screen.getByTestId('budget-health-empty').textContent).toBe(
      'No budgets or spending yet for this month.'
    );
    expect(screen.getByRole('button', { name: 'Show 1 inactive category' })).toBeTruthy();
  });

  test('shows At limit at 100%, Near limit below 100%, and current-month pacing only with masking', () => {
    const rows: BudgetProgressRow[] = [
      {
        category: 'Utilities',
        planned: 500,
        spent: 500,
        difference: 0,
        percentUsed: 100,
        status: 'warn',
        hasActivity: true,
      },
      {
        category: 'Groceries',
        planned: 1000,
        spent: 850,
        difference: 150,
        percentUsed: 85,
        status: 'warn',
        hasActivity: true,
      },
      {
        category: 'Food',
        planned: 1000,
        spent: 400,
        difference: 600,
        percentUsed: 40,
        status: 'ok',
        hasActivity: true,
      },
    ];

    const { rerender } = render(
      <BudgetWatchlist
        rows={rows}
        totalPlanned={2500}
        totalSpent={1750}
        totalDifference={750}
        monthStr="2026-12"
        todayIso="2026-12-10"
      />
    );

    const utilitiesRow = screen.getByTestId('budget-row-Utilities');
    expect(within(utilitiesRow).getByText('At limit')).toBeTruthy();
    expect(within(utilitiesRow).getByTestId('budget-row-meta').textContent).toBe(
      'At limit · 100% used'
    );
    expect(within(utilitiesRow).getByTestId('budget-row-outcome').textContent).toBe(
      '₱0.00 left'
    );
    const groceriesRow = screen.getByTestId('budget-row-Groceries');
    expect(within(groceriesRow).getByText('Near limit')).toBeTruthy();
    const foodRow = screen.getByTestId('budget-row-Food');
    expect(within(foodRow).getByTestId('budget-row-meta').textContent).toContain(
      '· ₱27.27/day left for 22 days'
    );

    // hideAmounts masks row context, summary, outcome, and pacing amounts.
    rerender(
      <BudgetWatchlist
        rows={rows}
        totalPlanned={2500}
        totalSpent={1750}
        totalDifference={750}
        monthStr="2026-12"
        todayIso="2026-12-10"
        hideAmounts
      />
    );
    expect(screen.getByTestId('budget-row-Food').textContent).toContain(
      '****/day left for 22 days'
    );
    expect(screen.getByTestId('budget-row-Food').textContent).not.toContain('₱');
    expect(screen.getByTestId('budget-summary-planned').textContent).toBe('****');

    // Past and future months omit pacing.
    rerender(
      <BudgetWatchlist
        rows={rows}
        totalPlanned={2500}
        totalSpent={1750}
        totalDifference={750}
        monthStr="2026-11"
        todayIso="2026-12-10"
      />
    );
    expect(screen.getByTestId('budget-row-Food').textContent).not.toContain('/day left');
    rerender(
      <BudgetWatchlist
        rows={rows}
        totalPlanned={2500}
        totalSpent={1750}
        totalDifference={750}
        monthStr="2027-01"
        todayIso="2026-12-10"
      />
    );
    expect(screen.getByTestId('budget-row-Food').textContent).not.toContain('/day left');
  });

  test('refund-only zero-target rows use the neutral no-budget treatment without pacing', () => {
    render(
      <BudgetWatchlist
        rows={[
          {
            category: 'Food',
            planned: 0,
            spent: -100,
            difference: 100,
            percentUsed: 0,
            status: 'ok',
            hasActivity: true,
          },
        ]}
        totalPlanned={0}
        totalSpent={-100}
        totalDifference={100}
        monthStr="2026-12"
        todayIso="2026-12-10"
      />
    );
    const row = screen.getByTestId('budget-row-Food');
    expect(within(row).queryByRole('progressbar')).toBeNull();
    expect(within(row).getByText('No budget set')).toBeTruthy();
    expect(row.textContent).not.toContain('/day left');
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
    expect(screen.getByTestId('overview-net-cash-flow').textContent).toBe('-₱1,500.00');
    expect(screen.queryAllByText('Net').filter((el) => el.tagName === 'P')).toHaveLength(0);
    expect(screen.queryAllByText('Transactions').filter((el) => el.tagName === 'P')).toHaveLength(0);

    // BudgetWatchlist is mounted without hidden class
    const watchlist = screen.getByRole('region', { name: 'Monthly Budget' });
    let node: HTMLElement | null = watchlist;
    while (node && node !== container.parentElement) {
      expect(node.className).not.toMatch(/\bhidden\b/);
      node = node.parentElement;
    }

    // Over-budget Food row (2000 planned - 2500 spent = 500 over) uses plain-language outcome.
    await waitFor(() => {
      expect(screen.getByTestId('budget-row-Food').textContent).toContain('₱500.00 over');
    });
    expect(
      screen.getByRole('progressbar', { name: 'Food budget usage' }).getAttribute('aria-valuetext')
    ).toBe('125% used, ₱500.00 over budget');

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

    // Overview uses the compact accounts snapshot instead of any wide accounts
    // table (the chart's sr-only data table is hidden from visual layout).
    expect(
      Array.from(container.querySelectorAll('table')).every((table) =>
        table.closest('.sr-only'),
      ),
    ).toBe(true);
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
    expect(creditBadge.className).toContain('text-xs');
    expect(creditBadge.className).not.toContain('text-[10px]');
    // The overpayment badge offers a break only before the amount, never mid-figure.
    expect(creditBadge.querySelector('wbr')).toBeTruthy();
    expect(creditBadge.className).not.toContain('break-words');
    expect(within(overpaidRow).getByTestId('account-snapshot-starting').querySelector('wbr')).toBeTruthy();
    expect(
      within(overpaidRow)
        .getByTestId('account-snapshot-starting')
        .closest('dl')?.className,
    ).toContain('min-[380px]:grid-cols-2');
  });

  test('Overview AccountsSnapshot shows a Pay action only for active owed liabilities and prefills QuickAdd transaction', async () => {
    const activeCard: Account = {
      id: 'card-active',
      name: 'BPI Card',
      startingBalance: -1500,
      sortOrder: 2,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      createdAt: 1,
      updatedAt: 1,
    };
    const archivedCard: Account = {
      ...activeCard,
      id: 'card-archived',
      name: 'Old Card',
      archived: true,
    };
    const overpaidCard: Account = {
      ...activeCard,
      id: 'card-overpaid',
      name: 'Overpaid Card',
      startingBalance: 500,
    };
    setupMocks({
      accounts: [...SAMPLE_ACCOUNTS, activeCard, archivedCard, overpaidCard],
      accountBalances: [
        {
          accountId: 'card-active',
          accountName: 'BPI Card',
          startingBalance: -1500,
          inflow: 0,
          outflow: 0,
          endingBalance: -1500,
        },
        {
          accountId: 'card-archived',
          accountName: 'Old Card',
          startingBalance: -400,
          inflow: 0,
          outflow: 0,
          endingBalance: -400,
        },
        {
          accountId: 'card-overpaid',
          accountName: 'Overpaid Card',
          startingBalance: 500,
          inflow: 0,
          outflow: 0,
          endingBalance: 500,
        },
        {
          accountId: 'cash',
          accountName: 'Cash',
          startingBalance: 500,
          inflow: 0,
          outflow: 0,
          endingBalance: 500,
        },
      ],
    });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    const activeRow = screen.getByTestId('account-snapshot-row-card-active');
    const payButton = within(activeRow).getByRole('button', { name: 'Pay Card for BPI Card' });
    expect(payButton.textContent).toBe('Pay Card');
    expect(payButton.getAttribute('aria-label')).toBe('Pay Card for BPI Card');
    expect(payButton.className).toContain('min-h-11');
    expect(payButton.className).toContain('lg:min-h-9');
    expect(within(activeRow).getAllByRole('button')).toHaveLength(1);

    expect(
      within(screen.getByTestId('account-snapshot-row-card-archived')).queryByRole(
        'button',
        { name: /^Pay / },
      ),
    ).toBeNull();
    expect(
      within(screen.getByTestId('account-snapshot-row-card-overpaid')).queryByRole(
        'button',
        { name: /^Pay / },
      ),
    ).toBeNull();
    expect(
      within(screen.getByTestId('account-snapshot-row-cash')).queryByRole('button', {
        name: /^Pay /,
      }),
    ).toBeNull();

    fireEvent.click(payButton);
    expect(mockOpenQuickAdd).toHaveBeenCalledWith({
      type: 'transaction',
      toAccount: 'card-active',
      category: 'Bank Transfer',
      description: 'Pay BPI Card',
    });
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

    expect(screen.queryByRole('table', { name: 'Monthly cash flow trend' })).toBeTruthy();
    expect(
      Array.from(document.querySelectorAll('main table, table')).every((table) =>
        table.closest('.sr-only'),
      ),
    ).toBe(true);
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
    expect(screen.getByLabelText('Food budget target')).toBeTruthy();
    // Editor replaces BudgetWatchlist in-place in the left/top slot.
    expect(screen.queryByRole('region', { name: 'Monthly Budget' })).toBeNull();
    expect(screen.getByTestId('budget-editor').parentElement?.className).toContain('lg:col-span-7');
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
    });
    // Only changed rows are saved; unchanged/blank Travel is not written.
    expect(mockSetBudgetTarget).toHaveBeenCalledTimes(2);
    expect(mockSetBudgetTarget).not.toHaveBeenCalledWith('Travel', 0, '2026-12');

    // Ensure no call omitted monthStr (which would overwrite global defaults)
    for (const call of mockSetBudgetTarget.mock.calls) {
      expect(call[2]).toBe('2026-12');
    }

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Budget Targets' })).toBeNull();
    });
    expect(screen.getByRole('region', { name: 'Monthly Budget' })).toBeTruthy();
    expect(screen.getByTestId('budget-save-status').textContent).toBe(
      'Saved 2 budget targets for December 2026.'
    );
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Budgets' }));
  });

  test('saving Monthly default scope writes global targets without a month argument', async () => {
    setupMocks({
      monthYear: { year: 2026, month: 11 },
      budgetTargets: [
        {
          id: 'bt-global-food',
          category: 'Food',
          month: null,
          amount: 2000,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Edit Budgets' }));
    fireEvent.click(screen.getByRole('button', { name: 'Monthly default' }));
    expect((screen.getByLabelText('Food budget target') as HTMLInputElement).value).toBe('2000');
    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '2500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));

    await waitFor(() => {
      expect(mockSetBudgetTarget).toHaveBeenCalledWith('Food', 2500);
    });
    expect(mockSetBudgetTarget.mock.calls).toEqual([['Food', 2500]]);
    await waitFor(() => {
      expect(screen.getByTestId('budget-save-status').textContent).toBe(
        'Saved 1 monthly default target.'
      );
    });
  });

  test('saves both dirty scopes in order with a combined status and closes the editor', async () => {
    setupMocks({
      monthYear: { year: 2026, month: 11 },
      budgetTargets: [
        {
          id: 'bt-food-month',
          category: 'Food',
          month: '2026-12',
          amount: 2000,
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'bt-util-global',
          category: 'Utilities',
          month: null,
          amount: 1000,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Edit Budgets' }));
    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '3500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Monthly default' }));
    fireEvent.change(screen.getByLabelText('Utilities budget target'), { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));

    await waitFor(() => {
      expect(mockSetBudgetTarget.mock.calls).toEqual([
        ['Food', 3500, '2026-12'],
        ['Utilities', 1200],
      ]);
    });
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Budget Targets' })).toBeNull();
    });
    expect(screen.getByTestId('budget-save-status').textContent).toBe(
      'Saved 1 budget target for December 2026 and 1 monthly default target.'
    );
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Budgets' }));
  });

  test('partial save failure keeps editor open/drafts, refreshes targets, and retry avoids double-write', async () => {
    const initialTargets: BudgetTarget[] = [
      {
        id: 'bt-food-month',
        category: 'Food',
        month: '2026-12',
        amount: 2000,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'bt-util-global',
        category: 'Utilities',
        month: null,
        amount: 1000,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    setupMocks({
      monthYear: { year: 2026, month: 11 },
      budgetTargets: initialTargets,
    });
    mockGetAllBudgetTargets
      .mockResolvedValueOnce(initialTargets)
      .mockResolvedValue([
        { ...initialTargets[0], amount: 3500, updatedAt: 2 },
        initialTargets[1],
      ]);
    mockSetBudgetTarget
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('write failed'))
      .mockResolvedValueOnce(undefined);

    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Edit Budgets' }));
    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '3500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Monthly default' }));
    fireEvent.change(screen.getByLabelText('Utilities budget target'), { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));

    await waitFor(() =>
      expect(screen.getByTestId('budget-editor-save-error').textContent).toBe(
        'Failed to save budget targets. Please try again.'
      )
    );
    expect(screen.getByRole('heading', { name: 'Budget Targets' })).toBeTruthy();
    // Partial failure still bumps refresh so persisted rows reload.
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalledTimes(2));
    // Drafts preserved in both scopes.
    expect((screen.getByLabelText('Utilities budget target') as HTMLInputElement).value).toBe('1200');
    fireEvent.click(screen.getByRole('button', { name: 'This month' }));
    expect((screen.getByLabelText('Food budget target') as HTMLInputElement).value).toBe('3500');

    // Retry only writes the failed default change (Food month is not double-written).
    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));
    await waitFor(() => {
      expect(mockSetBudgetTarget.mock.calls).toEqual([
        ['Food', 3500, '2026-12'],
        ['Utilities', 1200],
        ['Utilities', 1200],
      ]);
    });
    await waitFor(() =>
      expect(screen.getByTestId('budget-save-status').textContent).toBe(
        'Saved 1 monthly default target.'
      )
    );
    expect(screen.queryByRole('heading', { name: 'Budget Targets' })).toBeNull();
  });

  test('opens the editor for extra-category-only budgets and omits Edit Budgets when there are no rows', async () => {
    setupMocks({
      categories: [
        { id: 'cat-inc-1', name: 'Salary', type: 'income', sortOrder: 0, createdAt: 1, updatedAt: 1 },
      ],
      monthTransactions: [
        {
          id: 'tx-salary',
          amount: 1000,
          date: '2026-12-05',
          type: 'income',
          category: 'Salary',
          fromAccount: null,
          toAccount: 'bank-a',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      allTransactions: [
        {
          id: 'tx-salary',
          amount: 1000,
          date: '2026-12-05',
          type: 'income',
          category: 'Salary',
          fromAccount: null,
          toAccount: 'bank-a',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      budgetTargets: [],
    });
    const { unmount } = render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Edit Budgets' })).toBeNull();
    unmount();

    setupMocks({
      categories: [
        { id: 'cat-inc-1', name: 'Salary', type: 'income', sortOrder: 0, createdAt: 1, updatedAt: 1 },
      ],
      monthTransactions: [
        {
          id: 'tx-legacy',
          amount: 250,
          date: '2026-12-06',
          type: 'expense',
          category: 'Legacy Extra',
          fromAccount: 'cash',
          toAccount: null,
          createdAt: 2,
          updatedAt: 2,
        },
      ],
      allTransactions: [
        {
          id: 'tx-legacy',
          amount: 250,
          date: '2026-12-06',
          type: 'expense',
          category: 'Legacy Extra',
          fromAccount: 'cash',
          toAccount: null,
          createdAt: 2,
          updatedAt: 2,
        },
      ],
      budgetTargets: [
        {
          id: 'bt-legacy',
          category: 'Legacy Extra',
          month: '2026-12',
          amount: 500,
          createdAt: 2,
          updatedAt: 2,
        },
      ],
    });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());
    const editButton = screen.getByRole('button', { name: 'Edit Budgets' });
    fireEvent.click(editButton);
    expect(screen.getByRole('heading', { name: 'Budget Targets' })).toBeTruthy();
    expect(screen.getByLabelText('Legacy Extra budget target')).toBeTruthy();
  });

  test('Set budget opens the shared editor focused on that category input', async () => {
    setupMocks({
      monthTransactions: [
        {
          id: 'tx-food',
          amount: 2500,
          date: '2026-12-10',
          type: 'expense',
          category: 'Food',
          fromAccount: 'cash',
          toAccount: null,
          createdAt: 2,
          updatedAt: 2,
        },
        {
          id: 'tx-util',
          amount: 120,
          date: '2026-12-11',
          type: 'expense',
          category: 'Utilities',
          fromAccount: 'cash',
          toAccount: null,
          createdAt: 3,
          updatedAt: 3,
        },
      ],
      allTransactions: [
        {
          id: 'tx-food',
          amount: 2500,
          date: '2026-12-10',
          type: 'expense',
          category: 'Food',
          fromAccount: 'cash',
          toAccount: null,
          createdAt: 2,
          updatedAt: 2,
        },
        {
          id: 'tx-util',
          amount: 120,
          date: '2026-12-11',
          type: 'expense',
          category: 'Utilities',
          fromAccount: 'cash',
          toAccount: null,
          createdAt: 3,
          updatedAt: 3,
        },
      ],
    });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    const utilitiesRow = screen.getByTestId('budget-row-Utilities');
    expect(within(utilitiesRow).queryByRole('progressbar')).toBeNull();
    fireEvent.click(within(utilitiesRow).getByRole('button', { name: 'Set budget for Utilities' }));

    expect(screen.queryByRole('region', { name: 'Monthly Budget' })).toBeNull();
    const utilitiesInput = screen.getByLabelText('Utilities budget target');
    expect(document.activeElement).toBe(utilitiesInput);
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


  test('month navigation during an in-flight save does not close a newly opened month editor or show stale status', async () => {
    setupMocks({
      monthYear: { year: 2026, month: 11 },
      budgetTargets: [
        {
          id: 'bt-food',
          category: 'Food',
          month: '2026-12',
          amount: 2000,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    let resolveSave: (() => void) | undefined;
    const savePromise = new Promise<void>((resolve) => {
      resolveSave = resolve;
    });
    mockSetBudgetTarget.mockImplementation(() => savePromise);

    const { rerender } = render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit Budgets' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Edit Budgets' }));
    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '3500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));
    await waitFor(() => expect(mockSetBudgetTarget).toHaveBeenCalled());

    // User navigates to January and opens the editor there while December save is pending.
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    setupMocks({
      monthYear: { year: 2027, month: 0 },
      budgetTargets: [],
    });
    mockSetBudgetTarget.mockImplementation(() => savePromise);
    rerender(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Edit Budgets' }));
    expect(screen.getByRole('heading', { name: 'Budget Targets' })).toBeTruthy();

    await act(async () => {
      resolveSave?.();
      await Promise.resolve();
    });
    await waitFor(() => expect(mockSetBudgetTarget).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('heading', { name: 'Budget Targets' })).toBeTruthy();
    expect(screen.queryByTestId('budget-save-status')).toBeNull();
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
      budgetTargets: [
        {
          id: 'bt-food-jan',
          category: 'Food',
          month: '2026-01',
          amount: 100,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });

    render(<MonthlySummaryCard />);

    await waitFor(() => {
      expect(mockGetAllBudgetTargets).toHaveBeenCalled();
    });

    // No prior-month spending context for January 2026 (prior is December 2025).
    expect(screen.queryByTestId('overview-prior-month-context')).toBeNull();

    const bars = screen.getAllByRole('progressbar');
    expect(bars.length).toBe(1);
    const fill = bars[0].firstElementChild as HTMLElement;
    expect(fill.style.width).toBe('0%');
    expect(fill.style.width).not.toContain('NaN');

    // Expand inactive categories: they have no budget target and no progressbar.
    fireEvent.click(screen.getByRole('button', { name: /Show 2 inactive categories/ }));
    expect(screen.getByTestId('budget-row-Utilities')).toBeTruthy();
    expect(screen.getByTestId('budget-row-Travel')).toBeTruthy();
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.getByTestId('budget-row-Utilities').textContent).toContain('No budget set');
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
    expect(within(balanceRegion).getAllByText('Net Worth').length).toBeGreaterThan(0);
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

  test('renders Overview sections in locked DOM order with trend chart, desktop pairing, and unified Breakdown', async () => {
    setupMocks();
    const { container } = render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());

    const hero = screen.getByRole('region', { name: 'Monthly overview' });
    const budget = screen.getByRole('region', { name: 'Monthly Budget' });
    const trend = screen.getByTestId('cash-flow-trend-chart');
    const accounts = screen.getByRole('region', { name: 'Accounts' });
    const recent = screen.getByRole('region', { name: 'Recent Transactions' });
    const balanceSheet = screen.getByRole('region', { name: 'Balance Sheet' });
    const breakdown = screen.getByRole('region', { name: 'Breakdown' });
    const breakdownHeading = within(breakdown).getByRole('heading', { name: 'Breakdown' });

    const expectBefore = (before: Node, after: Node) => {
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    };
    // Locked DOM/mobile order: Hero → Budget → Trend → Recent → Balance → Accounts → Breakdown.
    expectBefore(hero, budget);
    expectBefore(budget, trend);
    expectBefore(trend, recent);
    expectBefore(recent, balanceSheet);
    expectBefore(balanceSheet, accounts);
    expectBefore(accounts, breakdown);

    // Desktop pairing: Budget + Trend in the left column; Recent + Balance
    // Sheet in the right column; Accounts and Breakdown full width below.
    const leftCol = budget.parentElement!;
    const rightCol = recent.parentElement!;
    const grid = leftCol.parentElement!;
    expect(grid.className).toContain('grid');
    expect(grid.className).toContain('lg:grid-cols-12');
    expect(grid.className).not.toContain('row-start');
    expect(leftCol.className).toContain('lg:col-span-7');
    expect(leftCol.className).toContain('flex');
    expect(leftCol.className).toContain('flex-col');
    expect(trend.parentElement).toBe(leftCol);
    expect(rightCol.className).toContain('lg:col-span-5');
    expect(rightCol.className).toContain('flex');
    expect(rightCol.className).toContain('flex-col');
    expect(balanceSheet.parentElement).toBe(rightCol);
    expect(accounts.parentElement?.className).toContain('lg:col-span-12');
    expect(breakdown.parentElement?.className).toContain('lg:col-span-12');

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
    expect(screen.queryByRole('region', { name: 'Monthly Budget' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Balance Sheet' })).toBeNull();
  });

  test('renders the loading skeleton mirroring the new Overview layout instead of loaded content', () => {
    setupMocks({ isLoading: true });
    const { container } = render(<MonthlySummaryCard />);

    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText('Net Cash Flow')).toBeNull();
    expect(screen.queryByText('No data yet')).toBeNull();
    // Skeleton mirrors left (Budget + Trend) / right (Recent + Balance) columns
    // plus full-width Accounts and Breakdown rows.
    const leftCol = container.querySelector('.lg\\:col-span-7');
    const rightCol = container.querySelector('.lg\\:col-span-5');
    expect(leftCol).toBeTruthy();
    expect(rightCol).toBeTruthy();
    expect(leftCol?.querySelectorAll('.animate-pulse').length ?? 0).toBeGreaterThanOrEqual(4);
    expect(container.querySelectorAll('.lg\\:col-span-12').length).toBe(2);
    expect(container.querySelector('.lg\\:col-start-8')).toBeNull();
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

    // Mixed portfolio: one card overpaid while another still owes — owed debt
    // must keep utilization coloring (never turn green from the overpayment).
    rerender(
      <BalanceSheetSummaryCard
        balanceSheet={{
          ...base,
          creditOwed: 600,
          creditOwedWithLimit: 600,
          creditLimitTotal: 1000,
          creditOverpayment: 250,
        }}
      />
    );
    const mixedCreditRow = screen.getByText('Credit & Payables').closest('div.flex')!;
    expect(mixedCreditRow.textContent).toContain('60% utilized');
    expect(mixedCreditRow.querySelector('.tabular-money')?.className).toContain(
      'text-semantic-warning'
    );
    expect(mixedCreditRow.querySelector('.tabular-money')?.className).not.toContain(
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

    // Zero rows use AA ink tokens and never dim via wrapper opacity.
    const foodLabel = screen.getByText('Food');
    expect(foodLabel.className).toContain('ink-muted');
    let zeroRow: HTMLElement | null = foodLabel;
    while (zeroRow && zeroRow.textContent?.includes('Food')) {
      expect(zeroRow.className).not.toMatch(/opacity-(45|55)/);
      zeroRow = zeroRow.parentElement;
    }
    expect(container.querySelector('.opacity-45')).toBeNull();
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

describe('MonthlySummaryCard Due & Payday placement', () => {
  function dueTemplate() {
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return {
      id: 'tpl-due',
      name: 'Due Placement Bill',
      type: 'expense',
      entryKind: 'standard',
      amount: 1200,
      category: 'Utilities',
      categoryId: 'cat-exp-2',
      fromAccount: 'bank-a',
      toAccount: null,
      description: '',
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      schedule: {
        cadence: 'monthly',
        dayOfMonth: now.getDate(),
        isLastDay: false,
        anchorDate: `${todayIso.slice(0, 8)}01`,
        active: true,
      },
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    };
  }

  test('renders Due & Payday below OverviewHero and above the dashboard grid in the current month', async () => {
    const current = getCurrentMonthYear();
    setupMocks({ monthYear: current });
    mockUseTemplates.mockReturnValue({
      templates: [dueTemplate()],
      isLoading: false,
      error: null,
      refreshTemplates: jest.fn(),
      addTemplate: jest.fn(),
      updateTemplate: jest.fn(),
      deleteTemplate: jest.fn(),
      moveTemplateTo: jest.fn(),
    });
    render(<MonthlySummaryCard />);
    const dueCard = await screen.findByTestId('due-suggestions-card');
    const hero = screen.getByRole('region', { name: 'Monthly overview' });
    const budget = await screen.findByRole('region', { name: 'Monthly Budget' });
    expect(hero.compareDocumentPosition(dueCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dueCard.compareDocumentPosition(budget) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('omits the Due & Payday card when viewing another month', async () => {
    const current = getCurrentMonthYear();
    const prev = { month: (current.month + 11) % 12, year: current.month === 0 ? current.year - 1 : current.year };
    setupMocks({ monthYear: prev });
    mockUseTemplates.mockReturnValue({
      templates: [dueTemplate()],
      isLoading: false,
      error: null,
      refreshTemplates: jest.fn(),
      addTemplate: jest.fn(),
      updateTemplate: jest.fn(),
      deleteTemplate: jest.fn(),
      moveTemplateTo: jest.fn(),
    });
    render(<MonthlySummaryCard />);
    await screen.findByRole('region', { name: 'Monthly Budget' });
    expect(screen.queryByTestId('due-suggestions-card')).toBeNull();
  });

  test('renders the conditional card above the No data yet empty state when transactions are empty', async () => {
    const current = getCurrentMonthYear();
    setupMocks({ monthYear: current, monthTransactions: [], allTransactions: [] });
    mockUseTemplates.mockReturnValue({
      templates: [dueTemplate()],
      isLoading: false,
      error: null,
      refreshTemplates: jest.fn(),
      addTemplate: jest.fn(),
      updateTemplate: jest.fn(),
      deleteTemplate: jest.fn(),
      moveTemplateTo: jest.fn(),
    });
    render(<MonthlySummaryCard />);
    const dueCard = await screen.findByTestId('due-suggestions-card');
    const emptyText = screen.getByText('No data yet');
    expect(dueCard.compareDocumentPosition(emptyText) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('Retention UX budgeting and onboarding additions', () => {
  const baseRows: BudgetProgressRow[] = [
    { category: 'Food', planned: 1000, spent: 500, difference: 500, percentUsed: 50, status: 'ok', hasActivity: true },
  ];

  test('BudgetWatchlist shows aggregate current-month pacing only for clean positive current-month budgets and masks it', () => {
    const { rerender } = render(
      <BudgetWatchlist
        rows={baseRows}
        totalPlanned={1000}
        totalSpent={500}
        totalDifference={500}
        monthStr="2026-12"
        todayIso="2026-12-21"
      />
    );
    expect(screen.getByTestId('budget-pacing-line').textContent).toBe(
      '≈ ₱45.45/day left for 11 days'
    );
    // Labels/tone unchanged
    expect(screen.getByTestId('budget-summary-net-label').textContent).toBe('Left');
    expect(screen.getByTestId('budget-summary-net-value').className).toContain('text-semantic-positive');

    rerender(
      <BudgetWatchlist
        rows={baseRows}
        totalPlanned={1000}
        totalSpent={500}
        totalDifference={500}
        monthStr="2026-12"
        todayIso="2026-12-21"
        hideAmounts
      />
    );
    expect(screen.getByTestId('budget-pacing-line').textContent).toBe(
      '≈ ****/day left for 11 days'
    );

    // Past month / future month omitted
    rerender(
      <BudgetWatchlist
        rows={baseRows}
        totalPlanned={1000}
        totalSpent={500}
        totalDifference={500}
        monthStr="2026-11"
        todayIso="2026-12-21"
      />
    );
    expect(screen.queryByTestId('budget-pacing-line')).toBeNull();

    // Exceptions omit the line
    const exceptionRows: BudgetProgressRow[] = [
      ...baseRows,
      { category: 'Travel', planned: 0, spent: 100, difference: -100, percentUsed: 0, status: 'unbudgeted', hasActivity: true },
    ];
    rerender(
      <BudgetWatchlist
        rows={exceptionRows}
        totalPlanned={1000}
        totalSpent={600}
        totalDifference={400}
        monthStr="2026-12"
        todayIso="2026-12-21"
      />
    );
    expect(screen.queryByTestId('budget-pacing-line')).toBeNull();

    // Non-positive remainder / no budgets omitted
    rerender(
      <BudgetWatchlist
        rows={baseRows}
        totalPlanned={500}
        totalSpent={500}
        totalDifference={0}
        monthStr="2026-12"
        todayIso="2026-12-21"
      />
    );
    expect(screen.queryByTestId('budget-pacing-line')).toBeNull();
    rerender(
      <BudgetWatchlist
        rows={[{ category: 'Food', planned: 0, spent: 0, difference: 0, percentUsed: 0, status: 'unbudgeted', hasActivity: false }]}
        totalPlanned={0}
        totalSpent={0}
        totalDifference={0}
        monthStr="2026-12"
        todayIso="2026-12-21"
      />
    );
    expect(screen.queryByTestId('budget-pacing-line')).toBeNull();
  });

  test('BudgetWatchlist renders an actionable budgetless prompt with plan history hint', () => {
    const onEditBudgets = jest.fn();
    const rows: BudgetProgressRow[] = [
      { category: 'Food', planned: 0, spent: 0, difference: 0, percentUsed: 0, status: 'unbudgeted', hasActivity: false },
    ];
    render(
      <BudgetWatchlist
        rows={rows}
        totalPlanned={0}
        totalSpent={0}
        totalDifference={0}
        onEditBudgets={onEditBudgets}
        showHealthSummary
        previousMonthHasHistory
      />
    );
    expect(screen.getByTestId('budget-health-empty').textContent).toContain('No budgets');
    const prompt = screen.getByTestId('budget-budgetless-prompt');
    expect(prompt.textContent).toContain('Copy last month');
    expect(prompt.textContent).toContain('Use last month');
    fireEvent.click(screen.getByTestId('budget-budgetless-setup'));
    expect(onEditBudgets).toHaveBeenCalledTimes(1);
  });

  test('Overview hero shows This month only when viewing a non-current month and resets via setMonthYear', async () => {
    const { setMonthYear } = setupMocks({
      monthYear: { year: 2026, month: 10 },
    });
    render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());
    const hero = screen.getByRole('region', { name: 'Monthly overview' });
    fireEvent.click(within(hero).getByRole('button', { name: 'This month' }));
    expect(setMonthYear).toHaveBeenLastCalledWith(getCurrentMonthYear());
  });

  test('empty Overview shows getting-started checklist states and preserves Open Settings', async () => {
    setupMocks({
      monthTransactions: [],
      allTransactions: [],
      accountBalances: [],
      accounts: [],
      categories: [],
      budgetTargets: [],
      summary: {
        totalIncome: 0,
        totalExpenses: 0,
        netBalance: 0,
        incomeCount: 0,
        expenseCount: 0,
        transferCount: 0,
      },
    });
    const { unmount } = render(<MonthlySummaryCard />);
    await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalled());
    const checklist = screen.getByTestId('getting-started-checklist');
    expect(screen.getByText('No data yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Settings' }).getAttribute('href')).toBe('/settings');
    expect(within(checklist).getByTestId('getting-started-status-account').textContent).toContain('To do');
    expect(within(checklist).getByTestId('getting-started-status-categories').textContent).toContain('To do');
    expect(within(checklist).queryByTestId('getting-started-primary-cta')).toBeNull();
    expect(within(checklist).getByRole('link', { name: 'Add an account' }).getAttribute('href')).toBe('/settings?section=accounts');
    expect(within(checklist).getByRole('link', { name: 'Add categories' }).getAttribute('href')).toBe('/settings?section=categories');
    expect(within(checklist).getByRole('link', { name: 'Import a spreadsheet' }).getAttribute('href')).toBe('/settings?section=data');
    unmount();

    setupMocks({
      monthTransactions: [],
      allTransactions: [],
      accountBalances: [],
      accounts: [{ id: 'cash', name: 'Cash', startingBalance: 0, sortOrder: 0, createdAt: 1, updatedAt: 1 }],
      categories: [{ id: 'c1', name: 'Food', type: 'expense', sortOrder: 0, createdAt: 1, updatedAt: 1 }],
      budgetTargets: [],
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
    const checklist2 = screen.getByTestId('getting-started-checklist');
    expect(within(checklist2).getByTestId('getting-started-status-account').textContent).toContain('Done');
    expect(within(checklist2).getByTestId('getting-started-status-categories').textContent).toContain('Done');
    expect(within(checklist2).getByTestId('getting-started-primary-cta')).toBeTruthy();
  });
});

test('month rollover while BudgetEditor is open closes/resets the editor instead of saving stale drafts into the new month', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 31, 12, 0, 0));
  try {
    const { setMonthYear } = setupMocks({ monthYear: { year: 2026, month: 11 } });
    render(<MonthlySummaryCard />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Edit Budgets' }));
    expect(screen.getByRole('heading', { name: 'Budget Targets' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '9999' } });

    await act(async () => {
      jest.setSystemTime(new Date(2027, 0, 1, 9, 0, 0));
      window.dispatchEvent(new Event('focus'));
    });
    expect(setMonthYear).toHaveBeenCalledWith({ year: 2027, month: 0 });
    expect(screen.queryByRole('heading', { name: 'Budget Targets' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save Budgets' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit Budgets' })).toBeTruthy();
    expect(mockSetBudgetTarget).not.toHaveBeenCalled();
    expect(screen.queryByTestId('budget-save-status')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});
