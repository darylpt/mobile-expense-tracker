// ============================================================
// payout-plan.ts — Pure, centavo-quantized PayoutPlan & InstallmentBill math
//
// Zero IndexedDB/React dependencies so the same engine powers IDB v18, sync
// round-trips, and tests. Every monetary calculation quantizes through the
// shared centavo helpers in money.ts.
// ============================================================

import type {
  InstallmentBill,
  PayoutAllocationItem,
  PayoutIncomeSource,
  PayoutPlan,
  PayoutSavingsSplit,
} from '@/types';
import { fromCentavos, toCentavos } from './money';
import { generateId } from './utils';

export interface InstallmentAccountSummary {
  accountId: string;
  billingDay: number | null;
  activeBills: InstallmentBill[];
  inactiveBills: InstallmentBill[];
  monthlyTotal: number;
  sharedMonthlyTotal: number;
  halfMonthlyTotal: number;
  weeklySinkingShare: number;
}

export interface InstallmentBillsSummary {
  byAccount: InstallmentAccountSummary[];
  combinedMonthlyTotal: number;
  combinedSharedTotal: number;
  combinedHalfTotal: number;
}

/**
 * Summarize installment bills per liability account. Only `active === true`
 * bills contribute to totals; inactive bills remain visible in `inactiveBills`.
 */
export function summarizeInstallmentBills(
  bills: InstallmentBill[],
): InstallmentBillsSummary {
  interface Group {
    accountId: string;
    billingDay: number | null;
    activeBills: InstallmentBill[];
    inactiveBills: InstallmentBill[];
    monthlyC: number;
    sharedC: number;
  }

  const groups = new Map<string, Group>();
  for (const bill of bills) {
    let group = groups.get(bill.accountId);
    if (!group) {
      group = {
        accountId: bill.accountId,
        billingDay: null,
        activeBills: [],
        inactiveBills: [],
        monthlyC: 0,
        sharedC: 0,
      };
      groups.set(bill.accountId, group);
    }
    if (bill.active === true) {
      group.activeBills.push(bill);
      if (group.billingDay === null) group.billingDay = bill.billingDay;
      const monthlyC = toCentavos(bill.monthlyBill);
      group.monthlyC += monthlyC;
      group.sharedC += toCentavos(bill.monthlyBill * bill.sharedSplitRatio);
    } else {
      group.inactiveBills.push(bill);
      if (group.billingDay === null) group.billingDay = bill.billingDay;
    }
  }

  let combinedMonthlyC = 0;
  let combinedSharedC = 0;
  let combinedHalfC = 0;
  const byAccount: InstallmentAccountSummary[] = [];
  for (const group of groups.values()) {
    const halfC = Math.round(group.monthlyC / 2);
    const weeklyC = Math.round(group.monthlyC / 4);
    combinedMonthlyC += group.monthlyC;
    combinedSharedC += group.sharedC;
    combinedHalfC += halfC;
    byAccount.push({
      accountId: group.accountId,
      // Active bills take precedence when present; inactive bills still expose
      // their billing day for the account card.
      billingDay:
        group.activeBills.length > 0
          ? group.activeBills[0].billingDay
          : group.inactiveBills.length > 0
            ? group.inactiveBills[0].billingDay
            : group.billingDay,
      activeBills: group.activeBills,
      inactiveBills: group.inactiveBills,
      monthlyTotal: fromCentavos(group.monthlyC),
      sharedMonthlyTotal: fromCentavos(group.sharedC),
      halfMonthlyTotal: fromCentavos(halfC),
      weeklySinkingShare: fromCentavos(weeklyC),
    });
  }

  return {
    byAccount,
    combinedMonthlyTotal: fromCentavos(combinedMonthlyC),
    combinedSharedTotal: fromCentavos(combinedSharedC),
    combinedHalfTotal: fromCentavos(combinedHalfC),
  };
}

/**
 * Effective allocation amount. A linked allocation uses the linked liability
 * account's live weekly sinking share (monthlyTotal / 4); otherwise the
 * allocation's own centavo-quantized amount is used.
 */
