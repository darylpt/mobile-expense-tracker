// ============================================================
// budgets.ts — Pure monthly budget progress & summary builder
//
// Computes planned vs spent per expense category using exact
// centavo-quantized integer math. No side effects.
// ============================================================

import type { BudgetTarget, Category, Transaction } from '@/types';
import { formatSignedPhp, fromCentavos, toCentavos } from './money';
import {
  getTransferFeeAmount,
  getTransferFeeCategory,
  isReconciliationAdjustment,
  isRefundTransaction,
  resolveCategoryDisplayName,
} from './transaction-semantics';

export type BudgetStatus = 'ok' | 'warn' | 'over' | 'unbudgeted';

export interface BudgetProgressRow {
  category: string;
  planned: number;
  spent: number;
  difference: number;
  percentUsed: number;
  status: BudgetStatus;
  hasActivity: boolean;
}

export interface BudgetSummary {
  rows: BudgetProgressRow[];
  totalPlanned: number;
  totalSpent: number;
  totalDifference: number;
  overBudgetCount: number;
  warningCount: number;
}

export type BudgetTargetSource = 'default' | 'override' | 'not-set';

export interface ResolvedBudgetTarget {
  category: string;
  /** Month override wins over global default; `not-set` when neither exists. */
  source: BudgetTargetSource;
  /** Effective amount for the requested month (override ?? default ?? 0). */
  effectiveAmount: number;
  /** Global default amount, or null when no global target exists. */
  defaultAmount: number | null;
  /** Month override amount, or null when no month override exists. */
  monthOverrideAmount: number | null;
}

interface ResolvedTargetEntry {
  target: BudgetTarget;
  matchedById: boolean;
}

function parseMonthKey(monthStr: string): { year: number; month: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(monthStr);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return { year, month };
}

/**
 * Share the exact target precedence used by `buildBudgetProgress`:
 * month override beats global default; within a scope a categoryId-linked
 * target beats a legacy name-only target; ties break on latest `updatedAt`.
 */
function buildTargetMaps(
  categories: Pick<Category, 'id' | 'name'>[],
  budgetTargets: BudgetTarget[],
  monthStr: string
): {
  monthTargets: Map<string, ResolvedTargetEntry>;
  globalTargets: Map<string, ResolvedTargetEntry>;
} {
  const monthTargets = new Map<string, ResolvedTargetEntry>();
  const globalTargets = new Map<string, ResolvedTargetEntry>();

  const targetMatchedById = (target: BudgetTarget): boolean =>
    typeof target.categoryId === 'string' &&
    target.categoryId.length > 0 &&
    categories.some((category) => category.id === target.categoryId);

  const shouldReplaceTarget = (
    existing: ResolvedTargetEntry | undefined,
    candidate: ResolvedTargetEntry
  ): boolean => {
    if (!existing) return true;
    if (candidate.matchedById !== existing.matchedById) {
      return candidate.matchedById;
    }
    return candidate.target.updatedAt >= existing.target.updatedAt;
  };

  for (const target of budgetTargets) {
    const resolvedCategory = resolveCategoryDisplayName(
      target.category,
      target.categoryId,
      categories
    );
    const candidate: ResolvedTargetEntry = {
      target,
      matchedById: targetMatchedById(target),
    };
    if (target.month === monthStr) {
      if (shouldReplaceTarget(monthTargets.get(resolvedCategory), candidate)) {
        monthTargets.set(resolvedCategory, candidate);
      }
    } else if (target.month === null) {
      if (shouldReplaceTarget(globalTargets.get(resolvedCategory), candidate)) {
        globalTargets.set(resolvedCategory, candidate);
      }
    }
  }

  return { monthTargets, globalTargets };
}

/**
 * Select the winning target row for one category within a single scope
 * (`month` for an override, `null` for the global default), using the same
 * precedence as `buildBudgetProgress`/`resolveBudgetTargetsForMonth`:
 * categoryId-linked row beats legacy name-only row; ties break on latest
 * `updatedAt` (later array row wins equal timestamps).
 */
export function selectBudgetTargetForScope(
  categories: Pick<Category, 'id' | 'name'>[],
  budgetTargets: BudgetTarget[],
  category: string,
  month: string | null
): BudgetTarget | null {
  const { monthTargets, globalTargets } = buildTargetMaps(
    categories,
    budgetTargets,
    month ?? ''
  );
  const entry =
    month !== null ? monthTargets.get(category) : globalTargets.get(category);
  return entry ? entry.target : null;
}

