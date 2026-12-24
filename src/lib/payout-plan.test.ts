// ============================================================
// payout-plan.test.ts — pure centavo-quantized payout/installment engine
// ============================================================

import type { InstallmentBill, PayoutPlan } from '@/types';
import {
  addDaysToIsoDate,
  advanceFractionLabel,
  advanceInstallmentPaidTerm,
  calculatePayoutPlanSummary,
  cloneNextPayoutPlan,
  resolveAllocationAmount,
  summarizeInstallmentBills,
  validateInstallmentBill,
  validatePayoutPlan,
} from './payout-plan';

function bill(overrides: Partial<InstallmentBill> = {}): InstallmentBill {
  return {
    id: 'bill-1',
    accountId: 'acct-cc',
    billingDay: 5,
    purchaseDate: '2026-01-10',
    product: 'Phone',
    totalAmount: 12000,
    paidTerms: 0,
    totalTerms: 12,
    monthlyBill: 1000,
    sharedSplitRatio: 1,
    active: true,
    notes: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function plan(overrides: Partial<PayoutPlan> = {}): PayoutPlan {
  return {
    id: 'plan-1',
    payoutDate: '2026-12-15',
    label: 'Dec 15 Payout',
    incomeSources: [{ id: 'inc-1', label: 'Salary', amount: 20000 }],
    allocations: [],
    savingsSplits: [],
    transferChecklistAccountId: 'acct-gotyme',
    notes: 'Keep notes',
    createdAt: 10,
    updatedAt: 20,
    ...overrides,
  };
}

describe('summarizeInstallmentBills', () => {
  it('groups active and inactive bills per account and quantizes to centavos', () => {
    const summary = summarizeInstallmentBills([
      bill({ id: 'a1', accountId: 'acct-a', billingDay: 5, monthlyBill: 1000, sharedSplitRatio: 0.5 }),
      bill({ id: 'a2', accountId: 'acct-a', billingDay: 5, monthlyBill: 500, sharedSplitRatio: 0.5 }),
      bill({ id: 'a-old', accountId: 'acct-a', billingDay: 5, monthlyBill: 999, active: false }),
      bill({ id: 'b1', accountId: 'acct-b', billingDay: 10, monthlyBill: 333.33, sharedSplitRatio: 1 }),
      bill({ id: 'b-old', accountId: 'acct-b', billingDay: 10, monthlyBill: 50, active: false }),
    ]);

    expect(summary.byAccount).toHaveLength(2);
    const accountA = summary.byAccount.find((entry) => entry.accountId === 'acct-a')!;
    expect(accountA.billingDay).toBe(5);
    expect(accountA.activeBills.map((entry) => entry.id)).toEqual(['a1', 'a2']);
    expect(accountA.inactiveBills.map((entry) => entry.id)).toEqual(['a-old']);
    expect(accountA.monthlyTotal).toBe(1500);
    expect(accountA.sharedMonthlyTotal).toBe(750);
    expect(accountA.halfMonthlyTotal).toBe(750);
    expect(accountA.weeklySinkingShare).toBe(375);

    const accountB = summary.byAccount.find((entry) => entry.accountId === 'acct-b')!;
    expect(accountB.monthlyTotal).toBe(333.33);
    expect(accountB.sharedMonthlyTotal).toBe(333.33);
    expect(accountB.halfMonthlyTotal).toBe(166.67);
    expect(accountB.weeklySinkingShare).toBe(83.33);

    expect(summary.combinedMonthlyTotal).toBe(1833.33);
    expect(summary.combinedSharedTotal).toBe(1083.33);
    expect(summary.combinedHalfTotal).toBe(916.67);
  });

  it('returns zero totals and keeps accounts with only inactive bills visible', () => {
    const summary = summarizeInstallmentBills([
      bill({ id: 'old', accountId: 'acct-old', monthlyBill: 300, active: false }),
    ]);
    expect(summary.byAccount).toHaveLength(1);
    expect(summary.byAccount[0]).toMatchObject({
      accountId: 'acct-old',
      monthlyTotal: 0,
      sharedMonthlyTotal: 0,
      halfMonthlyTotal: 0,
      weeklySinkingShare: 0,
    });
    expect(summary.byAccount[0].activeBills).toEqual([]);
    expect(summary.byAccount[0].inactiveBills).toHaveLength(1);
    expect(summary.combinedMonthlyTotal).toBe(0);
    expect(summary.combinedSharedTotal).toBe(0);
    expect(summary.combinedHalfTotal).toBe(0);
    expect(summarizeInstallmentBills([])).toEqual({
      byAccount: [],
      combinedMonthlyTotal: 0,
      combinedSharedTotal: 0,
      combinedHalfTotal: 0,
    });
  });
});

describe('resolveAllocationAmount', () => {
  const summary = summarizeInstallmentBills([
    bill({ id: 'active', accountId: 'acct-cc', monthlyBill: 1000 }),
    bill({ id: 'inactive', accountId: 'acct-empty', monthlyBill: 500, active: false }),
  ]);

  it('uses the linked account weekly sinking share when available', () => {
    expect(
      resolveAllocationAmount(
        {
          id: 'alloc',
          label: 'CC sinking',
          accountId: 'acct-bank',
          amount: 999,
          checked: false,
          linkedInstallmentAccountId: 'acct-cc',
        },
        summary,
      ),
    ).toBe(250);
  });

  it('returns 0 for a linked account with no active bills', () => {
    expect(
      resolveAllocationAmount(
        {
          id: 'alloc',
          label: 'Empty account',
          accountId: null,
          amount: 999,
          checked: false,
          linkedInstallmentAccountId: 'acct-empty',
        },
        summary,
      ),
    ).toBe(0);
  });

  it('returns 0 when the linked account is absent from the provided summary', () => {
    expect(
      resolveAllocationAmount(
        {
          id: 'alloc',
          label: 'Deleted linked account',
          accountId: null,
          amount: 999,
          checked: false,
          linkedInstallmentAccountId: 'acct-deleted',
        },
        summary,
      ),
    ).toBe(0);
  });

  it('falls back to the allocation amount quantized to centavos', () => {
    expect(
      resolveAllocationAmount(
        { id: 'alloc', label: 'Rent', accountId: null, amount: 1000.005, checked: false },
        summary,
      ),
    ).toBe(1000.01);
    expect(
      resolveAllocationAmount(
        {
          id: 'alloc',
          label: 'Linked without summary',
          accountId: null,
          amount: 12.345,
          checked: false,
          linkedInstallmentAccountId: 'acct-cc',
        },
      ),
    ).toBe(12.35);
  });
});

describe('calculatePayoutPlanSummary', () => {
  const summary = summarizeInstallmentBills([
    bill({ id: 'cc', accountId: 'acct-cc', monthlyBill: 1500 }),
  ]);

  it('computes income, linked expenses, savings splits and transfer checklist totals', () => {
    const result = calculatePayoutPlanSummary(
      plan({
        incomeSources: [
          { id: 'inc-1', label: 'Salary', amount: 20000 },
          { id: 'inc-2', label: 'Bonus', amount: 5000.25 },
        ],
        allocations: [
          {
            id: 'rent',
            label: 'Rent',
            accountId: 'acct-bank',
            amount: 10000,
            fractionLabel: '1/4',
            dueDay: 1,
            checked: true,
            includeInTransferChecklist: true,
          },
          {
            id: 'cc-sinking',
            label: 'CC sinking',
            accountId: 'acct-bank',
            amount: 999,
            fractionLabel: '2/4',
            checked: false,
            includeInTransferChecklist: true,
            linkedInstallmentAccountId: 'acct-cc',
          },
          {
            id: 'misc',
            label: 'Misc',
            accountId: 'acct-cash',
            amount: 4000.1,
            checked: true,
            includeInTransferChecklist: false,
          },
        ],
        savingsSplits: [
          { id: 's1', accountId: 'acct-sav', pct: 50, checked: true },
          { id: 's2', accountId: 'acct-mp2', pct: 25, checked: false },
          { id: 's3', accountId: null, label: 'Buffer', pct: 25, checked: false },
        ],
      }),
      summary,
    );

    expect(result.totalIncome).toBe(25000.25);
    expect(result.totalExpenses).toBe(14375.1);
    expect(result.netSavings).toBe(10625.15);
    expect(result.allocatableSavings).toBe(10625.15);
    expect(result.allocations[0]).toMatchObject({ effectiveAmount: 10000, isLinked: false });
    expect(result.allocations[1]).toMatchObject({ effectiveAmount: 375, isLinked: true });
    expect(result.allocations[2]).toMatchObject({ effectiveAmount: 4000.1, isLinked: false });
    expect(result.savingsSplits.map((split) => split.amount)).toEqual([
      5312.58,
      2656.29,
      2656.29,
    ]);
    expect(result.savingsSplitPctTotal).toBe(100);
    expect(result.savingsAllocatedTotal).toBe(10625.16);
    expect(result.transferChecklistTotal).toBe(10375);
    expect(result.transferChecklistItemCount).toBe(2);
    expect(result.transferChecklistCheckedCount).toBe(1);
  });

  it('clamps negative net savings to zero allocatable savings', () => {
    const result = calculatePayoutPlanSummary(
      plan({
        incomeSources: [{ id: 'i', label: 'Pay', amount: 1000 }],
        allocations: [
          { id: 'a', label: 'Bills', accountId: null, amount: 1500, checked: false },
        ],
        savingsSplits: [{ id: 's', accountId: null, pct: 50, checked: false }],
      }),
    );
    expect(result.totalIncome).toBe(1000);
    expect(result.totalExpenses).toBe(1500);
    expect(result.netSavings).toBe(-500);
    expect(result.allocatableSavings).toBe(0);
    expect(result.savingsSplits[0].amount).toBe(0);
    expect(result.savingsAllocatedTotal).toBe(0);
  });

  it('treats transfer checklist independently of the destination account id', () => {
    const result = calculatePayoutPlanSummary(
      plan({
        transferChecklistAccountId: null,
        allocations: [
          { id: 'a', label: 'A', accountId: null, amount: 10, checked: false, includeInTransferChecklist: true },
          { id: 'b', label: 'B', accountId: null, amount: 20, checked: true, includeInTransferChecklist: false },
        ],
      }),
    );
    expect(result.transferChecklistTotal).toBe(10);
    expect(result.transferChecklistItemCount).toBe(1);
    expect(result.transferChecklistCheckedCount).toBe(0);
  });
});

describe('advanceFractionLabel', () => {
  it.each([
    ['1/4', '2/4'],
    ['3/4', '4/4'],
    ['4/4', '1/4'],
    [' 2/4 ', '3/4'],
    ['10/12', '11/12'],
    ['0/4', '1/4'],
    ['5/4', '1/4'],
    [' Q1 ', 'Q1'],
    ['1/0', '1/0'],
    ['', null],
    ['   ', null],
    [null, null],
    [undefined, null],
  ])('advances %p to %p', (input, expected) => {
    expect(advanceFractionLabel(input)).toBe(expected);
  });
});

describe('addDaysToIsoDate', () => {
  it.each([
    ['2026-12-29', 7, '2027-01-05'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2028-02-29', 1, '2028-03-01'],
    ['2026-03-01', -1, '2026-02-28'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2026-01-01', 0, '2026-01-01'],
  ])('adds %i days to %s -> %s', (date, days, expected) => {
    expect(addDaysToIsoDate(date, days)).toBe(expected);
  });

  it('rejects invalid ISO dates', () => {
    expect(() => addDaysToIsoDate('2026-02-30', 1)).toThrow(/Invalid ISO date/);
    expect(() => addDaysToIsoDate('2026-1-1', 1)).toThrow(/Invalid ISO date/);
  });
});

describe('cloneNextPayoutPlan', () => {
  const source = plan({
    allocations: [
      {
        id: 'alloc-1',
        label: 'Rent',
        accountId: 'acct-bank',
        amount: 10000,
        fractionLabel: '3/4',
        dueDay: 1,
        checked: true,
        includeInTransferChecklist: true,
        linkedInstallmentAccountId: 'acct-cc',
      },
      {
        id: 'alloc-2',
        label: 'Utilities',
        accountId: 'acct-cash',
        amount: 1200,
        fractionLabel: '4/4',
        dueDay: 15,
        checked: true,
        includeInTransferChecklist: false,
      },
    ],
    savingsSplits: [
      { id: 'split-1', accountId: 'acct-sav', label: 'Emergency', pct: 60, checked: true },
      { id: 'split-2', accountId: null, label: 'Buffer', pct: 40, checked: true },
    ],
  });

  it('clones into the next cycle with advanced labels, reset checks and fresh ids', () => {
    const original = JSON.parse(JSON.stringify(source)) as PayoutPlan;
    const clone = cloneNextPayoutPlan(source);

    expect(clone.payoutDate).toBe('2026-12-22');
    expect(clone.label).toBeNull();
    expect(clone.transferChecklistAccountId).toBe('acct-gotyme');
    expect(clone.notes).toBe('Keep notes');
    expect(clone.incomeSources).toHaveLength(1);
    expect(clone.incomeSources[0].id).not.toBe(source.incomeSources[0].id);
    expect(clone.incomeSources[0]).toMatchObject({ label: 'Salary', amount: 20000 });

    expect(clone.allocations.map((item) => item.fractionLabel)).toEqual(['4/4', '1/4']);
    expect(clone.allocations.every((item) => item.checked === false)).toBe(true);
    expect(clone.allocations[0]).toMatchObject({
      label: 'Rent',
      accountId: 'acct-bank',
      amount: 10000,
      dueDay: 1,
      includeInTransferChecklist: true,
      linkedInstallmentAccountId: 'acct-cc',
    });
    expect(clone.allocations[0].id).not.toBe(source.allocations[0].id);
    expect(clone.allocations[1].id).not.toBe(source.allocations[1].id);
    expect(clone.allocations[0].id).not.toBe(clone.allocations[1].id);

    expect(clone.savingsSplits.map((split) => split.pct)).toEqual([60, 40]);
    expect(clone.savingsSplits.every((split) => split.checked === false)).toBe(true);
    expect(clone.savingsSplits[0]).toMatchObject({
      accountId: 'acct-sav',
      label: 'Emergency',
    });
    expect(clone.savingsSplits[1].id).not.toBe(source.savingsSplits[1].id);

    // Input is not mutated.
    expect(source).toEqual(original);
  });

  it('supports a custom day offset', () => {
    expect(cloneNextPayoutPlan(source, 14).payoutDate).toBe('2026-12-29');
    expect(cloneNextPayoutPlan(source, 0).payoutDate).toBe('2026-12-15');
  });
});

describe('validatePayoutPlan', () => {
  it('accepts valid full and partial inputs', () => {
    expect(validatePayoutPlan({})).toBeNull();
    expect(validatePayoutPlan(plan())).toBeNull();
    expect(
      validatePayoutPlan({
        incomeSources: [{ id: 'i', label: 'Pay', amount: 0 }],
        allocations: [{ id: 'a', label: 'Bill', accountId: null, amount: 0, checked: false }],
        savingsSplits: [{ id: 's', accountId: null, pct: 100, checked: false }],
      }),
    ).toBeNull();
  });

  it('rejects invalid dates, amounts, due days and savings percentages', () => {
    expect(validatePayoutPlan({ payoutDate: '2026-02-30' })).not.toBeNull();
    expect(validatePayoutPlan({ payoutDate: '12/15/2026' })).not.toBeNull();
    expect(validatePayoutPlan({ incomeSources: [{ id: 'i', label: 'Pay', amount: -1 }] })).not.toBeNull();
    expect(validatePayoutPlan({ incomeSources: [{ id: 'i', label: 'Pay', amount: Number.NaN }] })).not.toBeNull();
    expect(validatePayoutPlan({ incomeSources: [{ id: 'i', label: 'Pay', amount: Number.POSITIVE_INFINITY }] })).not.toBeNull();
    expect(validatePayoutPlan({ allocations: [{ id: 'a', label: 'Bill', accountId: null, amount: -0.01, checked: false }] })).not.toBeNull();
    expect(validatePayoutPlan({ allocations: [{ id: 'a', label: 'Bill', accountId: null, amount: 10, checked: false, dueDay: 29 }] })).not.toBeNull();
    expect(validatePayoutPlan({ allocations: [{ id: 'a', label: 'Bill', accountId: null, amount: 10, checked: false, dueDay: 0 }] })).not.toBeNull();
    expect(validatePayoutPlan({ savingsSplits: [{ id: 's', accountId: null, pct: -1, checked: false }] })).not.toBeNull();
    expect(validatePayoutPlan({ savingsSplits: [{ id: 's', accountId: null, pct: 101, checked: false }] })).not.toBeNull();
  });
});

describe('validateInstallmentBill', () => {
  it('accepts valid bills including open terms and null optional amounts', () => {
    expect(validateInstallmentBill({})).toBeNull();
    expect(validateInstallmentBill(bill())).toBeNull();
    expect(
      validateInstallmentBill(
        bill({ totalAmount: null, totalTerms: null, paidTerms: 3, sharedSplitRatio: 0.5 }),
      ),
    ).toBeNull();
  });

  it('rejects invalid identity, dates and domain fields', () => {
    expect(validateInstallmentBill(bill({ accountId: '' }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ accountId: '   ' }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ product: '' }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ product: '  ' }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ billingDay: 0 }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ billingDay: 29 }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ billingDay: 4.5 }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ purchaseDate: '2026-02-30' }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ totalAmount: -1 }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ totalAmount: Number.POSITIVE_INFINITY }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ paidTerms: -1 }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ totalTerms: 0 }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ paidTerms: 5, totalTerms: 4 }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ monthlyBill: -0.01 }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ monthlyBill: Number.NaN }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ sharedSplitRatio: 0 }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ sharedSplitRatio: 1.01 }))).not.toBeNull();
    expect(validateInstallmentBill(bill({ sharedSplitRatio: Number.NaN }))).not.toBeNull();
  });
});

describe('advanceInstallmentPaidTerm', () => {
  it('increments and clamps paid terms, deactivating at completion', () => {
    const first = advanceInstallmentPaidTerm(bill({ paidTerms: 0, totalTerms: 12 }));
    expect(first).toMatchObject({ paidTerms: 1, active: true });

    const last = advanceInstallmentPaidTerm(bill({ paidTerms: 11, totalTerms: 12 }));
    expect(last).toMatchObject({ paidTerms: 12, active: false });

    const pastLast = advanceInstallmentPaidTerm(
      bill({ paidTerms: 12, totalTerms: 12, active: true }),
    );
    expect(pastLast).toMatchObject({ paidTerms: 12, active: false });
  });

  it('keeps open-ended bills active while advancing terms', () => {
    const open = advanceInstallmentPaidTerm(
      bill({ paidTerms: 3, totalTerms: null, active: true }),
    );
    expect(open).toMatchObject({ paidTerms: 4, active: true });
    expect(open).not.toBe(bill());
  });
});