export function resolveAllocationAmount(
  item: PayoutAllocationItem,
  installmentSummary?: InstallmentBillsSummary,
): number {
  if (item.linkedInstallmentAccountId && installmentSummary) {
    const account = installmentSummary.byAccount.find(
      (entry) => entry.accountId === item.linkedInstallmentAccountId,
    );
    return account ? account.weeklySinkingShare : 0;
  }
  return fromCentavos(toCentavos(item.amount));
}

export interface ComputedPayoutAllocation extends PayoutAllocationItem {
  effectiveAmount: number;
  isLinked: boolean;
}

export interface ComputedPayoutSavingsSplit extends PayoutSavingsSplit {
  amount: number;
}

export interface PayoutPlanSummary {
  totalIncome: number;
  totalExpenses: number;
  netSavings: number;
  allocatableSavings: number;
  savingsSplits: ComputedPayoutSavingsSplit[];
  savingsSplitPctTotal: number;
  savingsAllocatedTotal: number;
  allocations: ComputedPayoutAllocation[];
  transferChecklistTotal: number;
  transferChecklistCheckedCount: number;
  transferChecklistItemCount: number;
}

/**
 * Calculate the full derived summary of a payout plan.
 *
 * Transfer checklist membership is `includeInTransferChecklist === true`
 * regardless of `transferChecklistAccountId`; the latter names the destination
 * holding account used by the 1-tap transfer prefill.
 */
export function calculatePayoutPlanSummary(
  plan: PayoutPlan,
  installmentSummary?: InstallmentBillsSummary,
): PayoutPlanSummary {
  let totalIncomeC = 0;
  for (const source of plan.incomeSources ?? []) {
    totalIncomeC += toCentavos(source.amount);
  }

  const allocations: ComputedPayoutAllocation[] = (plan.allocations ?? []).map(
    (item) => ({
      ...item,
      effectiveAmount: resolveAllocationAmount(item, installmentSummary),
      isLinked: Boolean(item.linkedInstallmentAccountId),
    }),
  );

  let totalExpensesC = 0;
  for (const item of allocations) {
    totalExpensesC += toCentavos(item.effectiveAmount);
  }

  const netC = totalIncomeC - totalExpensesC;
  const allocatableC = Math.max(0, netC);

  const savingsSplits: ComputedPayoutSavingsSplit[] = (plan.savingsSplits ?? []).map(
    (split) => ({
      ...split,
      amount: fromCentavos(Math.round((allocatableC * split.pct) / 100)),
    }),
  );

  let savingsAllocatedC = 0;
  let savingsSplitPctTotal = 0;
  for (const split of savingsSplits) {
    savingsAllocatedC += toCentavos(split.amount);
    savingsSplitPctTotal += Number.isFinite(split.pct) ? split.pct : 0;
  }

  let transferChecklistC = 0;
  let transferChecklistCheckedCount = 0;
  let transferChecklistItemCount = 0;
  for (const item of allocations) {
    if (item.includeInTransferChecklist !== true) continue;
    transferChecklistItemCount += 1;
    transferChecklistC += toCentavos(item.effectiveAmount);
    if (item.checked === true) transferChecklistCheckedCount += 1;
  }

  return {
    totalIncome: fromCentavos(totalIncomeC),
    totalExpenses: fromCentavos(totalExpensesC),
    netSavings: fromCentavos(netC),
    allocatableSavings: fromCentavos(allocatableC),
    savingsSplits,
    savingsSplitPctTotal,
    savingsAllocatedTotal: fromCentavos(savingsAllocatedC),
    allocations,
    transferChecklistTotal: fromCentavos(transferChecklistC),
    transferChecklistCheckedCount,
    transferChecklistItemCount,
  };
}

/**
 * Advance a fractional label like "1/4" -> "2/4", wrapping "4/4" -> "1/4".
 * Non-matching labels are returned trimmed; empty/null become null.
 */