/** Format a combined save status for one or both budget scopes. */
export function formatBudgetSaveMessage(
  saves: Array<{ scope: 'month' | 'default'; count: number }>,
  monthLabel: string
): string {
  const parts: string[] = [];
  const monthSave = saves.find((save) => save.scope === 'month');
  const defaultSave = saves.find((save) => save.scope === 'default');
  if (monthSave && monthSave.count > 0) {
    parts.push(
      `${monthSave.count} budget target${monthSave.count === 1 ? '' : 's'} for ${monthLabel}`
    );
  }
  if (defaultSave && defaultSave.count > 0) {
    parts.push(
      `${defaultSave.count} monthly default target${defaultSave.count === 1 ? '' : 's'}`
    );
  }
  if (parts.length === 0) return 'No budget changes to save.';
  return `Saved ${parts.join(' and ')}.`;
}

function getConfiguredExpenseCategoryNames(categories: Category[]): string[] {
  const configuredExpenseCategories = categories
    .filter((c) => c.type === 'expense')
    .sort((a, b) => {
      const orderDiff =
        (a.sortOrder ?? Number.MAX_SAFE_INTEGER) -
        (b.sortOrder ?? Number.MAX_SAFE_INTEGER);
      if (orderDiff !== 0) return orderDiff;
      return a.name.localeCompare(b.name);
    });
  const names: string[] = [];
  const seen = new Set<string>();
  for (const cat of configuredExpenseCategories) {
    if (!seen.has(cat.name)) {
      seen.add(cat.name);
      names.push(cat.name);
    }
  }
  return names;
}

/**
 * Resolve each expense category's effective target and source for a month.
 * Categories include configured expense categories plus any categories that
 * have a month override or global default for the requested month.
 */
export function resolveBudgetTargetsForMonth(
  categories: Category[],
  budgetTargets: BudgetTarget[],
  monthStr: string
): Map<string, ResolvedBudgetTarget> {
  const { monthTargets, globalTargets } = buildTargetMaps(
    categories,
    budgetTargets,
    monthStr
  );
  const orderedNames = getConfiguredExpenseCategoryNames(categories);
  const seen = new Set(orderedNames);
  const extras = new Set<string>();
  for (const name of monthTargets.keys()) {
    if (!seen.has(name)) extras.add(name);
  }
  for (const name of globalTargets.keys()) {
    if (!seen.has(name)) extras.add(name);
  }
  for (const name of [...extras].sort((a, b) => a.localeCompare(b))) {
    seen.add(name);
    orderedNames.push(name);
  }

  const resolved = new Map<string, ResolvedBudgetTarget>();
  for (const category of orderedNames) {
    const monthEntry = monthTargets.get(category);
    const globalEntry = globalTargets.get(category);
    const source: BudgetTargetSource = monthEntry
      ? 'override'
      : globalEntry
        ? 'default'
        : 'not-set';
    resolved.set(category, {
      category,
      source,
      effectiveAmount: monthEntry
        ? monthEntry.target.amount
        : globalEntry
          ? globalEntry.target.amount
          : 0,
      defaultAmount: globalEntry ? globalEntry.target.amount : null,
      monthOverrideAmount: monthEntry ? monthEntry.target.amount : null,
    });
  }
  return resolved;
}

/** Previous calendar month key (`YYYY-MM`), supporting January → December. */
export function getPreviousMonthKey(monthStr: string): string {
  const parsed = parseMonthKey(monthStr);
  if (!parsed) return monthStr;
  const previous =
    parsed.month === 1
      ? { year: parsed.year - 1, month: 12 }
      : { year: parsed.year, month: parsed.month - 1 };
  return `${previous.year}-${String(previous.month).padStart(2, '0')}`;
}

/**
 * Effective targets for the previous calendar month across configured expense
 * categories and target categories. Used by `Copy last month` (draft-only).
 */
export function getPreviousMonthEffectiveTargets(
  categories: Category[],
  budgetTargets: BudgetTarget[],
  monthStr: string
): Map<string, number> {
  const previous = resolveBudgetTargetsForMonth(
    categories,
    budgetTargets,
    getPreviousMonthKey(monthStr)
  );
  const result = new Map<string, number>();
  for (const [category, resolution] of previous) {
    result.set(category, resolution.effectiveAmount);
  }
  return result;
}

