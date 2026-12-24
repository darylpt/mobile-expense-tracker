// ============================================================
// aggregations.ts — Pure aggregation functions for the Summary screen
//
// All functions are side-effect free.  Exported so they can be
// unit-tested without React or IndexedDB.
// ============================================================

import type {
  Transaction,
  Account,
  MonthYear,
  AccountBalanceRow,
  IncomeBreakdownRow,
  ExpenseBreakdownRow,
} from '@/types';
import {
  normalizeAccountMetadata,
  isLiabilityAccount,
  isSavingsOrGoalAccount,
  isCustodialAccount,
  type NormalizedAccountMetadata,
} from './account-types';
import { fromCentavos, toCentavos } from './money';
import {
  getTransferFeeAmount,
  getTransferFeeCategory,
  isReconciliationAdjustment,
  isRefundTransaction,
  resolveCategoryDisplayName,
} from './transaction-semantics';
import type { Category } from '@/types';

// ============================================================
// Helpers
// ============================================================

/**
 * Return the ISO string for the first day of the given month/year.
 * e.g. {month: 5, year: 2026} → "2026-06-01"
 */
function firstDayOfMonth(my: MonthYear): string {
  const m = my.month + 1; // 1-indexed
  return `${my.year}-${String(m).padStart(2, '0')}-01`;
}

/**
 * Return a lookup map from account id → account name.
 */
function accountNameMap(accounts: Account[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const a of accounts) m.set(a.id, a.name);
  return m;
}

// ============================================================
// Account balances
// ============================================================

/**
 * Compute per-account Starting Balance, Inflow, Outflow, and Ending Balance
 * for the given month using centavo-quantized integer math.
 *
 * - **Starting Balance** = account's `startingBalance` + net flow from ALL
 *   transactions *before* the selected month.
 * - **Inflow** = sum of amounts where the account receives money in the
 *   current month (income's toAccount, expense's toAccount, transaction's toAccount).
 * - **Outflow** = sum of amounts where the account sends money in the
 *   current month (expense's fromAccount, transaction's fromAccount).
 * - **Ending Balance** = Starting Balance + Inflow − Outflow.
 *
 * All configured accounts are included, even zero-balance dormant accounts.
 *
 * A **TOTAL** row is appended at the end. On the TOTAL row, internal transfers
 * (`type === 'transaction'`) are excluded from principal `inflow` and `outflow`,
 * while their atomic fee stays in outflow. Non-transfer activity (refunds,
 * reconciliation adjustments) stays included so `starting + inflow - outflow`
 * always equals the sum of account ending balances. Transfer fees leave total
 * net wealth and therefore remain in aggregate outflow.
 */
