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

const mockAccounts: Account[] = [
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
];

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
    isLoading: false,
  }),
}));

jest.mock('@/hooks/useAccounts', () => ({
  useAccounts: () => ({
    accounts: mockAccounts,
    isLoading: false,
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
      category: 'Food',
      fromAccount: 'acc-cash',
      toAccount: null,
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
      category: 'Transfer',
      fromAccount: 'acc-bpi',
      toAccount: 'acc-gcash',
      description: 'Top up wallet',
    });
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
});