export interface MonthPacing {
  isCurrentMonth: boolean;
  /** Local day-of-month for the current month; 0 for past/future months. */
  dayOfMonth: number;
  daysInMonth: number;
  /** Remaining calendar days inclusive of today; 0 for non-current months. */
  daysRemaining: number;
}

/**
 * Month pacing derived from the selected `YYYY-MM` month and a local
 * `YYYY-MM-DD` date. Uses local date math consistent with `getToday()`.
 */
export function getMonthPacing(monthStr: string, todayIso: string): MonthPacing {
  const parsedMonth = parseMonthKey(monthStr);
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayIso);
  if (!parsedMonth || !dateMatch) {
    return { isCurrentMonth: false, dayOfMonth: 0, daysInMonth: 0, daysRemaining: 0 };
  }
  const daysInMonth = new Date(parsedMonth.year, parsedMonth.month, 0).getDate();
  const todayYear = Number(dateMatch[1]);
  const todayMonth = Number(dateMatch[2]);
  const todayDay = Number(dateMatch[3]);
  const isCurrentMonth =
    todayYear === parsedMonth.year && todayMonth === parsedMonth.month;
  if (
    !isCurrentMonth ||
    !Number.isInteger(todayDay) ||
    todayDay < 1 ||
    todayDay > daysInMonth
  ) {
    return {
      isCurrentMonth: false,
      dayOfMonth: 0,
      daysInMonth,
      daysRemaining: 0,
    };
  }
  return {
    isCurrentMonth: true,
    dayOfMonth: todayDay,
    daysInMonth,
    daysRemaining: daysInMonth - todayDay + 1,
  };
}

export interface AggregatePacingLineOptions {
  remaining: number;
  monthStr: string;
  todayIso: string;
  hideAmounts?: boolean;
}

/**
 * One-line current-month aggregate pacing summary for the budget watchlist.
 * Returns null for past/future months, non-positive remainders, or invalid
 * inputs. Callers omit this line whenever over/unbudgeted exceptions exist.
 */
export function getAggregatePacingLine({
  remaining,
  monthStr,
  todayIso,
  hideAmounts = false,
}: AggregatePacingLineOptions): string | null {
  if (!Number.isFinite(remaining) || remaining <= 0) return null;
  const pacing = getMonthPacing(monthStr, todayIso);
  if (!pacing.isCurrentMonth || pacing.daysRemaining <= 0) return null;
  const perDay = getDailyAllowance(remaining, pacing.daysRemaining);
  if (!Number.isFinite(perDay)) return null;
  const amountText = formatSignedPhp(fromCentavos(toCentavos(perDay)), { hideAmounts });
  const dayLabel = pacing.daysRemaining === 1 ? 'day' : 'days';
  return `≈ ${amountText}/day left for ${pacing.daysRemaining} ${dayLabel}`;
}

/**
 * Per-category spending for the previous calendar month using the same
 * semantics as `buildBudgetProgress`: refunds reduce spending, transfer fees
 * are attributed to the fee category, reconciliation adjustments are excluded,
 * and category display names resolve by stable categoryId first.
 */
export function getPreviousMonthSpendingByCategory(
  transactions: readonly Transaction[],
  categories: Category[],
  monthStr: string
): Map<string, number> {
  const previousMonth = getPreviousMonthKey(monthStr);
  const spentCentavos = new Map<string, number>();
  const addSpent = (categoryName: string, deltaC: number) => {
    spentCentavos.set(categoryName, (spentCentavos.get(categoryName) ?? 0) + deltaC);
  };
  for (const tx of transactions) {
    if (!tx.date.startsWith(previousMonth)) continue;
    if (isReconciliationAdjustment(tx)) continue;
    if (isRefundTransaction(tx)) {
      const categoryName = resolveCategoryDisplayName(
        tx.category || 'Uncategorized',
        tx.categoryId,
        categories
      );
      addSpent(categoryName, -toCentavos(tx.amount));
      continue;
    }
    if (tx.type === 'expense') {
      const categoryName = resolveCategoryDisplayName(
        tx.category || 'Uncategorized',
        tx.categoryId,
        categories
      );
      addSpent(categoryName, toCentavos(tx.amount));
      continue;
    }
    if (tx.type === 'transaction') {
      const feeC = toCentavos(getTransferFeeAmount(tx));
      if (feeC > 0) {
        const feeCategory = resolveCategoryDisplayName(
          getTransferFeeCategory(tx),
          tx.feeCategoryId,
          categories
        );
        addSpent(feeCategory, feeC);
      }
    }
  }
  const result = new Map<string, number>();
  for (const [category, centavos] of spentCentavos) {
    result.set(category, fromCentavos(centavos));
  }
  return result;
}

