import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DueSuggestionsCard } from './DueSuggestionsCard';
import { getToday } from '@/lib/utils';
import type {
  Account,
  Category,
  InstallmentBill,
  OccurrenceResolution,
  PayoutPlan,
  Transaction,
  TransactionTemplate,
} from '@/types';

let mockTemplates: TransactionTemplate[] = [];
let mockPayoutPlans: PayoutPlan[] = [];
let mockInstallmentBills: InstallmentBill[] = [];
let mockResolutions: OccurrenceResolution[] = [];
let mockTransactions: Transaction[] = [];
let mockAccounts: Account[] = [];
let mockCategories: Category[] = [];
let mockHideAmounts = false;
let mockIsScopeVerified = true;
const mockOpenQuickAdd = jest.fn();
const mockSkipOccurrence = jest.fn();
const mockMarkOccurrenceAlreadyLogged = jest.fn();
const mockRestoreOccurrence = jest.fn();

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

jest.mock('@/context/QuickAddContext', () => ({
  useQuickAdd: () => ({
    openQuickAdd: mockOpenQuickAdd,
    closeQuickAdd: jest.fn(),
    isOpen: false,
    prefill: null,
  }),
}));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({
    transactions: mockTransactions,
    accounts: mockAccounts,
    categories: mockCategories,
    hideAmounts: mockHideAmounts,
    isScopeVerified: mockIsScopeVerified,
  }),
}));

jest.mock('@/hooks/useTemplates', () => ({
  useTemplates: () => ({ templates: mockTemplates, isLoading: false, error: null }),
}));

jest.mock('@/hooks/usePayoutPlans', () => ({
  usePayoutPlans: () => ({ payoutPlans: mockPayoutPlans, isLoading: false, error: null }),
}));

jest.mock('@/hooks/useInstallmentBills', () => ({
  useInstallmentBills: () => ({ installmentBills: mockInstallmentBills, isLoading: false, error: null }),
}));

jest.mock('@/hooks/useOccurrenceResolutions', () => ({
  OCCURRENCE_RESOLUTIONS_CHANGED_EVENT: 'expense-tracker-occurrences-changed',
  useOccurrenceResolutions: () => ({
    resolutions: mockResolutions,
    isLoading: false,
    error: null,
    refreshOccurrenceResolutions: jest.fn(),
    addConfirmedDueTransaction: jest.fn(),
    skipOccurrence: mockSkipOccurrence,
    markOccurrenceAlreadyLogged: mockMarkOccurrenceAlreadyLogged,
    restoreOccurrence: mockRestoreOccurrence,
  }),
}));

jest.mock('@/lib/idb', () => ({
  DuplicateOccurrenceError: class DuplicateOccurrenceError extends Error {},
}));

const TODAY = getToday();

