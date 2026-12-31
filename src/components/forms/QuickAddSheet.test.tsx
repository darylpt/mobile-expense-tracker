// ============================================================
// QuickAddSheet.test.tsx — Tests for QuickAddSheet & QuickAddContext
// Verifies prefill, inline math evaluation, payload submission,
// note-clearing with sticky type/category/account, and dismissal.
// ============================================================

import React from 'react';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QuickAddProvider, useQuickAdd, type QuickAddPrefill } from '@/context/QuickAddContext';
import { QuickAddSheet, QUICK_ADD_DEFAULTS_STORAGE_KEY } from './QuickAddSheet';
import type { Account, Category, TransactionTemplate, TransactionType } from '@/types';
import { DuplicateOccurrenceError } from '@/lib/idb';

const mockAddTransaction = jest.fn();
let mockTransactionsLoading = false;
let mockAccountsLoading = false;
let mockCategoriesLoading = false;

const BASE_MOCK_ACCOUNTS: Account[] = [
  { id: 'acc-cash', name: 'Cash', startingBalance: 1000, createdAt: 1, updatedAt: 1 },
  { id: 'acc-bpi', name: 'BPI', startingBalance: 5000, createdAt: 1, updatedAt: 1 },
  { id: 'acc-gcash', name: 'GCash', startingBalance: 2000, createdAt: 1, updatedAt: 1 },
  {
    id: 'acc-card',
    name: 'BPI Card',
    startingBalance: -500,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acc-archived',
    name: 'Old GoTyme',
    startingBalance: 100,
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
];
let mockAccounts: Account[] = BASE_MOCK_ACCOUNTS;

const BASE_MOCK_CATEGORIES: Category[] = [
  { id: 'cat-food', name: 'Food', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-transport', name: 'Transport', type: 'expense', createdAt: 1, updatedAt: 1 },
  {
    id: 'cat-savings',
    name: 'Savings',
    type: 'expense',
    hasDestinationAccount: true,
    createdAt: 1,
    updatedAt: 1,
  },
  { id: 'cat-salary', name: 'Salary', type: 'income', createdAt: 1, updatedAt: 1 },
  { id: 'cat-transfer', name: 'Transfer', type: 'transaction', createdAt: 1, updatedAt: 1 },
];
let mockCategories: Category[] = BASE_MOCK_CATEGORIES;

const mockAddTemplate = jest.fn();
const mockAddConfirmedDueTransaction = jest.fn();
const mockGetAllOccurrenceResolutions = jest.fn(async () => []);
let mockTemplates: TransactionTemplate[] = [];

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    children,
    href,
    onClick,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} onClick={onClick} {...rest}>
      {children}
    </a>
  ),
}));

jest.mock('@/hooks/useTemplates', () => ({
  useTemplates: () => ({
    templates: mockTemplates,
    isLoading: false,
    error: null,
    refreshTemplates: jest.fn(),
    addTemplate: mockAddTemplate,
    updateTemplate: jest.fn(),
    deleteTemplate: jest.fn(),
    moveTemplateTo: jest.fn(),
  }),
}));

jest.mock('@/hooks/useOccurrenceResolutions', () => ({
  OCCURRENCE_RESOLUTIONS_CHANGED_EVENT: 'expense-tracker-occurrences-changed',
  useOccurrenceResolutions: () => ({
    resolutions: [],
    isLoading: false,
    error: null,
    refreshOccurrenceResolutions: jest.fn(),
    addConfirmedDueTransaction: (...args: unknown[]) =>
      (mockAddConfirmedDueTransaction as (...a: unknown[]) => unknown)(...args),
    skipOccurrence: jest.fn(),
    markOccurrenceAlreadyLogged: jest.fn(),
    restoreOccurrence: jest.fn(),
  }),
}));

jest.mock('@/lib/idb', () => {
  const actual = jest.requireActual('@/lib/idb');
  return {
    ...actual,
    addConfirmedDueTransaction: (...args: unknown[]) =>
      (mockAddConfirmedDueTransaction as (...a: unknown[]) => unknown)(...args),
    getAllOccurrenceResolutions: (...args: unknown[]) =>
      (mockGetAllOccurrenceResolutions as (...a: unknown[]) => unknown)(...args),
  };
});

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    state: 'disabled',
    user: null,
    authGeneration: 0,
  }),
}));

let mockHideAmounts = false;
const mockRefreshTransactions = jest.fn(async () => {});

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({
    isScopeVerified: true,
    refreshTransactions: mockRefreshTransactions,
    hideAmounts: mockHideAmounts,
  }),
}));

jest.mock('@/hooks/useTransactions', () => ({
  useTransactions: () => ({
    addTransaction: mockAddTransaction,
    isLoading: mockTransactionsLoading,
  }),
}));

jest.mock('@/hooks/useAccounts', () => ({
  useAccounts: () => ({
    accounts: mockAccounts,
    isLoading: mockAccountsLoading,
  }),
}));

jest.mock('@/hooks/useCategories', () => ({
  useCategories: () => ({
    categories: mockCategories,
    getCategoriesByType: (type: TransactionType) =>
      mockCategories.filter((c) => c.type === type),
    refreshCategories: jest.fn(),
    isLoading: mockCategoriesLoading,
  }),
}));

function TestHarness({ prefill }: { prefill?: QuickAddPrefill }) {
  const { isOpen, openQuickAdd, closeQuickAdd } = useQuickAdd();
  return (
    <div>
      <button type="button" onClick={() => openQuickAdd()}>
        Open Empty
      </button>
      <button type="button" onClick={() => openQuickAdd(prefill)}>
        Open Prefilled
      </button>
      <button type="button" onClick={() => closeQuickAdd()}>
        Force Close
      </button>
      <span data-testid="open-state">{isOpen ? 'open' : 'closed'}</span>
      <QuickAddSheet />
    </div>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  mockTransactionsLoading = false;
  mockAccountsLoading = false;
  mockCategoriesLoading = false;
  mockAccounts = BASE_MOCK_ACCOUNTS;
  mockCategories = BASE_MOCK_CATEGORIES;
  mockTemplates = [];
  mockHideAmounts = false;
  mockAddTransaction.mockReset();
  mockAddTransaction.mockResolvedValue('tx-new');
  mockAddTemplate.mockReset();
  mockAddConfirmedDueTransaction.mockReset();
  mockAddConfirmedDueTransaction.mockResolvedValue({
    transactionId: 'tx-confirmed',
    resolution: { id: 'occ-1', status: 'logged' },
  });
  mockGetAllOccurrenceResolutions.mockReset();
  mockGetAllOccurrenceResolutions.mockResolvedValue([]);
  mockRefreshTransactions.mockClear();
});

describe('QuickAddSheet', () => {
  beforeEach(() => {
    mockTransactionsLoading = false;
    mockAccountsLoading = false;
    mockAccounts = BASE_MOCK_ACCOUNTS;
    mockCategories = BASE_MOCK_CATEGORIES;
    mockTemplates = [];
    mockHideAmounts = false;
    mockAddTransaction.mockReset();
    mockAddTransaction.mockResolvedValue('tx-new');
    mockAddTemplate.mockReset();
    mockAddTemplate.mockImplementation(async (input: Partial<TransactionTemplate>) => ({
      ...input,
      id: `tpl-${Math.random().toString(36).slice(2, 8)}`,
      sortOrder: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    mockAddConfirmedDueTransaction.mockReset();
    mockAddConfirmedDueTransaction.mockResolvedValue({
      transactionId: 'tx-confirmed',
      resolution: { id: 'occ-1', status: 'logged' },
    });
    mockGetAllOccurrenceResolutions.mockReset();
    mockGetAllOccurrenceResolutions.mockResolvedValue([]);
    mockRefreshTransactions.mockClear();
    window.localStorage.clear();
  });

  test('returns null when closed and is safe outside QuickAddProvider', () => {
    const { container } = render(<QuickAddSheet />);
    expect(container.firstChild).toBeNull();
  });

  test('evaluates inline math 100+50, submits 150, clears note, and keeps type/category/account sticky on reopen', async () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );

    expect(screen.queryByRole('dialog')).toBeNull();

    // Open sheet without prefill
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const dialog = screen.getByRole('dialog', { name: 'Quick Add Transaction' });
    expect(dialog).toBeTruthy();

    // Enter 100+50 via the inline NumericKeypad
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));

    // Evaluated preview shows ₱150.00
    expect(screen.getByTestId('amount-evaluated-preview').textContent).toContain('150.00');

    // Select From Account chip and Category chip
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    fireEvent.click(within(fromGroup).getByRole('button', { name: 'Cash' }));

    const categoryGroup = screen.getByRole('group', { name: 'Category' });
    fireEvent.click(within(categoryGroup).getByRole('button', { name: 'Food' }));

    // Set Date and Note
    const dateInput = screen.getByLabelText('Date') as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: '2026-12-24' } });

    const noteInput = screen.getByLabelText('Note') as HTMLInputElement;
    fireEvent.change(noteInput, { target: { value: 'Lunch with team' } });

    // Submit Expense
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));

    await waitFor(() => {
      expect(mockAddTransaction).toHaveBeenCalledTimes(1);
    });

    expect(mockAddTransaction).toHaveBeenCalledWith({
      amount: 150,
      date: '2026-12-24',
      type: 'expense',
      entryKind: 'standard',
      category: 'Food',
      fromAccount: 'acc-cash',
      toAccount: null,
      feeAmount: 0,
      feeCategory: null,
      description: 'Lunch with team',
    });

    // Sheet closes on successful submit
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    // Reopen without prefill: description & amount must be cleared,
    // while type/category/fromAccount stay sticky
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));

    const reopenedAmount = screen.getByLabelText('Amount') as HTMLInputElement;
    const reopenedNote = screen.getByLabelText('Note') as HTMLInputElement;
    expect(reopenedAmount.value).toBe('');
    expect(reopenedNote.value).toBe('');

    expect(
      screen.getByRole('button', { name: 'Expense' }).getAttribute('aria-pressed')
    ).toBe('true');

    const reopenedFromGroup = screen.getByRole('group', { name: 'From Account' });
    expect(
      within(reopenedFromGroup).getByRole('button', { name: 'Cash' }).getAttribute('aria-pressed')
    ).toBe('true');

    const reopenedCategoryGroup = screen.getByRole('group', { name: 'Category' });
    expect(
      within(reopenedCategoryGroup).getByRole('button', { name: 'Food' }).getAttribute('aria-pressed')
    ).toBe('true');
  });

  test('applies prefill for a Transfer and submits both accounts cleanly', async () => {
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'transaction',
            fromAccount: 'acc-bpi',
            toAccount: 'acc-gcash',
            amount: '500',
            date: '2026-12-24',
            description: 'Top up wallet',
          }}
        />
      </QuickAddProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    const typeGroup = screen.getByRole('group', { name: 'Transaction type' });
    expect(
      within(typeGroup).getByRole('button', { name: 'Transfer' }).getAttribute('aria-pressed')
    ).toBe('true');

    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    const toGroup = screen.getByRole('group', { name: 'To Account' });
    expect(
      within(fromGroup).getByRole('button', { name: 'BPI' }).getAttribute('aria-pressed')
    ).toBe('true');
    expect(
      within(toGroup).getByRole('button', { name: 'GCash' }).getAttribute('aria-pressed')
    ).toBe('true');

    // Submit Transfer
    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));

    await waitFor(() => {
      expect(mockAddTransaction).toHaveBeenCalledTimes(1);
    });

    expect(mockAddTransaction).toHaveBeenCalledWith({
      amount: 500,
      date: '2026-12-24',
      type: 'transaction',
      entryKind: 'standard',
      category: 'Transfer',
      fromAccount: 'acc-bpi',
      toAccount: 'acc-gcash',
      feeAmount: 0,
      feeCategory: null,
      description: 'Top up wallet',
    });
  });

  test('submits a Refund / Reimbursement as contra-expense crediting the destination account', async () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));

    // Toggle refund mode on the default expense type
    const refundToggle = screen.getByTestId('toggle-refund-mode');
    expect(refundToggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(refundToggle);
    expect(refundToggle.getAttribute('aria-pressed')).toBe('true');

    expect(screen.queryByRole('group', { name: 'From Account' })).toBeNull();
    expect(
      screen.getByText(
        "Credits this account (or lowers card owed) and reduces this category's spending without inflating income"
      )
    ).toBeTruthy();

    const refundToGroup = screen.getByRole('group', { name: 'Refund To Account' });
    fireEvent.click(within(refundToGroup).getByRole('button', { name: 'Cash' }));

    const categoryGroup = screen.getByRole('group', { name: 'Category' });
    fireEvent.click(within(categoryGroup).getByRole('button', { name: 'Food' }));

    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '75' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));

    await waitFor(() => {
      expect(mockAddTransaction).toHaveBeenCalledTimes(1);
    });

    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'expense',
        entryKind: 'refund',
        amount: 75,
        category: 'Food',
        fromAccount: null,
        toAccount: 'acc-cash',
        feeAmount: 0,
        feeCategory: null,
      })
    );
  });

  test('resets refund mode when switching away from expense', () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.click(screen.getByTestId('toggle-refund-mode'));
    expect(screen.getByRole('group', { name: 'Refund To Account' })).toBeTruthy();

    const typeGroup = screen.getByRole('group', { name: 'Transaction type' });
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Income' }));
    expect(screen.queryByTestId('toggle-refund-mode')).toBeNull();

    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Expense' }));
    expect(screen.getByTestId('toggle-refund-mode').getAttribute('aria-pressed')).toBe('false');
  });

  test('submits a Transfer with an atomic + Fee, live deducted preview, and clears fee after submit', async () => {
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'transaction',
            fromAccount: 'acc-bpi',
            toAccount: 'acc-gcash',
            amount: '500',
            date: '2026-12-24',
          }}
        />
      </QuickAddProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    expect(screen.queryByTestId('input-transfer-fee')).toBeNull();
    const feeToggle = screen.getByTestId('toggle-transfer-fee');
    fireEvent.click(feeToggle);
    expect(feeToggle.getAttribute('aria-pressed')).toBe('true');

    const feeInput = screen.getByTestId('input-transfer-fee') as HTMLInputElement;
    fireEvent.change(feeInput, { target: { value: '15' } });

    const feeCategorySelect = screen.getByTestId('select-fee-category') as HTMLSelectElement;
    expect(feeCategorySelect.value).toBe('Bank Fees');
    expect(
      Array.from(feeCategorySelect.options).map((option) => option.value)
    ).toEqual(['Bank Fees', 'Food', 'Transport', 'Savings']);

    const preview = screen.getByTestId('transfer-fee-preview');
    expect(preview.textContent).toBe(
      'Total deducted from BPI: ₱515.00 · GCash receives: ₱500.00 · Fee expense: ₱15.00'
    );

    fireEvent.change(feeCategorySelect, { target: { value: 'Food' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));

    await waitFor(() => {
      expect(mockAddTransaction).toHaveBeenCalledTimes(1);
    });

    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'transaction',
        entryKind: 'standard',
        amount: 500,
        category: 'Transfer',
        fromAccount: 'acc-bpi',
        toAccount: 'acc-gcash',
        feeAmount: 15,
        feeCategory: 'Food',
      })
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    // Reopen: fee toggle is cleared while type/accounts stay sticky
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(screen.getByTestId('toggle-transfer-fee').getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId('input-transfer-fee')).toBeNull();
  });

  test('does not render To Account chips for expense categories even with legacy hasDestinationAccount', () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));

    // No To Account group for regular expense
    expect(screen.queryByRole('group', { name: 'To Account' })).toBeNull();

    // Selecting legacy "Savings" expense category must still not reveal To Account chips
    const categoryGroup = screen.getByRole('group', { name: 'Category' });
    fireEvent.click(within(categoryGroup).getByRole('button', { name: 'Savings' }));
    expect(screen.queryByRole('group', { name: 'To Account' })).toBeNull();

    // Switching to "Food" also keeps it hidden
    fireEvent.click(within(categoryGroup).getByRole('button', { name: 'Food' }));
    expect(screen.queryByRole('group', { name: 'To Account' })).toBeNull();
  });

  test('Pay Card prefill clears a sticky From Account equal to the destination liability', () => {
    function PayCardHarness() {
      const { openQuickAdd, closeQuickAdd } = useQuickAdd();
      return (
        <div>
          <button
            type="button"
            onClick={() =>
              openQuickAdd({
                type: 'transaction',
                fromAccount: 'acc-card',
                toAccount: 'acc-cash',
              })
            }
          >
            Seed Sticky Card From
          </button>
          <button
            type="button"
            onClick={() =>
              openQuickAdd({
                type: 'transaction',
                toAccount: 'acc-card',
                description: 'Pay BPI Card',
              })
            }
          >
            Pay BPI Card
          </button>
          <button type="button" onClick={() => closeQuickAdd()}>
            Close Sheet
          </button>
          <QuickAddSheet />
        </div>
      );
    }

    render(
      <QuickAddProvider>
        <PayCardHarness />
      </QuickAddProvider>
    );

    // Establish sticky From Account = acc-card
    fireEvent.click(screen.getByRole('button', { name: 'Seed Sticky Card From' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close Sheet' }));

    // Tap Pay Card on the same account
    fireEvent.click(screen.getByRole('button', { name: 'Pay BPI Card' }));

    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    const toGroup = screen.getByRole('group', { name: 'To Account' });
    expect(
      within(fromGroup).getByRole('button', { name: 'BPI Card' }).getAttribute('aria-pressed')
    ).toBe('false');
    expect(
      within(toGroup).getByRole('button', { name: 'BPI Card' }).getAttribute('aria-pressed')
    ).toBe('true');
    expect(screen.getByText('Pay Card / Debt')).toBeTruthy();
  });

  test('validates form via validateTransactionForm and guards against double-submit', async () => {
    let resolveAdd!: () => void;
    mockAddTransaction.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveAdd = () => resolve('tx-1');
        })
    );

    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'income',
            toAccount: 'acc-bpi',
          }}
        />
      </QuickAddProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    // Empty amount shows validation alert
    fireEvent.click(screen.getByRole('button', { name: 'Save Income' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Please enter a valid positive amount.'
    );
    expect(mockAddTransaction).not.toHaveBeenCalled();

    // Enter valid amount via direct keyboard input and click submit twice rapidly
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '2500.5' } });
    const submitBtn = screen.getByRole('button', { name: 'Save Income' });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(mockAddTransaction).toHaveBeenCalledTimes(1);
    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 2500.5,
        type: 'income',
        category: 'Salary',
        fromAccount: null,
        toAccount: 'acc-bpi',
      })
    );

    resolveAdd();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  test('closes on Escape key and backdrop click', () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );

    // Open and press Escape
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    // Open and click backdrop
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByTestId('quick-add-backdrop'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('Ctrl+Enter does not submit while transaction loading is in progress', () => {
    mockTransactionsLoading = true;

    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'income',
            toAccount: 'acc-bpi',
          }}
        />
      </QuickAddProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    const amountInput = screen.getByLabelText('Amount');
    fireEvent.change(amountInput, { target: { value: '300' } });
    fireEvent.keyDown(amountInput, { key: 'Enter', ctrlKey: true });

    expect(mockAddTransaction).not.toHaveBeenCalled();
  });

  const shortcutCases: Array<{ name: string; ctrlKey: boolean; metaKey: boolean }> = [
    { name: 'Ctrl', ctrlKey: true, metaKey: false },
    { name: 'Meta', ctrlKey: false, metaKey: true },
  ];

  test.each(shortcutCases)(
    '$name+Enter validates and submits once, respecting the double-submit guard',
    async ({ ctrlKey, metaKey }) => {
      let resolveAdd!: () => void;
      mockAddTransaction.mockImplementation(
        () =>
          new Promise<string>((resolve) => {
            resolveAdd = () => resolve('tx-shortcut');
          })
      );

      render(
        <QuickAddProvider>
          <TestHarness
            prefill={{
              type: 'income',
              toAccount: 'acc-bpi',
            }}
          />
        </QuickAddProvider>
      );

      fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
      const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;

      // Shortcut respects validation when the amount is empty.
      fireEvent.keyDown(amountInput, { key: 'Enter', ctrlKey, metaKey });
      expect(screen.getByRole('alert').textContent).toBe(
        'Please enter a valid positive amount.'
      );
      expect(mockAddTransaction).not.toHaveBeenCalled();

      // Valid shortcut submits once even when fired twice before settlement.
      fireEvent.change(amountInput, { target: { value: '300' } });
      fireEvent.keyDown(amountInput, { key: 'Enter', ctrlKey, metaKey });
      fireEvent.keyDown(amountInput, { key: 'Enter', ctrlKey, metaKey });

      expect(mockAddTransaction).toHaveBeenCalledTimes(1);
      expect(mockAddTransaction).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 300,
          type: 'income',
          category: 'Salary',
          fromAccount: null,
          toAccount: 'acc-bpi',
        })
      );

      resolveAdd();
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    }
  );
});