/** True when the previous calendar month has any non-zero target or spending. */
export function hasPreviousMonthBudgetHistory(
  categories: Category[],
  budgetTargets: BudgetTarget[],
  transactions: readonly Transaction[],
  monthStr: string
): boolean {
  const previousSpending = getPreviousMonthSpendingByCategory(
    transactions,
    categories,
    monthStr
  );
  for (const spent of previousSpending.values()) {
    if (spent !== 0) return true;
  }
  const previousTargets = getPreviousMonthEffectiveTargets(
    categories,
    budgetTargets,
    monthStr
  );
  for (const target of previousTargets.values()) {
    if (target > 0) return true;
  }
  return false;
}
export function getDailyAllowance(remaining: number, daysRemaining: number): number {
  if (
    !Number.isFinite(remaining) ||
    remaining <= 0 ||
    !Number.isFinite(daysRemaining) ||
    daysRemaining <= 0
  ) {
    return 0;
  }
  return remaining / daysRemaining;
}

export interface BudgetPacingNoteOptions {
  remaining: number;
  monthStr: string;
  todayIso: string;
  hideAmounts?: boolean;
}

/**
 * Compact current-month pacing note for a budgeted row with a positive
 * remainder. Past/future months and non-positive remainders return null.
 */
export function getBudgetPacingNote({
  remaining,
  monthStr,
  todayIso,
  hideAmounts = false,
}: BudgetPacingNoteOptions): string | null {
  if (!Number.isFinite(remaining) || remaining <= 0) return null;
  const pacing = getMonthPacing(monthStr, todayIso);
  if (!pacing.isCurrentMonth || pacing.daysRemaining <= 0) return null;
  const perDay = getDailyAllowance(remaining, pacing.daysRemaining);
  if (!Number.isFinite(perDay)) return null;
  const amountText = formatSignedPhp(fromCentavos(toCentavos(perDay)), { hideAmounts });
  const dayLabel = pacing.daysRemaining === 1 ? 'day' : 'days';
  return `· ${amountText}/day left for ${pacing.daysRemaining} ${dayLabel}`;
}

/** Parse an editor draft: blank = 0; negative or non-finite = invalid. */
export function parseBudgetTargetInput(
  raw: string
): { valid: true; amount: number } | { valid: false; amount: 0 } {
  const trimmed = raw.trim();
  if (trimmed === '') return { valid: true, amount: 0 };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return { valid: false, amount: 0 };
  return { valid: true, amount: fromCentavos(toCentavos(parsed)) };
}

/**
 * Build monthly budget progress across all configured expense categories
 * plus any extra/uncategorized expense categories present in transactions
 * or budget targets for `monthStr`.
 *
 * Budget lookup precedence per category:
 *   1. `(category, monthStr)` month override beats `(category, null)` global
 *   2. within the same scope, a categoryId-linked target beats a legacy
 *      `categoryId == null` name fallback
 *   3. tie-break by the latest `updatedAt`
 *   4. fallback amount `0`
 */