export function advanceFractionLabel(label?: string | null): string | null {
  if (typeof label !== 'string') return null;
  const trimmed = label.trim();
  if (trimmed === '') return null;
  const match = /^(\d+)\/(\d+)$/.exec(trimmed);
  if (!match) return trimmed;
  const current = Number.parseInt(match[1], 10);
  const denominator = Number.parseInt(match[2], 10);
  if (!Number.isSafeInteger(current) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    return trimmed;
  }
  const next = current >= denominator || current + 1 > denominator ? 1 : current + 1;
  return `${next}/${denominator}`;
}

function parseIsoDateParts(
  isoDate: string,
): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(2000, month - 1, day));
  date.setUTCFullYear(year);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function isValidIsoDate(value: unknown): value is string {
  return typeof value === 'string' && parseIsoDateParts(value) !== null;
}

function formatIsoDate(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Pure UTC date arithmetic on YYYY-MM-DD (no local-timezone drift). */
export function addDaysToIsoDate(isoDate: string, days: number): string {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) throw new Error(`Invalid ISO date: "${isoDate}"`);
  if (!Number.isFinite(days)) {
    throw new Error(`Invalid day offset: "${String(days)}"`);
  }
  const date = new Date(Date.UTC(2000, parts.month - 1, parts.day));
  date.setUTCFullYear(parts.year);
  date.setUTCDate(date.getUTCDate() + Math.trunc(days));
  return formatIsoDate(date);
}

/**
 * Clone a payout plan into its next cycle:
 * - advance payoutDate by `daysOffset` (default +7)
 * - advance each allocation's fractionLabel, wrapping cleanly
 * - reset all allocation and savings-split checkmarks
 * - regenerate fresh UUIDs for nested rows
 * - preserve account links, due days, percentages and transfer settings
 * - clear the top-level custom label so the clone is not mislabeled
 */
export function cloneNextPayoutPlan(
  plan: PayoutPlan,
  daysOffset = 7,
): Omit<PayoutPlan, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    payoutDate: addDaysToIsoDate(plan.payoutDate, daysOffset),
    label: null,
    incomeSources: (plan.incomeSources ?? []).map((source: PayoutIncomeSource) => ({
      ...source,
      id: generateId(),
    })),
    allocations: (plan.allocations ?? []).map((item: PayoutAllocationItem) => ({
      ...item,
      id: generateId(),
      fractionLabel: advanceFractionLabel(item.fractionLabel),
      checked: false,
    })),
    savingsSplits: (plan.savingsSplits ?? []).map((split: PayoutSavingsSplit) => ({
      ...split,
      id: generateId(),
      checked: false,
    })),
    transferChecklistAccountId: plan.transferChecklistAccountId,
    notes: plan.notes,
  };
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Validate a payout plan (partial input checks only the provided fields). */
export function validatePayoutPlan(plan: Partial<PayoutPlan>): string | null {
  if (plan.payoutDate !== undefined && !isValidIsoDate(plan.payoutDate)) {
    return 'Payout date must be a valid YYYY-MM-DD date.';
  }

  if (plan.incomeSources !== undefined) {
    if (!Array.isArray(plan.incomeSources)) {
      return 'Income sources must be an array.';
    }
    for (const source of plan.incomeSources) {
      if (!source || typeof source !== 'object') {
        return 'Income sources must be objects.';
      }
      if (source.amount !== undefined && !isFiniteNonNegative(source.amount)) {
        return 'Income source amounts must be finite non-negative numbers.';
      }
    }
  }

  if (plan.allocations !== undefined) {
    if (!Array.isArray(plan.allocations)) {
      return 'Allocations must be an array.';
    }
    for (const item of plan.allocations) {
      if (!item || typeof item !== 'object') {
        return 'Allocations must be objects.';
      }
      if (item.amount !== undefined && !isFiniteNonNegative(item.amount)) {
        return 'Allocation amounts must be finite non-negative numbers.';
      }
      if (
        item.dueDay !== undefined &&
        item.dueDay !== null &&
        (!Number.isInteger(item.dueDay) || item.dueDay < 1 || item.dueDay > 28)
      ) {
        return 'Allocation due day must be an integer between 1 and 28.';
      }
    }
  }

  if (plan.savingsSplits !== undefined) {
    if (!Array.isArray(plan.savingsSplits)) {
      return 'Savings splits must be an array.';
    }
    for (const split of plan.savingsSplits) {
      if (!split || typeof split !== 'object') {
        return 'Savings splits must be objects.';
      }
      if (
        split.pct !== undefined &&
        (typeof split.pct !== 'number' ||
          !Number.isFinite(split.pct) ||
          split.pct < 0 ||
          split.pct > 100)
      ) {
        return 'Savings split percentages must be finite numbers between 0 and 100.';
      }
    }
  }

  return null;
}