export function calculateAccountBalances(
  transactions: Transaction[],       // current-month transactions
  allTransactions: Transaction[],    // all transactions in the DB
  accounts: Account[],
  monthYear: MonthYear
): AccountBalanceRow[] {
  const firstDay = firstDayOfMonth(monthYear);
  const names = accountNameMap(accounts);

  // ---- Prior-period transactions (date < first day of month) ----
  const priorTxs = allTransactions.filter((tx) => tx.date < firstDay);

  // Compute the net prior flow per account in centavos
  const priorNetC = new Map<string, number>();
  function addPriorC(acc: string | null, amountC: number) {
    if (!acc) return;
    priorNetC.set(acc, (priorNetC.get(acc) ?? 0) + amountC);
  }
  for (const tx of priorTxs) {
    const amountC = toCentavos(tx.amount);
    const feeC = toCentavos(getTransferFeeAmount(tx));
    switch (tx.type) {
      case 'income':
        addPriorC(tx.toAccount, amountC);
        break;
      case 'expense':
        addPriorC(tx.fromAccount, -amountC);
        addPriorC(tx.toAccount, amountC);
        break;
      case 'transaction':
        // Transfer fee is an atomic outflow on the source account; the
        // destination receives only the principal amount.
        addPriorC(tx.fromAccount, -(amountC + feeC));
        addPriorC(tx.toAccount, amountC);
        break;
    }
  }

  // Starting balance = account.startingBalance + prior net flow
  const startBalanceC = new Map<string, number>();
  for (const acct of accounts) {
    const priorC = priorNetC.get(acct.id) ?? 0;
    startBalanceC.set(acct.id, toCentavos(acct.startingBalance) + priorC);
  }

  // ---- Current-month transactions ----
  const inflowC = new Map<string, number>();
  const outflowC = new Map<string, number>();
  // Aggregate inflow/outflow excluding internal transfers (`type === 'transaction'`)
  let totalExternalInflowC = 0;
  let totalExternalOutflowC = 0;

  function addInflowC(acc: string | null, amountC: number) {
    if (!acc) return;
    inflowC.set(acc, (inflowC.get(acc) ?? 0) + amountC);
  }
  function addOutflowC(acc: string | null, amountC: number) {
    if (!acc) return;
    outflowC.set(acc, (outflowC.get(acc) ?? 0) + amountC);
  }

  for (const tx of transactions) {
    const amountC = toCentavos(tx.amount);
    const feeC = toCentavos(getTransferFeeAmount(tx));
    switch (tx.type) {
      case 'income':
        // Income: money goes to toAccount
        addInflowC(tx.toAccount, amountC);
        if (tx.toAccount) totalExternalInflowC += amountC;
        break;
      case 'expense':
        // Expense/refund: money leaves fromAccount (if any); a destination
        // account (legacy savings or contra-expense refund) is credited.
        addOutflowC(tx.fromAccount, amountC);
        addInflowC(tx.toAccount, amountC);
        if (tx.fromAccount) totalExternalOutflowC += amountC;
        if (tx.toAccount) totalExternalInflowC += amountC;
        break;
      case 'transaction':
        // Transfer: source loses principal + fee, destination gains principal.
        addOutflowC(tx.fromAccount, amountC + feeC);
        addInflowC(tx.toAccount, amountC);
        // TOTAL excludes internal transfer principal but the fee leaves net
        // wealth, so it stays in aggregate outflow. Partial transfers keep
        // their lone leg in TOTAL so the accounting identity always holds.
        if (tx.fromAccount && tx.toAccount) {
          if (feeC > 0 && tx.fromAccount) totalExternalOutflowC += feeC;
        } else if (tx.fromAccount) {
          totalExternalOutflowC += amountC;
          if (feeC > 0 && tx.fromAccount) totalExternalOutflowC += feeC;
        } else if (tx.toAccount) {
          totalExternalInflowC += amountC;
        }
        break;
    }
  }

  // ---- Build result rows ----
  const rows: AccountBalanceRow[] = [];

  // Use the accounts array order (already sorted by sortOrder from IndexedDB)
  let totalStartingC = 0;
  let totalEndingC = 0;

  for (const acct of accounts) {
    const sbC = startBalanceC.get(acct.id) ?? 0;
    const inC = inflowC.get(acct.id) ?? 0;
    const outC = outflowC.get(acct.id) ?? 0;
    const ebC = sbC + inC - outC;

    totalStartingC += sbC;
    totalEndingC += ebC;

    rows.push({
      accountId: acct.id,
      accountName: names.get(acct.id) ?? acct.id,
      startingBalance: fromCentavos(sbC),
      inflow: fromCentavos(inC),
      outflow: fromCentavos(outC),
      endingBalance: fromCentavos(ebC),
    });
  }

  // ---- Catch-all row for orphaned account IDs ----
  // Transactions may reference account IDs that no longer exist in the accounts array
  // (e.g., deleted on another device). Collect their inflow/outflow into a single row
  // so the totals stay correct.
  const knownIds = new Set(accounts.map((a) => a.id));
  let orphanInflowC = 0;
  let orphanOutflowC = 0;
  let orphanStartingC = 0;
  for (const [id, amountC] of inflowC) {
    if (!knownIds.has(id)) orphanInflowC += amountC;
  }
  for (const [id, amountC] of outflowC) {
    if (!knownIds.has(id)) orphanOutflowC += amountC;
  }
  for (const [id, amountC] of priorNetC) {
    if (!knownIds.has(id)) orphanStartingC += amountC;
  }
  if (orphanInflowC !== 0 || orphanOutflowC !== 0 || orphanStartingC !== 0) {
    const orphanEndingC = orphanStartingC + orphanInflowC - orphanOutflowC;
    totalStartingC += orphanStartingC;
    totalEndingC += orphanEndingC;
    rows.push({
      accountId: '_orphaned',
      accountName: 'Deleted accounts',
      startingBalance: fromCentavos(orphanStartingC),
      inflow: fromCentavos(orphanInflowC),
      outflow: fromCentavos(orphanOutflowC),
      endingBalance: fromCentavos(orphanEndingC),
    });
  }

  // TOTAL row (inflow/outflow exclude internal transfers)
  rows.push({
    accountId: 'TOTAL',
    accountName: 'TOTAL',
    startingBalance: fromCentavos(totalStartingC),
    inflow: fromCentavos(totalExternalInflowC),
    outflow: fromCentavos(totalExternalOutflowC),
    endingBalance: fromCentavos(totalEndingC),
  });

  return rows;
}

