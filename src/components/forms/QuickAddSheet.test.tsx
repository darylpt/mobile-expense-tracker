// ============================================================
// QuickAddSheet.test.tsx — Tests for QuickAddSheet & QuickAddContext
// Verifies prefill, inline math evaluation, payload submission,
// note-clearing with sticky type/category/account, and dismissal.
// ============================================================

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QuickAddProvider, useQuickAdd, type QuickAddPrefill } from '@/context/QuickAddContext';
import { QuickAddSheet } from './QuickAddSheet';
import type { Account, Category, TransactionType } from '@/types';

const mockAddTransaction = jest.fn();
let mockTransactionsLoading = false;
let mockAccountsLoading = false;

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

const mockCategories: Category[] = [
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

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    state: 'disabled',
    user: null,
    authGeneration: 0,
  }),
}));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({
    isScopeVerified: true,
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
    isLoading: false,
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

describe('QuickAddSheet', () => {
  beforeEach(() => {
    mockTransactionsLoading = false;
    mockAccountsLoading = false;
    mockAccounts = BASE_MOCK_ACCOUNTS;
    mockAddTransaction.mockReset();
    mockAddTransaction.mockResolvedValue('tx-new');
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

    // Submit Outflow
    fireEvent.click(screen.getByRole('button', { name: 'Save Outflow' }));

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
      screen.getByRole('button', { name: 'Outflow' }).getAttribute('aria-pressed')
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
    fireEvent.click(screen.getByRole('button', { name: 'Save Outflow' }));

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
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Inflow' }));
    expect(screen.queryByTestId('toggle-refund-mode')).toBeNull();

    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Outflow' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Save Inflow' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Please enter a valid positive amount.'
    );
    expect(mockAddTransaction).not.toHaveBeenCalled();

    // Enter valid amount via direct keyboard input and click submit twice rapidly
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '2500.5' } });
    const submitBtn = screen.getByRole('button', { name: 'Save Inflow' });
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

    const submit = screen.getByRole('button', { name: 'Save Outflow' });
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

    fireEvent.click(screen.getByRole('button', { name: 'Save Outflow' }));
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
    mockAddTransaction.mockReset();
    mockAddTransaction.mockResolvedValue('tx-new');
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
    fireEvent.click(screen.getByRole('button', { name: 'Save Outflow' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Save Outflow' }));
    expect(mockAddTransaction).not.toHaveBeenCalled();
  });
});


describe('QuickAddSheet sticky footer and chip rail affordances', () => {
  beforeEach(() => {
    mockTransactionsLoading = false;
    mockAccountsLoading = false;
    mockAccounts = BASE_MOCK_ACCOUNTS;
    mockAddTransaction.mockReset();
    mockAddTransaction.mockResolvedValue('tx-new');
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
    expect(footer.textContent).toContain('Save Outflow');
    expect(scrollBody.contains(footer)).toBe(false);
    expect(screen.getByTestId('quick-add-scroll-body').className).toContain('overflow-y-auto');

    const typeGroup = screen.getByRole('group', { name: 'Transaction type' });
    for (const label of ['Outflow', 'Inflow', 'Transfer']) {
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