/** Validate an installment bill (partial input checks only provided fields). */
export function validateInstallmentBill(
  bill: Partial<InstallmentBill>,
): string | null {
  if (
    bill.accountId !== undefined &&
    (typeof bill.accountId !== 'string' || bill.accountId.trim() === '')
  ) {
    return 'Installment bill requires an account.';
  }
  if (
    bill.product !== undefined &&
    (typeof bill.product !== 'string' || bill.product.trim() === '')
  ) {
    return 'Installment bill requires a product name.';
  }
  if (
    bill.billingDay !== undefined &&
    (typeof bill.billingDay !== 'number' ||
      !Number.isInteger(bill.billingDay) ||
      bill.billingDay < 1 ||
      bill.billingDay > 28)
  ) {
    return 'Billing day must be an integer between 1 and 28.';
  }
  if (bill.purchaseDate !== undefined && !isValidIsoDate(bill.purchaseDate)) {
    return 'Purchase date must be a valid YYYY-MM-DD date.';
  }
  if (
    bill.totalAmount !== undefined &&
    bill.totalAmount !== null &&
    !isFiniteNonNegative(bill.totalAmount)
  ) {
    return 'Total amount must be a finite non-negative number or null.';
  }
  if (
    bill.paidTerms !== undefined &&
    (typeof bill.paidTerms !== 'number' ||
      !Number.isInteger(bill.paidTerms) ||
      bill.paidTerms < 0)
  ) {
    return 'Paid terms must be an integer greater than or equal to 0.';
  }
  if (bill.totalTerms !== undefined && bill.totalTerms !== null) {
    if (
      typeof bill.totalTerms !== 'number' ||
      !Number.isInteger(bill.totalTerms) ||
      bill.totalTerms < 1
    ) {
      return 'Total terms must be an integer greater than or equal to 1, or null.';
    }
    if ((bill.paidTerms ?? 0) > bill.totalTerms) {
      return 'Paid terms cannot exceed total terms.';
    }
  }
  if (
    bill.monthlyBill !== undefined &&
    (typeof bill.monthlyBill !== 'number' ||
      !Number.isFinite(bill.monthlyBill) ||
      bill.monthlyBill < 0)
  ) {
    return 'Monthly bill must be a finite non-negative number.';
  }
  if (bill.sharedSplitRatio !== undefined) {
    if (
      typeof bill.sharedSplitRatio !== 'number' ||
      !Number.isFinite(bill.sharedSplitRatio) ||
      bill.sharedSplitRatio <= 0 ||
      bill.sharedSplitRatio > 1
    ) {
      return 'Shared split ratio must be greater than 0 and at most 1.';
    }
  }
  if (bill.active !== undefined && typeof bill.active !== 'boolean') {
    return 'Active flag must be a boolean.';
  }
  return null;
}

/**
 * Mark one installment term paid. Clamps at totalTerms when present and
 * deactivates the bill once the final term is reached.
 */
export function advanceInstallmentPaidTerm(bill: InstallmentBill): InstallmentBill {
  const nextPaid =
    bill.totalTerms !== undefined && bill.totalTerms !== null
      ? Math.min(bill.paidTerms + 1, bill.totalTerms)
      : bill.paidTerms + 1;
  const completed =
    bill.totalTerms !== undefined &&
    bill.totalTerms !== null &&
    nextPaid >= bill.totalTerms;
  return {
    ...bill,
    paidTerms: nextPaid,
    active: completed ? false : bill.active,
  };
}
