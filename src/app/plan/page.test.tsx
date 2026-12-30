import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PlanPage from './page';
import type { BudgetTarget, Category, Transaction } from '@/types';

let mockSearchParams = new URLSearchParams();
const mockReplace = jest.fn();
const mockGetAllBudgetTargets = jest.fn<Promise<BudgetTarget[]>, []>();
const mockSetBudgetTarget = jest.fn<Promise<void>, [string, number, string?]>();

const CATEGORIES: Category[] = [
  { id: 'cat-food', name: 'Food', type: 'expense', sortOrder: 0, createdAt: 1, updatedAt: 1 },
  { id: 'cat-utilities', name: 'Utilities', type: 'expense', sortOrder: 1, createdAt: 1, updatedAt: 1 },
];

const MONTH_TRANSACTIONS: Transaction[] = [
  {
    id: 'tx-food',
    amount: 500,
    date: '2026-12-02',
    type: 'expense',
    category: 'Food',
    fromAccount: 'cash',
    toAccount: null,
    createdAt: 1,
    updatedAt: 1,
  },
];

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: jest.fn() }),
  useSearchParams: () => mockSearchParams,
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

jest.mock('@/components/layout/Header', () => ({ Header: () => null }));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({
    isScopeVerified: true,
    hideAmounts: false,
    transactions: MONTH_TRANSACTIONS,
    categories: CATEGORIES,
  }),
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ state: 'disabled', user: null, authGeneration: 0 }),
}));

jest.mock('@/hooks/useTransactions', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  return {
    useTransactions: () => {
      const [monthYear, setMonthYear] = ReactModule.useState({
        year: 2026,
        month: 11,
      });
      return {
        monthYear,
        setMonthYear,
        monthTransactions: MONTH_TRANSACTIONS,
        isLoading: false,
      };
    },
  };
});

jest.mock('@/hooks/useCategories', () => ({
  useCategories: () => ({ categories: CATEGORIES, isLoading: false }),
}));

jest.mock('@/hooks/useAccounts', () => ({
  useAccounts: () => ({ accounts: [] }),
}));

jest.mock('@/hooks/usePayoutPlans', () => ({
  usePayoutPlans: () => ({
    payoutPlans: [],
    isLoading: false,
    error: null,
    addPayoutPlan: jest.fn(),
    updatePayoutPlan: jest.fn(),
    deletePayoutPlan: jest.fn(),
    clonePayoutPlan: jest.fn(),
  }),
}));

jest.mock('@/hooks/useInstallmentBills', () => ({
  useInstallmentBills: () => ({
    installmentBills: [],
    summary: {
      byAccount: [],
      combinedMonthlyTotal: 0,
      combinedHalfTotal: 0,
      combinedSharedTotal: 0,
      activeCount: 0,
    },
    isLoading: false,
    error: null,
    addInstallmentBill: jest.fn(),
    updateInstallmentBill: jest.fn(),
    deleteInstallmentBill: jest.fn(),
    markTermPaid: jest.fn(),
  }),
}));

jest.mock('@/hooks/useTemplates', () => ({
  useTemplates: () => ({ templates: [], isLoading: false, error: null }),
}));

jest.mock('@/hooks/useOccurrenceResolutions', () => ({
  useOccurrenceResolutions: () => ({ resolutions: [], isLoading: false, error: null }),
}));

jest.mock('@/lib/idb', () => ({
  getAllBudgetTargets: () => mockGetAllBudgetTargets(),
  setBudgetTarget: (category: string, amount: number, month?: string) =>
    month === undefined
      ? mockSetBudgetTarget(category, amount)
      : mockSetBudgetTarget(category, amount, month),
}));

const INITIAL_TARGETS: BudgetTarget[] = [
  {
    id: 'bt-food-month',
    category: 'Food',
    categoryId: 'cat-food',
    month: '2026-12',
    amount: 2000,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'bt-util-global',
    category: 'Utilities',
    categoryId: 'cat-utilities',
    month: null,
    amount: 1000,
    createdAt: 1,
    updatedAt: 1,
  },
];

