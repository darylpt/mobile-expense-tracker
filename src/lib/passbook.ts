// ============================================================
// passbook.ts — Pure passbook statement builder & column labels
//
// Builds a running-balance statement for a single account using
// centavo-quantized integer math. No side effects.
// ============================================================

import type {
  Account,
  Transaction,
  TransactionEntryKind,
  TransactionType,
} from '@/types';
import { isLiabilityAccount } from './account-types';
import { fromCentavos, toCentavos } from './money';
import {
  getTransactionEntryKind,
  getTransferFeeAmount,
  getTransferFeeCategory,
} from './transaction-semantics';

export type PassbookLabelMode = 'consumer' | 'accounting';

export interface PassbookColumnHeaders {
  outLabel: string;
  inLabel: string;
  balanceLabel: string;
  legend?: string;
}

export interface PassbookRow {
  id: string;
  date: string;
  description: string;
  category: string;
  type: TransactionType;
  entryKind: TransactionEntryKind;
  feeAmount: number;
  feeCategory: string | null;
  counterpartyAccountId: string | null;
  counterpartyAccountName: string | null;
  outflow: number | null;
  inflow: number | null;
  runningBalance: number;
  createdAt: number;
  transaction: Transaction;
}

export interface PassbookStatement {
  accountId: string;
  accountName: string;
  isLiability: boolean;
  monthStr: string | null;
  openingBalance: number;
  closingBalance: number;
  totalInflow: number;
  totalOutflow: number;
  rows: PassbookRow[];
}

export interface DisplayLiabilityBalance {
  amountOwed: number;
  isOverpayment: boolean;
  overpaymentAmount: number;
}

/**
 * Convert a canonical signed liability balance (where negative means owed
 * and positive means overpayment/credit) into display-ready values using
 * centavo-quantized math.
 */
export function toDisplayLiabilityBalance(
  signedBalance: number
): DisplayLiabilityBalance {
  const centavos = toCentavos(signedBalance);
  if (centavos < 0) {
    return {
      amountOwed: fromCentavos(-centavos),
      isOverpayment: false,
      overpaymentAmount: 0,
    };
  }
  if (centavos > 0) {
    return {
      amountOwed: 0,
      isOverpayment: true,
      overpaymentAmount: fromCentavos(centavos),
    };
  }
  return {
    amountOwed: 0,
    isOverpayment: false,
    overpaymentAmount: 0,
  };
}

/**
 * Return passbook column labels and optional accounting legend
 * for consumer vs accounting mode and asset vs liability account.
 */
export function getPassbookHeaders(
  mode: PassbookLabelMode,
  isLiability = false
): PassbookColumnHeaders {
  if (mode === 'accounting') {
    if (isLiability) {
      return {
        outLabel: 'Credit (Charge)',
        inLabel: 'Debit (Pay)',
        balanceLabel: 'Owed',
        legend:
          'Liability account: Credit increases amount owed, Debit decreases amount owed.',
      };
    }
    return {
      outLabel: 'Credit (Out)',
      inLabel: 'Debit (In)',
      balanceLabel: 'Balance',
      legend:
        'Asset account: Debit increases balance, Credit decreases balance.',
    };
  }

  if (isLiability) {
    return {
      outLabel: 'Charge',
      inLabel: 'Payment',
      balanceLabel: 'Owed',
    };
  }
  return {
    outLabel: 'OUT (-)',
    inLabel: 'IN (+)',
    balanceLabel: 'Balance',
  };
}

/**
 * Compare two transactions chronologically: (date ASC, createdAt ASC, id ASC).
 */
