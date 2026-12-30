import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditTransactionModal } from '@/components/forms/EditTransactionModal';
import type { Account, Category, Transaction } from '@/types';

const mockUpdateTransaction = jest.fn();
const mockAddTransaction = jest.fn();

const CATEGORIES: Category[] = [
  { id: 'cat-food', name: 'Food', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-salary', name: 'Salary', type: 'income', createdAt: 1, updatedAt: 1 },
  { id: 'cat-transfer', name: 'Transfer', type: 'transaction', createdAt: 1, updatedAt: 1 },
];

const ACCOUNTS: Account[] = [
  { id: 'acc-cash', name: 'Cash', startingBalance: 1000, createdAt: 1, updatedAt: 1 },
  { id: 'acc-bpi', name: 'BPI', startingBalance: 5000, createdAt: 1, updatedAt: 1 },
  { id: 'acc-gcash', name: 'GCash', startingBalance: 2000, createdAt: 1, updatedAt: 1 },
  {
    id: 'acc-archived-from',
    name: 'Old From',
    startingBalance: 0,
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acc-archived-to',
    name: 'Old To',
    startingBalance: 0,
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acc-archived-other',
    name: 'Other Retired',
    startingBalance: 0,
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
];

jest.mock('@/hooks/useTransactions', () => ({
  useTransactions: () => ({
    updateTransaction: mockUpdateTransaction,
    addTransaction: mockAddTransaction,
  }),
}));

jest.mock('@/hooks/useCategories', () => ({
  useCategories: () => ({ categories: CATEGORIES }),
}));

jest.mock('@/hooks/useAccounts', () => ({
  useAccounts: () => ({ accounts: ACCOUNTS }),
}));

const EXPENSE_TX: Transaction = {
  id: 'tx-1',
  amount: 120,
  date: '2026-12-20',
  type: 'expense',
  category: 'Food',
  fromAccount: 'acc-cash',
  toAccount: null,
  description: 'Lunch',
  createdAt: 1,
  updatedAt: 1,
};

const TRANSFER_TX: Transaction = {
  id: 'tx-transfer',
  amount: 500,
  date: '2026-12-20',
  type: 'transaction',
  category: 'Transfer',
  fromAccount: 'acc-bpi',
  toAccount: 'acc-gcash',
  description: 'Top up',
  createdAt: 1,
  updatedAt: 1,
};

function Harness({ initialTx }: { initialTx: Transaction }) {
  const [tx, setTx] = useState<Transaction | null>(null);
  return (
    <div>
      <button type="button" onClick={() => setTx(initialTx)}>
        Open edit
      </button>
      <EditTransactionModal transaction={tx} onClose={() => setTx(null)} />
    </div>
  );
}

describe('EditTransactionModal hideAmounts previews', () => {
  test('masks the transfer fee preview and unfocused monetary inputs; focus reveals raw drafts for editing', () => {
    render(
      <EditTransactionModal
        transaction={{
          ...TRANSFER_TX,
          feeAmount: 15,
          feeCategory: 'Bank Fees',
        }}
        onClose={jest.fn()}
        hideAmounts
      />,
    );

    const preview = screen.getByTestId('transfer-fee-preview');
    expect(preview.textContent).toBe(
      'Total deducted from BPI: **** · GCash receives: **** · Fee expense: ****',
    );
    expect(preview.textContent).not.toContain('₱');

    const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
    const feeInput = screen.getByTestId('input-transfer-fee') as HTMLInputElement;
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');
    expect(feeInput.value).toBe('');
    expect(feeInput.placeholder).toBe('****');

    fireEvent.focus(amountInput);
    expect(amountInput.value).toBe('500');
    expect(amountInput.placeholder).toBe('0.00');
    fireEvent.blur(amountInput);
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');

    fireEvent.focus(feeInput);
    expect(feeInput.value).toBe('15');
    fireEvent.change(feeInput, { target: { value: '25' } });
    expect(feeInput.value).toBe('25');
    fireEvent.blur(feeInput);
    expect(feeInput.value).toBe('');
    expect(feeInput.placeholder).toBe('****');
  });
});

describe('EditTransactionModal', () => {
  beforeEach(() => {
    mockUpdateTransaction.mockReset().mockResolvedValue(undefined);
    mockAddTransaction.mockReset().mockResolvedValue('tx-new');
  });

  afterEach(() => {
    cleanup();
    document.body.style.overflow = '';
  });

  test('locks body scroll, traps focus, restores trigger on Escape, and uses a 44px close button', () => {
    render(<Harness initialTx={EXPENSE_TX} />);
    const trigger = screen.getByRole('button', { name: 'Open edit' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Edit Transaction' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.className).toContain('overscroll-contain');
    expect(document.body.style.overflow).toBe('hidden');

    const close = screen.getByRole('button', { name: 'Close' });
    expect(close.className).toContain('h-11 w-11');
    expect(close.className).toContain('focus-visible:ring-2');
    expect(document.activeElement).toBe(close);

    const save = screen.getByRole('button', { name: 'Save Changes' });
    save.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    close.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(save);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.overflow).toBe('');
    expect(document.activeElement).toBe(trigger);
  });

  test('shows plain refund and transfer fee helper copy', () => {
    const { unmount } = render(
      <EditTransactionModal transaction={EXPENSE_TX} onClose={jest.fn()} />,
    );
    fireEvent.click(screen.getByTestId('toggle-refund-mode'));
    expect(screen.getByText('Reduces category spend')).toBeTruthy();
    unmount();

    render(<EditTransactionModal transaction={TRANSFER_TX} onClose={jest.fn()} />);
    expect(screen.getByText(/Recorded together with this transfer/)).toBeTruthy();
  });

  test('locks dismissal and save controls while a save is in flight', async () => {
    let resolveUpdate: () => void = () => {};
    mockUpdateTransaction.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveUpdate = resolve;
        }),
    );
    render(<Harness initialTx={EXPENSE_TX} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open edit' }));

    const save = screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement;
    fireEvent.click(save);
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement).disabled).toBe(true),
    );
    expect((screen.getByRole('button', { name: 'Close' }) as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement).querySelector(
        'svg.motion-safe\\:animate-spin',
      ),
    ).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Edit Transaction' })).toBeTruthy();

    await act(async () => {
      resolveUpdate();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mockUpdateTransaction).toHaveBeenCalledTimes(1);
    expect(document.body.style.overflow).toBe('');
  });

  test('edit mode preserves only referenced archived accounts, labels them, and allows switching to active', async () => {
    const archivedTransfer: Transaction = {
      ...TRANSFER_TX,
      fromAccount: 'acc-archived-from',
      toAccount: 'acc-archived-to',
    };
    render(
      <EditTransactionModal transaction={archivedTransfer} onClose={jest.fn()} />,
    );

    const fromSelect = screen.getByLabelText('From Account') as HTMLSelectElement;
    const toSelect = screen.getByLabelText('To Account') as HTMLSelectElement;

    const fromOptions = Array.from(fromSelect.options).map((option) => option.textContent);
    expect(fromOptions).toContain('Old From (Archived)');
    expect(fromOptions).toContain('Old To (Archived)');
    expect(fromOptions).toContain('Cash');
    expect(fromOptions).not.toContain('Other Retired (Archived)');
    expect(fromOptions).not.toContain('Other Retired');

    const toOptions = Array.from(toSelect.options).map((option) => option.textContent);
    expect(toOptions).toContain('Old From (Archived)');
    expect(toOptions).toContain('Old To (Archived)');
    expect(toOptions).not.toContain('Other Retired (Archived)');

    expect(fromSelect.value).toBe('acc-archived-from');
    expect(toSelect.value).toBe('acc-archived-to');

    fireEvent.change(fromSelect, { target: { value: 'acc-cash' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(mockUpdateTransaction).toHaveBeenCalledTimes(1));
    expect(mockUpdateTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        fromAccount: 'acc-cash',
        toAccount: 'acc-archived-to',
      }),
    );
  });

  test('create mode offers active accounts only', () => {
    render(
      <EditTransactionModal transaction={null} mode="create" onClose={jest.fn()} />,
    );
    const fromSelect = screen.getByLabelText('From Account') as HTMLSelectElement;
    const labels = Array.from(fromSelect.options).map((option) => option.textContent);
    expect(labels).toEqual(
      expect.arrayContaining(['Cash', 'BPI', 'GCash']),
    );
    expect(labels.some((label) => label?.includes('Archived'))).toBe(false);
    expect(labels).not.toContain('Old From');
    expect(labels).not.toContain('Old To');
  });
});
