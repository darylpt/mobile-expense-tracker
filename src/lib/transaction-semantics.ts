// ============================================================
// transaction-semantics.ts — Pure Phase 3 ledger semantics helpers
//
// Refund contra-expenses, atomic transfer fees, reconciliation
// adjustments, and stable category identity. No side effects; all
// money values are centavo-quantized through money.ts.
// ============================================================

import type {
  Category,
  Transaction,
  TransactionEntryKind,
  TransactionType,
} from '@/types';
import {
  DEFAULT_TRANSFER_FEE_CATEGORY,
  RECONCILIATION_ADJUSTMENT_CATEGORY,
} from './constants';
import { fromCentavos, toCentavos } from './money';

const TRANSACTION_ENTRY_KINDS: readonly TransactionEntryKind[] = [
  'standard',
  'refund',
  'reconciliation_adjustment',
];

function isValidEntryKind(value: unknown): value is TransactionEntryKind {
  return (
    typeof value === 'string' &&
    (TRANSACTION_ENTRY_KINDS as readonly string[]).includes(value)
  );
}

function hasAccount(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

function isAbsentAccount(value: string | null | undefined): boolean {
  return value === null || value === undefined || value === '';
}

/** Normalize entryKind, defaulting omitted/invalid values to 'standard'. */
export function getTransactionEntryKind(
  tx: Pick<Transaction, 'entryKind'>
): TransactionEntryKind {
  return isValidEntryKind(tx.entryKind) ? tx.entryKind : 'standard';
}

/** True for a contra-expense refund: type='expense' + entryKind='refund'. */
export function isRefundTransaction(
  tx: Pick<Transaction, 'type' | 'entryKind'>
): boolean {
  return tx.type === 'expense' && getTransactionEntryKind(tx) === 'refund';
}

/** True for a reconciliation adjustment row. */
export function isReconciliationAdjustment(
  tx: Pick<Transaction, 'entryKind'>
): boolean {
  return getTransactionEntryKind(tx) === 'reconciliation_adjustment';
}

/**
 * Return the positive, centavo-quantized transfer fee for a standard
 * transfer row. Anything else (non-transfer, non-standard, omitted, zero,
 * negative, or non-finite) yields 0.
 */
export function getTransferFeeAmount(
  tx: Pick<Transaction, 'type' | 'entryKind' | 'feeAmount'>
): number {
  if (tx.type !== 'transaction') return 0;
  if (getTransactionEntryKind(tx) !== 'standard') return 0;
  if (typeof tx.feeAmount !== 'number' || !Number.isFinite(tx.feeAmount)) {
    return 0;
  }
  if (tx.feeAmount <= 0) return 0;
  const centavos = toCentavos(tx.feeAmount);
  return centavos > 0 ? fromCentavos(centavos) : 0;
}

/** Return the trimmed fee category label or the default transfer fee category. */
export function getTransferFeeCategory(
  tx: Pick<Transaction, 'feeCategory'>
): string {
  if (typeof tx.feeCategory === 'string') {
    const trimmed = tx.feeCategory.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return DEFAULT_TRANSFER_FEE_CATEGORY;
}

/**
 * Return a copy of the transaction with canonical Phase 3 semantics:
 * entryKind defaults to 'standard', feeAmount is quantized and only kept on
 * standard transfers, feeCategory/feeCategoryId are null without a fee, and
 * categoryId/feeCategoryId are normalized to string-or-null.
 */
export function normalizeTransactionSemantics<T extends Partial<Transaction>>(
  tx: T
): T & {
  entryKind: TransactionEntryKind;
  feeAmount: number;
  feeCategory: string | null;
  categoryId: string | null;
  feeCategoryId: string | null;
} {
  const entryKind = getTransactionEntryKind(tx);
  const feeAmount = getTransferFeeAmount({
    type: tx.type as TransactionType,
    entryKind,
    feeAmount: tx.feeAmount,
  });
  const feeCategory = feeAmount > 0 ? getTransferFeeCategory(tx) : null;
  const categoryId =
    typeof tx.categoryId === 'string' && tx.categoryId.trim().length > 0
      ? tx.categoryId
      : null;
  const feeCategoryId =
    feeAmount > 0 &&
    typeof tx.feeCategoryId === 'string' &&
    tx.feeCategoryId.trim().length > 0
      ? tx.feeCategoryId
      : null;

  return {
    ...tx,
    entryKind,
    feeAmount,
    feeCategory,
    categoryId,
    feeCategoryId,
  };
}

/**
 * Validate Phase 3 transaction semantics. Returns a human-readable error
 * string, or null when the record is valid.
 */
export function validateTransactionSemantics(
  tx: Pick<
    Transaction,
    | 'type'
    | 'amount'
    | 'fromAccount'
    | 'toAccount'
    | 'entryKind'
    | 'feeAmount'
    | 'feeCategory'
  >
): string | null {
  if (
    typeof tx.amount !== 'number' ||
    !Number.isFinite(tx.amount) ||
    tx.amount <= 0
  ) {
    return 'Transaction amount must be a positive finite number';
  }

  if (
    tx.entryKind !== undefined &&
    tx.entryKind !== null &&
    !isValidEntryKind(tx.entryKind)
  ) {
    return `Invalid transaction entry kind: ${String(tx.entryKind)}`;
  }

  const entryKind = getTransactionEntryKind(tx);
  const feeAmount = tx.feeAmount ?? 0;
  if (
    typeof feeAmount !== 'number' ||
    !Number.isFinite(feeAmount) ||
    feeAmount < 0
  ) {
    return 'Transfer fee amount must be a non-negative finite number';
  }

  if (entryKind === 'refund') {
    if (tx.type !== 'expense') {
      return 'Refund transactions must have type "expense"';
    }
    if (!isAbsentAccount(tx.fromAccount)) {
      return 'Refund transactions must not have a source account';
    }
    if (!hasAccount(tx.toAccount)) {
      return 'Refund transactions require a destination account';
    }
    if (feeAmount !== 0) {
      return 'Refund transactions must not carry a transfer fee';
    }
    return null;
  }

  if (entryKind === 'reconciliation_adjustment') {
    if (feeAmount !== 0) {
      return 'Reconciliation adjustments must not carry a transfer fee';
    }
    const validIncome =
      tx.type === 'income' &&
      hasAccount(tx.toAccount) &&
      isAbsentAccount(tx.fromAccount);
    const validExpense =
      tx.type === 'expense' &&
      hasAccount(tx.fromAccount) &&
      isAbsentAccount(tx.toAccount);
    if (!validIncome && !validExpense) {
      return 'Reconciliation adjustments must be income to a destination account or expense from a source account';
    }
    return null;
  }

  // entryKind === 'standard'
  switch (tx.type) {
    case 'income':
      if (!hasAccount(tx.toAccount)) {
        return 'Income transactions require a destination account';
      }
      if (!isAbsentAccount(tx.fromAccount)) {
        return 'Income transactions must not have a source account';
      }
      if (feeAmount !== 0) {
        return 'Income transactions must not carry a transfer fee';
      }
      return null;
    case 'expense':
      if (!hasAccount(tx.fromAccount)) {
        return 'Expense transactions require a source account';
      }
      if (feeAmount !== 0) {
        return 'Expense transactions must not carry a transfer fee';
      }
      return null;
    case 'transaction':
      if (!hasAccount(tx.fromAccount)) {
        return 'Transfer transactions require a source account';
      }
      if (!hasAccount(tx.toAccount)) {
        return 'Transfer transactions require a destination account';
      }
      if (tx.fromAccount === tx.toAccount) {
        return 'Transfer source and destination accounts must differ';
      }
      if (!Number.isFinite(feeAmount) || feeAmount < 0) {
        return 'Transfer fee amount must be a non-negative finite number';
      }
      return null;
    default:
      return `Invalid transaction type: ${String(tx.type)}`;
  }
}

export interface ReconciliationAdjustmentDraft {
  type: 'income' | 'expense';
  entryKind: 'reconciliation_adjustment';
  amount: number;
  fromAccount: string | null;
  toAccount: string | null;
  category: string;
  categoryId: string | null;
  feeAmount: number;
  feeCategory: string | null;
  feeCategoryId: string | null;
  date: string;
  description: string;
}

/**
 * Build the transaction draft needed to post a reconciliation difference
 * (`difference = current - expected`). Positive (surplus) adds an income
 * adjustment to the account; negative (shortage) adds an expense adjustment
 * from the account. Amounts are centavo-quantized.
 */
export function buildReconciliationAdjustmentDraft(
  accountId: string,
  difference: number,
  date: string,
  description?: string
): ReconciliationAdjustmentDraft {
  if (typeof difference !== 'number' || !Number.isFinite(difference)) {
    throw new Error('Reconciliation adjustment difference must be finite');
  }
  const differenceC = toCentavos(difference);
  if (differenceC === 0) {
    throw new Error('Reconciliation adjustment difference must be nonzero');
  }
  const amount = fromCentavos(Math.abs(differenceC));
  const resolvedDescription =
    description && description.length > 0
      ? description
      : 'Balance reconciliation adjustment';

  if (differenceC > 0) {
    return {
      type: 'income',
      entryKind: 'reconciliation_adjustment',
      amount,
      fromAccount: null,
      toAccount: accountId,
      category: RECONCILIATION_ADJUSTMENT_CATEGORY,
      categoryId: null,
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      date,
      description: resolvedDescription,
    };
  }

  return {
    type: 'expense',
    entryKind: 'reconciliation_adjustment',
    amount,
    fromAccount: accountId,
    toAccount: null,
    category: RECONCILIATION_ADJUSTMENT_CATEGORY,
    categoryId: null,
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    date,
    description: resolvedDescription,
  };
}

/**
 * Resolve a category's current display name by ID, falling back to the stored
 * denormalized label when the ID is absent or not present in `categories`.
 */
export function resolveCategoryDisplayName(
  categoryName: string,
  categoryId: string | null | undefined,
  categories: Pick<Category, 'id' | 'name'>[]
): string {
  if (typeof categoryId === 'string' && categoryId.length > 0) {
    const matched = categories.find((category) => category.id === categoryId);
    if (matched) return matched.name;
  }
  return categoryName;
}