// ============================================================
// Balance sheet summary & custom rollups
// ============================================================

export interface AccountRollupSummary {
  groupName: string;
  accountIds: string[];
  startingBalance: number;
  inflow: number;
  outflow: number;
  endingBalance: number;
}

export interface BalanceSheetSummary {
  spendableCash: number;
  savingsAndGoals: number;
  custodialTotal: number;
  creditOwed: number;
  creditOwedWithLimit: number;
  creditLimitTotal: number;
  creditOverpayment: number;
  netWorth: number;
  grossTotalWithCustodial: number;
  rollups: AccountRollupSummary[];
  monthlySaved: number;
  internalTransfersTotal: number;
}

function isSavingsOrInvestmentAsset(
  meta: NormalizedAccountMetadata | undefined
): boolean {
  if (!meta || meta.accountClass !== 'asset') return false;
  return meta.accountType === 'savings' || meta.accountType === 'investment';
}

/**
 * Compute balance sheet totals, custodial exclusion, credit/liability metrics,
 * custom account rollups, monthly savings transfers, and internal transfer volume
 * using centavo-quantized integer math.
 */
export function calculateBalanceSheet(
  accountBalances: AccountBalanceRow[],
  accounts: Account[],
  monthTransactions: Transaction[]
): BalanceSheetSummary {
  const accountById = new Map<string, Account>();
  const metaById = new Map<string, NormalizedAccountMetadata>();

  for (const acct of accounts) {
    accountById.set(acct.id, acct);
    metaById.set(acct.id, normalizeAccountMetadata(acct));
  }

  let spendableCashC = 0;
  let savingsAndGoalsC = 0;
  let custodialTotalC = 0;
  let creditOwedC = 0;
  let creditOwedWithLimitC = 0;
  let creditLimitTotalC = 0;
  let creditOverpaymentC = 0;
  let netWorthC = 0;

  interface MatchedAccountRow {
    acct: Account;
    meta: NormalizedAccountMetadata;
    sbC: number;
    inC: number;
    outC: number;
    ebC: number;
  }

  const matchedRows: MatchedAccountRow[] = [];

  for (const row of accountBalances) {
    if (row.accountId === 'TOTAL' || row.accountId === '_orphaned') continue;
    const acct = accountById.get(row.accountId);
    if (!acct) continue;

    const meta = metaById.get(acct.id)!;
    const sbC = toCentavos(row.startingBalance);
    const inC = toCentavos(row.inflow);
    const outC = toCentavos(row.outflow);
    const ebC = toCentavos(row.endingBalance);

    matchedRows.push({ acct, meta, sbC, inC, outC, ebC });

    if (isLiabilityAccount(meta)) {
      if (ebC < 0) {
        creditOwedC += -ebC;
      } else if (ebC > 0) {
        creditOverpaymentC += ebC;
      }
      if (meta.creditLimit !== null && meta.creditLimit > 0) {
        creditLimitTotalC += toCentavos(meta.creditLimit);
        if (ebC < 0) {
          creditOwedWithLimitC += -ebC;
        }
      }
      netWorthC += ebC;
    } else {
      if (meta.includeInSpendableTotal) {
        spendableCashC += ebC;
      }
      if (isSavingsOrGoalAccount(meta)) {
        savingsAndGoalsC += ebC;
      }
      if (isCustodialAccount(meta)) {
        custodialTotalC += ebC;
      } else {
        netWorthC += ebC;
      }
    }
  }

  // Group accounts with non-empty trimmed rollupGroup, preserving first-seen order by sortOrder
  const sortedForRollups = [...matchedRows].sort(
    (a, b) => (a.acct.sortOrder ?? 0) - (b.acct.sortOrder ?? 0)
  );

  interface RollupAccumulator {
    groupName: string;
    accountIds: string[];
    startingBalanceC: number;
    inflowC: number;
    outflowC: number;
    endingBalanceC: number;
  }

  const rollupMap = new Map<string, RollupAccumulator>();
  for (const entry of sortedForRollups) {
    const groupName = entry.meta.rollupGroup;
    if (!groupName) continue;
    let acc = rollupMap.get(groupName);
    if (!acc) {
      acc = {
        groupName,
        accountIds: [],
        startingBalanceC: 0,
        inflowC: 0,
        outflowC: 0,
        endingBalanceC: 0,
      };
      rollupMap.set(groupName, acc);
    }
    acc.accountIds.push(entry.acct.id);
    acc.startingBalanceC += entry.sbC;
    acc.inflowC += entry.inC;
    acc.outflowC += entry.outC;
    acc.endingBalanceC += entry.ebC;
  }

  const rollups: AccountRollupSummary[] = [];
  for (const acc of rollupMap.values()) {
    rollups.push({
      groupName: acc.groupName,
      accountIds: acc.accountIds,
      startingBalance: fromCentavos(acc.startingBalanceC),
      inflow: fromCentavos(acc.inflowC),
      outflow: fromCentavos(acc.outflowC),
      endingBalance: fromCentavos(acc.endingBalanceC),
    });
  }

  // Monthly saved & internal transfer totals
  let monthlySavedC = 0;
  let internalTransfersTotalC = 0;

  for (const tx of monthTransactions) {
    if (tx.type !== 'transaction') continue;
    const amountC = toCentavos(tx.amount);
    internalTransfersTotalC += amountC;

    const toMeta = tx.toAccount ? metaById.get(tx.toAccount) : undefined;
    const fromMeta = tx.fromAccount ? metaById.get(tx.fromAccount) : undefined;
    if (isSavingsOrInvestmentAsset(toMeta) && !isSavingsOrInvestmentAsset(fromMeta)) {
      monthlySavedC += amountC;
    }
  }

  const grossTotalWithCustodialC = netWorthC + custodialTotalC;

  return {
    spendableCash: fromCentavos(spendableCashC),
    savingsAndGoals: fromCentavos(savingsAndGoalsC),
    custodialTotal: fromCentavos(custodialTotalC),
    creditOwed: fromCentavos(creditOwedC),
    creditOwedWithLimit: fromCentavos(creditOwedWithLimitC),
    creditLimitTotal: fromCentavos(creditLimitTotalC),
    creditOverpayment: fromCentavos(creditOverpaymentC),
    netWorth: fromCentavos(netWorthC),
    grossTotalWithCustodial: fromCentavos(grossTotalWithCustodialC),
    rollups,
    monthlySaved: fromCentavos(monthlySavedC),
    internalTransfersTotal: fromCentavos(internalTransfersTotalC),
  };
}