beforeEach(() => {
  mockSearchParams = new URLSearchParams();
  mockReplace.mockReset();
  mockGetAllBudgetTargets.mockReset().mockResolvedValue(INITIAL_TARGETS);
  mockSetBudgetTarget.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

test('Plan tabs support roving ArrowLeft/Right/Home/End with URL sync and no extra tab stops', () => {
  render(<PlanPage />);
  const tablist = screen.getByRole('tablist', { name: 'Plan sections' });
  const budgetsTab = tablist.querySelector('#plan-tab-budgets') as HTMLButtonElement;
  const payoutTab = tablist.querySelector('#plan-tab-payout') as HTMLButtonElement;
  const billsTab = tablist.querySelector('#plan-tab-bills') as HTMLButtonElement;
  expect(budgetsTab.tabIndex).toBe(0);
  expect(payoutTab.tabIndex).toBe(-1);
  expect(billsTab.tabIndex).toBe(-1);
  expect(budgetsTab.getAttribute('aria-selected')).toBe('true');
  expect(budgetsTab.getAttribute('aria-controls')).toBe('plan-panel-budgets');

  fireEvent.keyDown(budgetsTab, { key: 'ArrowRight' });
  expect(mockReplace).toHaveBeenCalledWith('/plan?tab=payout', { scroll: false });
  expect(payoutTab.getAttribute('aria-selected')).toBe('true');
  expect(payoutTab.tabIndex).toBe(0);
  expect(budgetsTab.tabIndex).toBe(-1);
  expect(budgetsTab.getAttribute('aria-controls')).toBeNull();
  expect(payoutTab.getAttribute('aria-controls')).toBe('plan-panel-payout');
  expect(document.getElementById('plan-panel-payout')).toBeTruthy();
  expect(document.activeElement).toBe(payoutTab);

  fireEvent.keyDown(payoutTab, { key: 'ArrowRight' });
  expect(mockReplace).toHaveBeenCalledWith('/plan?tab=bills', { scroll: false });
  expect(billsTab.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(billsTab);

  fireEvent.keyDown(billsTab, { key: 'ArrowLeft' });
  expect(payoutTab.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(payoutTab);

  fireEvent.keyDown(payoutTab, { key: 'Home' });
  expect(budgetsTab.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(budgetsTab);

  fireEvent.keyDown(budgetsTab, { key: 'End' });
  expect(billsTab.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(billsTab);

  // Roving tabindex keeps only one tab stop in the tablist.
  const tabs = tablist.querySelectorAll('[role="tab"]');
  expect(Array.from(tabs).filter((tab) => (tab as HTMLElement).tabIndex === 0)).toHaveLength(1);
});

test('Plan saves both dirty scopes with a combined status and refreshes targets', async () => {
  render(<PlanPage />);
  await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalledTimes(1));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Budgets' }));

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
    expect(screen.getByTestId('budget-save-status').textContent).toBe(
      'Saved 1 budget target for December 2026 and 1 monthly default target.'
    );
  });
  await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('heading', { name: 'Budget Targets' })).toBeNull();
});

test('Plan partial save failure keeps drafts, refreshes targets, and retry does not double-write', async () => {
  mockGetAllBudgetTargets
    .mockResolvedValueOnce(INITIAL_TARGETS)
    .mockResolvedValue([
      { ...INITIAL_TARGETS[0], amount: 3500, updatedAt: 2 },
      INITIAL_TARGETS[1],
    ]);
  mockSetBudgetTarget
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('write failed'))
    .mockResolvedValueOnce(undefined);

  render(<PlanPage />);
  await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalledTimes(1));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Budgets' }));

  fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '3500' } });
  fireEvent.click(screen.getByRole('button', { name: 'Monthly default' }));
  fireEvent.change(screen.getByLabelText('Utilities budget target'), { target: { value: '1200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));

  await waitFor(() =>
    expect(screen.getByTestId('budget-editor-save-error').textContent).toBe(
      'Failed to save budget targets. Please try again.'
    )
  );
  await waitFor(() => expect(mockGetAllBudgetTargets).toHaveBeenCalledTimes(2));
  expect((screen.getByLabelText('Utilities budget target') as HTMLInputElement).value).toBe('1200');
  fireEvent.click(screen.getByRole('button', { name: 'This month' }));
  expect((screen.getByLabelText('Food budget target') as HTMLInputElement).value).toBe('3500');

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
});


test('month rollover while BudgetEditor is open resets the editor and never saves stale drafts', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 31, 12, 0, 0));
  try {
    render(<PlanPage />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Edit Budgets' }));
    expect(screen.getByRole('heading', { name: 'Budget Targets' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '9999' } });

    await act(async () => {
      jest.setSystemTime(new Date(2027, 0, 1, 8, 0, 0));
      window.dispatchEvent(new Event('focus'));
    });
    expect(screen.queryByRole('heading', { name: 'Budget Targets' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save Budgets' })).toBeNull();
    expect(screen.getByText('January 2027')).toBeTruthy();
    expect(mockSetBudgetTarget).not.toHaveBeenCalled();
    expect(screen.queryByTestId('budget-save-status')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});