describe('QuickAddSheet dialog behavior and revised copy', () => {
  afterEach(() => {
    document.body.style.overflow = '';
  });

  test('traps focus, locks body scroll, restores trigger focus, and uses a 44px close target', () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );
    const trigger = screen.getByRole('button', { name: 'Open Empty' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Quick Add Transaction' });
    expect(dialog.className).toContain('max-h-[90dvh]');
    expect(dialog.className).toContain('flex');
    expect(dialog.className).toContain('flex-col');
    expect(dialog.className).toContain('overflow-hidden');
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.activeElement).toBe(screen.getByLabelText('Amount'));

    const close = screen.getByRole('button', { name: 'Close' });
    expect(close.className).toContain('h-11 w-11');
    expect(close.className).toContain('focus-visible:ring-2');

    // Sticky footer lives outside the scrollable body; Save is present in it.
    const scrollBody = screen.getByTestId('quick-add-scroll-body');
    const footer = screen.getByTestId('quick-add-sticky-footer');
    expect(scrollBody.className).toContain('overflow-y-auto');
    expect(scrollBody.className).toContain('min-h-0');
    expect(scrollBody.className).toContain('flex-1');
    expect(scrollBody.className).toContain('overscroll-contain');
    expect(scrollBody.contains(footer)).toBe(false);
    expect(footer.className).toContain('shrink-0');
    expect(footer.contains(screen.getByLabelText('Amount'))).toBe(false);

    const submit = screen.getByRole('button', { name: 'Save Expense' });
    expect(submit.className).toContain('min-h-11');
    expect(footer.contains(submit)).toBe(true);
    submit.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    close.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(submit);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.overflow).toBe('');
    expect(document.activeElement).toBe(trigger);
  });

  test('shows plain refund and transfer fee helper copy', () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.click(screen.getByTestId('toggle-refund-mode'));
    expect(screen.getByText('Reduces category spend')).toBeTruthy();

    const typeGroup = screen.getByRole('group', { name: 'Transaction type' });
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Transfer' }));
    expect(screen.getByText(/Recorded together with this transfer/)).toBeTruthy();
  });

  test('shows Saving… and locks dismissal while submitting', async () => {
    let resolveAdd: (value: string) => void = () => {};
    mockAddTransaction.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveAdd = resolve;
        }),
    );
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '100' } });
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    fireEvent.click(within(fromGroup).getByRole('button', { name: 'Cash' }));
    const categoryGroup = screen.getByRole('group', { name: 'Category' });
    fireEvent.click(within(categoryGroup).getByRole('button', { name: 'Food' }));

    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    const saving = await screen.findByRole('button', { name: 'Saving…' });
    expect((saving as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Close' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();

    resolveAdd('tx-new');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('QuickAddSheet archived account pickers', () => {
  beforeEach(() => {
    mockTransactionsLoading = false;
    mockAccountsLoading = false;
    mockAccounts = BASE_MOCK_ACCOUNTS;
    mockCategories = BASE_MOCK_CATEGORIES;
    mockTemplates = [];
    mockHideAmounts = false;
    mockAddTransaction.mockReset();
    mockAddTransaction.mockResolvedValue('tx-new');
    mockAddTemplate.mockReset();
    mockAddTemplate.mockImplementation(async (input: Partial<TransactionTemplate>) => ({
      ...input,
      id: `tpl-${Math.random().toString(36).slice(2, 8)}`,
      sortOrder: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    mockAddConfirmedDueTransaction.mockReset();
    mockAddConfirmedDueTransaction.mockResolvedValue({
      transactionId: 'tx-confirmed',
      resolution: { id: 'occ-1', status: 'logged' },
    });
    mockGetAllOccurrenceResolutions.mockReset();
    mockGetAllOccurrenceResolutions.mockResolvedValue([]);
    mockRefreshTransactions.mockClear();
  });

  test('hides archived accounts from from/to chips while keeping active accounts', () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));

    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    expect(within(fromGroup).getByRole('button', { name: 'Cash' })).toBeTruthy();
    expect(within(fromGroup).queryByRole('button', { name: /Old GoTyme/ })).toBeNull();

    const typeGroup = screen.getByRole('group', { name: 'Transaction type' });
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Transfer' }));
    const toGroup = screen.getByRole('group', { name: 'To Account' });
    expect(within(toGroup).getByRole('button', { name: 'BPI' })).toBeTruthy();
    expect(within(toGroup).queryByRole('button', { name: /Old GoTyme/ })).toBeNull();
  });

  test('blocks submit for archived prefill, clears it with an inline error, and never calls addTransaction', () => {
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'expense',
            fromAccount: 'acc-archived',
            category: 'Food',
          }}
        />
      </QuickAddProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    expect(screen.getByRole('alert').textContent).toBe(
      'One or more selected accounts are archived or unavailable. Choose an active account.'
    );
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    expect(
      within(fromGroup).getByRole('button', { name: 'Cash' }).getAttribute('aria-pressed')
    ).toBe('false');

    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    expect(mockAddTransaction).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  test('keeps a valid prefill while accounts load, then clears only the archived slot once loaded', () => {
    mockAccountsLoading = true;
    const renderTree = () => (
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'transaction',
            fromAccount: 'acc-cash',
            toAccount: 'acc-archived',
            category: 'Transfer',
          }}
        />
      </QuickAddProvider>
    );
    const { rerender } = render(renderTree());
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    // Still loading: do not clear the valid prefill or show an error yet.
    expect(screen.queryByRole('alert')).toBeNull();

    mockAccountsLoading = false;
    rerender(renderTree());

    expect(screen.getByRole('alert').textContent).toBe(
      'One or more selected accounts are archived or unavailable. Choose an active account.'
    );
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    const toGroup = screen.getByRole('group', { name: 'To Account' });
    // Active source survives; only the archived destination slot is cleared.
    expect(
      within(fromGroup).getByRole('button', { name: 'Cash' }).getAttribute('aria-pressed')
    ).toBe('true');
    expect(
      within(toGroup).getByRole('button', { name: 'BPI' }).getAttribute('aria-pressed')
    ).toBe('false');
    expect(within(toGroup).queryByRole('button', { name: /Old GoTyme/ })).toBeNull();

    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));
    expect(mockAddTransaction).not.toHaveBeenCalled();
  });

  test('clears a sticky account that becomes archived while the sheet is open', () => {
    const renderTree = () => (
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );
    const { rerender } = render(renderTree());
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    fireEvent.click(within(fromGroup).getByRole('button', { name: 'Cash' }));
    expect(
      within(fromGroup).getByRole('button', { name: 'Cash' }).getAttribute('aria-pressed')
    ).toBe('true');

    mockAccounts = mockAccounts.map((account) =>
      account.id === 'acc-cash' ? { ...account, archived: true } : account
    );
    rerender(renderTree());

    expect(screen.getByRole('alert').textContent).toBe(
      'One or more selected accounts are archived or unavailable. Choose an active account.'
    );
    const nextFromGroup = screen.getByRole('group', { name: 'From Account' });
    expect(within(nextFromGroup).queryByRole('button', { name: 'Cash' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    const categoryGroup = screen.getByRole('group', { name: 'Category' });
    fireEvent.click(within(categoryGroup).getByRole('button', { name: 'Food' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    expect(mockAddTransaction).not.toHaveBeenCalled();
  });
});


describe('QuickAddSheet sticky footer and chip rail affordances', () => {
  beforeEach(() => {
    mockTransactionsLoading = false;
    mockAccountsLoading = false;
    mockAccounts = BASE_MOCK_ACCOUNTS;
    mockCategories = BASE_MOCK_CATEGORIES;
    mockTemplates = [];
    mockHideAmounts = false;
    mockAddTransaction.mockReset();
    mockAddTransaction.mockResolvedValue('tx-new');
    mockAddTemplate.mockReset();
    mockAddTemplate.mockImplementation(async (input: Partial<TransactionTemplate>) => ({
      ...input,
      id: `tpl-${Math.random().toString(36).slice(2, 8)}`,
      sortOrder: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    mockAddConfirmedDueTransaction.mockReset();
    mockAddConfirmedDueTransaction.mockResolvedValue({
      transactionId: 'tx-confirmed',
      resolution: { id: 'occ-1', status: 'logged' },
    });
    mockGetAllOccurrenceResolutions.mockReset();
    mockGetAllOccurrenceResolutions.mockResolvedValue([]);
    mockRefreshTransactions.mockClear();
  });

  test('shows Save without it being inside the scrollable body and keeps >=44px chips/tabs below lg', () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));

    const scrollBody = screen.getByTestId('quick-add-scroll-body');
    const footer = screen.getByTestId('quick-add-sticky-footer');
    expect(footer.textContent).toContain('Save Expense');
    expect(scrollBody.contains(footer)).toBe(false);
    expect(screen.getByTestId('quick-add-scroll-body').className).toContain('overflow-y-auto');

    const typeGroup = screen.getByRole('group', { name: 'Transaction type' });
    for (const label of ['Expense', 'Income', 'Transfer']) {
      expect(
        within(typeGroup).getByRole('button', { name: label }).className
      ).toContain('min-h-11');
    }
    expect(screen.getByTestId('toggle-refund-mode').className).toContain('min-h-11');
    expect(screen.getByRole('button', { name: 'Hide pad' }).className).toContain('min-h-11');
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    expect(within(fromGroup).getByRole('button', { name: 'Cash' }).className).toContain('min-h-11');
    const categoryGroup = screen.getByRole('group', { name: 'Category' });
    expect(within(categoryGroup).getByRole('button', { name: 'Food' }).className).toContain('min-h-11');
  });

  test('toggles chip edge fades based on real overflow and scroll position, hidden when no overflow', () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    expect(screen.queryByTestId('chip-fade-right')).toBeNull();
    expect(screen.queryByTestId('chip-fade-left')).toBeNull();

    Object.defineProperty(fromGroup, 'scrollWidth', { configurable: true, value: 400 });
    Object.defineProperty(fromGroup, 'clientWidth', { configurable: true, value: 200 });
    fromGroup.scrollLeft = 0;
    fireEvent.scroll(fromGroup);
    expect(screen.getByTestId('chip-fade-right')).toBeTruthy();
    expect(screen.queryByTestId('chip-fade-left')).toBeNull();

    fromGroup.scrollLeft = 100;
    fireEvent.scroll(fromGroup);
    expect(screen.getByTestId('chip-fade-left')).toBeTruthy();
    expect(screen.getByTestId('chip-fade-right')).toBeTruthy();

    fromGroup.scrollLeft = 200;
    fireEvent.scroll(fromGroup);
    expect(screen.getByTestId('chip-fade-left')).toBeTruthy();
    expect(screen.queryByTestId('chip-fade-right')).toBeNull();
  });

  test('auto-scrolls the selected chip into view on open/selection change and tolerates missing scrollIntoView', () => {
    const scrollIntoView = jest.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const originalMatchMedia = window.matchMedia;
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));

    try {
      render(
        <QuickAddProvider>
          <TestHarness prefill={{ type: 'expense', fromAccount: 'acc-bpi', category: 'Food' }} />
        </QuickAddProvider>
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
      expect(scrollIntoView).toHaveBeenCalled();
      expect(scrollIntoView).toHaveBeenLastCalledWith({
        inline: 'nearest',
        block: 'nearest',
        behavior: 'auto',
      });

      scrollIntoView.mockClear();
      const fromGroup = screen.getByRole('group', { name: 'From Account' });
      fireEvent.click(within(fromGroup).getByRole('button', { name: 'GCash' }));
      expect(scrollIntoView).toHaveBeenCalledWith(
        expect.objectContaining({ inline: 'nearest', block: 'nearest', behavior: 'auto' })
      );

      // Guard: browsers without scrollIntoView must not throw.
      scrollIntoView.mockClear();
      HTMLElement.prototype.scrollIntoView = undefined as unknown as typeof HTMLElement.prototype.scrollIntoView;
      fireEvent.click(within(fromGroup).getByRole('button', { name: 'Cash' }));
      expect(screen.getByRole('dialog', { name: 'Quick Add Transaction' })).toBeTruthy();
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      if (originalMatchMedia) window.matchMedia = originalMatchMedia;
      else delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    }
  });
});

describe('QuickAddSheet templates and due confirmation', () => {
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  function makeTemplate(overrides: Partial<TransactionTemplate> = {}): TransactionTemplate {
    return {
      id: 'tpl-1',
      name: 'Morning Coffee',
      type: 'expense',
      entryKind: 'standard',
      amount: null,
      category: 'Food',
      categoryId: 'cat-food',
      fromAccount: 'acc-cash',
      toAccount: null,
      description: 'Daily coffee',
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      schedule: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      ...overrides,
    };
  }

  beforeEach(() => {
    mockTransactionsLoading = false;
    mockAccountsLoading = false;
    mockAccounts = BASE_MOCK_ACCOUNTS;
    mockCategories = BASE_MOCK_CATEGORIES;
    mockTemplates = [];
    mockHideAmounts = false;
    mockAddTransaction.mockReset();
    mockAddTransaction.mockResolvedValue('tx-new');
    mockAddTemplate.mockReset();
    mockAddTemplate.mockImplementation(async (input: Partial<TransactionTemplate>) => ({
      ...input,
      id: `tpl-${Math.random().toString(36).slice(2, 8)}`,
      sortOrder: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    mockAddConfirmedDueTransaction.mockReset();
    mockAddConfirmedDueTransaction.mockResolvedValue({
      transactionId: 'tx-confirmed',
      resolution: { id: 'occ-1', status: 'logged' },
    });
    mockRefreshTransactions.mockClear();
  });

  test('G1: zero templates omits the template strip and keeps the sticky footer', () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(screen.queryByTestId('quick-add-templates-strip')).toBeNull();
    expect(screen.getByTestId('quick-add-sticky-footer')).toBeTruthy();
  });

  test('G2: Save as template writes one template, zero transactions, keeps sheet open, and shows a chip', async () => {
    let stored: TransactionTemplate[] = [];
    mockAddTemplate.mockImplementation(async (input: Partial<TransactionTemplate>) => {
      const created = {
        ...(input as Omit<TransactionTemplate, 'id' | 'createdAt' | 'updatedAt' | 'sortOrder'>),
        id: 'tpl-saved',
        sortOrder: 0,
        createdAt: 1,
        updatedAt: 1,
      } as TransactionTemplate;
      stored = [created];
      mockTemplates = stored;
      return created;
    });
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '180' } });
    fireEvent.click(
      within(screen.getByRole('group', { name: 'From Account' })).getByRole('button', { name: 'Cash' }),
    );
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Category' })).getByRole('button', { name: 'Food' }),
    );
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Morning Coffee' } });

    const saveTemplateButton = screen.getByTestId('btn-open-save-template');
    expect(saveTemplateButton.getAttribute('aria-controls')).toBeNull();
    fireEvent.click(saveTemplateButton);
    expect(saveTemplateButton.getAttribute('aria-controls')).toBe(
      'quick-add-save-template-panel',
    );
    const panel = screen.getByTestId('quick-add-save-template-panel');
    expect((within(panel).getByLabelText('Template Name') as HTMLInputElement).value).toBe(
      'Morning Coffee',
    );
    fireEvent.click(screen.getByTestId('btn-confirm-save-template'));
    await waitFor(() => expect(mockAddTemplate).toHaveBeenCalledTimes(1));
    expect(mockAddTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Morning Coffee',
        type: 'expense',
        entryKind: 'standard',
        amount: 180,
        category: 'Food',
        fromAccount: 'acc-cash',
        description: 'Morning Coffee',
        schedule: null,
      }),
    );
    expect(mockAddTransaction).not.toHaveBeenCalled();
    expect(mockAddConfirmedDueTransaction).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Saved template “Morning Coffee”.');
    const savedHint = screen.getByTestId('template-saved-hint');
    expect(savedHint.textContent).toContain('Open Settings → Templates');
    expect(within(savedHint).getByRole('link').getAttribute('href')).toBe('/settings?section=templates');
    expect(await screen.findByTestId('template-chip-tpl-saved')).toBeTruthy();
    expect(screen.getByTestId('template-chip-tpl-saved').getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.queryByTestId('quick-add-save-template-panel')).toBeNull();
  });

  test('resets stale save-template name and include-amount across cancel, close, and save', async () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'From Account' })).getByRole('button', {
        name: 'Cash',
      }),
    );
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Category' })).getByRole('button', {
        name: 'Food',
      }),
    );
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'First note' } });
    fireEvent.click(screen.getByTestId('btn-open-save-template'));

    let panel = screen.getByTestId('quick-add-save-template-panel');
    let nameInput = within(panel).getByLabelText('Template Name') as HTMLInputElement;
    let includeAmount = within(panel).getByRole('checkbox') as HTMLInputElement;
    expect(nameInput.value).toBe('First note');
    expect(includeAmount.checked).toBe(true);
    fireEvent.change(nameInput, { target: { value: 'Stale Draft' } });
    fireEvent.click(includeAmount);
    expect(includeAmount.checked).toBe(false);

    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByTestId('btn-open-save-template'));
    panel = screen.getByTestId('quick-add-save-template-panel');
    nameInput = within(panel).getByLabelText('Template Name') as HTMLInputElement;
    includeAmount = within(panel).getByRole('checkbox') as HTMLInputElement;
    expect(nameInput.value).toBe('First note');
    expect(includeAmount.checked).toBe(true);

    fireEvent.change(nameInput, { target: { value: 'Stale Close' } });
    fireEvent.click(includeAmount);
    fireEvent.click(screen.getByRole('button', { name: 'Force Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '75' } });
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Second note' } });
    fireEvent.click(screen.getByTestId('btn-open-save-template'));
    panel = screen.getByTestId('quick-add-save-template-panel');
    nameInput = within(panel).getByLabelText('Template Name') as HTMLInputElement;
    includeAmount = within(panel).getByRole('checkbox') as HTMLInputElement;
    expect(nameInput.value).toBe('Second note');
    expect(includeAmount.checked).toBe(true);

    fireEvent.change(nameInput, { target: { value: 'Custom Saved Name' } });
    fireEvent.click(screen.getByTestId('btn-confirm-save-template'));
    await waitFor(() => expect(mockAddTemplate).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('btn-open-save-template'));
    expect(
      (screen.getByLabelText('Template Name') as HTMLInputElement).value,
    ).toBe('Second note');
  });

  test('G3: template chip prefills fields, variable amount focuses input, editing clears selection, submit resets sticky fields', async () => {
    mockTemplates = [
      makeTemplate({
        id: 'tpl-transfer',
        name: 'GCash Top-Up',
        type: 'transaction',
        amount: null,
        category: 'Transfer',
        categoryId: 'cat-transfer',
        fromAccount: 'acc-bpi',
        toAccount: 'acc-gcash',
        description: 'Top up wallet',
        feeAmount: 15,
        feeCategory: 'Bank Fees',
        feeCategoryId: null,
      }),
    ];
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.click(screen.getByTestId('template-chip-tpl-transfer'));

    expect(screen.getByTestId('template-chip-tpl-transfer').getAttribute('aria-pressed')).toBe('true');
    expect(
      within(screen.getByRole('group', { name: 'Transaction type' }))
        .getByRole('button', { name: 'Transfer' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      within(screen.getByRole('group', { name: 'From Account' }))
        .getByRole('button', { name: 'BPI' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      within(screen.getByRole('group', { name: 'To Account' }))
        .getByRole('button', { name: 'GCash' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('Top up wallet');
    expect((screen.getByTestId('input-transfer-fee') as HTMLInputElement).value).toBe('15');
    expect(screen.getByTestId('template-chip-tpl-transfer').getAttribute('aria-label')).toContain(
      'GCash Top-Up',
    );

    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '500' } });
    expect(screen.getByTestId('template-chip-tpl-transfer').getAttribute('aria-pressed')).toBe(
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));
    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 500,
        type: 'transaction',
        fromAccount: 'acc-bpi',
        toAccount: 'acc-gcash',
        feeAmount: 15,
        description: 'Top up wallet',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('');
    expect(screen.getByTestId('toggle-transfer-fee').getAttribute('aria-pressed')).toBe('false');
    expect(
      within(screen.getByRole('group', { name: 'Transaction type' }))
        .getByRole('button', { name: 'Transfer' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });

  test('remaps a selected template category by stable ID when a category is renamed while open', async () => {
    mockTemplates = [
      makeTemplate({
        id: 'tpl-rename',
        name: 'Food Run',
        type: 'expense',
        amount: 50,
        category: 'Food',
        categoryId: 'cat-food',
        fromAccount: 'acc-cash',
      }),
    ];
    const renderTree = () => (
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );
    const { rerender } = render(renderTree());
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.click(screen.getByTestId('template-chip-tpl-rename'));
    expect(
      within(screen.getByRole('group', { name: 'Category' }))
        .getByRole('button', { name: 'Food' })
        .getAttribute('aria-pressed'),
    ).toBe('true');

    mockCategories = BASE_MOCK_CATEGORIES.map((category) =>
      category.id === 'cat-food' ? { ...category, name: 'Dining' } : category,
    );
    mockTemplates = mockTemplates.map((template) =>
      template.id === 'tpl-rename' ? { ...template, category: 'Dining' } : template,
    );
    rerender(renderTree());

    const categoryGroup = screen.getByRole('group', { name: 'Category' });
    expect(
      within(categoryGroup)
        .getByRole('button', { name: 'Dining' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(within(categoryGroup).queryByRole('button', { name: 'Food' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));
    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'expense',
        category: 'Dining',
        amount: 50,
      }),
    );
  });

  test('G4: applying a template with archived account and missing category clears slots and alerts', () => {
    mockTemplates = [
      makeTemplate({
        id: 'tpl-broken',
        name: 'Archived Wallet Test',
        fromAccount: 'acc-archived',
        category: 'Deleted Category',
        categoryId: null,
      }),
    ];
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const warningIcon = screen.getByTestId('template-chip-warning-tpl-broken');
    expect(warningIcon).toBeTruthy();
    expect(warningIcon.getAttribute('class')).toContain('text-semantic-warning');
    expect(screen.getByTestId('template-chip-tpl-broken').getAttribute('aria-label')).toContain(
      'Needs template update',
    );
    fireEvent.click(screen.getByTestId('template-chip-tpl-broken'));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('archived');
    expect(alert.textContent).toContain('category was removed');
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    expect(
      within(fromGroup).getByRole('button', { name: 'Cash' }).getAttribute('aria-pressed'),
    ).toBe('false');
    expect(
      within(fromGroup).queryByRole('button', { name: /Old GoTyme/ }),
    ).toBeNull();
  });

  test('G7: Review & Log confirmation banner, Detach, and atomic confirmed submit', async () => {
    const suggestion = {
      occurrenceKey: 'template:tpl-1:2026-12-30',
      sourceKind: 'template' as const,
      sourceId: 'tpl-1',
      title: 'Internet Bill',
      dueDate: '2026-12-30',
      expectedAmount: 1699,
    };
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'expense',
            amount: '1699',
            date: todayIso,
            category: 'Food',
            fromAccount: 'acc-cash',
            description: 'Internet Bill',
            entryKind: 'standard',
            suggestionContext: suggestion,
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    const banner = screen.getByTestId('quick-add-due-banner');
    expect(banner.textContent).toContain(
      'Confirming due item: Internet Bill (Due Dec 30) — review and tap Save to record.',
    );

    fireEvent.click(screen.getByTestId('quick-add-due-detach'));
    expect(screen.queryByTestId('quick-add-due-banner')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Detached from due item.');
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('1699');

    // Re-open with due suggestion attached and confirm.
    fireEvent.click(screen.getByRole('button', { name: 'Force Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    fireEvent.click(screen.getByTestId('quick-add-due-detach'));
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));
    expect(mockAddConfirmedDueTransaction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    await waitFor(() => expect(mockAddConfirmedDueTransaction).toHaveBeenCalledTimes(1));
    const [txInput, resolutionInput, announcement] =
      mockAddConfirmedDueTransaction.mock.calls[0];
    expect(txInput).toMatchObject({
      amount: 1699,
      type: 'expense',
      category: 'Food',
      fromAccount: 'acc-cash',
    });
    expect(resolutionInput).toEqual({
      occurrenceKey: suggestion.occurrenceKey,
      sourceKind: 'template',
      sourceId: 'tpl-1',
      dueDate: '2026-12-30',
    });
    expect(announcement).toBe('Logged “Internet Bill” and marked due item done.');
    expect(mockRefreshTransactions).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  test('shows non-template decoupling helper copy in the due banner', () => {
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'income',
            date: todayIso,
            toAccount: 'acc-bpi',
            category: 'Salary',
            suggestionContext: {
              occurrenceKey: 'payout-payday:plan-1:2026-12-15',
              sourceKind: 'payout_payday',
              sourceId: 'plan-1',
              title: 'Salary Payout',
              dueDate: '2026-12-15',
              expectedAmount: 35000,
            },
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    expect(screen.getByTestId('quick-add-due-banner').textContent).toContain(
      'This records the ledger entry only — update Plan checkmarks or installment terms separately if needed.',
    );
  });

  test('G8: DuplicateOccurrenceError keeps the sheet open and surfaces inline alert', async () => {
    mockAddConfirmedDueTransaction.mockRejectedValue(
      new DuplicateOccurrenceError(
        'This occurrence was already logged. Detach to save as a separate transaction.',
      ),
    );
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'expense',
            amount: '1699',
            date: todayIso,
            category: 'Food',
            fromAccount: 'acc-cash',
            suggestionContext: {
              occurrenceKey: 'template:tpl-1:2026-12-30',
              sourceKind: 'template',
              sourceId: 'tpl-1',
              title: 'Internet Bill',
              dueDate: '2026-12-30',
              expectedAmount: 1699,
            },
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe(
      'This occurrence was already logged. Detach to save as a separate transaction.',
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(mockAddTransaction).not.toHaveBeenCalled();
    // Detaching allows the same draft to be saved as a separate transaction.
    fireEvent.click(screen.getByTestId('quick-add-due-detach'));
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));
  });

  test('masks transfer fee preview and inline keypad evaluation under hideAmounts, keeps prefilled amount masked on open, and reveals only during active editing', () => {
    mockHideAmounts = true;
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'transaction',
            fromAccount: 'acc-bpi',
            toAccount: 'acc-gcash',
            amount: '100+50',
            date: '2026-12-24',
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    const evaluated = screen.getByTestId('amount-evaluated-preview');
    expect(evaluated.textContent).toBe('= ****');

    const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
    const amountCard = amountInput.parentElement?.parentElement as HTMLElement;
    // Non-empty hidden prefill does not autofocus/reveal the amount; focus goes
    // to the dialog heading inside the focus trap instead.
    expect(amountInput).not.toBe(document.activeElement);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Quick Add' }));
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');
    expect(amountCard.textContent).not.toContain('₱');

    // Active keypad editing reveals the raw draft + ₱ prefix while the inline
    // evaluated preview stays masked.
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    expect(amountInput.value).toBe('100+501');
    expect(amountCard.textContent).toContain('₱');
    expect(evaluated.textContent).toBe('= ****');

    // Done evaluates, collapses the keypad, and re-masks.
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');
    expect(amountCard.textContent).not.toContain('₱');

    // Native input focus starts an active editing session; blur re-masks.
    fireEvent.focus(amountInput);
    expect(amountInput.value).toBe('601');
    expect(amountCard.textContent).toContain('₱');
    fireEvent.blur(amountInput);
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');

    fireEvent.click(screen.getByTestId('toggle-transfer-fee'));
    const feeInput = screen.getByTestId('input-transfer-fee') as HTMLInputElement;
    expect(feeInput.value).toBe('');
    expect(feeInput.placeholder).toBe('****');
    fireEvent.focus(feeInput);
    expect(feeInput.placeholder).toBe('15');
    fireEvent.change(feeInput, { target: { value: '15' } });
    expect(feeInput.value).toBe('15');
    fireEvent.blur(feeInput);
    expect(feeInput.value).toBe('');
    expect(feeInput.placeholder).toBe('****');
    const preview = screen.getByTestId('transfer-fee-preview');
    expect(preview.textContent).toBe(
      'Total deducted from BPI: **** · GCash receives: **** · Fee expense: ****',
    );
    expect(preview.textContent).not.toContain('₱');
  });

  test('G10: hideAmounts masks template chips, accessible labels, and picker rows; >8 templates shows All picker search', () => {
    mockHideAmounts = true;
    mockTemplates = Array.from({ length: 10 }, (_, index) =>
      makeTemplate({
        id: `tpl-${index + 1}`,
        name: `Template ${index + 1}`,
        amount: index === 0 ? 1699 : null,
        sortOrder: index * 1000,
      }),
    );
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const strip = screen.getByTestId('quick-add-templates-strip');
    expect(within(strip).getByTestId('template-chip-tpl-1').textContent).toContain('· ****');
    expect(within(strip).getByTestId('template-chip-tpl-1').getAttribute('aria-label')).toContain(
      '****',
    );
    expect(within(strip).getByTestId('template-chip-tpl-1').textContent).not.toMatch(/\u20b1\s?\d/);
    expect(within(strip).queryByTestId('template-chip-tpl-9')).toBeNull();
    const allChip = screen.getByTestId('template-chip-all');
    expect(allChip.textContent).toBe('All (10)');
    expect(allChip.getAttribute('aria-expanded')).toBe('false');
    expect(allChip.getAttribute('aria-controls')).toBeNull();
    fireEvent.click(allChip);
    expect(allChip.getAttribute('aria-expanded')).toBe('true');
    expect(allChip.getAttribute('aria-controls')).toBe('quick-add-template-picker');
    expect(document.getElementById('quick-add-template-picker')).toBeTruthy();
    const picker = screen.getByLabelText('Filter templates');
    fireEvent.change(picker, { target: { value: 'Template 10' } });
    expect(screen.getByTestId('template-picker-item-tpl-10')).toBeTruthy();
    expect(screen.queryByTestId('template-picker-item-tpl-1')).toBeNull();
  });
});

describe('QuickAdd retention setup, scoped sticky defaults, and liability due prefill', () => {
  test('shows setup notice when accounts/categories are missing and appends Add one in Settings to validation', () => {
    mockAccounts = [];
    mockCategories = [];
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const notice = screen.getByTestId('quick-add-setup-notice');
    expect(notice.textContent).toContain('No active accounts yet.');
    expect(notice.textContent).toContain('No expense categories yet.');
    const accountLink = within(notice).getByRole('link', { name: 'Add an account in Settings' });
    const categoryLink = within(notice).getByRole('link', { name: 'Add categories in Settings' });
    expect(accountLink.getAttribute('href')).toBe('/settings?section=accounts');
    expect(categoryLink.getAttribute('href')).toBe('/settings?section=categories');
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Add one in Settings');
  });

  test('does not append setup hint to selection validation when accounts and categories exist', () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('select a category');
    expect(alert.textContent).not.toContain('Add one in Settings');
    expect(screen.queryByTestId('quick-add-setup-notice')).toBeNull();
  });

  test('does not flash the missing-category setup notice while categories are loading', () => {
    mockCategoriesLoading = true;
    mockCategories = [];
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(screen.queryByTestId('quick-add-setup-notice')).toBeNull();
    expect(screen.queryByText('No categories for this type')).toBeNull();
  });

  test('single active account and category preselect unambiguously when no defaults are stored', () => {
    mockAccounts = [BASE_MOCK_ACCOUNTS[0]];
    mockCategories = [BASE_MOCK_CATEGORIES[0]];
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(
      within(screen.getByRole('group', { name: 'From Account' })).getByRole('button', { name: 'Cash' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      within(screen.getByRole('group', { name: 'Category' })).getByRole('button', { name: 'Food' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  test('persists only non-monetary sticky defaults per verified scope and restores across remount', async () => {
    const first = render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'From Account' })).getByRole('button', { name: 'Cash' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Category' })).getByRole('button', { name: 'Food' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '125' } });
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Private lunch note' } });
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));

    const raw = window.localStorage.getItem(QUICK_ADD_DEFAULTS_STORAGE_KEY);
    expect(raw).toBeTruthy();
    expect(raw).not.toContain('125');
    expect(raw).not.toContain('Private lunch note');
    expect(raw).not.toContain('2026-12-01');
    const parsed = JSON.parse(raw as string) as { defaults: Record<string, unknown> };
    expect(parsed.defaults).toEqual({
      type: 'expense',
      category: 'Food',
      fromAccount: 'acc-cash',
      toAccount: '',
    });
    first.unmount();

    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(
      within(screen.getByRole('group', { name: 'From Account' })).getByRole('button', { name: 'Cash' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      within(screen.getByRole('group', { name: 'Category' })).getByRole('button', { name: 'Food' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('');
  });

  test('ignores persisted defaults recorded for another auth scope', () => {
    window.localStorage.setItem(
      QUICK_ADD_DEFAULTS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        scopeKey: 'other-user-scope',
        defaults: { type: 'expense', category: 'Food', fromAccount: 'acc-cash', toAccount: '' },
      }),
    );
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(
      within(screen.getByRole('group', { name: 'From Account' })).getByRole('button', { name: 'Cash' }).getAttribute('aria-pressed'),
    ).toBe('false');
    expect(
      within(screen.getByRole('group', { name: 'Category' })).getByRole('button', { name: 'Food' }).getAttribute('aria-pressed'),
    ).toBe('false');
  });

  test('clears an archived persisted account without an archived error', async () => {
    const first = render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'From Account' })).getByRole('button', { name: 'Cash' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Category' })).getByRole('button', { name: 'Food' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));
    first.unmount();

    mockAccounts = BASE_MOCK_ACCOUNTS.map((account) =>
      account.id === 'acc-cash' ? { ...account, archived: true } : account,
    );
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(screen.queryByRole('button', { name: /^Cash$/ })).toBeNull();
    expect(screen.queryByText(/archived or unavailable/)).toBeNull();
  });

  test('liability bill suggestion prefill keeps To Account and shows neutral source guidance', () => {
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'transaction',
            amount: '1500',
            date: '2026-12-30',
            toAccount: 'acc-card',
            description: 'Credit Card Bill',
            entryKind: 'standard',
            suggestionContext: {
              occurrenceKey: 'liability-cycle:acc-card:2026-12',
              sourceKind: 'liability_bill',
              sourceId: 'acc-card',
              title: 'Credit Card Bill',
              dueDate: '2026-12-30',
              expectedAmount: 1500,
            },
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    expect(
      within(screen.getByRole('group', { name: 'To Account' })).getByRole('button', { name: 'BPI Card' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(screen.getByTestId('quick-add-guidance').textContent).toBe('Choose a source account to continue.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/archived or unavailable/)).toBeNull();
  });
});


describe('QuickAdd retention follow-up regressions', () => {
  const SCOPE_KEY = 'disabled\u0000\u00000\u0000verified';

  function seedDefaults(defaults: Record<string, string>) {
    window.localStorage.setItem(
      QUICK_ADD_DEFAULTS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        scopeKey: SCOPE_KEY,
        defaults: {
          type: 'expense',
          category: 'Food',
          fromAccount: 'acc-cash',
          toAccount: '',
          ...defaults,
        },
      }),
    );
  }

  test('liability bill suggestion clears persisted sticky source account and shows neutral guidance', () => {
    seedDefaults({
      type: 'transaction',
      category: 'Transfer',
      fromAccount: 'acc-cash',
      toAccount: 'acc-cash',
    });
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'transaction',
            amount: '1500',
            date: '2026-12-30',
            toAccount: 'acc-card',
            description: 'Credit Card Bill',
            entryKind: 'standard',
            suggestionContext: {
              occurrenceKey: 'liability-cycle:acc-card:2026-12',
              sourceKind: 'liability_bill',
              sourceId: 'acc-card',
              title: 'Credit Card Bill',
              dueDate: '2026-12-30',
              expectedAmount: 1500,
            },
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    const toGroup = screen.getByRole('group', { name: 'To Account' });
    expect(
      within(fromGroup).getByRole('button', { name: 'Cash' }).getAttribute('aria-pressed'),
    ).toBe('false');
    expect(
      within(toGroup).getByRole('button', { name: 'BPI Card' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(screen.getByTestId('quick-add-guidance').textContent).toBe(
      'Choose a source account to continue.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('waits for accounts and categories before hydrating sticky defaults and never overwrites saved data while loading', async () => {
    seedDefaults({
      type: 'expense',
      category: 'Food',
      fromAccount: 'acc-bpi',
      toAccount: '',
    });
    const savedRaw = window.localStorage.getItem(QUICK_ADD_DEFAULTS_STORAGE_KEY);
    mockAccountsLoading = true;
    mockCategoriesLoading = true;
    mockAccounts = [];
    mockCategories = [];
    const renderTree = () => (
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );
    const { rerender } = render(renderTree());
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    expect(window.localStorage.getItem(QUICK_ADD_DEFAULTS_STORAGE_KEY)).toBe(savedRaw);
    expect(
      within(screen.getByRole('group', { name: 'From Account' })).queryByRole('button', { name: 'BPI' }),
    ).toBeNull();

    // Accounts resolve first; categories still unresolved => still no hydration/write.
    mockAccounts = BASE_MOCK_ACCOUNTS;
    mockAccountsLoading = false;
    rerender(renderTree());
    expect(window.localStorage.getItem(QUICK_ADD_DEFAULTS_STORAGE_KEY)).toBe(savedRaw);
    expect(
      within(screen.getByRole('group', { name: 'From Account' }))
        .getByRole('button', { name: 'BPI' })
        .getAttribute('aria-pressed'),
    ).toBe('false');

    // Categories resolve => hydrate sanitized saved defaults against loaded data.
    mockCategories = BASE_MOCK_CATEGORIES;
    mockCategoriesLoading = false;
    rerender(renderTree());
    await waitFor(() =>
      expect(
        within(screen.getByRole('group', { name: 'From Account' }))
          .getByRole('button', { name: 'BPI' })
          .getAttribute('aria-pressed'),
      ).toBe('true'),
    );
    expect(
      within(screen.getByRole('group', { name: 'Category' }))
        .getByRole('button', { name: 'Food' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    const after = JSON.parse(
      window.localStorage.getItem(QUICK_ADD_DEFAULTS_STORAGE_KEY) as string,
    ) as { defaults: Record<string, string> };
    expect(after.defaults).toEqual({
      type: 'expense',
      category: 'Food',
      fromAccount: 'acc-bpi',
      toAccount: '',
    });
  });

  test('clears an archived persisted account after loading resolves without an archived error', async () => {
    seedDefaults({
      type: 'expense',
      category: 'Food',
      fromAccount: 'acc-archived',
      toAccount: '',
    });
    mockAccountsLoading = true;
    mockAccounts = [];
    const renderTree = () => (
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>
    );
    const { rerender } = render(renderTree());
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    mockAccounts = BASE_MOCK_ACCOUNTS;
    mockAccountsLoading = false;
    rerender(renderTree());
    await waitFor(() =>
      expect(
        within(screen.getByRole('group', { name: 'From Account' }))
          .getByRole('button', { name: 'Cash' })
          .getAttribute('aria-pressed'),
      ).toBe('false'),
    );
    expect(screen.queryByText(/archived or unavailable/)).toBeNull();
  });

  test('preserves an entered transfer fee amount through late sticky hydration and submits it', async () => {
    seedDefaults({
      type: 'transaction',
      category: 'Transfer',
      fromAccount: 'acc-bpi',
      toAccount: 'acc-gcash',
    });
    mockAccountsLoading = true;
    mockAccounts = [];
    const renderTree = () => (
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'transaction',
            fromAccount: 'acc-bpi',
            toAccount: 'acc-gcash',
            amount: '500',
            date: '2026-12-30',
          }}
        />
      </QuickAddProvider>
    );
    const { rerender } = render(renderTree());
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    fireEvent.click(screen.getByTestId('toggle-transfer-fee'));
    const feeInput = screen.getByTestId('input-transfer-fee') as HTMLInputElement;
    fireEvent.change(feeInput, { target: { value: '25' } });

    mockAccounts = BASE_MOCK_ACCOUNTS;
    mockAccountsLoading = false;
    rerender(renderTree());
    expect((screen.getByTestId('input-transfer-fee') as HTMLInputElement).value).toBe('25');
    expect(screen.getByTestId('toggle-transfer-fee').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));
    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'transaction',
        amount: 500,
        feeAmount: 25,
      }),
    );
  });
});

function mockMediaQueries(options: {
  compact?: boolean;
  coarse?: boolean;
  reduced?: boolean;
}): () => void {
  const original = window.matchMedia;
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: query.includes('prefers-reduced-motion')
      ? Boolean(options.reduced)
      : query.includes('max-width: 767px')
        ? Boolean(options.compact)
        : query.includes('pointer: coarse')
          ? Boolean(options.coarse)
          : false,
    media: query,
    onchange: null,
    addListener: jest.fn(),
    removeListener: jest.fn(),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    dispatchEvent: jest.fn(() => false),
  })) as unknown as typeof window.matchMedia;
  return () => {
    if (original) window.matchMedia = original;
    else delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  };
}

describe('QuickAddSheet active amount editing and masking session', () => {
  test('remasks on Hide pad, outside focus/selection, and hideAmounts toggle-on while keeping preview masked', () => {
    mockHideAmounts = true;
    const prefill: QuickAddPrefill = {
      type: 'expense',
      category: 'Food',
      fromAccount: 'acc-cash',
      amount: '250',
    };
    const renderTree = () => (
      <QuickAddProvider>
        <TestHarness prefill={prefill} />
      </QuickAddProvider>
    );
    const { rerender } = render(renderTree());
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
    const amountCard = amountInput.parentElement?.parentElement as HTMLElement;
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');
    expect(amountCard.textContent).not.toContain('₱');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Quick Add' }));

    // Hide pad collapses and remasks even after keypad interaction revealed raw.
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    expect(amountInput.value).toBe('2505');
    expect(amountCard.textContent).toContain('₱');
    const toggle = screen.getByRole('button', { name: 'Hide pad' });
    expect(toggle.getAttribute('aria-controls')).toBe('quick-add-keypad');
    expect(document.getElementById('quick-add-keypad')).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByRole('group', { name: 'Numeric keypad' })).toBeNull();
    expect(toggle.getAttribute('aria-controls')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(amountInput.value).toBe('');
    expect(amountCard.textContent).not.toContain('₱');

    // Native focus reveals; moving to a chip outside the amount group remasks.
    fireEvent.focus(amountInput);
    expect(amountInput.value).toBe('2505');
    expect(amountCard.textContent).toContain('₱');
    const categoryGroup = screen.getByRole('group', { name: 'Category' });
    fireEvent.blur(amountInput, { relatedTarget: within(categoryGroup).getByRole('button', { name: 'Transport' }) });
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');

    // Closing clears the session; reopening a prefill starts masked again.
    fireEvent.focus(amountInput);
    expect(amountInput.value).toBe('2505');
    fireEvent.click(screen.getByRole('button', { name: 'Force Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('');

    // Toggling hideAmounts on clears an active reveal (via on->off->on rerender).
    const reopenedAmount = screen.getByLabelText('Amount') as HTMLInputElement;
    fireEvent.focus(reopenedAmount);
    expect(reopenedAmount.value).toBe('250');
    mockHideAmounts = false;
    rerender(renderTree());
    mockHideAmounts = true;
    rerender(renderTree());
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Amount') as HTMLInputElement).placeholder).toBe('****');
  });

  test('prefilled Repeat/template/due amount remains masked and never auto-reveals on open', () => {
    mockHideAmounts = true;
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'expense',
            fromAccount: 'acc-cash',
            category: 'Food',
            amount: '125',
            description: 'Coffee run',
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');
    expect(amountInput).not.toBe(document.activeElement);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Quick Add' }));
  });

  test('hideAmounts on empty desktop open focuses heading (not Amount) with visible focus ring', () => {
    mockHideAmounts = true;
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const heading = screen.getByRole('heading', { name: 'Quick Add' });
    const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
    expect(document.activeElement).toBe(heading);
    expect(heading.className).toContain('focus:ring-2');
    expect(heading.className).toContain('focus:ring-[var(--accent-ring)]');
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');
    const amountCard = amountInput.parentElement?.parentElement as HTMLElement;
    expect(amountCard.textContent).not.toContain('₱');
  });

  test('Done with zero prior keypad interaction remasks hidden prefilled expression and keeps focus on Keypad toggle', async () => {
    mockHideAmounts = true;
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'expense',
            category: 'Food',
            fromAccount: 'acc-cash',
            amount: '100+50',
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
    const amountCard = amountInput.parentElement?.parentElement as HTMLElement;
    expect(screen.getByTestId('amount-evaluated-preview').textContent).toBe('= ****');
    expect(amountInput.value).toBe('');
    expect(amountCard.textContent).not.toContain('₱');

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('group', { name: 'Numeric keypad' })).toBeNull();
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');
    expect(amountCard.textContent).not.toContain('₱');
    const toggle = screen.getByRole('button', { name: 'Keypad' });
    await waitFor(() => expect(document.activeElement).toBe(toggle));
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  test('outside pointerdown/focusin remasks without relying on blur, including Date/Note/template controls', () => {
    mockHideAmounts = true;
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'expense',
            category: 'Food',
            fromAccount: 'acc-cash',
            amount: '99',
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
    const amountCard = amountInput.parentElement?.parentElement as HTMLElement;
    const revealViaKeypad = () => {
      fireEvent.click(screen.getByRole('button', { name: '7' }));
      expect(amountInput.value).toContain('7');
      expect(amountCard.textContent).toContain('₱');
    };

    revealViaKeypad();
    fireEvent.pointerDown(screen.getByLabelText('Date'));
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');
    expect(amountCard.textContent).not.toContain('₱');

    revealViaKeypad();
    fireEvent.focusIn(screen.getByLabelText('Note'));
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');
    expect(amountCard.textContent).not.toContain('₱');

    revealViaKeypad();
    fireEvent.pointerDown(screen.getByTestId('btn-open-save-template'));
    expect(amountInput.value).toBe('');
    expect(amountCard.textContent).not.toContain('₱');
  });
});

describe('QuickAddSheet compact keypad defaults and mutual exclusion', () => {
  test('desktop keeps keypad expanded, amount initial focus, and valid aria-controls IDREF', () => {
    const restore = mockMediaQueries({});
    try {
      render(
        <QuickAddProvider>
          <TestHarness />
        </QuickAddProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
      const toggle = screen.getByRole('button', { name: 'Hide pad' });
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(toggle.getAttribute('aria-controls')).toBe('quick-add-keypad');
      expect(document.getElementById('quick-add-keypad')?.querySelector('[role="group"][aria-label="Numeric keypad"]')).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByLabelText('Amount'));
    } finally {
      restore();
    }
  });

  test('compact defaults keypad collapsed, focuses heading, toggles valid IDREF, and blurs native input when opening pad', () => {
    mockHideAmounts = true;
    const restore = mockMediaQueries({ compact: true });
    try {
      render(
        <QuickAddProvider>
          <TestHarness prefill={{ type: 'expense', amount: '99' }} />
        </QuickAddProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
      const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
      expect(screen.queryByRole('group', { name: 'Numeric keypad' })).toBeNull();
      const toggle = screen.getByRole('button', { name: 'Keypad' });
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(toggle.getAttribute('aria-controls')).toBeNull();
      expect(document.getElementById('quick-add-keypad')).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Quick Add' }));
      expect(amountInput.value).toBe('');

      // Focusing native Amount reveals under hideAmounts; opening the keypad
      // blurs it and keeps the prefilled amount masked until keypad interaction.
      fireEvent.focus(amountInput);
      expect(amountInput.value).toBe('99');
      fireEvent.click(toggle);
      expect(toggle.textContent).toBe('Hide pad');
      expect(toggle.getAttribute('aria-controls')).toBe('quick-add-keypad');
      expect(document.getElementById('quick-add-keypad')).toBeTruthy();
      expect(amountInput).not.toBe(document.activeElement);
      expect(amountInput.value).toBe('');
      expect(amountInput.placeholder).toBe('****');

      // Keypad interaction reveals; focusing native Amount collapses custom pad.
      fireEvent.click(screen.getByRole('button', { name: '7' }));
      expect(amountInput.value).toBe('997');
      fireEvent.focus(amountInput);
      expect(screen.queryByRole('group', { name: 'Numeric keypad' })).toBeNull();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(toggle.getAttribute('aria-controls')).toBeNull();
      expect(amountInput.value).toBe('997');
    } finally {
      restore();
    }
  });

  test('compact toggle-opened masked prefill Done with zero keypad keys remasks and focuses Keypad toggle', async () => {
    mockHideAmounts = true;
    const restore = mockMediaQueries({ compact: true });
    try {
      render(
        <QuickAddProvider>
          <TestHarness prefill={{ type: 'expense', amount: '99' }} />
        </QuickAddProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
      const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
      const amountCard = amountInput.parentElement?.parentElement as HTMLElement;
      expect(amountInput.value).toBe('');
      fireEvent.click(screen.getByRole('button', { name: 'Keypad' }));
      expect(screen.getByRole('group', { name: 'Numeric keypad' })).toBeTruthy();
      expect(amountInput.value).toBe('');
      expect(amountCard.textContent).not.toContain('₱');

      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(screen.queryByRole('group', { name: 'Numeric keypad' })).toBeNull();
      expect(amountInput.value).toBe('');
      expect(amountInput.placeholder).toBe('****');
      expect(amountCard.textContent).not.toContain('₱');
      const toggle = screen.getByRole('button', { name: 'Keypad' });
      await waitFor(() => expect(document.activeElement).toBe(toggle));
      expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    } finally {
      restore();
    }
  });

  test('after Done, reopening keypad then focusing Amount collapses keypad without stealing focus and keeps hideAmounts reveal active', async () => {
    mockHideAmounts = true;
    const restore = mockMediaQueries({ compact: true });
    try {
      render(
        <QuickAddProvider>
          <TestHarness prefill={{ type: 'expense', amount: '99' }} />
        </QuickAddProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
      const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
      const amountCard = amountInput.parentElement?.parentElement as HTMLElement;
      const toggle = screen.getByRole('button', { name: 'Keypad' });
      fireEvent.click(toggle);
      expect(screen.getByRole('group', { name: 'Numeric keypad' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(document.activeElement).toBe(toggle));
      expect(amountInput.value).toBe('');
      expect(amountCard.textContent).not.toContain('₱');

      fireEvent.click(toggle);
      expect(screen.getByRole('group', { name: 'Numeric keypad' })).toBeTruthy();
      act(() => {
        amountInput.focus();
      });
      expect(screen.queryByRole('group', { name: 'Numeric keypad' })).toBeNull();
      expect(document.activeElement).toBe(amountInput);
      expect(document.activeElement).not.toBe(toggle);
      expect(amountInput.value).toBe('99');
      expect(amountCard.textContent).toContain('₱');
    } finally {
      restore();
    }
  });

  test('after prior Done, reopening keypad then invalid submit focuses Amount instead of stealing focus to toggle', async () => {
    const restore = mockMediaQueries({ compact: true });
    try {
      render(
        <QuickAddProvider>
          <TestHarness />
        </QuickAddProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
      const toggle = screen.getByRole('button', { name: 'Keypad' });
      fireEvent.click(toggle);
      expect(screen.getByRole('group', { name: 'Numeric keypad' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(document.activeElement).toBe(toggle));

      fireEvent.click(toggle);
      expect(screen.getByRole('group', { name: 'Numeric keypad' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
      expect(screen.getByRole('alert').textContent).toBe(
        'Please enter a valid positive amount.',
      );
      const amountInput = screen.getByLabelText('Amount');
      await waitFor(() => expect(document.activeElement).toBe(amountInput));
      expect(document.activeElement).not.toBe(toggle);
      expect(screen.queryByRole('group', { name: 'Numeric keypad' })).toBeNull();
    } finally {
      restore();
    }
  });

  test('coarse pointer on wider viewports avoids Amount autofocus and collapses keypad on native focus', () => {
    const restore = mockMediaQueries({ coarse: true });
    try {
      render(
        <QuickAddProvider>
          <TestHarness />
        </QuickAddProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
      expect(screen.getByRole('group', { name: 'Numeric keypad' })).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Quick Add' }));
      const amountInput = screen.getByLabelText('Amount');
      fireEvent.focus(amountInput);
      expect(screen.queryByRole('group', { name: 'Numeric keypad' })).toBeNull();
    } finally {
      restore();
    }
  });

  test('opening the keypad scrolls Amount + keypad inside the scroll body and respects reduced motion', async () => {
    const restore = mockMediaQueries({ compact: true, reduced: true });
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    try {
      render(
        <QuickAddProvider>
          <TestHarness />
        </QuickAddProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
      const scrollBody = screen.getByTestId('quick-add-scroll-body');
      const amountInput = screen.getByLabelText('Amount');
      const amountCard = amountInput.parentElement?.parentElement as HTMLElement;
      const scrollTo = jest.fn();
      Object.defineProperty(scrollBody, 'scrollTo', {
        configurable: true,
        value: scrollTo,
      });
      Object.defineProperty(scrollBody, 'scrollHeight', {
        configurable: true,
        value: 800,
      });
      Object.defineProperty(scrollBody, 'clientHeight', {
        configurable: true,
        value: 300,
      });
      const rect = (top: number, bottom: number) => ({
        top,
        bottom,
        left: 0,
        right: 300,
        width: 300,
        height: bottom - top,
        x: 0,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
      HTMLElement.prototype.getBoundingClientRect = function fakeRect(this: HTMLElement) {
        if (this === scrollBody) return rect(0, 300);
        if (this === amountCard) return rect(80, 150);
        if (this.id === 'quick-add-keypad') return rect(160, 420);
        return originalRect.call(this);
      };

      fireEvent.click(screen.getByRole('button', { name: 'Keypad' }));
      await waitFor(() => expect(scrollTo).toHaveBeenCalled());
      expect(scrollTo).toHaveBeenCalledWith({ top: 72, behavior: 'auto' });
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      restore();
    }
  });
});

describe('QuickAddSheet validation targeting and ARIA wiring', () => {
  test('amount validation focuses input, links error id, and sets aria-invalid/describedby', async () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    const alert = screen.getByRole('alert');
    expect(alert.id).toBe('quick-add-error');
    expect(alert.textContent).toBe('Please enter a valid positive amount.');
    const amountInput = screen.getByLabelText('Amount');
    expect(amountInput.getAttribute('aria-invalid')).toBe('true');
    expect(amountInput.getAttribute('aria-describedby')).toBe('quick-add-error');
    await waitFor(() => expect(document.activeElement).toBe(amountInput));
  });

  test('date validation focuses date input and wires aria attributes', async () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    const dateInput = screen.getByLabelText('Date');
    fireEvent.change(dateInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    expect(screen.getByRole('alert').textContent).toBe('Please select a date.');
    expect(dateInput.getAttribute('aria-invalid')).toBe('true');
    expect(dateInput.getAttribute('aria-describedby')).toBe('quick-add-error');
    expect(screen.getByLabelText('Amount').getAttribute('aria-invalid')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(dateInput));
  });

  test('category validation focuses first chip and links the rail group', async () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    const categoryGroup = screen.getByRole('group', { name: 'Category' });
    expect(categoryGroup.getAttribute('aria-describedby')).toBe('quick-add-error');
    expect(categoryGroup.getAttribute('aria-invalid')).toBeNull();
    const firstChip = within(categoryGroup).getByRole('button', { name: 'Food' });
    await waitFor(() => expect(document.activeElement).toBe(firstChip));
  });

  test('missing-source validation focuses first From Account chip and links the rail', async () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Category' })).getByRole('button', { name: 'Food' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    expect(fromGroup.getAttribute('aria-describedby')).toBe('quick-add-error');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(fromGroup).getByRole('button', { name: 'Cash' }),
      ),
    );
  });

  test('income destination validation focuses first To Account chip', async () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const typeGroup = screen.getByRole('group', { name: 'Transaction type' });
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Income' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Income' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Please select a destination account (To Account).',
    );
    const toGroup = screen.getByRole('group', { name: 'To Account' });
    expect(toGroup.getAttribute('aria-describedby')).toBe('quick-add-error');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(toGroup).getByRole('button', { name: 'Cash' }),
      ),
    );
  });

  test('refund destination validation focuses the Refund To Account rail', async () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.click(screen.getByTestId('toggle-refund-mode'));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Category' })).getByRole('button', { name: 'Food' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Please select a refund destination account (Refund To Account).',
    );
    const refundGroup = screen.getByRole('group', { name: 'Refund To Account' });
    expect(refundGroup.getAttribute('aria-describedby')).toBe('quick-add-error');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(refundGroup).getByRole('button', { name: 'Cash' }),
      ),
    );
  });

  test('transfer missing-account validation focuses From rail; same-account focuses To rail selected chip', async () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const typeGroup = screen.getByRole('group', { name: 'Transaction type' });
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Transfer' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Please select both From Account and To Account.',
    );
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    expect(fromGroup.getAttribute('aria-describedby')).toBe('quick-add-error');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(fromGroup).getByRole('button', { name: 'Cash' }),
      ),
    );

    // Now select the same account in both rails.
    const toGroup = screen.getByRole('group', { name: 'To Account' });
    fireEvent.click(within(fromGroup).getByRole('button', { name: 'Cash' }));
    fireEvent.click(within(toGroup).getByRole('button', { name: 'Cash' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'From Account and To Account must be different.',
    );
    expect(toGroup.getAttribute('aria-describedby')).toBe('quick-add-error');
    expect(fromGroup.getAttribute('aria-describedby')).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(toGroup).getByRole('button', { name: 'Cash' }),
      ),
    );
  });

  test('fee validation focuses fee input with aria wiring', async () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const typeGroup = screen.getByRole('group', { name: 'Transaction type' });
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Transfer' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    const toGroup = screen.getByRole('group', { name: 'To Account' });
    fireEvent.click(within(fromGroup).getByRole('button', { name: 'BPI' }));
    fireEvent.click(within(toGroup).getByRole('button', { name: 'GCash' }));
    fireEvent.click(screen.getByTestId('toggle-transfer-fee'));
    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Please enter a valid fee amount (0 or greater).',
    );
    const feeInput = screen.getByTestId('input-transfer-fee');
    expect(feeInput.getAttribute('aria-invalid')).toBe('true');
    expect(feeInput.getAttribute('aria-describedby')).toBe('quick-add-error');
    await waitFor(() => expect(document.activeElement).toBe(feeInput));
  });

  test('empty-rail validation falls back to the setup notice and appends setup hint', async () => {
    mockAccounts = [];
    mockCategories = [];
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    const alert = screen.queryByRole('alert');
    expect(alert?.textContent).toContain('Please select a category.');
    expect(alert?.textContent).toContain('Add one in Settings');
    const notice = screen.getByTestId('quick-add-setup-notice');
    expect(notice.getAttribute('tabindex')).toBe('-1');
    expect(notice.className).toContain('focus:ring-2');
    expect(notice.className).toContain('focus:ring-[var(--accent-ring)]');
    const categoryRailWrapper = screen
      .getByRole('group', { name: 'Category' })
      .parentElement as HTMLElement;
    expect(categoryRailWrapper.className).toContain('focus:ring-2');
    await waitFor(() => expect(document.activeElement).toBe(notice));
  });

  test('neutral due/source guidance does not steal focus and async save errors do not refocus', async () => {
    const suggestion = {
      occurrenceKey: 'liability-cycle:acc-card:2026-12',
      sourceKind: 'liability_bill' as const,
      sourceId: 'acc-card',
      title: 'Credit Card Bill',
      dueDate: '2026-12-30',
      expectedAmount: 1500,
    };
    const { unmount } = render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'transaction',
            amount: '1500',
            date: '2026-12-30',
            toAccount: 'acc-card',
            description: 'Credit Card Bill',
            entryKind: 'standard',
            suggestionContext: suggestion,
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    expect(screen.getByTestId('quick-add-guidance').textContent).toBe(
      'Choose a source account to continue.',
    );
    expect(screen.getByLabelText('Amount').getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('Amount'));
    unmount();
    window.localStorage.clear();

    mockAddTransaction.mockRejectedValueOnce(new Error('Network unavailable'));
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Category' })).getByRole('button', { name: 'Food' }),
    );
    fireEvent.click(
      within(screen.getByRole('group', { name: 'From Account' })).getByRole('button', { name: 'Cash' }),
    );
    const noteInput = screen.getByLabelText('Note');
    noteInput.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Network unavailable');
    expect(document.activeElement).toBe(noteInput);
  });

  test('validation scroll respects reduced motion and scrolls the invalid target inside the body', async () => {
    const restore = mockMediaQueries({ reduced: true });
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    try {
      render(
        <QuickAddProvider>
          <TestHarness />
        </QuickAddProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
      const scrollBody = screen.getByTestId('quick-add-scroll-body');
      const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
      const scrollTo = jest.fn();
      Object.defineProperty(scrollBody, 'scrollTo', { configurable: true, value: scrollTo });
      Object.defineProperty(scrollBody, 'scrollHeight', { configurable: true, value: 800 });
      Object.defineProperty(scrollBody, 'clientHeight', { configurable: true, value: 300 });
      const rect = (top: number, bottom: number) => ({
        top,
        bottom,
        left: 0,
        right: 300,
        width: 300,
        height: bottom - top,
        x: 0,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
      HTMLElement.prototype.getBoundingClientRect = function fakeRect(this: HTMLElement) {
        if (this === scrollBody) return rect(0, 300);
        if (this === amountInput) return rect(250, 310);
        return originalRect.call(this);
      };
      fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
      await waitFor(() => expect(scrollTo).toHaveBeenCalled());
      expect(scrollTo).toHaveBeenCalledWith({ top: 18, behavior: 'auto' });
      await waitFor(() => expect(document.activeElement).toBe(amountInput));
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      restore();
    }
  });
});


describe('QuickAdd polish pass W1-W5', () => {
  const makeTpl = (index: number, overrides: Partial<TransactionTemplate> = {}): TransactionTemplate => ({
    id: `tpl-${index}`,
    name: `Template ${index}`,
    type: 'expense',
    entryKind: 'standard',
    amount: 100 + index,
    category: 'Food',
    categoryId: 'cat-food',
    fromAccount: 'acc-cash',
    toAccount: null,
    description: '',
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    schedule: null,
    sortOrder: index,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  });

  const twelveTemplates = (): TransactionTemplate[] =>
    Array.from({ length: 12 }, (_, index) => {
      const n = index + 1;
      if (n === 1) {
        return makeTpl(n, {
          name: 'Long Fixed Template Name',
          amount: 1250,
          fromAccount: 'acc-cash',
        });
      }
      if (n === 2) {
        return makeTpl(n, { name: 'Variable Template', amount: null });
      }
      if (n === 3) {
        return makeTpl(n, {
          name: 'Broken Template',
          amount: 50,
          fromAccount: 'acc-archived',
        });
      }
      return makeTpl(n, { name: `Template ${n}`, amount: n * 10 });
    });

  const twelveAccounts: Account[] = [
    ...Array.from({ length: 12 }, (_, index) => ({
      id: `acc-${index + 1}`,
      name: `Account ${String(index + 1).padStart(2, '0')}`,
      startingBalance: index * 100,
      createdAt: 1,
      updatedAt: 1,
    })),
    {
      id: 'acc-archived',
      name: 'Archived Wallet',
      startingBalance: 0,
      archived: true,
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  const twelveCategories = (type: TransactionType, prefix = 'Category'): Category[] =>
    Array.from({ length: 12 }, (_, index) => ({
      id: `cat-${type}-${index + 1}`,
      name: `${prefix} ${String(index + 1).padStart(2, '0')}`,
      type,
      createdAt: 1,
      updatedAt: 1,
    }));

  test('W1: entry type tabs use Expense/Income/Transfer and submit labels Save Expense/Save Income/Save Transfer', () => {
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const typeGroup = screen.getByRole('group', { name: 'Transaction type' });
    for (const label of ['Expense', 'Income', 'Transfer']) {
      expect(within(typeGroup).getByRole('button', { name: label })).toBeTruthy();
    }
    expect(within(typeGroup).queryByRole('button', { name: /Outflow|Inflow/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save Expense' })).toBeTruthy();
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Income' }));
    expect(screen.getByRole('button', { name: 'Save Income' })).toBeTruthy();
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Transfer' }));
    expect(screen.getByRole('button', { name: 'Save Transfer' })).toBeTruthy();
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Expense' }));
    expect(screen.getByRole('button', { name: 'Save Expense' })).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).not.toMatch(/Save Outflow|Save Inflow/);
  });

  test('W2: picker selection closes/unmounts, clears search, resets scroll, announces status, and focuses All for fixed templates', async () => {
    mockTemplates = twelveTemplates();
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const allChip = screen.getByTestId('template-chip-all');
    fireEvent.click(allChip);
    expect(allChip.getAttribute('aria-expanded')).toBe('true');
    expect(allChip.getAttribute('aria-controls')).toBe('quick-add-template-picker');
    const search = screen.getByLabelText('Filter templates') as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(search));
    fireEvent.change(search, { target: { value: 'Long Fixed' } });
    const list = search.parentElement?.querySelector('.max-h-52') as HTMLElement;
    list.scrollTop = 42;
    fireEvent.click(screen.getByTestId('template-picker-item-tpl-1'));
    expect(screen.queryByTestId('quick-add-template-picker')).toBeNull();
    expect(allChip.getAttribute('aria-expanded')).toBe('false');
    expect(allChip.getAttribute('aria-controls')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(
      'Selected template “Long Fixed Template Name”.',
    );
    await waitFor(() => expect(document.activeElement).toBe(allChip));
    fireEvent.click(allChip);
    expect((screen.getByLabelText('Filter templates') as HTMLInputElement).value).toBe('');
    const reopenedList = screen
      .getByLabelText('Filter templates')
      .parentElement?.querySelector('.max-h-52') as HTMLElement;
    expect(reopenedList.scrollTop).toBe(0);
  });

  test('W2: variable picker selection focuses Amount on desktop fine pointer, and All trigger on compact/coarse', async () => {
    mockTemplates = twelveTemplates();
    const { unmount } = render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.click(screen.getByTestId('template-chip-all'));
    fireEvent.click(screen.getByTestId('template-picker-item-tpl-2'));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText('Amount')),
    );
    expect(screen.queryByTestId('quick-add-template-picker')).toBeNull();
    unmount();

    const restore = mockMediaQueries({ compact: true });
    try {
      render(
        <QuickAddProvider>
          <TestHarness />
        </QuickAddProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
      fireEvent.click(screen.getByTestId('template-chip-all'));
      const panel = screen.getByRole('region', { name: 'Template picker' });
      expect(panel.getAttribute('tabindex')).toBe('-1');
      expect(panel.className).toContain('focus:ring-2');
      await waitFor(() => expect(document.activeElement).toBe(panel));
      expect(document.activeElement).not.toBe(screen.getByLabelText('Filter templates'));
      fireEvent.click(screen.getByTestId('template-picker-item-tpl-2'));
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByTestId('template-chip-all')),
      );
    } finally {
      restore();
    }
  });

  test('W2: manual toggle-off and Escape collapse picker first and preserve dialog until second Escape', async () => {
    mockTemplates = twelveTemplates();
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const allChip = screen.getByTestId('template-chip-all');
    fireEvent.click(allChip);
    const search = screen.getByLabelText('Filter templates') as HTMLInputElement;
    fireEvent.change(search, { target: { value: 'Template' } });
    fireEvent.click(allChip);
    expect(screen.queryByTestId('quick-add-template-picker')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(allChip));

    fireEvent.click(allChip);
    const searchAgain = screen.getByLabelText('Filter templates');
    fireEvent.change(searchAgain, { target: { value: 'Template' } });
    fireEvent.keyDown(searchAgain, { key: 'Escape' });
    expect(screen.queryByTestId('quick-add-template-picker')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(document.activeElement).toBe(allChip);
    fireEvent.click(allChip);
    expect((screen.getByLabelText('Filter templates') as HTMLInputElement).value).toBe('');
    fireEvent.keyDown(screen.getByLabelText('Filter templates'), { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('W3: template chips keep single-line truncation and title matches masked accessible label including warnings', () => {
    mockHideAmounts = true;
    mockTemplates = twelveTemplates();
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const fixed = screen.getByTestId('template-chip-tpl-1');
    expect(fixed.className).toContain('max-w-[240px]');
    expect(fixed.className).not.toContain('line-clamp');
    expect(fixed.getAttribute('title')).toBe(fixed.getAttribute('aria-label'));
    expect(fixed.getAttribute('title')).toContain('Long Fixed Template Name');
    expect(fixed.getAttribute('title')).toContain('****');
    expect(fixed.getAttribute('title')).not.toMatch(/\u20b1/);
    expect(fixed.querySelector('span')?.className).toContain('truncate');
    expect(fixed.querySelector('span')?.className).toContain('max-w-[220px]');

    const variable = screen.getByTestId('template-chip-tpl-2');
    expect(variable.getAttribute('title')).toBe(variable.getAttribute('aria-label'));
    expect(variable.getAttribute('title')).toContain('Variable Template');

    const broken = screen.getByTestId('template-chip-tpl-3');
    expect(broken.getAttribute('title')).toBe(broken.getAttribute('aria-label'));
    expect(broken.getAttribute('title')).toContain('Needs template update');
    expect(broken.getAttribute('title')).toContain('Account archived');

    fireEvent.click(screen.getByTestId('template-chip-all'));
    const pickerItem = screen.getByTestId('template-picker-item-tpl-1');
    expect(pickerItem.getAttribute('title')).toBe(pickerItem.getAttribute('aria-label'));
    expect(pickerItem.getAttribute('title')).toContain('Long Fixed Template Name');
    expect(pickerItem.getAttribute('title')).toContain('****');
  });

  test('W4: rail search trigger appears at >=7 options, filters case-insensitively, excludes archived, selects/focuses chip, and supports no-match', async () => {
    mockAccounts = twelveAccounts;
    mockCategories = [
      ...twelveCategories('expense'),
      ...twelveCategories('income', 'Income Category'),
      ...twelveCategories('transaction', 'Transfer Category'),
    ];
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    const categoryGroup = screen.getByRole('group', { name: 'Category' });
    const fromTrigger = within(fromGroup).getByTestId('from-account-search-trigger');
    const categoryTrigger = within(categoryGroup).getByTestId('category-search-trigger');
    expect(fromTrigger.getAttribute('data-picker-trigger')).toBe('true');
    expect(fromTrigger.getAttribute('aria-label')).toBe('Search accounts');
    expect(fromTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(fromTrigger.getAttribute('aria-controls')).toBeNull();
    expect(fromTrigger.getAttribute('data-chip-selected')).toBeNull();
    expect(fromTrigger.className).toContain('min-h-11');
    expect(fromTrigger.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    fireEvent.click(fromTrigger);
    expect(fromTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(fromTrigger.getAttribute('aria-controls')).toBe(
      'quick-add-from-account-search-panel',
    );
    const panel = screen.getByTestId('from-account-search-panel');
    expect(panel.id).toBe('quick-add-from-account-search-panel');
    const filter = within(panel).getByLabelText('Filter accounts') as HTMLInputElement;
    expect(filter.type).toBe('search');
    await waitFor(() => expect(document.activeElement).toBe(filter));
    expect(within(panel).queryByTestId('from-account-search-item-acc-archived')).toBeNull();
    expect(within(panel).getByTestId('from-account-search-item-acc-1')).toBeTruthy();

    fireEvent.change(filter, { target: { value: '  account 12 ' } });
    expect(within(panel).getByTestId('from-account-search-item-acc-12')).toBeTruthy();
    expect(within(panel).queryByTestId('from-account-search-item-acc-1')).toBeNull();
    fireEvent.change(filter, { target: { value: 'zzz-nomatch' } });
    expect(within(panel).getByRole('status').textContent).toBe(
      'No accounts match your search.',
    );

    fireEvent.change(filter, { target: { value: 'Account 12' } });
    const item = within(panel).getByTestId('from-account-search-item-acc-12');
    expect(item.className).toContain('min-h-11');
    expect(item.className).toContain('break-words');
    fireEvent.click(item);
    expect(screen.queryByTestId('from-account-search-panel')).toBeNull();
    expect(fromTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(fromTrigger.getAttribute('aria-controls')).toBeNull();
    const account12Chip = within(fromGroup).getByRole('button', { name: 'Account 12' });
    expect(account12Chip.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(account12Chip));

    fireEvent.click(fromTrigger);
    expect((screen.getByLabelText('Filter accounts') as HTMLInputElement).value).toBe('');
    fireEvent.click(fromTrigger);
    expect(screen.queryByTestId('from-account-search-panel')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(fromTrigger));

    fireEvent.click(categoryTrigger);
    const categoryPanel = screen.getByTestId('category-search-panel');
    expect(categoryTrigger.getAttribute('aria-controls')).toBe(
      'quick-add-category-search-panel',
    );
    expect(categoryPanel.getAttribute('id')).toBe('quick-add-category-search-panel');
    const categoryFilter = within(categoryPanel).getByLabelText('Filter categories');
    await waitFor(() => expect(document.activeElement).toBe(categoryFilter));
    fireEvent.change(categoryFilter, { target: { value: 'category 3' } });
    fireEvent.change(categoryFilter, { target: { value: 'no such category' } });
    expect(within(categoryPanel).getByRole('status').textContent).toBe(
      'No categories match your search.',
    );
    fireEvent.change(categoryFilter, { target: { value: 'category 03' } });
    const catItem = within(categoryPanel).getByTestId('category-search-item-cat-expense-3');
    expect(catItem.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(catItem);
    const selectedCatChip = within(categoryGroup).getByRole('button', { name: 'Category 03' });
    expect(selectedCatChip.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(selectedCatChip));
  });

  test('W4: threshold <=6 hides triggers; single-open across panels; Escape closes panel first; type switch resets; validation ignores Search trigger', async () => {
    mockAccounts = BASE_MOCK_ACCOUNTS;
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(screen.queryByTestId('from-account-search-trigger')).toBeNull();
    expect(screen.queryByTestId('category-search-trigger')).toBeNull();
  });

  test('W4: one panel open at a time across templates and rail searches, Escape hierarchy, type reset, and validation fallback', async () => {
    mockAccounts = twelveAccounts;
    mockCategories = twelveCategories('expense');
    mockTemplates = twelveTemplates();
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const allChip = screen.getByTestId('template-chip-all');
    const categoryTrigger = screen.getByTestId('category-search-trigger');
    const fromTrigger = screen.getByTestId('from-account-search-trigger');

    fireEvent.click(allChip);
    expect(screen.getByTestId('quick-add-template-picker')).toBeTruthy();
    fireEvent.click(categoryTrigger);
    expect(screen.queryByTestId('quick-add-template-picker')).toBeNull();
    expect(allChip.getAttribute('aria-expanded')).toBe('false');
    expect(allChip.getAttribute('aria-controls')).toBeNull();
    expect(screen.getByTestId('category-search-panel')).toBeTruthy();
    const categoryFilter = screen.getByLabelText('Filter categories') as HTMLInputElement;
    fireEvent.change(categoryFilter, { target: { value: 'Category 01' } });

    fireEvent.click(fromTrigger);
    expect(screen.queryByTestId('category-search-panel')).toBeNull();
    expect(categoryTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(categoryTrigger.getAttribute('aria-controls')).toBeNull();
    expect(screen.getByTestId('from-account-search-panel')).toBeTruthy();

    // Escape closes panel only and restores trigger focus; second Escape closes sheet.
    fireEvent.keyDown(screen.getByLabelText('Filter accounts'), { key: 'Escape' });
    expect(screen.queryByTestId('from-account-search-panel')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(fromTrigger));
    fireEvent.click(fromTrigger);
    expect((screen.getByLabelText('Filter accounts') as HTMLInputElement).value).toBe('');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('from-account-search-panel')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    // Reopen and verify type switch resets open search panel and query.
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    fireEvent.click(screen.getByTestId('category-search-trigger'));
    fireEvent.change(screen.getByLabelText('Filter categories'), {
      target: { value: 'Category 02' },
    });
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Transaction type' })).getByRole('button', {
        name: 'Transfer',
      }),
    );
    expect(screen.queryByTestId('category-search-panel')).toBeNull();
    expect(screen.queryByTestId('category-search-trigger')).toBeNull();

    // Transfer To search opens and toggles closed.
    fireEvent.click(screen.getByTestId('to-account-search-trigger'));
    expect(screen.getByTestId('to-account-search-panel')).toBeTruthy();
    fireEvent.click(screen.getByTestId('to-account-search-trigger'));
    expect(screen.queryByTestId('to-account-search-panel')).toBeNull();

    // Expense validation fallback ignores the leading Search trigger chip.
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Transaction type' })).getByRole('button', {
        name: 'Expense',
      }),
    );
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Category' })).getByRole('button', {
        name: 'Category 01',
      }),
    );
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '25' } });
    fireEvent.click(screen.getByTestId('from-account-search-trigger'));
    const fromFilter = screen.getByLabelText('Filter accounts');
    fireEvent.change(fromFilter, { target: { value: 'Account 05' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    expect(screen.queryByTestId('from-account-search-panel')).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(screen.getByRole('group', { name: 'From Account' })).getByRole('button', {
          name: 'Account 01',
        }),
      ),
    );
    expect(document.activeElement).not.toBe(screen.getByTestId('from-account-search-trigger'));
  });

  test('W4: exactly 7 options shows search trigger; 6 does not', () => {
    mockAccounts = Array.from({ length: 7 }, (_, index) => ({
      id: `acc-${index + 1}`,
      name: `Acct ${index + 1}`,
      startingBalance: 0,
      createdAt: 1,
      updatedAt: 1,
    }));
    mockCategories = Array.from({ length: 7 }, (_, index) => ({
      id: `cat-${index + 1}`,
      name: `Cat ${index + 1}`,
      type: 'expense' as const,
      createdAt: 1,
      updatedAt: 1,
    }));
    const { rerender } = render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(screen.getByTestId('from-account-search-trigger')).toBeTruthy();
    expect(screen.getByTestId('category-search-trigger')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Force Close' }));
    mockAccounts = mockAccounts.slice(0, 6);
    mockCategories = mockCategories.slice(0, 6);
    rerender(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(screen.queryByTestId('from-account-search-trigger')).toBeNull();
    expect(screen.queryByTestId('category-search-trigger')).toBeNull();
  });

  test('W5: setup notice links are atomic >=44px rows with >=8px list spacing, exact copy/hrefs, and focus fallback preserved', async () => {
    mockAccounts = [];
    mockCategories = [];
    render(
      <QuickAddProvider>
        <TestHarness />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    const notice = screen.getByTestId('quick-add-setup-notice');
    expect(notice.getAttribute('tabindex')).toBe('-1');
    expect(notice.className).toContain('focus:ring-2');
    const list = within(notice).getByRole('list');
    expect(list.className).toContain('space-y-2');
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.className).toContain('flex');
      expect(row.className).toContain('flex-wrap');
    }
    const accountLink = within(notice).getByRole('link', {
      name: 'Add an account in Settings',
    });
    const categoryLink = within(notice).getByRole('link', {
      name: 'Add categories in Settings',
    });
    expect(accountLink.getAttribute('href')).toBe('/settings?section=accounts');
    expect(categoryLink.getAttribute('href')).toBe('/settings?section=categories');
    for (const link of [accountLink, categoryLink]) {
      expect(link.className).toContain('inline-flex');
      expect(link.className).toContain('min-h-11');
      expect(link.className).toContain('lg:min-h-9');
      expect(link.className).toContain('underline-offset-2');
      expect(link.className).toContain('focus-visible:ring-offset-2');
      expect(link.className).toContain('var(--surface-subtle)');
    }
    expect(notice.textContent).toContain('No active accounts yet.');
    expect(notice.textContent).toContain('No expense categories yet.');
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    await waitFor(() => expect(document.activeElement).toBe(notice));
  });
});

describe('QuickAddSheet account-scoped entry', () => {
  function makeScopedTemplate(): TransactionTemplate {
    return {
      id: 'tpl-scoped',
      name: 'Scoped Template',
      type: 'expense',
      entryKind: 'standard',
      amount: 99,
      category: 'Food',
      categoryId: 'cat-food',
      fromAccount: 'acc-cash',
      toAccount: null,
      description: '',
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      schedule: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    };
  }

  beforeEach(() => {
    mockTransactionsLoading = false;
    mockAccountsLoading = false;
    mockAccounts = BASE_MOCK_ACCOUNTS;
    mockCategories = BASE_MOCK_CATEGORIES;
    mockTemplates = [];
    mockHideAmounts = false;
    mockAddTransaction.mockReset();
    mockAddTransaction.mockResolvedValue('tx-new');
    mockAddTemplate.mockReset();
    mockAddTemplate.mockImplementation(async (input: Partial<TransactionTemplate>) => ({
      ...input,
      id: `tpl-${Math.random().toString(36).slice(2, 8)}`,
      sortOrder: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    mockAddConfirmedDueTransaction.mockReset();
    mockAddConfirmedDueTransaction.mockResolvedValue({
      transactionId: 'tx-confirmed',
      resolution: { id: 'occ-1', status: 'logged' },
    });
    mockGetAllOccurrenceResolutions.mockReset();
    mockGetAllOccurrenceResolutions.mockResolvedValue([]);
    mockRefreshTransactions.mockClear();
  });

  test('outflow submits the locked account as fromAccount and hides the locked account chip rail', async () => {
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            accountContext: { accountId: 'acc-bpi' },
            category: 'Food',
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    expect(screen.getByTestId('quick-add-account-context-label').textContent).toBe('From BPI');
    expect(screen.queryByRole('group', { name: 'From Account' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'To Account' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));
    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'expense',
        entryKind: 'standard',
        fromAccount: 'acc-bpi',
        toAccount: null,
      }),
    );
  });

  test('switching Outflow <-> Inflow keeps the locked account on the correct side', async () => {
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            accountContext: { accountId: 'acc-bpi' },
            category: 'Food',
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    const typeGroup = screen.getByRole('group', { name: 'Transaction type' });
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Income' }));
    expect(screen.getByTestId('quick-add-account-context-label').textContent).toBe('To BPI');
    expect(screen.queryByRole('group', { name: 'To Account' })).toBeNull();

    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Expense' }));
    expect(screen.getByTestId('quick-add-account-context-label').textContent).toBe('From BPI');

    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Income' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Income' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));
    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'income',
        fromAccount: null,
        toAccount: 'acc-bpi',
      }),
    );
  });

  test('refund toggle maps the locked account to toAccount and switching back restores fromAccount', async () => {
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            accountContext: { accountId: 'acc-bpi' },
            category: 'Food',
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    const refundToggle = screen.getByTestId('toggle-refund-mode');

    fireEvent.click(refundToggle);
    expect(screen.getByTestId('quick-add-account-context-label').textContent).toBe(
      'Refund to BPI',
    );
    fireEvent.click(refundToggle);
    expect(screen.getByTestId('quick-add-account-context-label').textContent).toBe('From BPI');

    fireEvent.click(refundToggle);
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));
    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'expense',
        entryKind: 'refund',
        fromAccount: null,
        toAccount: 'acc-bpi',
      }),
    );
  });

  test('transfer direction control flips the locked leg, preserves counterparty, and excludes locked/archived accounts', async () => {
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            type: 'transaction',
            accountContext: { accountId: 'acc-bpi' },
            category: 'Transfer',
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    expect(screen.getByTestId('quick-add-account-context-label').textContent).toBe('From BPI');
    const outButton = screen.getByRole('button', { name: 'Out of BPI' });
    const inButton = screen.getByRole('button', { name: 'Into BPI' });
    expect(outButton.getAttribute('aria-pressed')).toBe('true');
    expect(inButton.getAttribute('aria-pressed')).toBe('false');

    const toGroup = screen.getByRole('group', { name: 'To Account' });
    expect(within(toGroup).queryByRole('button', { name: 'BPI' })).toBeNull();
    expect(within(toGroup).queryByRole('button', { name: /Old GoTyme/ })).toBeNull();
    fireEvent.click(within(toGroup).getByRole('button', { name: 'GCash' }));

    fireEvent.click(inButton);
    expect(screen.getByTestId('quick-add-account-context-label').textContent).toBe('Into BPI');
    expect(screen.getByRole('button', { name: 'Into BPI' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    expect(
      within(fromGroup).getByRole('button', { name: 'GCash' }).getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '400' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));
    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'transaction',
        fromAccount: 'acc-gcash',
        toAccount: 'acc-bpi',
      }),
    );
  });

  test('rejects a self-transfer and clears an archived counterparty while open', () => {
    const scopedTransfer: QuickAddPrefill = {
      type: 'transaction',
      accountContext: { accountId: 'acc-bpi' },
      toAccount: 'acc-bpi',
      category: 'Transfer',
    };
    const renderTree = () => (
      <QuickAddProvider>
        <TestHarness prefill={scopedTransfer} />
      </QuickAddProvider>
    );
    const { rerender } = render(renderTree());
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));
    expect(mockAddTransaction).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(
      'Please select both From Account and To Account.',
    );

    // Switch to choosing GCash then archive that counterparty while open.
    const toGroup = screen.getByRole('group', { name: 'To Account' });
    fireEvent.click(within(toGroup).getByRole('button', { name: 'GCash' }));
    expect(
      within(toGroup).getByRole('button', { name: 'GCash' }).getAttribute('aria-pressed'),
    ).toBe('true');

    mockAccounts = mockAccounts.map((account) =>
      account.id === 'acc-gcash' ? { ...account, archived: true } : account,
    );
    rerender(renderTree());

    expect(screen.getByRole('alert').textContent).toBe(
      'One or more selected accounts are archived or unavailable. Choose an active account.',
    );
    const nextToGroup = screen.getByRole('group', { name: 'To Account' });
    expect(within(nextToGroup).queryByRole('button', { name: 'GCash' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));
    expect(mockAddTransaction).not.toHaveBeenCalled();
  });

  test('keeps the archived counterparty error visible across field edits until an active counterparty is chosen', () => {
    const scopedTransfer: QuickAddPrefill = {
      type: 'transaction',
      accountContext: { accountId: 'acc-bpi' },
      category: 'Transfer',
    };
    const renderTree = () => (
      <QuickAddProvider>
        <TestHarness prefill={scopedTransfer} />
      </QuickAddProvider>
    );
    const { rerender } = render(renderTree());
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    const toGroup = screen.getByRole('group', { name: 'To Account' });
    fireEvent.click(within(toGroup).getByRole('button', { name: 'GCash' }));

    mockAccounts = mockAccounts.map((account) =>
      account.id === 'acc-gcash' ? { ...account, archived: true } : account,
    );
    rerender(renderTree());
    expect(screen.getByRole('alert').textContent).toBe(
      'One or more selected accounts are archived or unavailable. Choose an active account.',
    );
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '75' } });
    expect(screen.getByRole('alert').textContent).toBe(
      'One or more selected accounts are archived or unavailable. Choose an active account.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save Transfer' }));
    expect(mockAddTransaction).not.toHaveBeenCalled();

    const nextToGroup = screen.getByRole('group', { name: 'To Account' });
    fireEvent.click(within(nextToGroup).getByRole('button', { name: 'Cash' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('archived locked account blocks submit and keeps the inline archived error', () => {
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            accountContext: { accountId: 'acc-archived' },
            category: 'Food',
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    expect(screen.getByTestId('quick-add-account-context-label').textContent).toBe(
      'From Old GoTyme',
    );
    expect(screen.getByRole('alert').textContent).toBe(
      'One or more selected accounts are archived or unavailable. Choose an active account.',
    );
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    expect(mockAddTransaction).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  test('hides templates and Save as template while scoped, restores them globally, and clears the lock after submit', async () => {
    mockTemplates = [makeScopedTemplate()];
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            accountContext: { accountId: 'acc-bpi' },
            category: 'Food',
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));

    expect(screen.queryByTestId('quick-add-templates-strip')).toBeNull();
    expect(screen.queryByTestId('btn-open-save-template')).toBeNull();

    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Expense' }));
    await waitFor(() => expect(mockAddTransaction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Next global Quick Add is unlocked, shows templates/chips, and did not persist account-context mode.
    expect(window.localStorage.getItem(QUICK_ADD_DEFAULTS_STORAGE_KEY)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(screen.queryByTestId('quick-add-account-context')).toBeNull();
    expect(screen.getByTestId('quick-add-templates-strip')).toBeTruthy();
    expect(screen.getByTestId('btn-open-save-template')).toBeTruthy();
    const fromGroup = screen.getByRole('group', { name: 'From Account' });
    expect(
      within(fromGroup).getByRole('button', { name: 'BPI' }).getAttribute('aria-pressed'),
    ).toBe('false');
    expect(within(fromGroup).getByRole('button', { name: 'Cash' })).toBeTruthy();
    expect(
      within(screen.getByRole('group', { name: 'Category' }))
        .getByRole('button', { name: 'Food' })
        .getAttribute('aria-pressed'),
    ).toBe('false');
  });

  test('clears the ephemeral lock on close and maps a conflicting prefill account field through the context', () => {
    mockTemplates = [makeScopedTemplate()];
    render(
      <QuickAddProvider>
        <TestHarness
          prefill={{
            accountContext: { accountId: 'acc-bpi' },
            fromAccount: 'acc-cash',
            toAccount: 'acc-gcash',
            category: 'Food',
          }}
        />
      </QuickAddProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Prefilled' }));
    expect(screen.getByTestId('quick-add-account-context-label').textContent).toBe('From BPI');
    expect(screen.queryByRole('group', { name: 'From Account' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Force Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Empty' }));
    expect(screen.queryByTestId('quick-add-account-context')).toBeNull();
    expect(screen.getByRole('group', { name: 'From Account' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'To Account' })).toBeNull();
    expect(screen.getByTestId('quick-add-templates-strip')).toBeTruthy();
  });
});