export function buildBudgetProgress(
  monthTransactions: Transaction[],
  categories: Category[],
  budgetTargets: BudgetTarget[],
  monthStr: string
): BudgetSummary {
  // 1. Collect spent centavos per expense category (current category name by
  //    categoryId first, falling back to the denormalized label).
  const spentCentavosByCategory = new Map<string, number>();
  const touchedCategories = new Set<string>();

  const addSpent = (categoryName: string, deltaC: number, touched: boolean) => {
    spentCentavosByCategory.set(
      categoryName,
      (spentCentavosByCategory.get(categoryName) ?? 0) + deltaC
    );
    if (touched) touchedCategories.add(categoryName);
  };

  for (const tx of monthTransactions) {
    if (isReconciliationAdjustment(tx)) continue;

    if (isRefundTransaction(tx)) {
      const categoryName = resolveCategoryDisplayName(
        tx.category || 'Uncategorized',
        tx.categoryId,
        categories
      );
      addSpent(categoryName, -toCentavos(tx.amount), true);
      continue;
    }

    if (tx.type === 'expense') {
      const categoryName = resolveCategoryDisplayName(
        tx.category || 'Uncategorized',
        tx.categoryId,
        categories
      );
      addSpent(categoryName, toCentavos(tx.amount), true);
      continue;
    }

    if (tx.type === 'transaction') {
      const feeC = toCentavos(getTransferFeeAmount(tx));
      if (feeC > 0) {
        const feeCategory = resolveCategoryDisplayName(
          getTransferFeeCategory(tx),
          tx.feeCategoryId,
          categories
        );
        addSpent(feeCategory, feeC, true);
      }
    }
  }

  // 2. Build month override and global default target maps using the shared
  //    precedence helper (month override beats global, categoryId match beats
  //    legacy name, latest updatedAt tie-break).
  const { monthTargets, globalTargets } = buildTargetMaps(
    categories,
    budgetTargets,
    monthStr
  );

  // 3. Determine ordered category list:
  //    a) Configured expense categories sorted by sortOrder, then name
  const orderedNames: string[] = getConfiguredExpenseCategoryNames(categories);
  const seen = new Set<string>(orderedNames);

  //    b) Extra categories from monthTransactions or applicable budgetTargets
  const extraNames = new Set<string>();
  for (const catName of spentCentavosByCategory.keys()) {
    if (!seen.has(catName)) extraNames.add(catName);
  }
  for (const catName of monthTargets.keys()) {
    if (!seen.has(catName)) extraNames.add(catName);
  }
  for (const catName of globalTargets.keys()) {
    if (!seen.has(catName)) extraNames.add(catName);
  }

  const sortedExtras = [...extraNames].sort((a, b) => a.localeCompare(b));
  for (const catName of sortedExtras) {
    seen.add(catName);
    orderedNames.push(catName);
  }

  // 4. Compute per-row progress & totals in centavos
  let totalPlannedCentavos = 0;
  let totalSpentCentavos = 0;
  let overBudgetCount = 0;
  let warningCount = 0;

  const rows: BudgetProgressRow[] = orderedNames.map((category) => {
    const monthTarget = monthTargets.get(category);
    const globalTarget = globalTargets.get(category);
    const plannedRaw =
      monthTarget !== undefined
        ? monthTarget.target.amount
        : globalTarget !== undefined
          ? globalTarget.target.amount
          : 0;

    const plannedCentavos = toCentavos(plannedRaw);
    const spentCentavos = spentCentavosByCategory.get(category) ?? 0;
    const differenceCentavos = plannedCentavos - spentCentavos;

    totalPlannedCentavos += plannedCentavos;
    totalSpentCentavos += spentCentavos;

    const planned = fromCentavos(plannedCentavos);
    const spent = fromCentavos(spentCentavos);
    const difference = fromCentavos(differenceCentavos);

    const percentUsed =
      plannedCentavos > 0
        ? Math.max(
            0,
            Math.round((spentCentavos / plannedCentavos) * 1000) / 10
          )
        : 0;

    const touched = touchedCategories.has(category);
    let status: BudgetStatus;
    if (spentCentavos <= 0 && (plannedCentavos > 0 || touched)) {
      status = 'ok';
    } else if (plannedCentavos <= 0) {
      status = 'unbudgeted';
    } else if (spentCentavos > plannedCentavos) {
      status = 'over';
      overBudgetCount++;
    } else if (percentUsed >= 80) {
      status = 'warn';
      warningCount++;
    } else {
      status = 'ok';
    }

    const hasActivity =
      touched || plannedCentavos > 0 || spentCentavos !== 0;

    return {
      category,
      planned,
      spent,
      difference,
      percentUsed,
      status,
      hasActivity,
    };
  });

  return {
    rows,
    totalPlanned: fromCentavos(totalPlannedCentavos),
    totalSpent: fromCentavos(totalSpentCentavos),
    totalDifference: fromCentavos(totalPlannedCentavos - totalSpentCentavos),
    overBudgetCount,
    warningCount,
  };
}
