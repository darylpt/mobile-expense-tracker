import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Account, InstallmentBill, PayoutPlan } from '@/types';
import type { DerivedDueSuggestion } from '@/lib/due-suggestions';
import { getToday } from '@/lib/utils';
import { summarizeInstallmentBills } from '@/lib/payout-plan';
import { PayoutPlanBoard } from './PayoutPlanBoard';

const mockOpenQuickAdd = jest.fn();

jest.mock('@/context/QuickAddContext', () => ({
  useQuickAdd: () => ({
    isOpen: false,
    prefill: null,
    openQuickAdd: mockOpenQuickAdd,
    closeQuickAdd: jest.fn(),
  }),
}));

const ACCOUNTS: Account[] = [
  {
    id: 'cash',
    name: 'Cash',
    startingBalance: 0,
    accountClass: 'asset',
    accountType: 'cash',
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'gcash',
    name: 'GCash',
    startingBalance: 0,
    accountClass: 'asset',
    accountType: 'ewallet',
    sortOrder: 1,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'gotyme',
    name: 'GoTyme',
    startingBalance: 0,
    accountClass: 'asset',
    accountType: 'savings',
    sortOrder: 2,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'bpi-cc',
    name: 'BPI Credit Card',
    startingBalance: 0,
    accountClass: 'liability',
    accountType: 'credit_card',
    sortOrder: 3,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'bnpl',
    name: 'BNPL',
    startingBalance: 0,
    accountClass: 'liability',
    accountType: 'bnpl',
    sortOrder: 4,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'old-gotyme',
    name: 'Old GoTyme',
    startingBalance: 0,
    accountClass: 'asset',
    accountType: 'savings',
    sortOrder: 5,
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'old-card',
    name: 'Old Card',
    startingBalance: 0,
    accountClass: 'liability',
    accountType: 'credit_card',
    sortOrder: 6,
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'old-other',
    name: 'Old Other',
    startingBalance: 0,
    accountClass: 'asset',
    accountType: 'bank',
    sortOrder: 7,
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
];

const BILLS: InstallmentBill[] = [
  {
    id: 'bill-1',
    accountId: 'bpi-cc',
    billingDay: 5,
    purchaseDate: '2026-11-01',
    product: 'Laptop',
    totalAmount: 4000,
    paidTerms: 0,
    totalTerms: 4,
    monthlyBill: 4000,
    sharedSplitRatio: 1,
    active: true,
    createdAt: 1,
    updatedAt: 1,
  },
];

const INSTALLMENT_SUMMARY = summarizeInstallmentBills(BILLS);

function makePlan(overrides: Partial<PayoutPlan> = {}): PayoutPlan {
  return {
    id: 'p1',
    payoutDate: '2026-12-15',
    label: 'Dec 15 Payout',
    incomeSources: [
      { id: 'inc-1', label: 'Salary', amount: 25000 },
      { id: 'inc-2', label: 'Bonus', amount: 5000 },
    ],
    allocations: [
      {
        id: 'a1',
        label: 'Rent',
        accountId: 'cash',
        amount: 8000,
        checked: false,
        includeInTransferChecklist: true,
      },
      {
        id: 'a2',
        label: 'GCash Load',
        accountId: 'gcash',
        amount: 1000,
        fractionLabel: '2/4',
        dueDay: 15,
        checked: true,
        includeInTransferChecklist: true,
      },
      {
        id: 'a3',
        label: 'Groceries',
        accountId: 'cash',
        amount: 4000,
        checked: false,
      },
      {
        id: 'a4',
        label: 'CC Weekly Sinking',
        accountId: 'bpi-cc',
        amount: 0,
        linkedInstallmentAccountId: 'bpi-cc',
        checked: false,
      },
    ],
    savingsSplits: [
      { id: 's1', accountId: 'gotyme', pct: 50, checked: false },
      { id: 's2', accountId: null, label: 'Emergency Fund', pct: 25, checked: true },
    ],
    transferChecklistAccountId: 'gotyme',
    notes: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const NEGATIVE_PLAN = makePlan({
  id: 'p2',
  payoutDate: '2026-12-22',
  label: null,
  incomeSources: [{ id: 'inc-neg', label: 'Allowance', amount: 1000 }],
  allocations: [
    {
      id: 'a-neg',
      label: 'Rent',
      accountId: null,
      amount: 5000,
      checked: false,
    },
  ],
  savingsSplits: [
    { id: 's-neg-1', accountId: 'gotyme', pct: 50, checked: false },
    { id: 's-neg-2', accountId: null, label: 'Buffer', pct: 60, checked: false },
  ],
  transferChecklistAccountId: null,
});

interface RenderBoardOptions {
  plans?: PayoutPlan[];
  hideAmounts?: boolean;
  readOnly?: boolean;
  isLoading?: boolean;
  error?: string | null;
  onAddPlan?: jest.Mock;
  onUpdatePlan?: jest.Mock;
  onDeletePlan?: jest.Mock;
  onClonePlan?: jest.Mock;
  paydayDueItems?: DerivedDueSuggestion[];
}

function renderBoard(options: RenderBoardOptions = {}) {
  const onAddPlan = options.onAddPlan ?? jest.fn().mockResolvedValue(undefined);
  const onUpdatePlan = options.onUpdatePlan ?? jest.fn().mockResolvedValue(undefined);
  const onDeletePlan = options.onDeletePlan ?? jest.fn().mockResolvedValue(undefined);
  const onClonePlan = options.onClonePlan ?? jest.fn().mockResolvedValue(undefined);

  const utils = render(
    <PayoutPlanBoard
      plans={options.plans ?? [makePlan()]}
      accounts={ACCOUNTS}
      installmentSummary={INSTALLMENT_SUMMARY}
      isLoading={options.isLoading}
      error={options.error}
      hideAmounts={options.hideAmounts ?? false}
      readOnly={options.readOnly}
      onAddPlan={onAddPlan}
      onUpdatePlan={onUpdatePlan}
      onDeletePlan={onDeletePlan}
      onClonePlan={onClonePlan}
      paydayDueItems={options.paydayDueItems}
    />,
  );

  return { ...utils, onAddPlan, onUpdatePlan, onDeletePlan, onClonePlan };
}

beforeEach(() => {
  mockOpenQuickAdd.mockClear();
});

describe('PayoutPlanBoard', () => {
  it('renders multiple payout columns with grouped allocations, linked weekly sinking, savings splits and transfer checklist', () => {
    renderBoard({ plans: [makePlan(), NEGATIVE_PLAN] });

    expect(screen.getByTestId('payout-plan-board')).toBeTruthy();
    expect(screen.getByTestId('payout-column-p1')).toBeTruthy();
    expect(screen.getByTestId('payout-column-p2')).toBeTruthy();
    expect(screen.getByTestId('payout-cycle-count').textContent).toContain('2 cycles');

    const col1 = within(screen.getByTestId('payout-column-p1'));

    // Header + income
    expect(col1.getByText('Dec 15 Payout')).toBeTruthy();
    expect(col1.getByText('2026-12-15')).toBeTruthy();
    expect(col1.getByTestId('total-income-value').textContent).toBe('₱30,000.00');

    // Grouped allocations by account name
    expect(col1.getByText('Cash')).toBeTruthy();
    expect(col1.getByText('GCash')).toBeTruthy();
    expect(col1.getByText('BPI Credit Card')).toBeTruthy();
    expect(col1.getByTestId('total-expenses-value').textContent).toBe('₱14,000.00');

    // Linked CC/BNPL weekly sinking (monthlyTotal / 4 = 1000)
    const linkedRow = col1
      .getByTestId('allocation-check-a4')
      .closest('li') as HTMLElement;
    expect(within(linkedRow).getByText('Linked CC/BNPL (÷4)')).toBeTruthy();
    expect(within(linkedRow).getByText('₱1,000.00')).toBeTruthy();

    // Fraction and due-day pills
    const gcashRow = col1
      .getByTestId('allocation-check-a2')
      .closest('li') as HTMLElement;
    expect(within(gcashRow).getByText('2/4')).toBeTruthy();
    expect(within(gcashRow).getByText('Due 15th')).toBeTruthy();
    expect(within(gcashRow).getByText('/')).toBeTruthy();
    expect((col1.getByTestId('allocation-check-a2') as HTMLInputElement).checked).toBe(true);

    // Net savings + auto-split savings
    expect(col1.getByTestId('net-savings-value').textContent).toBe('+₱16,000.00');
    expect(col1.getByTestId('net-savings-value').className).toContain('text-semantic-positive');
    expect(col1.getByText('GoTyme')).toBeTruthy();
    expect(col1.getByText('50%')).toBeTruthy();
    const savingsRow1 = col1
      .getByTestId('savings-check-s1')
      .closest('li') as HTMLElement;
    expect(within(savingsRow1).getByText('GoTyme')).toBeTruthy();
    expect(within(savingsRow1).getByText('50%')).toBeTruthy();
    expect(within(savingsRow1).getByText('₱8,000.00')).toBeTruthy();
    const savingsRow2 = col1
      .getByTestId('savings-check-s2')
      .closest('li') as HTMLElement;
    expect(within(savingsRow2).getByText('Emergency Fund')).toBeTruthy();
    expect(within(savingsRow2).getByText('25%')).toBeTruthy();
    expect(within(savingsRow2).getByText('₱4,000.00')).toBeTruthy();

    // Transfer checklist aggregation
    expect(col1.getByText('Transfer to GoTyme')).toBeTruthy();
    expect(col1.getByTestId('transfer-checklist-count').textContent).toBe('1 / 2');
    expect(col1.getByTestId('transfer-checklist-total').textContent).toBe('₱9,000.00');
  });

  it('disables Prefill Transfer with explanatory copy when the plan target is archived, while keeping the target visible', () => {
    const archivedTargetPlan = makePlan({
      id: 'p-archived-target',
      transferChecklistAccountId: 'old-gotyme',
    });
    renderBoard({ plans: [archivedTargetPlan] });

    const col = within(screen.getByTestId('payout-column-p-archived-target'));
    expect(col.getByText('Transfer to Old GoTyme')).toBeTruthy();
    const prefill = col.getByTestId('btn-prefill-transfer') as HTMLButtonElement;
    expect(prefill.disabled).toBe(true);
    fireEvent.click(prefill);
    expect(mockOpenQuickAdd).not.toHaveBeenCalled();
    expect(col.getByText(/archived/i).textContent).toContain(
      'This transfer target is archived.',
    );
  });

  it('keeps plans without a transfer target prefilling as before', () => {
    const noTargetPlan = makePlan({
      id: 'p-no-target',
      transferChecklistAccountId: null,
    });
    renderBoard({ plans: [noTargetPlan] });

    const col = within(screen.getByTestId('payout-column-p-no-target'));
    const prefill = col.getByTestId('btn-prefill-transfer') as HTMLButtonElement;
    expect(prefill.disabled).toBe(false);
    fireEvent.click(prefill);
    expect(mockOpenQuickAdd).toHaveBeenCalledTimes(1);
    expect(mockOpenQuickAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'transaction',
        toAccount: undefined,
      }),
    );
  });

  it('clamps negative net savings savings splits to ₱0.00 and warns when splits exceed 100%', () => {
    renderBoard({ plans: [NEGATIVE_PLAN] });

    const col = within(screen.getByTestId('payout-column-p2'));
    const netValue = col.getByTestId('net-savings-value');
    expect(netValue.textContent).toBe('-₱4,000.00');
    expect(netValue.className).toContain('text-semantic-danger');
    expect(col.getByTestId('deficit-note').textContent).toBe(
      'Deficit — savings splits clamped to ₱0.00',
    );
    expect(col.getByTestId('savings-over-100-warning')).toBeTruthy();
    expect(col.getByText('Unassigned')).toBeTruthy();
    expect(col.getAllByText('₱0.00').length).toBeGreaterThanOrEqual(2);

    // No transfer checklist total -> prefill is disabled
    const prefill = col.getByTestId('btn-prefill-transfer') as HTMLButtonElement;
    expect(prefill.disabled).toBe(true);
  });

  it('masks the deficit copy under hideAmounts', () => {
    renderBoard({ plans: [NEGATIVE_PLAN], hideAmounts: true });
    const col = within(screen.getByTestId('payout-column-p2'));
    expect(col.getByTestId('deficit-note').textContent).toBe(
      'Deficit — savings splits clamped to ****',
    );
    expect(col.getByTestId('deficit-note').textContent).not.toContain('₱');
  });

  it('uses roving keyboard navigation on the mobile payout cycle tabs', () => {
    renderBoard({ plans: [makePlan(), NEGATIVE_PLAN] });
    const tablist = screen.getByRole('tablist', { name: 'Select payout cycle' });
    const p1Tab = within(tablist).getByTestId('payout-chip-p1');
    const p2Tab = within(tablist).getByTestId('payout-chip-p2');
    expect(p1Tab.getAttribute('tabindex')).toBe('0');
    expect(p2Tab.getAttribute('tabindex')).toBe('-1');
    expect(p1Tab.getAttribute('aria-controls')).toBe('payout-cycle-panel-p1');

    fireEvent.keyDown(p1Tab, { key: 'ArrowRight' });
    expect(p2Tab.getAttribute('aria-selected')).toBe('true');
    expect(p2Tab.getAttribute('tabindex')).toBe('0');
    expect(p1Tab.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(p2Tab);

    fireEvent.keyDown(p2Tab, { key: 'ArrowRight' });
    expect(p1Tab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(p1Tab);

    fireEvent.keyDown(p1Tab, { key: 'ArrowLeft' });
    expect(p2Tab.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(p2Tab, { key: 'Home' });
    expect(p1Tab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(p1Tab);
    fireEvent.keyDown(p1Tab, { key: 'End' });
    expect(p2Tab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(p2Tab);
  });

  it('toggles allocation and savings checkboxes inline via onUpdatePlan', async () => {
    const onUpdatePlan = jest.fn().mockResolvedValue(undefined);
    renderBoard({ plans: [makePlan()], onUpdatePlan });

    const allocationCheckbox = screen.getByTestId('allocation-check-a1') as HTMLInputElement;
    expect(allocationCheckbox.checked).toBe(false);
    fireEvent.click(allocationCheckbox);

    await waitFor(() => expect(onUpdatePlan).toHaveBeenCalledTimes(1));
    const [planId, updates] = onUpdatePlan.mock.calls[0];
    expect(planId).toBe('p1');
    const flipped = updates.allocations.find(
      (item: PayoutPlan['allocations'][number]) => item.id === 'a1',
    );
    expect(flipped.checked).toBe(true);
    const untouched = updates.allocations.find(
      (item: PayoutPlan['allocations'][number]) => item.id === 'a2',
    );
    expect(untouched.checked).toBe(true);

    await waitFor(() => expect(allocationCheckbox.disabled).toBe(false));

    const savingsCheckbox = screen.getByTestId('savings-check-s1') as HTMLInputElement;
    expect(savingsCheckbox.checked).toBe(false);
    fireEvent.click(savingsCheckbox);

    await waitFor(() => expect(onUpdatePlan).toHaveBeenCalledTimes(2));
    const [savingsPlanId, savingsUpdates] = onUpdatePlan.mock.calls[1];
    expect(savingsPlanId).toBe('p1');
    const split = savingsUpdates.savingsSplits.find(
      (item: PayoutPlan['savingsSplits'][number]) => item.id === 's1',
    );
    expect(split.checked).toBe(true);
  });

  it('blocks sibling allocation toggles in the same plan while an update is in flight', async () => {
    const deferred = { resolve: () => undefined as void };
    const onUpdatePlan = jest.fn<
      Promise<void>,
      [string, Partial<Omit<PayoutPlan, 'id' | 'createdAt'>>]
    >(
      () =>
        new Promise<void>((resolve) => {
          deferred.resolve = resolve;
        }),
    );
    renderBoard({ plans: [makePlan()], onUpdatePlan });

    const checkboxA = screen.getByTestId('allocation-check-a1') as HTMLInputElement;
    const checkboxB = screen.getByTestId('allocation-check-a3') as HTMLInputElement;
    expect(checkboxA.disabled).toBe(false);
    expect(checkboxB.disabled).toBe(false);

    fireEvent.click(checkboxA);
    await waitFor(() => expect(onUpdatePlan).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      expect(checkboxA.disabled).toBe(true);
      expect(checkboxB.disabled).toBe(true);
    });

    // Clicking sibling checkbox B while A's update is unresolved is ignored.
    fireEvent.click(checkboxB);
    expect(onUpdatePlan).toHaveBeenCalledTimes(1);

    deferred.resolve();
    await waitFor(() => {
      expect(checkboxA.disabled).toBe(false);
      expect(checkboxB.disabled).toBe(false);
    });

    fireEvent.click(checkboxB);
    await waitFor(() => expect(onUpdatePlan).toHaveBeenCalledTimes(2));
    const secondUpdates = onUpdatePlan.mock.calls[1][1];
    const secondAllocations = secondUpdates.allocations ?? [];
    const flippedB = secondAllocations.find(
      (item) => item.id === 'a3',
    );
    expect(flippedB?.checked).toBe(true);
  });

  it('clones a plan +7 days via onClonePlan and deletes only after confirmation', async () => {
    const onClonePlan = jest.fn().mockResolvedValue(undefined);
    const onDeletePlan = jest.fn().mockResolvedValue(undefined);
    renderBoard({ onClonePlan, onDeletePlan });

    fireEvent.click(screen.getByTestId('btn-payout-actions'));
    fireEvent.click(screen.getByTestId('btn-clone-payout'));
    await waitFor(() => expect(onClonePlan).toHaveBeenCalledWith('p1', 7));

    fireEvent.click(screen.getByTestId('btn-payout-actions'));
    fireEvent.click(screen.getByTestId('btn-delete-payout'));
    expect(onDeletePlan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('btn-confirm-delete-payout'));
    await waitFor(() => expect(onDeletePlan).toHaveBeenCalledWith('p1'));
  });

  it('prefills Quick Add transfer via openQuickAdd without posting silently', () => {
    renderBoard({ plans: [makePlan()] });

    const prefill = screen.getByTestId('btn-prefill-transfer') as HTMLButtonElement;
    expect(prefill.disabled).toBe(false);
    fireEvent.click(prefill);

    expect(mockOpenQuickAdd).toHaveBeenCalledTimes(1);
    expect(mockOpenQuickAdd).toHaveBeenCalledWith({
      type: 'transaction',
      amount: '9000.00',
      toAccount: 'gotyme',
      date: '2026-12-15',
      description: expect.any(String),
    });
  });

  it('respects readOnly by disabling actions and checkboxes', () => {
    renderBoard({ plans: [makePlan()], readOnly: true });

    expect((screen.getByTestId('btn-new-payout') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('btn-prefill-transfer') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('allocation-check-a1') as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByTestId('btn-payout-actions')).toBeNull();
    expect(screen.queryByTestId('btn-clone-payout')).toBeNull();
    expect(screen.queryByTestId('btn-edit-payout')).toBeNull();
  });

  it('shows an empty state with a CTA that opens the editor modal', () => {
    renderBoard({ plans: [] });

    expect(screen.getByText('No payout cycles yet')).toBeTruthy();
    expect(screen.getByTestId('btn-create-first-payout').textContent).toBe(
      'Create First Payout Plan',
    );
    fireEvent.click(screen.getByTestId('btn-new-payout'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('New Payout Plan')).toBeTruthy();
  });

  it('creates a new payout plan via PayoutPlanEditorModal', async () => {
    const onAddPlan = jest.fn().mockResolvedValue(undefined);
    renderBoard({ plans: [], onAddPlan });

    fireEvent.click(screen.getByTestId('btn-new-payout'));
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.change(screen.getByTestId('payout-date-input'), {
      target: { value: '2026-12-20' },
    });
    fireEvent.change(screen.getByTestId('payout-label-input'), {
      target: { value: 'Dec 20 Payout' },
    });
    fireEvent.change(screen.getByTestId('payout-notes-input'), {
      target: { value: 'Holiday week' },
    });
    fireEvent.change(screen.getByTestId('payout-transfer-account-select'), {
      target: { value: 'gotyme' },
    });

    fireEvent.change(screen.getByTestId('income-label-0'), {
      target: { value: 'Salary' },
    });
    fireEvent.change(screen.getByTestId('income-amount-0'), {
      target: { value: '20000' },
    });

    fireEvent.change(screen.getByTestId('allocation-label-0'), {
      target: { value: 'Rent' },
    });
    fireEvent.change(screen.getByTestId('allocation-account-0'), {
      target: { value: 'cash' },
    });
    fireEvent.change(screen.getByTestId('allocation-amount-0'), {
      target: { value: '5000' },
    });
    fireEvent.change(screen.getByTestId('allocation-fraction-0'), {
      target: { value: '1/4' },
    });
    fireEvent.change(screen.getByTestId('allocation-due-0'), {
      target: { value: '15' },
    });
    fireEvent.click(screen.getByTestId('allocation-transfer-0'));

    fireEvent.click(screen.getByTestId('btn-add-savings'));
    fireEvent.change(screen.getByTestId('savings-account-0'), {
      target: { value: 'gotyme' },
    });
    fireEvent.change(screen.getByTestId('savings-label-0'), {
      target: { value: 'Emergency' },
    });
    fireEvent.change(screen.getByTestId('savings-pct-0'), {
      target: { value: '20' },
    });
    expect(screen.getByTestId('savings-pct-total').textContent).toContain('20%');

    fireEvent.click(screen.getByTestId('btn-save-payout'));

    await waitFor(() => expect(onAddPlan).toHaveBeenCalledTimes(1));
    const draft = onAddPlan.mock.calls[0][0];
    expect(draft).toMatchObject({
      payoutDate: '2026-12-20',
      label: 'Dec 20 Payout',
      notes: 'Holiday week',
      transferChecklistAccountId: 'gotyme',
      incomeSources: [
        { id: expect.any(String), label: 'Salary', amount: 20000 },
      ],
      allocations: [
        {
          id: expect.any(String),
          label: 'Rent',
          accountId: 'cash',
          amount: 5000,
          fractionLabel: '1/4',
          dueDay: 15,
          checked: false,
          includeInTransferChecklist: true,
          linkedInstallmentAccountId: null,
        },
      ],
      savingsSplits: [
        {
          id: expect.any(String),
          accountId: 'gotyme',
          label: 'Emergency',
          pct: 20,
          checked: false,
        },
      ],
    });

    await waitFor(() =>
      expect(screen.queryByTestId('payout-editor-modal')).toBeNull(),
    );
  });

  it('shows inline validation errors and does not submit invalid plans', async () => {
    const onAddPlan = jest.fn().mockResolvedValue(undefined);
    renderBoard({ plans: [], onAddPlan });

    fireEvent.click(screen.getByTestId('btn-new-payout'));
    fireEvent.change(screen.getByTestId('payout-date-input'), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByTestId('income-label-0'), {
      target: { value: 'Salary' },
    });
    fireEvent.change(screen.getByTestId('income-amount-0'), {
      target: { value: '-50' },
    });
    fireEvent.change(screen.getByTestId('allocation-label-0'), {
      target: { value: 'Rent' },
    });
    fireEvent.change(screen.getByTestId('allocation-amount-0'), {
      target: { value: '-100' },
    });
    fireEvent.change(screen.getByTestId('allocation-due-0'), {
      target: { value: '31' },
    });

    fireEvent.click(screen.getByTestId('btn-add-savings'));
    fireEvent.change(screen.getByTestId('savings-pct-0'), {
      target: { value: '150' },
    });

    fireEvent.click(screen.getByTestId('btn-save-payout'));

    const alert = await screen.findByTestId('payout-editor-errors');
    expect(alert.textContent).toContain('Payout date is required.');
    expect(alert.textContent).toContain(
      'Income source amount must be a non-negative number.',
    );
    expect(alert.textContent).toContain(
      'Allocation amount must be a non-negative number.',
    );
    expect(alert.textContent).toContain(
      'Due day must be an integer between 1 and 28.',
    );
    expect(alert.textContent).toContain('Savings split percentages');
    expect(onAddPlan).not.toHaveBeenCalled();
    expect(screen.getByTestId('payout-editor-modal')).toBeTruthy();
  });

  it('excludes archived accounts from new payout rows and target choices', () => {
    renderBoard({ plans: [] });
    fireEvent.click(screen.getByTestId('btn-new-payout'));

    const optionLabels = (testId: string) => {
      const select = screen.getByTestId(testId) as HTMLSelectElement;
      return Array.from(select.options).map((option) => option.textContent ?? '');
    };

    expect(optionLabels('payout-transfer-account-select')).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/Old GoTyme|Old Other|Old Card/)]),
    );
    expect(optionLabels('allocation-account-0')).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/Old GoTyme|Old Other|Old Card/)]),
    );
    expect(optionLabels('allocation-link-0')).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/Old Card/)]),
    );

    fireEvent.click(screen.getByTestId('btn-add-savings'));
    expect(optionLabels('savings-account-0')).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/Old GoTyme|Old Other|Old Card/)]),
    );
    expect(optionLabels('payout-transfer-account-select')).toContain('Cash');
  });

  it('preserves current archived references per row and labels them in edit mode', () => {
    const archivedPlan = makePlan({
      id: 'p-archived-refs',
      allocations: [
        {
          id: 'a-archived',
          label: 'Old rent',
          accountId: 'old-gotyme',
          amount: 1000,
          checked: false,
          linkedInstallmentAccountId: 'old-card',
        },
      ],
      savingsSplits: [
        { id: 's-archived', accountId: 'old-gotyme', pct: 20, checked: false },
      ],
      transferChecklistAccountId: 'old-gotyme',
    });
    renderBoard({ plans: [archivedPlan] });
    fireEvent.click(screen.getByTestId('btn-payout-actions'));
    fireEvent.click(screen.getByTestId('btn-edit-payout'));

    const transfer = screen.getByTestId(
      'payout-transfer-account-select'
    ) as HTMLSelectElement;
    expect(transfer.value).toBe('old-gotyme');
    expect(transfer.options[transfer.selectedIndex].textContent).toBe(
      'Old GoTyme (Archived)'
    );

    const allocation = screen.getByTestId(
      'allocation-account-0'
    ) as HTMLSelectElement;
    expect(allocation.value).toBe('old-gotyme');
    expect(allocation.options[allocation.selectedIndex].textContent).toBe(
      'Old GoTyme (Archived)'
    );

    const link = screen.getByTestId('allocation-link-0') as HTMLSelectElement;
    expect(link.value).toBe('old-card');
    expect(link.options[link.selectedIndex].textContent).toBe(
      'Old Card (Archived) (÷4)'
    );

    const savings = screen.getByTestId('savings-account-0') as HTMLSelectElement;
    expect(savings.value).toBe('old-gotyme');
    expect(savings.options[savings.selectedIndex].textContent).toBe(
      'Old GoTyme (Archived) • Savings'
    );

    for (const select of [transfer, allocation, link, savings]) {
      const texts = Array.from(select.options).map((option) => option.textContent ?? '');
      expect(texts.some((text) => text.includes('Old Other'))).toBe(false);
    }
  });

  it('closes the editor modal on Escape and restores body scroll lock', () => {
    renderBoard({ plans: [] });
    fireEvent.click(screen.getByTestId('btn-new-payout'));
    const modal = screen.getByTestId('payout-editor-modal');
    expect(modal).toBeTruthy();
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.activeElement).toBe(screen.getByTestId('payout-date-input'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('payout-editor-modal')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('restores focus to the card actions trigger when closing the editor opened from the overflow menu', () => {
    renderBoard();
    const trigger = screen.getByTestId('btn-payout-actions');

    fireEvent.click(trigger);
    fireEvent.click(screen.getByTestId('btn-edit-payout'));
    expect(screen.getByTestId('payout-editor-modal')).toBeTruthy();
    expect(document.activeElement).not.toBe(document.body);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('payout-editor-modal')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('renders the full payout card title without truncate styling', () => {
    const longLabel = '1st Cutoff — Dec 15 Payout With Long Custom Label';
    renderBoard({ plans: [makePlan({ label: longLabel })] });

    const title = screen.getByTestId('payout-card-title');
    expect(title.textContent).toBe(longLabel);
    expect(title.className).not.toContain('truncate');
    expect(title.className).not.toContain('text-ellipsis');
    expect(title.className).toContain('break-words');

    const card = screen.getByTestId('payout-column-p1');
    expect(card.className).toContain('relative');
    expect(card.className).not.toContain('overflow-hidden');
    const header = card.querySelector('header') as HTMLElement;
    expect(header.className).toContain('rounded-t-[11px]');
  });

  it('opens the payout action menu and supports keyboard navigation, Escape and outside dismissal', () => {
    renderBoard();

    const trigger = screen.getByTestId('btn-payout-actions') as HTMLButtonElement;
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(trigger);
    const menu = screen.getByRole('menu');
    expect(menu).toBeTruthy();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const editItem = screen.getByTestId('btn-edit-payout');
    const cloneItem = screen.getByTestId('btn-clone-payout');
    const deleteItem = screen.getByTestId('btn-delete-payout');
    expect(document.activeElement).toBe(editItem);

    fireEvent.keyDown(editItem, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cloneItem);
    fireEvent.keyDown(cloneItem, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(deleteItem);
    fireEvent.keyDown(deleteItem, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(editItem);
    fireEvent.keyDown(editItem, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(deleteItem);
    fireEvent.keyDown(deleteItem, { key: 'Home' });
    expect(document.activeElement).toBe(editItem);
    fireEvent.keyDown(editItem, { key: 'End' });
    expect(document.activeElement).toBe(deleteItem);

    fireEvent.keyDown(deleteItem, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(screen.getByTestId('btn-edit-payout'), { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('aborts inline delete confirmation via Cancel without deleting and returns focus to the trigger', () => {
    const onDeletePlan = jest.fn().mockResolvedValue(undefined);
    renderBoard({ onDeletePlan });

    const trigger = screen.getByTestId('btn-payout-actions');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByTestId('btn-delete-payout'));

    expect(onDeletePlan).not.toHaveBeenCalled();
    const cancelButton = screen.getByTestId('btn-cancel-delete-payout');
    expect(document.activeElement).toBe(cancelButton);

    fireEvent.click(cancelButton);
    expect(onDeletePlan).not.toHaveBeenCalled();
    expect(screen.queryByTestId('btn-cancel-delete-payout')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('dismisses inline delete confirmation when opening the menu or cloning and blocks concurrent delete while cloning', async () => {
    let resolveClone: (() => void) | undefined;
    const onClonePlan = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveClone = resolve;
        }),
    );
    const onDeletePlan = jest.fn().mockResolvedValue(undefined);
    renderBoard({ onClonePlan, onDeletePlan });

    const trigger = screen.getByTestId('btn-payout-actions');

    fireEvent.click(trigger);
    fireEvent.click(screen.getByTestId('btn-delete-payout'));
    expect(screen.getByTestId('btn-confirm-delete-payout')).toBeTruthy();

    // Opening the overflow menu dismisses the lingering inline confirmation.
    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(screen.queryByTestId('btn-confirm-delete-payout')).toBeNull();
    expect(screen.queryByTestId('btn-cancel-delete-payout')).toBeNull();

    // Starting a clone also clears any delete confirmation and blocks delete.
    fireEvent.click(screen.getByTestId('btn-clone-payout'));
    await waitFor(() => expect(onClonePlan).toHaveBeenCalledWith('p1', 7));

    expect(screen.queryByTestId('btn-confirm-delete-payout')).toBeNull();
    expect(screen.queryByTestId('btn-cancel-delete-payout')).toBeNull();

    fireEvent.click(trigger);
    expect(
      (screen.getByTestId('btn-delete-payout') as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.queryByTestId('btn-confirm-delete-payout')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onDeletePlan).not.toHaveBeenCalled();
    resolveClone?.();
    await waitFor(() =>
      expect(screen.queryByTestId('payout-status-pill')).toBeNull(),
    );
  });

  it('shows Cloning… and Deleting… header status pills and disables overflow actions while pending', async () => {
    let resolveClone: (() => void) | undefined;
    let resolveDelete: (() => void) | undefined;
    const onClonePlan = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveClone = resolve;
        }),
    );
    const onDeletePlan = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        }),
    );
    renderBoard({ onClonePlan, onDeletePlan });

    const header = screen
      .getByTestId('payout-column-p1')
      .querySelector('header') as HTMLElement;

    fireEvent.click(screen.getByTestId('btn-payout-actions'));
    fireEvent.click(screen.getByTestId('btn-clone-payout'));
    await waitFor(() => expect(onClonePlan).toHaveBeenCalledWith('p1', 7));

    expect(
      within(header).getByTestId('payout-status-pill').textContent,
    ).toBe('Cloning…');

    fireEvent.click(screen.getByTestId('btn-payout-actions'));
    expect(
      (screen.getByTestId('btn-clone-payout') as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('btn-delete-payout') as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('btn-edit-payout') as HTMLButtonElement).disabled,
    ).toBe(false);
    fireEvent.keyDown(document, { key: 'Escape' });

    resolveClone?.();
    await waitFor(() =>
      expect(within(header).queryByTestId('payout-status-pill')).toBeNull(),
    );

    fireEvent.click(screen.getByTestId('btn-payout-actions'));
    fireEvent.click(screen.getByTestId('btn-delete-payout'));
    fireEvent.click(screen.getByTestId('btn-confirm-delete-payout'));
    await waitFor(() => expect(onDeletePlan).toHaveBeenCalledWith('p1'));

    expect(
      within(header).getByTestId('payout-status-pill').textContent,
    ).toBe('Deleting…');
    const trigger = screen.getByTestId('btn-payout-actions') as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);

    resolveDelete?.();
    await waitFor(() =>
      expect(within(header).queryByTestId('payout-status-pill')).toBeNull(),
    );
  });
});

describe('PayoutPlanBoard contextual payday due cues', () => {
  function makeDue(overrides: Partial<DerivedDueSuggestion> = {}): DerivedDueSuggestion {
    return {
      occurrenceKey: `payout-payday:p1:${getToday()}`,
      sourceKind: 'payout_payday',
      sourceId: 'p1',
      title: 'Dec 15 Payout',
      dueDate: getToday(),
      urgency: 'today',
      daysFromToday: 0,
      expectedAmount: 30000,
      type: 'income',
      entryKind: 'standard',
      categoryName: 'Salary',
      fromAccountId: null,
      toAccountId: 'gotyme',
      subtitle: 'Salary · GoTyme',
      referenceWarning: null,
      prefill: {
        type: 'income',
        amount: '30000',
        date: getToday(),
        toAccount: 'gotyme',
        description: 'Dec 15 Payout',
        suggestionContext: {
          occurrenceKey: `payout-payday:p1:${getToday()}`,
          sourceKind: 'payout_payday',
          sourceId: 'p1',
          title: 'Dec 15 Payout',
          dueDate: getToday(),
          expectedAmount: 30000,
        },
      },
      possibleMatch: null,
      resolution: null,
      linkedTransactionExists: false,
      ...overrides,
    };
  }

  it('renders the overdue pill with an opaque card fill and danger border for Twilight contrast', () => {
    const due = makeDue({ urgency: 'overdue', daysFromToday: -2 });
    renderBoard({ plans: [makePlan()], paydayDueItems: [due] });
    const pill = screen.getByTestId('payday-due-pill-p1');
    expect(pill.textContent).toBe('Overdue');
    expect(pill.className).toContain('bg-[var(--surface-card)]');
    expect(pill.className).toContain('border-[var(--semantic-danger)]/40');
    expect(pill.className).toContain('text-semantic-danger');
    expect(pill.className).not.toContain('bg-semantic-danger-soft');
  });

  it('shows a due pill and Log Payday trigger opening Quick Add prefilled with today date', () => {
    const due = makeDue();
    renderBoard({ plans: [makePlan()], paydayDueItems: [due] });
    const col = within(screen.getByTestId('payout-column-p1'));
    expect(col.getByTestId('payday-due-pill-p1').textContent).toBe('Due today');
    const logButton = col.getByTestId('btn-log-payday-p1') as HTMLButtonElement;
    expect(logButton.className).toContain('min-h-11');
    expect(logButton.className).toContain('lg:min-h-9');
    fireEvent.click(logButton);
    expect(mockOpenQuickAdd).toHaveBeenCalledTimes(1);
    expect(mockOpenQuickAdd).toHaveBeenCalledWith(
      expect.objectContaining({ date: getToday(), type: 'income' }),
    );
  });

  it('shows logged status without a Log Payday trigger and disables action when read-only', () => {
    const logged = makeDue({
      resolution: {
        id: 'occ-1',
        occurrenceKey: `payout-payday:p1:${getToday()}`,
        sourceKind: 'payout_payday',
        sourceId: 'p1',
        dueDate: getToday(),
        status: 'logged',
        transactionId: 'tx-1',
        resolvedAt: 1,
        createdAt: 1,
        updatedAt: 1,
      },
      linkedTransactionExists: true,
    });
    const { rerender } = renderBoard({ plans: [makePlan()], paydayDueItems: [logged] });
    const col = within(screen.getByTestId('payout-column-p1'));
    const loggedPill = col.getByTestId('payday-due-pill-p1');
    expect(loggedPill.textContent).toBe('Payday logged');
    expect(loggedPill.className).toContain('bg-semantic-positive-soft');
    expect(loggedPill.className).toContain('text-semantic-positive');
    expect(col.queryByTestId('btn-log-payday-p1')).toBeNull();

    const skipped = makeDue({
      resolution: {
        id: 'occ-skip',
        occurrenceKey: `payout-payday:p1:${getToday()}`,
        sourceKind: 'payout_payday',
        sourceId: 'p1',
        dueDate: getToday(),
        status: 'skipped',
        transactionId: null,
        resolvedAt: 1,
        createdAt: 1,
        updatedAt: 1,
      },
      linkedTransactionExists: false,
    });
    rerender(
      <PayoutPlanBoard
        plans={[makePlan()]}
        accounts={ACCOUNTS}
        installmentSummary={INSTALLMENT_SUMMARY}
        onAddPlan={jest.fn()}
        onUpdatePlan={jest.fn()}
        onDeletePlan={jest.fn()}
        onClonePlan={jest.fn()}
        paydayDueItems={[skipped]}
      />,
    );
    const skippedPill = screen.getByTestId('payday-due-pill-p1');
    expect(skippedPill.textContent).toBe('Payday skipped');
    expect(skippedPill.className).toContain('bg-[var(--surface-subtle)]');
    expect(skippedPill.className).toContain('text-[var(--ink-secondary)]');
    expect(skippedPill.className).not.toContain('bg-semantic-positive-soft');
    expect(skippedPill.className).not.toContain('text-semantic-positive');

    rerender(
      <PayoutPlanBoard
        plans={[makePlan()]}
        accounts={ACCOUNTS}
        installmentSummary={INSTALLMENT_SUMMARY}
        readOnly
        onAddPlan={jest.fn()}
        onUpdatePlan={jest.fn()}
        onDeletePlan={jest.fn()}
        onClonePlan={jest.fn()}
        paydayDueItems={[makeDue()]}
      />,
    );
    const readonlyButton = screen.getByTestId('btn-log-payday-p1') as HTMLButtonElement;
    expect(readonlyButton.disabled).toBe(true);
    expect(readonlyButton.className).toContain('disabled:bg-[var(--surface-disabled)]');
    expect(readonlyButton.className).toContain('disabled:text-[var(--ink-disabled)]');
  });
});