function compareChronological(a: Transaction, b: Transaction): number {
  if (a.date < b.date) return -1;
  if (a.date > b.date) return 1;
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/**
 * Build a running-balance passbook statement for a single account.
 *
 * - Filters transactions affecting `account.id` (fromAccount or toAccount).
 * - Sorts chronologically by (date ASC, createdAt ASC, id ASC) before computing
 *   exact centavo-quantized running balances.
 * - If `monthStr` (e.g. "2026-12") is provided, prior transactions fold into
 *   `openingBalance`, transactions in `monthStr` become statement rows, and
 *   future transactions are excluded.
 * - Returns `rows` in newest-first order.
 */
export function buildAccountPassbook(
  allTransactions: Transaction[],
  account: Account,
  accounts: Account[],
  monthStr?: string | null
): PassbookStatement {
  const normalizedMonth =
    typeof monthStr === 'string' && monthStr.trim().length > 0
      ? monthStr.trim()
      : null;
  const monthStart = normalizedMonth ? `${normalizedMonth}-01` : null;

  const accountNameById = new Map<string, string>();
  for (const acct of accounts) {
    accountNameById.set(acct.id, acct.name);
  }
  accountNameById.set(account.id, account.name);

  const affecting = allTransactions
    .filter((tx) => tx.fromAccount === account.id || tx.toAccount === account.id)
    .sort(compareChronological);

  let openingCentavos = toCentavos(account.startingBalance);
  const statementTxs: Transaction[] = [];

  // Account movements in centavos for one transaction:
  //  - standard transfer: source pays principal + atomic fee; destination
  //    receives principal
  //  - refund (expense with toAccount, no source): destination is credited
  //  - reconciliation adjustment / income / expense: generic account legs
  const movementsFor = (
    tx: Transaction
  ): { inflowC: number; outflowC: number } => {
    const amountC = toCentavos(tx.amount);
    const feeC = toCentavos(getTransferFeeAmount(tx));
    const isInflow = tx.toAccount === account.id;
    const isOutflow = tx.fromAccount === account.id;
    const inflowC = isInflow ? amountC : 0;
    const outflowC = isOutflow
      ? tx.type === 'transaction'
        ? amountC + feeC
        : amountC
      : 0;
    return { inflowC, outflowC };
  };

  for (const tx of affecting) {
    if (monthStart !== null && normalizedMonth !== null) {
      if (tx.date < monthStart) {
        const { inflowC, outflowC } = movementsFor(tx);
        openingCentavos += inflowC - outflowC;
      } else if (tx.date.startsWith(normalizedMonth)) {
        statementTxs.push(tx);
      }
      // Transactions after `normalizedMonth` are excluded
    } else {
      statementTxs.push(tx);
    }
  }

  let runningCentavos = openingCentavos;
  let totalInflowCentavos = 0;
  let totalOutflowCentavos = 0;
  const chronologicalRows: PassbookRow[] = [];

  for (const tx of statementTxs) {
    const isInflow = tx.toAccount === account.id;
    const isOutflow = tx.fromAccount === account.id;
    const { inflowC: inflowCentavos, outflowC: outflowCentavos } =
      movementsFor(tx);

    totalInflowCentavos += inflowCentavos;
    totalOutflowCentavos += outflowCentavos;
    runningCentavos += inflowCentavos - outflowCentavos;

    let counterpartyAccountId: string | null = null;
    if (isOutflow && tx.toAccount && tx.toAccount !== account.id) {
      counterpartyAccountId = tx.toAccount;
    } else if (isInflow && tx.fromAccount && tx.fromAccount !== account.id) {
      counterpartyAccountId = tx.fromAccount;
    }

    const counterpartyAccountName = counterpartyAccountId
      ? (accountNameById.get(counterpartyAccountId) ?? null)
      : null;

    const feeAmount = getTransferFeeAmount(tx);
    const feeCategory =
      feeAmount > 0 ? getTransferFeeCategory(tx) : null;

    chronologicalRows.push({
      id: tx.id,
      date: tx.date,
      description: tx.description ?? '',
      category: tx.category,
      type: tx.type,
      entryKind: getTransactionEntryKind(tx),
      feeAmount,
      feeCategory,
      counterpartyAccountId,
      counterpartyAccountName,
      outflow: isOutflow ? fromCentavos(outflowCentavos) : null,
      inflow: isInflow ? fromCentavos(inflowCentavos) : null,
      runningBalance: fromCentavos(runningCentavos),
      createdAt: tx.createdAt,
      transaction: tx,
    });
  }

  return {
    accountId: account.id,
    accountName: account.name,
    isLiability: isLiabilityAccount(account),
    monthStr: normalizedMonth,
    openingBalance: fromCentavos(openingCentavos),
    closingBalance: fromCentavos(runningCentavos),
    totalInflow: fromCentavos(totalInflowCentavos),
    totalOutflow: fromCentavos(totalOutflowCentavos),
    rows: chronologicalRows.reverse(),
  };
}