function offsetDate(days: number): string {
  const [year, month, day] = TODAY.split('-').map(Number);
  const date = new Date(year, month - 1, day + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shortDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

const ACCOUNTS: Account[] = [
  { id: 'acc-bank', name: 'BPI Checking', startingBalance: 10000, createdAt: 1, updatedAt: 1 },
  { id: 'acc-gcash', name: 'GCash Wallet', startingBalance: 1000, createdAt: 1, updatedAt: 1 },
  { id: 'acc-old', name: 'Old GoTyme', startingBalance: 100, archived: true, createdAt: 1, updatedAt: 1 },
];

const CATEGORIES: Category[] = [
  { id: 'cat-food', name: 'Food & Dining', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-util', name: 'Utilities', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-salary', name: 'Salary', type: 'income', createdAt: 1, updatedAt: 1 },
  { id: 'cat-transfer', name: 'Bank Transfer', type: 'transaction', createdAt: 1, updatedAt: 1 },
];

function makeTemplate(overrides: Partial<TransactionTemplate> = {}): TransactionTemplate {
  return {
    id: 'tpl-1',
    name: 'Internet Bill',
    type: 'expense',
    entryKind: 'standard',
    amount: 1699,
    category: 'Utilities',
    categoryId: 'cat-util',
    fromAccount: 'acc-bank',
    toAccount: null,
    description: 'Monthly fiber',
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    schedule: {
      cadence: 'monthly',
      dayOfMonth: Number(TODAY.slice(8, 10)),
      isLastDay: false,
      anchorDate: `${TODAY.slice(0, 8)}01`,
      active: true,
    },
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function makePayoutPlan(overrides: Partial<PayoutPlan> = {}): PayoutPlan {
  return {
    id: 'plan-1',
    payoutDate: offsetDate(-1),
    label: 'Salary Payout',
    incomeSources: [{ id: 'inc-1', label: 'Salary', amount: 35000 }],
    allocations: [],
    savingsSplits: [],
    transferChecklistAccountId: 'acc-bank',
    notes: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function makeResolution(overrides: Partial<OccurrenceResolution> = {}): OccurrenceResolution {
  return {
    id: 'occ-1',
    occurrenceKey: `template:tpl-1:${TODAY}`,
    sourceKind: 'template',
    sourceId: 'tpl-1',
    dueDate: TODAY,
    status: 'skipped',
    transactionId: null,
    resolvedAt: Date.now(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

beforeEach(() => {
  mockTemplates = [];
  mockPayoutPlans = [];
  mockInstallmentBills = [];
  mockResolutions = [];
  mockTransactions = [];
  mockAccounts = ACCOUNTS;
  mockCategories = CATEGORIES;
  mockHideAmounts = false;
  mockIsScopeVerified = true;
  mockOpenQuickAdd.mockReset();
  mockSkipOccurrence.mockReset();
  mockSkipOccurrence.mockResolvedValue(makeResolution());
  mockMarkOccurrenceAlreadyLogged.mockReset();
  mockMarkOccurrenceAlreadyLogged.mockResolvedValue(makeResolution({ status: 'logged', transactionId: 'tx-match' }));
  mockRestoreOccurrence.mockReset();
  mockRestoreOccurrence.mockResolvedValue(1);
});

describe('DueSuggestionsCard', () => {
  test('renders nothing when there are no active or handled items', () => {
    const { container } = render(<DueSuggestionsCard />);
    expect(container.firstChild).toBeNull();
  });

  test('caps active suggestions at 3 and toggles Show all / Show fewer', () => {
    mockTemplates = [
      makeTemplate({ id: 'tpl-a', name: 'Alpha Bill', sortOrder: 0 }),
      makeTemplate({ id: 'tpl-b', name: 'Beta Bill', sortOrder: 1000 }),
      makeTemplate({ id: 'tpl-c', name: 'Charlie Bill', sortOrder: 2000 }),
      makeTemplate({ id: 'tpl-d', name: 'Delta Bill', sortOrder: 3000 }),
    ];
    render(<DueSuggestionsCard />);
    const card = screen.getByTestId('due-suggestions-card');
    expect(within(card).getAllByTestId(/^due-suggestion-row-/)).toHaveLength(3);
    const toggle = screen.getByTestId('due-show-all-toggle');
    expect(toggle.textContent).toBe('Show all 4 due items');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(within(card).getAllByTestId(/^due-suggestion-row-/)).toHaveLength(4);
    expect(screen.getByTestId('due-show-all-toggle').textContent).toBe('Show fewer');
    expect(screen.getByTestId('due-show-all-toggle').getAttribute('aria-expanded')).toBe('true');
  });

  test('renders overdue, due-today, and upcoming urgency badges with text labels', () => {
    mockPayoutPlans = [
      makePayoutPlan({ id: 'plan-overdue', label: 'Overdue Payout', payoutDate: offsetDate(-1) }),
      makePayoutPlan({ id: 'plan-upcoming', label: 'Upcoming Payout', payoutDate: offsetDate(1) }),
    ];
    mockTemplates = [makeTemplate({ id: 'tpl-today', name: 'Today Bill' })];
    render(<DueSuggestionsCard />);
    const card = screen.getByTestId('due-suggestions-card');
    expect(card.textContent).toContain(`Overdue · ${shortDate(offsetDate(-1))}`);
    expect(card.textContent).toContain('Due today');
    expect(card.textContent).toContain(`Due ${shortDate(offsetDate(1))}`);
    expect(card.textContent).toContain('Payday');
    expect(card.textContent).toContain('Template');
  });

  test('Review & Log opens QuickAdd with today date and does not write', () => {
    mockTemplates = [makeTemplate()];
    render(<DueSuggestionsCard />);
    fireEvent.click(screen.getByTestId(`btn-review-due-template:tpl-1:${TODAY}`));
    expect(mockOpenQuickAdd).toHaveBeenCalledTimes(1);
    const prefill = mockOpenQuickAdd.mock.calls[0][0];
    expect(prefill.date).toBe(TODAY);
    expect(prefill.suggestionContext).toMatchObject({
      occurrenceKey: `template:tpl-1:${TODAY}`,
      title: 'Internet Bill',
    });
    expect(mockSkipOccurrence).not.toHaveBeenCalled();
  });

  test('Skip marks only the occurrence, announces, and Undo restores it', async () => {
    mockTemplates = [makeTemplate()];
    render(<DueSuggestionsCard />);
    fireEvent.click(screen.getByTestId(`btn-skip-due-template:tpl-1:${TODAY}`));
    await waitFor(() => expect(mockSkipOccurrence).toHaveBeenCalledTimes(1));
    expect(mockSkipOccurrence).toHaveBeenCalledWith(
      {
        occurrenceKey: `template:tpl-1:${TODAY}`,
        sourceKind: 'template',
        sourceId: 'tpl-1',
        dueDate: TODAY,
      },
      `Skipped “Internet Bill” for ${shortDate(TODAY)}.`,
    );
    expect(screen.getByTestId('due-undo-toast').textContent).toContain(
      `Skipped “Internet Bill” for ${shortDate(TODAY)}.`,
    );
    expect(screen.getByRole('status').textContent).toBe(
      `Skipped “Internet Bill” for ${shortDate(TODAY)}.`,
    );
    fireEvent.click(screen.getByTestId('btn-undo-skip'));
    await waitFor(() => expect(mockRestoreOccurrence).toHaveBeenCalledTimes(1));
    expect(mockRestoreOccurrence).toHaveBeenCalledWith(
      `template:tpl-1:${TODAY}`,
      `Restored “Internet Bill” for ${shortDate(TODAY)}.`,
    );
    await waitFor(() => expect(screen.queryByTestId('due-undo-toast')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByTestId(`btn-review-due-template:tpl-1:${TODAY}`),
      ),
    );
  });

  test('restoring a skipped item from handled list clears the toast and moves focus to the restored row', async () => {
    mockTemplates = [makeTemplate()];
    const { rerender } = render(<DueSuggestionsCard />);
    fireEvent.click(screen.getByTestId(`btn-skip-due-template:tpl-1:${TODAY}`));
    await waitFor(() => expect(mockSkipOccurrence).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('due-undo-toast')).toBeTruthy();

    mockResolutions = [
      makeResolution({
        id: 'occ-skip',
        occurrenceKey: `template:tpl-1:${TODAY}`,
        status: 'skipped',
      }),
    ];
    rerender(<DueSuggestionsCard />);
    expect(screen.getByTestId('due-undo-toast')).toBeTruthy();
    fireEvent.click(screen.getByTestId('due-handled-toggle'));
    mockRestoreOccurrence.mockImplementationOnce(async () => {
      mockResolutions = [];
      return 1;
    });
    fireEvent.click(screen.getByTestId(`btn-restore-due-template:tpl-1:${TODAY}`));
    await waitFor(() => expect(mockRestoreOccurrence).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId('due-undo-toast')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByTestId(`btn-review-due-template:tpl-1:${TODAY}`),
      ),
    );
  });

  test('possible match offers Mark as logged without creating a transaction', async () => {
    mockTemplates = [makeTemplate({ amount: 120, category: 'Food & Dining', categoryId: 'cat-food' })];
    mockTransactions = [
      {
        id: 'tx-match',
        amount: 120,
        date: TODAY,
        type: 'expense',
        entryKind: 'standard',
        category: 'Food & Dining',
        categoryId: 'cat-food',
        fromAccount: 'acc-bank',
        toAccount: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    render(<DueSuggestionsCard />);
    expect(screen.getByText(`Similar entry found on ${shortDate(TODAY)}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId(`btn-mark-matched-template:tpl-1:${TODAY}`));
    await waitFor(() => expect(mockMarkOccurrenceAlreadyLogged).toHaveBeenCalledTimes(1));
    expect(mockMarkOccurrenceAlreadyLogged).toHaveBeenCalledWith(
      {
        occurrenceKey: `template:tpl-1:${TODAY}`,
        sourceKind: 'template',
        sourceId: 'tpl-1',
        dueDate: TODAY,
        transactionId: 'tx-match',
      },
      'Marked “Internet Bill” as logged.',
    );
  });

  test('cancelled state lists handled rows with Logged/Skipped badges, ledger link, and Restore', async () => {
    mockTemplates = [makeTemplate()];
    mockResolutions = [
      makeResolution({
        id: 'occ-logged',
        occurrenceKey: `template:tpl-1:${TODAY}`,
        status: 'logged',
        transactionId: 'tx-missing',
        resolvedAt: 20,
      }),
    ];
    const { rerender } = render(<DueSuggestionsCard />);
    expect(screen.getByTestId('due-suggestions-heading').textContent).toBe(
      'All due items handled (1)',
    );
    const handledToggle = screen.getByTestId('due-handled-toggle');
    expect(handledToggle.textContent).toBe('Completed & Skipped (1)');
    expect(handledToggle.getAttribute('aria-controls')).toBeNull();
    fireEvent.click(handledToggle);
    expect(handledToggle.getAttribute('aria-controls')).toBe('due-handled-list');
    expect(document.getElementById('due-handled-list')).toBeTruthy();
    const handledRow = screen.getByTestId(`due-handled-row-template:tpl-1:${TODAY}`);
    expect(handledRow.textContent).toContain('Logged');
    expect(handledRow.textContent).toContain('Transaction removed');
    expect(within(handledRow).getByRole('link', { name: 'View in Ledger' }).getAttribute('href')).toBe('/transactions');
    expect(handledRow.className).not.toContain('opacity');
    expect(within(handledRow).getByTestId(`btn-restore-due-template:tpl-1:${TODAY}`)).toBeTruthy();

    // Linked transaction exists -> no Restore for logged row; skipped row restores.
    mockResolutions = [
      makeResolution({
        id: 'occ-logged',
        occurrenceKey: `template:tpl-1:${TODAY}`,
        status: 'logged',
        transactionId: 'tx-existing',
        resolvedAt: 20,
      }),
    ];
    mockTransactions = [
      {
        id: 'tx-existing',
        amount: 1699,
        date: TODAY,
        type: 'expense',
        entryKind: 'standard',
        category: 'Utilities',
        categoryId: 'cat-util',
        fromAccount: 'acc-bank',
        toAccount: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    rerender(<DueSuggestionsCard />);
    const row = screen.getByTestId(`due-handled-row-template:tpl-1:${TODAY}`);
    expect(within(row).queryByRole('button', { name: 'Restore' })).toBeNull();
    expect(within(row).getByText('View in Ledger')).toBeTruthy();
  });

  test('masks all amounts and accessible labels when hideAmounts is enabled', () => {
    mockHideAmounts = true;
    mockTemplates = [
      makeTemplate({ id: 'tpl-fixed', name: 'Fixed Bill', amount: 1699 }),
      makeTemplate({ id: 'tpl-variable', name: 'Variable Bill', amount: null }),
    ];
    mockResolutions = [
      makeResolution({
        id: 'occ-skip',
        occurrenceKey: `template:tpl-fixed:${TODAY}`,
        sourceId: 'tpl-fixed',
        status: 'skipped',
      }),
    ];
    render(<DueSuggestionsCard />);
    const card = screen.getByTestId('due-suggestions-card');
    fireEvent.click(screen.getByTestId('due-handled-toggle'));
    expect(card.textContent).toContain('****');
    expect(card.textContent).toContain('Variable');
    expect(/\u20b1\s?\d/.test(card.textContent ?? '')).toBe(false);
    for (const el of Array.from(card.querySelectorAll('[aria-label], [title]'))) {
      const value = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''}`;
      expect(/\u20b1\s?\d/.test(value)).toBe(false);
    }
  });

  test('read-only scope locks all mutating controls with token disabled classes', () => {
    mockIsScopeVerified = false;
    mockTemplates = [makeTemplate()];
    render(<DueSuggestionsCard />);
    expect(screen.getByTestId('due-readonly-banner').textContent).toContain(
      'Read-only: local data is locked to another account.',
    );
    const review = screen.getByTestId(`btn-review-due-template:tpl-1:${TODAY}`) as HTMLButtonElement;
    const skip = screen.getByTestId(`btn-skip-due-template:tpl-1:${TODAY}`) as HTMLButtonElement;
    expect(review.disabled).toBe(true);
    expect(skip.disabled).toBe(true);
    expect(review.className).toContain('disabled:bg-[var(--surface-disabled)]');
    expect(review.className).toContain('disabled:text-[var(--ink-disabled)]');
  });
});
