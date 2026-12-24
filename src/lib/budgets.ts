// ============================================================
// budgets.ts — Pure monthly budget progress & summary builder
//
// Computes planned vs spent per expense category using exact
// centavo-quantized integer math. No side effects.
// ============================================================

import type { BudgetTarget, Category, Transaction } from '@/types';
import { fromCentavos, toCentavos } from './money';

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
 *   1. `(category, monthStr)` month override
 *   2. `(category, null)` global default
 *   3. `0`
 */
export function buildBudgetProgress(
  monthTransactions: Transaction[],
  categories: Category[],
  budgetTargets: BudgetTarget[],
  monthStr: string
): BudgetSummary {
  // 1. Collect spent centavos per expense category
  const spentCentavosByCategory = new Map<string, number>();
  for (const tx of monthTransactions) {
    if (tx.type !== 'expense') continue;
    const catName = tx.category || 'Uncategorized';
    spentCentavosByCategory.set(
      catName,
      (spentCentavosByCategory.get(catName) ?? 0) + toCentavos(tx.amount)
    );
  }

  // 2. Build month override and global default target maps
  const monthTargets = new Map<string, BudgetTarget>();
  const globalTargets = new Map<string, BudgetTarget>();

  for (const target of budgetTargets) {
    if (target.month === monthStr) {
      const existing = monthTargets.get(target.category);
      if (!existing || target.updatedAt >= existing.updatedAt) {
        monthTargets.set(target.category, target);
      }
    } else if (target.month === null) {
      const existing = globalTargets.get(target.category);
      if (!existing || target.updatedAt >= existing.updatedAt) {
        globalTargets.set(target.category, target);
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
        ? monthTarget.amount
        : globalTarget !== undefined
          ? globalTarget.amount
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
        ? Math.round((spentCentavos / plannedCentavos) * 1000) / 10
        : 0;

    let status: BudgetStatus;
    if (plannedCentavos <= 0) {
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

    const hasActivity = plannedCentavos > 0 || spentCentavos > 0;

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