// ============================================================
// Income breakdown
// ============================================================

/**
 * Build an income breakdown for the given month's transactions.
 * Only `type === 'income'` transactions are included.
 *
 * Rows follow the `allCategories` order (which respects sortOrder from Settings).
 * Categories with transactions not in `allCategories` are appended last.
 * A TOTAL row is appended at the end.
 */
export function calculateIncomeBreakdown(
  transactions: Transaction[],
  allCategories: string[] | Category[] = [],
  categoriesArg?: Category[]
): IncomeBreakdownRow[] {
  // Support either (txs, allCategories) / (txs, allCategories, categories)
  // or passing the Category[] in place of allCategories to resolve categoryId.
  let categories: Category[] = categoriesArg ?? [];
  let categoryNames: string[];
  if (
    allCategories.length > 0 &&
    typeof allCategories[0] !== 'string'
  ) {
    categories = allCategories as Category[];
    categoryNames = categories.map((category) => category.name);
  } else {
    categoryNames = allCategories as string[];
  }

  const incomeTxs = transactions.filter(
    (tx) =>
      tx.type === 'income' &&
      !isReconciliationAdjustment(tx) &&
      !isRefundTransaction(tx)
  );
  const byCategoryC = new Map<string, number>();
  let totalIncomeC = 0;

  // Group by category in centavo-quantized integer math
  for (const tx of incomeTxs) {
    const categoryName = resolveCategoryDisplayName(
      tx.category,
      tx.categoryId,
      categories
    );
    const amountC = toCentavos(tx.amount);
    byCategoryC.set(categoryName, (byCategoryC.get(categoryName) ?? 0) + amountC);
    totalIncomeC += amountC;
  }

  const rows: IncomeBreakdownRow[] = [];

  // Emit in allCategories order (respects sortOrder from Settings)
  const seen = new Set<string>();
  for (const cat of categoryNames) {
    const amountC = byCategoryC.get(cat) ?? 0;
    seen.add(cat);
    rows.push({
      category: cat,
      amount: fromCentavos(amountC),
      percentage: totalIncomeC > 0 ? (amountC / totalIncomeC) * 100 : 0,
    });
  }

  // Any extra categories from transactions not in allCategories go last
  for (const [cat, amountC] of byCategoryC) {
    if (!seen.has(cat)) {
      rows.push({
        category: cat,
        amount: fromCentavos(amountC),
        percentage: totalIncomeC > 0 ? (amountC / totalIncomeC) * 100 : 0,
      });
    }
  }

  // TOTAL row
  rows.push({
    category: 'Total',
    amount: fromCentavos(totalIncomeC),
    percentage: 100,
  });

  return rows;
}

