import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { Account, InstallmentBill } from '@/types';
import { summarizeInstallmentBills } from '@/lib/payout-plan';
import type { DerivedDueSuggestion } from '@/lib/due-suggestions';
import { getToday } from '@/lib/utils';
import { InstallmentBillsPanel } from './InstallmentBillsPanel';

const mockOpenQuickAdd = jest.fn();

jest.mock('@/context/QuickAddContext', () => ({
  useQuickAdd: () => ({
    openQuickAdd: mockOpenQuickAdd,
    closeQuickAdd: jest.fn(),
    isOpen: false,
    prefill: null,
  }),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    children,
    href,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const NOW = 1_700_000_000_000;

const CARD_ACCOUNT: Account = {
  id: 'acct-card',
  name: 'BPI Credit Card',
  startingBalance: -1000,
  sortOrder: 0,
  accountClass: 'liability',
  accountType: 'credit_card',
  includeInSpendableTotal: false,
  creditLimit: 50000,
  statementDay: 5,
  paymentDueDay: 20,
  rollupGroup: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const BNPL_ACCOUNT: Account = {
  id: 'acct-bnpl',
  name: 'SPayLater',
  startingBalance: 0,
  sortOrder: 1,
  accountClass: 'liability',
  accountType: 'bnpl',
  includeInSpendableTotal: false,
  creditLimit: 10000,
  statementDay: 10,
  paymentDueDay: 15,
  rollupGroup: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const SAVINGS_ACCOUNT: Account = {
  id: 'acct-savings',
  name: 'BPI Savings',
  startingBalance: 5000,
  sortOrder: 2,
  accountClass: 'asset',
  accountType: 'savings',
  includeInSpendableTotal: false,
  creditLimit: null,
  statementDay: null,
  paymentDueDay: null,
  rollupGroup: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const PHONE_BILL: InstallmentBill = {
  id: 'bill-phone',
  accountId: CARD_ACCOUNT.id,
  billingDay: 5,
  purchaseDate: '2026-11-01',
  product: 'Phone 0% Installment',
  totalAmount: 24000,
  paidTerms: 3,
  totalTerms: 24,
  monthlyBill: 1000,
  sharedSplitRatio: 1,
  active: true,
  notes: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const GROCERIES_BILL: InstallmentBill = {
  id: 'bill-groceries',
  accountId: BNPL_ACCOUNT.id,
  billingDay: 10,
  purchaseDate: '2026-12-01',
  product: 'SPayLater Groceries',
  totalAmount: 3000,
  paidTerms: 0,
  totalTerms: null,
  monthlyBill: 500,
  sharedSplitRatio: 0.5,
  active: true,
  notes: 'Weekly grocery run',
  createdAt: NOW,
  updatedAt: NOW,
};

const TABLET_BILL: InstallmentBill = {
  id: 'bill-tablet',
  accountId: CARD_ACCOUNT.id,
  billingDay: 5,
  purchaseDate: '2026-08-10',
  product: 'Tablet',
  totalAmount: 1800,
  paidTerms: 1,
  totalTerms: 6,
  monthlyBill: 300,
  sharedSplitRatio: 1,
  active: false,
  notes: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const HEADPHONES_BILL: InstallmentBill = {
  id: 'bill-headphones',
  accountId: CARD_ACCOUNT.id,
  billingDay: 5,
  purchaseDate: '2025-12-01',
  product: 'Headphones',
  totalAmount: 1200,
  paidTerms: 6,
  totalTerms: 6,
  monthlyBill: 200,
  sharedSplitRatio: 1,
  active: false,
  notes: null,
  createdAt: NOW,
  updatedAt: NOW,
};

function makeHandlers() {
  return {
    onAddBill: jest.fn().mockResolvedValue(undefined),
    onUpdateBill: jest.fn().mockResolvedValue(undefined),
    onDeleteBill: jest.fn().mockResolvedValue(undefined),
    onMarkTermPaid: jest.fn().mockResolvedValue(undefined),
  };
}

function renderPanel(
  overrides: Partial<React.ComponentProps<typeof InstallmentBillsPanel>> = {},
) {
  const bills = overrides.bills ?? [PHONE_BILL, GROCERIES_BILL];
  const accounts = overrides.accounts ?? [CARD_ACCOUNT, BNPL_ACCOUNT];
  const handlers = makeHandlers();
  const props = {
    accounts,
    bills,
    summary: summarizeInstallmentBills(bills),
    onAddBill: handlers.onAddBill,
    onUpdateBill: handlers.onUpdateBill,
    onDeleteBill: handlers.onDeleteBill,
    onMarkTermPaid: handlers.onMarkTermPaid,
    ...overrides,
  };
  const view = render(<InstallmentBillsPanel {...props} />);
  return { ...view, ...handlers, accounts, bills };
}

describe('InstallmentBillsPanel', () => {
  beforeEach(() => {
    mockOpenQuickAdd.mockClear();
  });

  afterEach(() => {
    cleanup();
    document.body.style.overflow = '';
    jest.restoreAllMocks();
  });

  it('groups bills by liability account with ordinal billing days, term badges, and per-account totals', () => {
    renderPanel({
      accounts: [CARD_ACCOUNT, BNPL_ACCOUNT],
      bills: [
        PHONE_BILL,
        GROCERIES_BILL,
        TABLET_BILL,
        HEADPHONES_BILL,
      ],
    });

    const panel = screen.getByTestId('installment-bills-panel');
    expect(panel).toBeTruthy();
    expect(panel.getAttribute('aria-label')).toBe('Installment Bills');
    expect(within(panel).getByRole('heading', { name: 'Installment Bills' })).toBeTruthy();
    expect(within(panel).getByText('Your Monthly Share')).toBeTruthy();
    expect(within(panel).getByText('Shared Monthly Total')).toBeTruthy();

    // Combined KPI strip: active bills only (phone 1000 + groceries 500)
    expect(screen.getByTestId('combined-monthly-total').textContent).toContain(
      '₱1,500.00',
    );
    expect(screen.getByTestId('combined-half-total').textContent).toContain(
      '₱750.00',
    );
    // Weighted shared: phone 1000 + groceries (500 * 0.5 = 250) = 1250
    expect(screen.getByTestId('combined-shared-total').textContent).toContain(
      '₱1,250.00',
    );

    // Card group
    const cardGroup = screen.getByTestId('account-bills-group-acct-card');
    expect(cardGroup.textContent).toContain('BPI Credit Card');
    expect(cardGroup.textContent).toContain('Credit Card');
    expect(cardGroup.textContent).toContain('Every 5th');
    expect(cardGroup.textContent).toContain('Phone 0% Installment');
    expect(cardGroup.textContent).toContain('3/24');
    expect(cardGroup.textContent).toContain('21 left');
    expect(cardGroup.textContent).toContain('₱1,000.00');

    // Per-account footer: monthly 1000, half 500, weekly 250
    expect(cardGroup.textContent).toContain('Account Monthly Total');
    expect(cardGroup.textContent).toContain('Half (50%)');
    expect(cardGroup.textContent).toContain('Weekly Set-Aside (÷4)');
    expect(
      screen.getByTestId('account-monthly-total-acct-card').textContent,
    ).toContain('₱1,000.00');
    expect(
      screen.getByTestId('account-half-total-acct-card').textContent,
    ).toContain('₱500.00');
    expect(
      screen.getByTestId('account-weekly-sinking-acct-card').textContent,
    ).toContain('₱250.00');
    expect(
      screen.getByTestId('account-weekly-sinking-acct-card').textContent,
    ).toContain('÷4');

    // Desktop table headers
    const table = within(cardGroup).getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Date' })).toBeTruthy();
    expect(
      within(table).getByRole('columnheader', { name: 'Product' }),
    ).toBeTruthy();
    expect(
      within(table).getByRole('columnheader', { name: 'Total Amount' }),
    ).toBeTruthy();
    expect(
      within(table).getByRole('columnheader', { name: 'Term' }),
    ).toBeTruthy();
    expect(
      within(table).getByRole('columnheader', { name: 'Monthly Bill' }),
    ).toBeTruthy();
    expect(
      within(table).getByRole('columnheader', { name: 'Actions' }),
    ).toBeTruthy();

    // BNPL group: Every 10th, recurring term, weekly 125
    const phoneActionRow = screen.getByTestId('btn-mark-term-paid-bill-phone').parentElement!;
    expect(phoneActionRow.className).toContain('gap-2');
    for (const testId of [
      'btn-mark-term-paid-bill-phone',
      'btn-toggle-active-bill-phone',
      'btn-edit-bill-bill-phone',
      'btn-delete-bill-bill-phone',
    ]) {
      const button = screen.getByTestId(testId);
      expect(button.className).toContain('min-h-11');
      expect(button.className).toContain('lg:min-h-9');
    }

    const bnplGroup = screen.getByTestId('account-bills-group-acct-bnpl');
    expect(bnplGroup.textContent).toContain('SPayLater');
    expect(bnplGroup.textContent).toContain('BNPL');
    expect(bnplGroup.textContent).toContain('Every 10th');
    expect(bnplGroup.textContent).toContain('SPayLater Groceries');
    expect(bnplGroup.textContent).toContain('Recurring');
    expect(
      screen.getByTestId('account-weekly-sinking-acct-bnpl').textContent,
    ).toContain('₱125.00');
    expect(bnplGroup.textContent).toContain('50%');
  });

  it('falls back to Unknown Account for missing accounts and formats 11th/12th/13th ordinals', () => {
    const orphanBill: InstallmentBill = {
      ...PHONE_BILL,
      id: 'bill-orphan',
      accountId: 'acct-missing',
      billingDay: 11,
      monthlyBill: 400,
      product: 'Orphan Bill',
    };
    renderPanel({
      accounts: [],
      bills: [orphanBill],
      summary: summarizeInstallmentBills([orphanBill]),
    });
    const group = screen.getByTestId('account-bills-group-acct-missing');
    expect(group.textContent).toContain('Unknown Account');
    expect(group.textContent).toContain('Every 11th');
    expect(group.textContent).toContain('Orphan Bill');
  });

  it('invokes onMarkTermPaid for "+1 Paid" and shows Paid Off for completed terms', async () => {
    const { onMarkTermPaid } = renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL, TABLET_BILL, HEADPHONES_BILL],
    });

    const phonePaidButton = screen.getByTestId(
      'btn-mark-term-paid-bill-phone',
    ) as HTMLButtonElement;
    expect(phonePaidButton.disabled).toBe(false);
    fireEvent.click(phonePaidButton);
    expect(onMarkTermPaid).toHaveBeenCalledTimes(1);
    expect(onMarkTermPaid).toHaveBeenCalledWith('bill-phone');
    await waitFor(() =>
      expect(
        (screen.getByTestId('btn-mark-term-paid-bill-phone') as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );

    // Completed/inactive bills are revealed by the filter toggle and show Paid Off.
    expect(screen.queryByText('Headphones')).toBeNull();
    fireEvent.click(screen.getByTestId('btn-toggle-inactive-bills'));
    const cardGroup = screen.getByTestId('account-bills-group-acct-card');
    expect(cardGroup.textContent).toContain('Headphones');
    expect(cardGroup.textContent).toContain('Paid Off');
    expect(cardGroup.textContent).toContain('6/6');

    const completedPaidButton = screen.getByTestId(
      'btn-mark-term-paid-bill-headphones',
    ) as HTMLButtonElement;
    expect(completedPaidButton.disabled).toBe(true);
  });

  it('filters inactive bills and toggles Active via onUpdateBill', async () => {
    const { onUpdateBill, onDeleteBill } = renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL, TABLET_BILL, HEADPHONES_BILL],
    });

    const toggle = screen.getByTestId('btn-toggle-inactive-bills');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByText('Tablet')).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Tablet')).toBeTruthy();
    // Inactive bills keep the Inactive badge/tokens but never dim the whole row/card.
    const inactiveBill =
      screen.queryByTestId('bill-row-bill-headphones') ??
      screen.getByTestId('bill-card-bill-headphones');
    expect(inactiveBill.className).not.toContain('opacity-60');
    expect(within(inactiveBill).getByText('Inactive')).toBeTruthy();

    // Paused bill shows Resume and calls onUpdateBill with active: true
    const tabletToggle = screen.getByTestId(
      'btn-toggle-active-bill-tablet',
    ) as HTMLButtonElement;
    expect(tabletToggle.textContent).toBe('Resume');
    fireEvent.click(tabletToggle);
    expect(onUpdateBill).toHaveBeenCalledWith('bill-tablet', { active: true });
    await waitFor(() =>
      expect(
        (screen.getByTestId('btn-toggle-active-bill-tablet') as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );

    // Active bill shows Pause and calls onUpdateBill with active: false
    const phoneToggle = screen.getByTestId(
      'btn-toggle-active-bill-phone',
    ) as HTMLButtonElement;
    expect(phoneToggle.textContent).toBe('Pause');
    fireEvent.click(phoneToggle);
    expect(onUpdateBill).toHaveBeenCalledWith('bill-phone', {
      active: false,
    });
    await waitFor(() =>
      expect(
        (screen.getByTestId('btn-toggle-active-bill-phone') as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );

    // Delete uses an inline Confirm / Cancel pair (no blocking window.confirm)
    fireEvent.click(screen.getByTestId('btn-delete-bill-bill-phone'));
    expect(onDeleteBill).not.toHaveBeenCalled();
    expect(screen.getByTestId('btn-confirm-delete-bill-bill-phone')).toBeTruthy();
    expect(screen.getByTestId('btn-cancel-delete-bill-bill-phone')).toBeTruthy();
    fireEvent.click(screen.getByTestId('btn-confirm-delete-bill-bill-phone'));
    expect(onDeleteBill).toHaveBeenCalledWith('bill-phone');
    await waitFor(() =>
      expect(
        (screen.getByTestId('btn-delete-bill-bill-phone') as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
  });

  it('inline delete confirm focuses Cancel first and restores focus to Delete on cancel', async () => {
    renderPanel({ accounts: [CARD_ACCOUNT], bills: [PHONE_BILL] });
    const deleteButton = screen.getByTestId(
      'btn-delete-bill-bill-phone',
    ) as HTMLButtonElement;
    deleteButton.focus();
    fireEvent.click(deleteButton);

    const cancelButton = screen.getByTestId(
      'btn-cancel-delete-bill-bill-phone',
    ) as HTMLButtonElement;
    const confirmButton = screen.getByTestId(
      'btn-confirm-delete-bill-bill-phone',
    ) as HTMLButtonElement;
    expect(document.activeElement).toBe(cancelButton);
    expect(
      cancelButton.compareDocumentPosition(confirmButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    fireEvent.click(cancelButton);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByTestId('btn-delete-bill-bill-phone'),
      ),
    );
  });

  it('creates a new bill through InstallmentBillModal and auto-fills billingDay from statementDay', async () => {
    const { onAddBill } = renderPanel({
      accounts: [CARD_ACCOUNT, BNPL_ACCOUNT],
      bills: [],
    });

    // Empty state CTA + add button
    expect(screen.getByText('No installment bills yet')).toBeTruthy();
    expect(screen.getByTestId('btn-add-first-bill').textContent).toContain(
      '+ Add First Installment Bill',
    );

    fireEvent.click(screen.getByTestId('btn-add-bill'));
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.className).toContain('overscroll-contain');
    expect(document.body.style.overflow).toBe('hidden');
    const closeModalButton = within(dialog).getByRole('button', { name: 'Close' });
    expect(closeModalButton.className).toContain('h-11 w-11');
    expect(document.activeElement).toBe(screen.getByLabelText(/liability account/i));

    const billingDayInput = screen.getByLabelText(
      /billing day/i,
    ) as HTMLInputElement;
    expect(billingDayInput.value).toBe('5');

    // Selector lists liability accounts and shows a type pill
    expect(screen.getByTestId('selected-account-type-pill').textContent).toBe(
      'Credit Card',
    );
    expect(
      screen.queryByRole('option', { name: /BPI Savings/ }),
    ).toBeNull();

    fireEvent.change(screen.getByLabelText(/product/i), {
      target: { value: 'Phone 0% Installment' },
    });
    fireEvent.change(screen.getByLabelText(/monthly bill/i), {
      target: { value: '1000' },
    });
    fireEvent.change(screen.getByLabelText(/total amount/i), {
      target: { value: '24000' },
    });
    fireEvent.change(screen.getByLabelText(/total terms/i), {
      target: { value: '24' },
    });

    // Preview appears for total amount ÷ total terms
    expect(screen.getByTestId('installment-monthly-preview').textContent).toContain(
      '₱1,000.00',
    );

    fireEvent.click(screen.getByRole('button', { name: '50% (Half)' }));
    expect(
      screen
        .getByRole('button', { name: '50% (Half)' })
        .getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Add Bill' }));

    await waitFor(() => expect(onAddBill).toHaveBeenCalledTimes(1));
    expect(onAddBill).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acct-card',
        billingDay: 5,
        product: 'Phone 0% Installment',
        monthlyBill: 1000,
        totalAmount: 24000,
        paidTerms: 0,
        totalTerms: 24,
        sharedSplitRatio: 0.5,
        active: true,
        notes: null,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.style.overflow).toBe('');
  });

  it('auto-fills billingDay from paymentDueDay and falls back to all accounts with Settings note when no liability accounts exist', () => {
    const paymentDueOnlyAccount: Account = {
      ...BNPL_ACCOUNT,
      id: 'acct-bnpl-due',
      name: 'BillEase',
      statementDay: null,
      paymentDueDay: 12,
    };
    renderPanel({
      accounts: [SAVINGS_ACCOUNT, paymentDueOnlyAccount],
      bills: [],
    });

    // Panel empty state notes missing liability? (paymentDueOnly is liability) —
    // build a truly liability-free render below for the note.
    fireEvent.click(screen.getByTestId('btn-add-bill'));
    expect(
      (screen.getByLabelText(/billing day/i) as HTMLInputElement).value,
    ).toBe('12');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();

    renderPanel({
      accounts: [SAVINGS_ACCOUNT],
      bills: [],
    });
    expect(screen.getByTestId('empty-no-liability-note').textContent).toMatch(
      /liability account/i,
    );
    const settingsLink = within(
      screen.getByTestId('empty-no-liability-note'),
    ).getByRole('link');
    expect(settingsLink.getAttribute('href')).toBe('/settings?section=accounts');

    fireEvent.click(screen.getByTestId('btn-add-bill'));
    expect(screen.getByTestId('modal-no-liability-note').textContent).toMatch(
      /No liability accounts yet/i,
    );
    expect(
      screen.getByRole('option', { name: /BPI Savings/ }),
    ).toBeTruthy();
  });

  it('offers only active liability accounts for new bills and active fallback accounts when none are liabilities', () => {
    const archivedCard: Account = { ...CARD_ACCOUNT, id: 'acct-old-card', name: 'Old Card', archived: true };
    const archivedSavings: Account = {
      ...SAVINGS_ACCOUNT,
      id: 'acct-old-savings',
      name: 'Old Savings',
      archived: true,
    };
    renderPanel({
      accounts: [CARD_ACCOUNT, archivedCard, SAVINGS_ACCOUNT, archivedSavings],
      bills: [],
    });

    fireEvent.click(screen.getByTestId('btn-add-bill'));
    const select = screen.getByLabelText(/liability account/i) as HTMLSelectElement;
    const labels = Array.from(select.options).map((option) => option.textContent);
    expect(labels).toEqual(
      expect.arrayContaining(['BPI Credit Card — Credit Card']),
    );
    expect(labels.some((label) => label?.includes('Old Card'))).toBe(false);
    expect(labels.some((label) => label?.includes('Old Savings'))).toBe(false);
    expect(labels.some((label) => label?.includes('BPI Savings'))).toBe(false);
    fireEvent.keyDown(document, { key: 'Escape' });

    cleanup();
    renderPanel({
      accounts: [SAVINGS_ACCOUNT, archivedCard, archivedSavings],
      bills: [],
    });
    fireEvent.click(screen.getByTestId('btn-add-bill'));
    const fallbackSelect = screen.getByLabelText(/liability account/i) as HTMLSelectElement;
    const fallbackLabels = Array.from(fallbackSelect.options).map(
      (option) => option.textContent,
    );
    expect(fallbackLabels).toEqual(
      expect.arrayContaining(['BPI Savings — Savings']),
    );
    expect(fallbackLabels.some((label) => label?.includes('Old Card'))).toBe(false);
    expect(fallbackLabels.some((label) => label?.includes('Old Savings'))).toBe(
      false,
    );
  });

  it('preserves an archived account on an existing bill without the fallback warning and saves it unchanged', async () => {
    const archivedCard: Account = {
      ...CARD_ACCOUNT,
      archived: true,
    };
    const { onUpdateBill } = renderPanel({
      accounts: [archivedCard],
      bills: [PHONE_BILL],
    });

    fireEvent.click(screen.getByTestId('btn-edit-bill-bill-phone'));
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).queryByTestId('modal-no-liability-note'),
    ).toBeNull();

    const select = within(dialog).getByLabelText(
      /liability account/i,
    ) as HTMLSelectElement;
    expect(select.value).toBe(archivedCard.id);
    const selectedOption = select.options[select.selectedIndex];
    expect(selectedOption.textContent).toContain('BPI Credit Card (Archived)');
    expect(selectedOption.textContent).toContain('Credit Card');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(onUpdateBill).toHaveBeenCalledTimes(1));
    expect(onUpdateBill).toHaveBeenCalledWith(
      'bill-phone',
      expect.objectContaining({ accountId: archivedCard.id }),
    );
  });

  it('surfaces validation errors for invalid billingDay and paidTerms > totalTerms', () => {
    const { onAddBill } = renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [],
    });

    fireEvent.click(screen.getByTestId('btn-add-bill'));
    fireEvent.change(screen.getByLabelText(/billing day/i), {
      target: { value: '29' },
    });
    fireEvent.change(screen.getByLabelText(/product/i), {
      target: { value: 'Bad Bill' },
    });
    fireEvent.change(screen.getByLabelText(/monthly bill/i), {
      target: { value: '100' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Bill' }));

    expect(screen.getByRole('alert').textContent).toMatch(
      /Billing day must be an integer between 1 and 28/i,
    );
    expect(onAddBill).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/billing day/i), {
      target: { value: '5' },
    });
    fireEvent.change(screen.getByLabelText(/paid terms/i), {
      target: { value: '5' },
    });
    fireEvent.change(screen.getByLabelText(/total terms/i), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Bill' }));

    expect(screen.getByRole('alert').textContent).toMatch(
      /Paid terms cannot exceed total terms/i,
    );
    expect(onAddBill).not.toHaveBeenCalled();
  });

  it('opens the edit modal prefilled and saves updates through onUpdateBill', async () => {
    const { onUpdateBill } = renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL],
    });

    fireEvent.click(screen.getByTestId('btn-edit-bill-bill-phone'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Edit Installment Bill')).toBeTruthy();
    expect(
      (within(dialog).getByLabelText(/product/i) as HTMLInputElement).value,
    ).toBe('Phone 0% Installment');
    expect(
      (within(dialog).getByLabelText(/billing day/i) as HTMLInputElement).value,
    ).toBe('5');

    fireEvent.change(within(dialog).getByLabelText(/monthly bill/i), {
      target: { value: '1200' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(onUpdateBill).toHaveBeenCalledTimes(1));
    expect(onUpdateBill).toHaveBeenCalledWith(
      'bill-phone',
      expect.objectContaining({
        monthlyBill: 1200,
        product: 'Phone 0% Installment',
      }),
    );
  });

  it('prevents duplicate +1 Paid writes while a bill mutation is pending', async () => {
    const { onMarkTermPaid } = renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL, GROCERIES_BILL],
    });
    let resolvePaid: (() => void) | undefined;
    onMarkTermPaid.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvePaid = resolve;
        }),
    );

    const paidButton = screen.getByTestId(
      'btn-mark-term-paid-bill-phone',
    ) as HTMLButtonElement;
    fireEvent.click(paidButton);
    fireEvent.click(paidButton);

    expect(onMarkTermPaid).toHaveBeenCalledTimes(1);
    expect(onMarkTermPaid).toHaveBeenCalledWith('bill-phone');
    expect(
      (screen.getByTestId('btn-mark-term-paid-bill-phone') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('btn-toggle-active-bill-phone') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('btn-edit-bill-bill-phone') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('btn-delete-bill-bill-phone') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    // Another bill is not blocked by the pending bill's mutation.
    expect(
      (screen.getByTestId('btn-mark-term-paid-bill-groceries') as HTMLButtonElement)
        .disabled,
    ).toBe(false);

    resolvePaid?.();
    await waitFor(() =>
      expect(
        (screen.getByTestId('btn-mark-term-paid-bill-phone') as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    expect(onMarkTermPaid).toHaveBeenCalledTimes(1);
  });

  it('locks InstallmentBillModal dismissal while saving', async () => {
    const { onUpdateBill } = renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL],
    });
    let resolveUpdate: (() => void) | undefined;
    onUpdateBill.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveUpdate = resolve;
        }),
    );

    fireEvent.click(screen.getByTestId('btn-edit-bill-bill-phone'));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Save Changes' }),
    );

    await waitFor(() =>
      expect(
        within(screen.getByRole('dialog')).getByRole('button', {
          name: 'Saving…',
        }),
      ).toBeTruthy(),
    );

    // Escape and the close (✕) button are ignored while the save is in flight.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();

    const closeButton = within(screen.getByRole('dialog')).getByRole('button', {
      name: 'Close',
    }) as HTMLButtonElement;
    expect(closeButton.disabled).toBe(true);
    fireEvent.click(closeButton);
    expect(screen.getByRole('dialog')).toBeTruthy();

    resolveUpdate?.();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('disables mutating controls cleanly in readOnly mode', () => {
    renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL, TABLET_BILL],
      readOnly: true,
    });

    expect(
      screen.getByTestId('installment-bills-readonly-banner').textContent,
    ).toMatch(/Read-only: local data is locked to another account/);
    expect(
      (screen.getByTestId('btn-add-bill') as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('btn-mark-term-paid-bill-phone') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('btn-toggle-active-bill-phone') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('btn-edit-bill-bill-phone') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('btn-delete-bill-bill-phone') as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    // Filter remains usable for inspection.
    fireEvent.click(screen.getByTestId('btn-toggle-inactive-bills'));
    expect(screen.getByText('Tablet')).toBeTruthy();
    expect(
      (screen.getByTestId('btn-toggle-active-bill-tablet') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('shows loading and error states', () => {
    renderPanel({
      bills: [],
      isLoading: true,
    });
    expect(screen.getByTestId('installment-bills-loading')).toBeTruthy();
    cleanup();

    renderPanel({
      bills: [PHONE_BILL],
      error: 'Failed to load installment bills',
    });
    expect(screen.getByTestId('installment-bills-error').textContent).toContain(
      'Failed to load installment bills',
    );
  });

  it('respects hideAmounts for all money displays', () => {
    renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL],
      hideAmounts: true,
    });
    expect(screen.getByTestId('combined-monthly-total').textContent).toBe(
      '****',
    );
    expect(
      screen.getByTestId('account-weekly-sinking-acct-card').textContent,
    ).toContain('****');
  });

  it('renders contextual bill due pill and Review & Log shortcut from dueByAccountId', () => {
    const dueDate = getToday();
    const occurrenceKey = `liability-cycle:${CARD_ACCOUNT.id}:${dueDate.slice(0, 7)}`;
    const due: DerivedDueSuggestion = {
      occurrenceKey,
      sourceKind: 'liability_bill',
      sourceId: CARD_ACCOUNT.id,
      title: 'Credit Card Bill',
      dueDate,
      urgency: 'today',
      daysFromToday: 0,
      expectedAmount: 1900,
      type: 'transaction',
      entryKind: 'standard',
      categoryName: '',
      fromAccountId: null,
      toAccountId: CARD_ACCOUNT.id,
      subtitle: 'BPI Credit Card · Includes 1 active installment',
      referenceWarning: null,
      prefill: {
        type: 'transaction',
        amount: '1900',
        date: dueDate,
        toAccount: CARD_ACCOUNT.id,
        description: 'Credit Card Bill',
        suggestionContext: {
          occurrenceKey,
          sourceKind: 'liability_bill',
          sourceId: CARD_ACCOUNT.id,
          title: 'Credit Card Bill',
          dueDate,
          expectedAmount: 1900,
        },
      },
      possibleMatch: null,
      resolution: null,
      linkedTransactionExists: false,
    };
    renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL],
      dueByAccountId: new Map([[CARD_ACCOUNT.id, due]]),
    });
    const group = screen.getByTestId(`account-bills-group-${CARD_ACCOUNT.id}`);
    expect(within(group).getByTestId(`bill-due-pill-${CARD_ACCOUNT.id}`).textContent).toBe(
      'Due today',
    );
    const review = within(group).getByTestId(`btn-review-due-account-${CARD_ACCOUNT.id}`) as HTMLButtonElement;
    expect(review.className).toContain('min-h-11');
    expect(review.className).toContain('lg:min-h-9');
    fireEvent.click(review);
    expect(mockOpenQuickAdd).toHaveBeenCalledWith(
      expect.objectContaining({ date: getToday(), type: 'transaction' }),
    );
  });

  it('disables bill Review & Log when read-only and shows logged pill without a trigger', () => {
    const dueDate = getToday();
    const occurrenceKey = `liability-cycle:${CARD_ACCOUNT.id}:${dueDate.slice(0, 7)}`;
    const baseDue: DerivedDueSuggestion = {
      occurrenceKey,
      sourceKind: 'liability_bill',
      sourceId: CARD_ACCOUNT.id,
      title: 'Credit Card Bill',
      dueDate,
      urgency: 'today',
      daysFromToday: 0,
      expectedAmount: 1900,
      type: 'transaction',
      entryKind: 'standard',
      categoryName: '',
      fromAccountId: null,
      toAccountId: CARD_ACCOUNT.id,
      subtitle: 'BPI Credit Card',
      referenceWarning: null,
      prefill: { type: 'transaction', date: dueDate, toAccount: CARD_ACCOUNT.id },
      possibleMatch: null,
      resolution: null,
      linkedTransactionExists: false,
    };
    renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL],
      readOnly: true,
      dueByAccountId: new Map([[CARD_ACCOUNT.id, baseDue]]),
    });
    const review = screen.getByTestId(`btn-review-due-account-${CARD_ACCOUNT.id}`) as HTMLButtonElement;
    expect(review.disabled).toBe(true);
    expect(review.className).toContain('disabled:bg-[var(--surface-disabled)]');
    cleanup();

    renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL],
      dueByAccountId: new Map([
        [
          CARD_ACCOUNT.id,
          {
            ...baseDue,
            resolution: {
              id: 'occ-1',
              occurrenceKey,
              sourceKind: 'liability_bill',
              sourceId: CARD_ACCOUNT.id,
              dueDate,
              status: 'logged',
              transactionId: 'tx-1',
              resolvedAt: 1,
              createdAt: 1,
              updatedAt: 1,
            },
          },
        ],
      ]),
    });
    const loggedPill = screen.getByTestId(`bill-due-pill-${CARD_ACCOUNT.id}`);
    expect(loggedPill.textContent).toBe('Logged');
    expect(loggedPill.className).toContain('bg-semantic-positive-soft');
    expect(loggedPill.className).toContain('text-semantic-positive');
    expect(screen.queryByTestId(`btn-review-due-account-${CARD_ACCOUNT.id}`)).toBeNull();
    cleanup();

    renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL],
      dueByAccountId: new Map([
        [
          CARD_ACCOUNT.id,
          {
            ...baseDue,
            resolution: {
              id: 'occ-skip',
              occurrenceKey,
              sourceKind: 'liability_bill',
              sourceId: CARD_ACCOUNT.id,
              dueDate,
              status: 'skipped',
              transactionId: null,
              resolvedAt: 1,
              createdAt: 1,
              updatedAt: 1,
            },
          },
        ],
      ]),
    });
    const skippedPill = screen.getByTestId(`bill-due-pill-${CARD_ACCOUNT.id}`);
    expect(skippedPill.textContent).toBe('Skipped');
    expect(skippedPill.className).toContain('bg-[var(--surface-subtle)]');
    expect(skippedPill.className).toContain('text-[var(--ink-secondary)]');
    expect(skippedPill.className).not.toContain('bg-semantic-positive-soft');
    expect(skippedPill.className).not.toContain('text-semantic-positive');
  });

  it('renders the overdue pill with an opaque card fill and danger border for Twilight contrast', () => {
    const dueDate = getToday();
    const occurrenceKey = `liability-cycle:${CARD_ACCOUNT.id}:${dueDate.slice(0, 7)}`;
    const overdue: DerivedDueSuggestion = {
      occurrenceKey,
      sourceKind: 'liability_bill',
      sourceId: CARD_ACCOUNT.id,
      title: 'Credit Card Bill',
      dueDate,
      urgency: 'overdue',
      daysFromToday: -2,
      expectedAmount: 1900,
      type: 'transaction',
      entryKind: 'standard',
      categoryName: '',
      fromAccountId: null,
      toAccountId: CARD_ACCOUNT.id,
      subtitle: 'BPI Credit Card',
      referenceWarning: null,
      prefill: { type: 'transaction', date: dueDate, toAccount: CARD_ACCOUNT.id },
      possibleMatch: null,
      resolution: null,
      linkedTransactionExists: false,
    };
    renderPanel({
      accounts: [CARD_ACCOUNT],
      bills: [PHONE_BILL],
      dueByAccountId: new Map([[CARD_ACCOUNT.id, overdue]]),
    });
    const pill = screen.getByTestId(`bill-due-pill-${CARD_ACCOUNT.id}`);
    expect(pill.textContent).toBe('Overdue');
    expect(pill.className).toContain('bg-[var(--surface-card)]');
    expect(pill.className).toContain('border-[var(--semantic-danger)]/40');
    expect(pill.className).toContain('text-semantic-danger');
    expect(pill.className).not.toContain('bg-semantic-danger-soft');
  });

});
