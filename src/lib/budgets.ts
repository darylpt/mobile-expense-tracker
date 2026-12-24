// ============================================================
// budgets.ts — Pure monthly budget progress & summary builder
//
// Computes planned vs spent per expense category using exact
// centavo-quantized integer math. No side effects.
// ============================================================

import type { BudgetTarget, Category, Transaction } from '@/types';
import { fromCentavos, toCentavos } from './money';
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

  // 2. Build month override and global default target maps, resolving each
  //    target's categoryId to the current category name first. Within the
  //    same scope a categoryId-linked match always beats a legacy name-only
  //    fallback, even if the legacy target has a newer updatedAt.
  interface ResolvedTargetEntry {
    target: BudgetTarget;
    matchedById: boolean;
  }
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

  // 3. Determine ordered category list:
  //    a) Configured expense categories sorted by sortOrder, then name
  const configuredExpenseCategories = categories
    .filter((c) => c.type === 'expense')
    .sort((a, b) => {
      const orderDiff =
        (a.sortOrder ?? Number.MAX_SAFE_INTEGER) -
        (b.sortOrder ?? Number.MAX_SAFE_INTEGER);
      if (orderDiff !== 0) return orderDiff;
      return a.name.localeCompare(b.name);
    });

  const orderedNames: string[] = [];
  const seen = new Set<string>();

  for (const cat of configuredExpenseCategories) {
    if (!seen.has(cat.name)) {
      seen.add(cat.name);
      orderedNames.push(cat.name);
    }
  }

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
