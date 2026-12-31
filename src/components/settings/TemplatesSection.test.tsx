import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TemplatesSection } from './TemplatesSection';
import type { Account, Category, TransactionTemplate } from '@/types';

let mockIsScopeVerified = true;
let mockHideAmounts = false;
let mockAuthState = 'disabled';
let mockUserId: string | null = null;
let mockAuthGeneration = 0;
const mockOpenQuickAdd = jest.fn();

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    state: mockAuthState,
    user: mockUserId ? { id: mockUserId } : null,
    authGeneration: mockAuthGeneration,
  }),
}));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({
    isScopeVerified: mockIsScopeVerified,
    hideAmounts: mockHideAmounts,
  }),
}));

jest.mock('@/context/QuickAddContext', () => ({
  useQuickAdd: () => ({
    openQuickAdd: mockOpenQuickAdd,
    closeQuickAdd: jest.fn(),
    isOpen: false,
    prefill: null,
  }),
}));

const ACCOUNTS: Account[] = [
  {
    id: 'acc-bank',
    name: 'BPI Checking',
    startingBalance: 1000,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acc-gcash',
    name: 'GCash Wallet',
    startingBalance: 500,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acc-old',
    name: 'Old GoTyme Wallet',
    startingBalance: 100,
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
];

const CATEGORIES: Category[] = [
  { id: 'cat-food', name: 'Food & Dining', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-util', name: 'Utilities', type: 'expense', createdAt: 1, updatedAt: 1 },
  { id: 'cat-transfer', name: 'Bank Transfer', type: 'transaction', createdAt: 1, updatedAt: 1 },
  { id: 'cat-salary', name: 'Salary', type: 'income', createdAt: 1, updatedAt: 1 },
  { id: 'cat-fees', name: 'Bank Fees', type: 'expense', createdAt: 1, updatedAt: 1 },
];

function makeTemplate(overrides: Partial<TransactionTemplate> = {}): TransactionTemplate {
  return {
    id: 'tpl-1',
    name: 'Morning Coffee',
    type: 'expense',
    entryKind: 'standard',
    amount: 180,
    category: 'Food & Dining',
    categoryId: 'cat-food',
    fromAccount: 'acc-gcash',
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

function renderSection(overrides: Partial<React.ComponentProps<typeof TemplatesSection>> = {}) {
  const handlers = {
    onAdd: jest.fn(async (input: Omit<TransactionTemplate, 'id' | 'createdAt' | 'updatedAt' | 'sortOrder'>) => ({
      ...input,
      id: 'tpl-new',
      sortOrder: 1000,
      createdAt: 1,
      updatedAt: 1,
    })),
    onUpdate: jest.fn(async (id: string, updates: Partial<TransactionTemplate>) => ({
      ...(overrides.templates?.[0] ?? makeTemplate()),
      ...updates,
      id,
    })),
    onDelete: jest.fn(async () => {}),
    onMoveTo: jest.fn(async () => {}),
  };
  const props: React.ComponentProps<typeof TemplatesSection> = {
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    templates: [makeTemplate()],
    onAdd: handlers.onAdd,
    onUpdate: handlers.onUpdate,
    onDelete: handlers.onDelete,
    onMoveTo: handlers.onMoveTo,
    ...overrides,
  };
  const view = render(<TemplatesSection {...props} />);
  return { ...view, ...handlers, props };
}

beforeEach(() => {
  mockIsScopeVerified = true;
  mockHideAmounts = false;
  mockAuthState = 'disabled';
  mockUserId = null;
  mockAuthGeneration = 0;
  mockOpenQuickAdd.mockClear();
});

describe('TemplatesSection', () => {
  test('renders semantic desktop table and mobile cards with empty state', () => {
    const { rerender } = renderSection();
    const section = screen.getByTestId('templates-section');
    const table = within(section).getByRole('table');
    expect(table.className).toContain('w-full');
    expect(table.className).not.toContain('min-w-[900px]');
    expect(within(table).getByRole('caption').textContent).toBe(
      'Quick Add transaction templates',
    );
    for (const header of ['Name', 'Type', 'Accounts & Category', 'Amount', 'Schedule', 'Actions']) {
      expect(within(table).getByRole('columnheader', { name: header })).toBeTruthy();
    }
    expect(section.textContent).toContain('Morning Coffee');

    rerender(
      <TemplatesSection
        accounts={ACCOUNTS}
        categories={CATEGORIES}
        templates={[]}
        onAdd={jest.fn()}
        onUpdate={jest.fn()}
        onDelete={jest.fn()}
        onMoveTo={jest.fn()}
      />,
    );
    expect(screen.getByText('No templates yet')).toBeTruthy();
    expect(screen.getByTestId('btn-new-template-empty')).toBeTruthy();
  });

  test('creates a transfer template with fee and schedule through the modal', async () => {
    const { onAdd } = renderSection({ templates: [] });
    fireEvent.click(screen.getByTestId('btn-new-template'));
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('max-h-[90dvh]');
    expect(dialog.className).toContain('flex-col');
    expect(dialog.className).toContain('overflow-hidden');

    fireEvent.change(screen.getByTestId('template-name-input'), {
      target: { value: 'GCash Top-Up' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Transfer' }));
    fireEvent.change(screen.getByTestId('template-amount-input'), {
      target: { value: '5000' },
    });
    fireEvent.change(screen.getByTestId('template-category-select'), {
      target: { value: 'Bank Transfer' },
    });
    fireEvent.change(screen.getByTestId('template-from-account-select'), {
      target: { value: 'acc-bank' },
    });
    fireEvent.change(screen.getByTestId('template-to-account-select'), {
      target: { value: 'acc-gcash' },
    });
    fireEvent.click(screen.getByTestId('template-fee-toggle'));
    fireEvent.change(screen.getByTestId('template-fee-amount-input'), {
      target: { value: '15' },
    });
    fireEvent.change(screen.getByTestId('template-fee-category-select'), {
      target: { value: 'Bank Fees' },
    });
    fireEvent.change(screen.getByTestId('template-description-input'), {
      target: { value: 'Wallet top-up' },
    });
    fireEvent.click(screen.getByTestId('template-schedule-toggle'));
    fireEvent.change(screen.getByTestId('template-day-select'), {
      target: { value: 'last' },
    });
    fireEvent.click(screen.getByTestId('btn-save-template-modal'));

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    const payload = onAdd.mock.calls[0][0];
    expect(payload).toMatchObject({
      name: 'GCash Top-Up',
      type: 'transaction',
      entryKind: 'standard',
      amount: 5000,
      category: 'Bank Transfer',
      categoryId: 'cat-transfer',
      fromAccount: 'acc-bank',
      toAccount: 'acc-gcash',
      description: 'Wallet top-up',
      feeAmount: 15,
      feeCategory: 'Bank Fees',
      feeCategoryId: 'cat-fees',
      schedule: expect.objectContaining({
        cadence: 'monthly',
        isLastDay: true,
        active: true,
      }),
    });
    expect(screen.queryByTestId('template-editor-modal')).toBeNull();
    expect(screen.getByTestId('templates-status').textContent).toContain(
      'Saved template',
    );
  });

  test('shows broken reference warnings and Use in Quick Add clears archived refs', () => {
    const broken = makeTemplate({
      id: 'tpl-broken',
      name: 'Archived Wallet Test',
      fromAccount: 'acc-old',
    });
    renderSection({ templates: [broken] });
    const section = screen.getByTestId('templates-section');
    expect(within(section).getAllByText('Account archived').length).toBeGreaterThan(0);
    expect(section.textContent).toContain('Edit template to pick an active account.');

    fireEvent.click(screen.getAllByRole('button', { name: 'Use in Quick Add' })[0]);
    expect(mockOpenQuickAdd).toHaveBeenCalledTimes(1);
    expect(mockOpenQuickAdd).toHaveBeenCalledWith(
      expect.objectContaining({ templateId: 'tpl-broken', fromAccount: undefined }),
    );
  });

  test('edits a template, preserving an archived account option labeled (Archived) until changed', async () => {
    const broken = makeTemplate({
      id: 'tpl-broken',
      name: 'Archived Wallet Test',
      fromAccount: 'acc-old',
    });
    const { onUpdate } = renderSection({ templates: [broken] });
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const select = screen.getByTestId('template-from-account-select') as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent)).toContain(
      'Old GoTyme Wallet (Archived)',
    );
    fireEvent.click(screen.getByTestId('btn-save-template-modal'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(onUpdate).not.toHaveBeenCalled();

    fireEvent.change(select, { target: { value: 'acc-bank' } });
    fireEvent.click(screen.getByTestId('btn-save-template-modal'));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    expect(onUpdate.mock.calls[0][1]).toMatchObject({ fromAccount: 'acc-bank' });
  });

  test('reorders with keyboard buttons and closes delete confirmation on scope transition', async () => {
    const { onMoveTo, onDelete, rerender, props } = renderSection({
      templates: [makeTemplate({ id: 'tpl-a', name: 'Alpha', sortOrder: 0 }), makeTemplate({ id: 'tpl-b', name: 'Beta', sortOrder: 1000 })],
    });
    const moveDown = screen.getAllByRole('button', { name: 'Move Alpha down' })[0];
    fireEvent.click(moveDown);
    expect(onMoveTo).toHaveBeenCalledWith('tpl-a', 1);

    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('Delete template “Alpha”?');
    expect(dialog.textContent).toContain(
      'This removes the Quick Add shortcut. Past transactions created from this template will not be affected.',
    );
    expect(document.activeElement).toBe(screen.getByTestId('confirm-dialog-cancel'));

    mockIsScopeVerified = false;
    rerender(<TemplatesSection {...props} />);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText('Read-only: local data is locked to another account.')).toBeTruthy();
  });

  test('focuses heading after deleting the last template', async () => {
    const { onDelete } = renderSection({ templates: [makeTemplate()] });
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith('tpl-1'));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Templates' }),
      ),
    );
  });

  test('supports selecting and saving monthly day 31 and documents clamping', async () => {
    const { onAdd } = renderSection({ templates: [] });
    fireEvent.click(screen.getByTestId('btn-new-template'));
    fireEvent.click(screen.getByTestId('template-schedule-toggle'));
    expect(
      screen.getByText(/Days 29–31 and Last day clamp to the end of shorter months/),
    ).toBeTruthy();
    const daySelect = screen.getByTestId('template-day-select') as HTMLSelectElement;
    expect(Array.from(daySelect.options).map((option) => option.value)).toEqual([
      ...Array.from({ length: 31 }, (_, index) => String(index + 1)),
      'last',
    ]);

    fireEvent.change(screen.getByTestId('template-name-input'), {
      target: { value: 'Rent' },
    });
    fireEvent.change(screen.getByTestId('template-category-select'), {
      target: { value: 'Utilities' },
    });
    fireEvent.change(screen.getByTestId('template-from-account-select'), {
      target: { value: 'acc-bank' },
    });
    fireEvent.change(daySelect, { target: { value: '31' } });
    fireEvent.click(screen.getByTestId('btn-save-template-modal'));

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0]).toMatchObject({
      name: 'Rent',
      schedule: expect.objectContaining({
        cadence: 'monthly',
        dayOfMonth: 31,
        isLastDay: false,
      }),
    });
  });

  test('shows category-specific and combined broken reference hints', () => {
    renderSection({
      templates: [
        makeTemplate({
          id: 'tpl-cat-only',
          name: 'Missing Category Only',
          category: 'Ghost Category',
          categoryId: null,
          fromAccount: 'acc-bank',
        }),
        makeTemplate({
          id: 'tpl-both-broken',
          name: 'Both Broken',
          category: 'Ghost Category',
          categoryId: null,
          fromAccount: 'acc-old',
        }),
      ],
    });
    expect(
      screen.getAllByText('Edit template to pick an active category.').length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText('Edit template to pick an active account or category.').length,
    ).toBeGreaterThan(0);
  });

  test('clears the open editor on auth scope transition', () => {
    const { rerender, props } = renderSection();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    expect(screen.getByTestId('template-editor-modal')).toBeTruthy();

    mockAuthState = 'authenticated';
    mockUserId = 'user-2';
    mockAuthGeneration = 1;
    mockIsScopeVerified = false;
    rerender(<TemplatesSection {...props} />);

    expect(screen.queryByTestId('template-editor-modal')).toBeNull();
    expect(screen.getByTestId('templates-readonly-banner')).toBeTruthy();
  });

  test('clears previous owner status text and ignores late save completion on scope transition', async () => {
    let resolveUpdate: (value: TransactionTemplate) => void = () => {};
    const onUpdate = jest.fn(
      () =>
        new Promise<TransactionTemplate>((resolve) => {
          resolveUpdate = resolve;
        }),
    );
    const { rerender, props } = renderSection({ onUpdate });
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    fireEvent.click(screen.getByTestId('btn-save-template-modal'));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));

    mockAuthState = 'authenticated';
    mockUserId = 'user-2';
    mockAuthGeneration = 1;
    mockIsScopeVerified = false;
    rerender(<TemplatesSection {...props} />);
    expect(screen.getByTestId('templates-status').textContent).toBe('');

    resolveUpdate(makeTemplate({ name: 'Owner A Secret' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByTestId('templates-status').textContent).toBe('');
  });

  test('clears saved-template status on auth scope transition', async () => {
    const { rerender, props } = renderSection();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    fireEvent.click(screen.getByTestId('btn-save-template-modal'));
    await waitFor(() =>
      expect(screen.getByTestId('templates-status').textContent).toContain(
        'Updated template',
      ),
    );

    mockAuthState = 'authenticated';
    mockUserId = 'user-2';
    mockAuthGeneration = 1;
    mockIsScopeVerified = false;
    rerender(<TemplatesSection {...props} />);
    expect(screen.getByTestId('templates-status').textContent).toBe('');
  });

  test('clears action errors on auth scope transition', async () => {
    const { rerender, props, onMoveTo } = renderSection({
      templates: [
        makeTemplate({ id: 'tpl-a', name: 'Alpha', sortOrder: 0 }),
        makeTemplate({ id: 'tpl-b', name: 'Beta', sortOrder: 1000 }),
      ],
    });
    onMoveTo.mockRejectedValueOnce(new Error('Move failed'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Move Alpha down' })[0]);
    expect((await screen.findByRole('alert')).textContent).toContain('Move failed');

    mockAuthGeneration = 1;
    rerender(<TemplatesSection {...props} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('late delete resolve after scope transition clears lock and ignores stale status', async () => {
    let resolveDelete: () => void = () => {};
    const onDelete = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveDelete = resolve;
          }),
      )
      .mockImplementationOnce(async () => {});
    const { rerender, props } = renderSection({ onDelete });
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
    const confirm = screen.getByTestId('confirm-dialog-confirm') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect((screen.getByTestId('confirm-dialog-cancel') as HTMLButtonElement).disabled).toBe(true);

    mockAuthState = 'authenticated';
    mockUserId = 'user-2';
    mockAuthGeneration = 1;
    mockIsScopeVerified = true;
    rerender(<TemplatesSection {...props} />);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByTestId('templates-status').textContent).toBe('');

    resolveDelete();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByTestId('templates-status').textContent).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getByTestId('templates-status').textContent).toContain(
        'Deleted template',
      ),
    );
  });

  test('late delete rejection after scope transition is ignored', async () => {
    let rejectDelete: (error: Error) => void = () => {};
    const onDelete = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectDelete = reject;
        }),
    );
    const { rerender, props } = renderSection({ onDelete });
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
    expect((screen.getByTestId('confirm-dialog-confirm') as HTMLButtonElement).disabled).toBe(true);

    mockAuthState = 'authenticated';
    mockUserId = 'user-2';
    mockAuthGeneration = 1;
    mockIsScopeVerified = false;
    rerender(<TemplatesSection {...props} />);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    rejectDelete(new Error('Delete failed for old owner'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('templates-status').textContent).toBe('');
  });

  test('late move rejection after scope transition is ignored', async () => {
    let rejectMove: (error: Error) => void = () => {};
    const onMoveTo = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectMove = reject;
        }),
    );
    const { rerender, props } = renderSection({
      templates: [
        makeTemplate({ id: 'tpl-a', name: 'Alpha', sortOrder: 0 }),
        makeTemplate({ id: 'tpl-b', name: 'Beta', sortOrder: 1000 }),
      ],
      onMoveTo,
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Move Alpha down' })[0]);
    await waitFor(() => expect(onMoveTo).toHaveBeenCalledTimes(1));

    mockAuthGeneration = 1;
    rerender(<TemplatesSection {...props} />);
    rejectMove(new Error('Move failed for old owner'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('masks template default/fee amount inputs under hideAmounts with focus reveal and saves raw drafts', async () => {
    mockHideAmounts = true;
    const { onAdd } = renderSection({ templates: [] });
    fireEvent.click(screen.getByTestId('btn-new-template'));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(screen.getByTestId('template-name-input'), {
      target: { value: 'Masked Coffee' },
    });
    const amountInput = screen.getByTestId('template-amount-input') as HTMLInputElement;
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');
    fireEvent.focus(amountInput);
    expect(amountInput.placeholder).toBe('Optional');
    fireEvent.change(amountInput, { target: { value: '180' } });
    expect(amountInput.value).toBe('180');
    fireEvent.blur(amountInput);
    expect(amountInput.value).toBe('');
    expect(amountInput.placeholder).toBe('****');

    fireEvent.change(screen.getByTestId('template-category-select'), {
      target: { value: 'Food & Dining' },
    });
    fireEvent.change(screen.getByTestId('template-from-account-select'), {
      target: { value: 'acc-gcash' },
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Transfer' }));
    fireEvent.click(screen.getByTestId('template-fee-toggle'));
    const feeInput = screen.getByTestId('template-fee-amount-input') as HTMLInputElement;
    expect(feeInput.value).toBe('');
    expect(feeInput.placeholder).toBe('****');
    fireEvent.focus(feeInput);
    fireEvent.change(feeInput, { target: { value: '15' } });
    fireEvent.blur(feeInput);
    expect(feeInput.value).toBe('');

    fireEvent.change(screen.getByTestId('template-category-select'), {
      target: { value: 'Bank Transfer' },
    });
    fireEvent.change(screen.getByTestId('template-from-account-select'), {
      target: { value: 'acc-bank' },
    });
    fireEvent.change(screen.getByTestId('template-to-account-select'), {
      target: { value: 'acc-gcash' },
    });
    fireEvent.click(screen.getByTestId('btn-save-template-modal'));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0]).toMatchObject({
      name: 'Masked Coffee',
      amount: 180,
      feeAmount: 15,
    });
  });

  test('uses Expense/Income/Transfer labels for badges and modal type options with Refund badge handling', () => {
    renderSection({
      templates: [
        makeTemplate({ id: 'tpl-expense', name: 'Coffee', type: 'expense', entryKind: 'standard' }),
        makeTemplate({
          id: 'tpl-income',
          name: 'Payday',
          type: 'income',
          entryKind: 'standard',
          category: 'Salary',
          categoryId: 'cat-salary',
          fromAccount: null,
          toAccount: 'acc-bank',
        }),
        makeTemplate({
          id: 'tpl-refund',
          name: 'Reimbursement',
          type: 'expense',
          entryKind: 'refund',
          category: 'Food & Dining',
          fromAccount: null,
          toAccount: 'acc-bank',
        }),
        makeTemplate({
          id: 'tpl-transfer',
          name: 'Move Money',
          type: 'transaction',
          entryKind: 'standard',
          category: 'Bank Transfer',
          categoryId: 'cat-transfer',
          toAccount: 'acc-gcash',
        }),
      ],
    });
    const section = screen.getByTestId('templates-section');
    const rowExpense = within(section).getByTestId('template-row-tpl-expense');
    const rowIncome = within(section).getByTestId('template-row-tpl-income');
    const rowRefund = within(section).getByTestId('template-row-tpl-refund');
    const rowTransfer = within(section).getByTestId('template-row-tpl-transfer');
    expect(rowExpense.textContent).toContain('Expense');
    expect(rowExpense.textContent).not.toMatch(/Outflow|Inflow/);
    expect(rowIncome.textContent).toContain('Income');
    expect(rowIncome.textContent).not.toMatch(/Outflow|Inflow/);
    expect(rowRefund.textContent).toContain('Refund');
    expect(rowTransfer.textContent).toContain('Transfer');

    const cardExpense = screen.getByTestId('template-card-tpl-expense');
    expect(cardExpense.textContent).toContain('Expense');
    expect(cardExpense.textContent).not.toMatch(/Outflow|Inflow/);

    fireEvent.click(screen.getByTestId('btn-new-template'));
    const dialog = screen.getByRole('dialog');
    const typeGroup = within(dialog).getByRole('group', { name: 'Template type' });
    for (const label of ['Expense', 'Income', 'Transfer']) {
      expect(within(typeGroup).getByRole('button', { name: label })).toBeTruthy();
    }
    expect(within(typeGroup).queryByRole('button', { name: /Outflow|Inflow/ })).toBeNull();
  });

  test('masks amounts and fee figures with hideAmounts and disables controls when locked', () => {
    mockHideAmounts = true;
    mockIsScopeVerified = false;
    renderSection({
      templates: [
        makeTemplate({
          feeAmount: 15,
          feeCategory: 'Bank Fees',
          type: 'transaction',
          category: 'Bank Transfer',
          fromAccount: 'acc-bank',
          toAccount: 'acc-gcash',
        } as Partial<TransactionTemplate>),
      ],
    });
    const section = screen.getByTestId('templates-section');
    expect(section.textContent).toContain('****');
    expect(/\u20b1\s?\d/.test(section.textContent ?? '')).toBe(false);
    expect(section.textContent).not.toContain('₱15.00');
    const newButton = screen.getByTestId('btn-new-template') as HTMLButtonElement;
    expect(newButton.disabled).toBe(true);
    expect(newButton.className).toContain('disabled:bg-[var(--surface-disabled)]');
    expect(newButton.className).toContain('disabled:text-[var(--ink-disabled)]');
    for (const button of screen.getAllByRole('button', { name: /Use in Quick Add|Edit|Delete/ })) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
    expect(screen.getByTestId('templates-readonly-banner').textContent).toContain(
      'Read-only: local data is locked to another account.',
    );
  });
});