// ============================================================
// Expenses breakdown
// ============================================================

/**
 * Build an expenses breakdown for the given month's transactions.
 * Only `type === 'expense'` transactions are included.
 *
 * Rows follow the `allCategories` order (which respects sortOrder from Settings).
 * Categories with transactions not in `allCategories` are appended last.
 * A TOTAL row is appended at the end.
 *
 * "Planned" comes from the provided budget targets map (category → amount).
 * "Difference" = Planned − Amount  (positive = under budget).
 */
export function calculateExpenseBreakdown(
  transactions: Transaction[],
  budgetTargets: Record<string, number> = {},
  allCategories: string[] | Category[] = [],
  categoriesArg?: Category[]
): ExpenseBreakdownRow[] {
  // Support either (txs, budgets, allCategories, categories) or passing the
  // Category[] in place of allCategories so callers can resolve categoryId.
  let categories: Category[] = categoriesArg ?? [];
  let categoryNames: string[];
  if (
    allCategories.length > 0 &&
    typeof allCategories[0] !== 'string'
  ) {
    categories = allCategories as Category[];
    categoryNames = categories.map((category) => category.name);
  } else {
    categoryNames = allCategories as string[];
  }

  const byCategoryC = new Map<string, number>();
  for (const tx of transactions) {
    if (isReconciliationAdjustment(tx)) continue;

    if (isRefundTransaction(tx)) {
      const categoryName = resolveCategoryDisplayName(
        tx.category || 'Uncategorized',
        tx.categoryId,
        categories
      );
      byCategoryC.set(
        categoryName,
        (byCategoryC.get(categoryName) ?? 0) - toCentavos(tx.amount)
      );
      continue;
    }

    switch (tx.type) {
      case 'expense': {
        const categoryName = resolveCategoryDisplayName(
          tx.category || 'Uncategorized',
          tx.categoryId,
          categories
        );
        byCategoryC.set(
          categoryName,
          (byCategoryC.get(categoryName) ?? 0) + toCentavos(tx.amount)
        );
        break;
      }
      case 'transaction': {
        const feeC = toCentavos(getTransferFeeAmount(tx));
        if (feeC > 0) {
          const feeCategory = resolveCategoryDisplayName(
            getTransferFeeCategory(tx),
            tx.feeCategoryId,
            categories
          );
          byCategoryC.set(
            feeCategory,
            (byCategoryC.get(feeCategory) ?? 0) + feeC
          );
        }
        break;
      }
      default:
        break;
    }
  }

  let totalExpensesC = 0;
  for (const amountC of byCategoryC.values()) totalExpensesC += amountC;

  const buildRow = (cat: string): ExpenseBreakdownRow => {
    const amountC = byCategoryC.get(cat) ?? 0;
    const plannedC = toCentavos(budgetTargets[cat] ?? 0);
    return {
      category: cat,
      planned: fromCentavos(plannedC),
      amount: fromCentavos(amountC),
      difference: fromCentavos(plannedC - amountC),
      percentage:
        totalExpensesC > 0 ? (amountC / totalExpensesC) * 100 : 0,
    };
  };

  const rows: ExpenseBreakdownRow[] = [];

  // Emit in allCategories order (respects sortOrder from Settings)
  const seen = new Set<string>();
  for (const cat of categoryNames) {
    seen.add(cat);
    rows.push(buildRow(cat));
  }

  // Any extra categories from transactions not in allCategories go last
  for (const cat of byCategoryC.keys()) {
    if (!seen.has(cat)) {
      rows.push(buildRow(cat));
    }
  }

  // TOTAL row
  const totalPlannedC = rows.reduce((sum, row) => sum + toCentavos(row.planned), 0);
  rows.push({
    category: 'Total',
    planned: fromCentavos(totalPlannedC),
    amount: fromCentavos(totalExpensesC),
    difference: fromCentavos(totalPlannedC - totalExpensesC),
    percentage: 100,
  });

  return rows;
}

// ============================================================
// Re-export types so consumers can import from either location
// ============================================================

export type { AccountBalanceRow, IncomeBreakdownRow, ExpenseBreakdownRow };
