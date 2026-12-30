// ============================================================
// reconciliation.ts — Pure function for Available Balance screen
//
// Computes the expected balance per account as of a given date,
// based on transaction history. No side effects.
// ============================================================

import type { Transaction, Account, AccountType } from '@/types';
import { fromCentavos, subtractMoney, toCentavos } from './money';
import { getTransferFeeAmount } from './transaction-semantics';

/** One row in the Available Balance reconciliation table. */
export interface ExpectedBalanceRow {
  accountId: string;
  accountName: string;
  /** Optional account subtype so callers can classify typed cash/liability rows. */
  accountType?: AccountType;
  expected: number; // running balance as of the date
}

export type ReconciliationStatus = 'balanced' | 'surplus' | 'shortage';

export interface ReconciliationDiff {
  difference: number;
  status: ReconciliationStatus;
}

/**
 * Compute the signed reconciliation difference (`current - expected`)
 * using centavo-quantized math so tiny float drift never triggers false
 * surplus/shortage statuses.
 */
export function calculateReconciliationDiff(
  current: number,
  expected: number
): ReconciliationDiff {
  const difference = subtractMoney(current, expected);
  const status: ReconciliationStatus =
    difference > 0 ? 'surplus' : difference < 0 ? 'shortage' : 'balanced';
  return { difference, status };
}

/**
 * Identify a Cash account via explicit `accountType === 'cash'`, legacy `'cash'`
 * id slug, or migrated UUID account named "Cash".
 */
export function isCashAccount(
  account: Pick<Account, 'id' | 'name' | 'accountType'>
): boolean {
  const id = typeof account?.id === 'string' ? account.id.trim().toLowerCase() : '';
  const name =
    typeof account?.name === 'string' ? account.name.trim().toLowerCase() : '';
  return account?.accountType === 'cash' || id === 'cash' || name === 'cash';
}

/**
 * Compute the expected balance for each account as of `asOfDate`.
 *
 * - Each account starts at `account.startingBalance`.
 * - All transactions with `date <= asOfDate` affect the balance:
 *   - Income:   `toAccount` gets +amount
 *   - Expense/refund: `fromAccount` gets −amount (when present);
 *     `toAccount` gets +amount (credits a refund destination)
 *   - Transfer: `fromAccount` gets −(amount + feeAmount), `toAccount` gets +amount
 *   - Reconciliation adjustment: income credits `toAccount`; expense debits
 *     `fromAccount`, matching posted adjustment rows so the expected balance
 *     converges to the reconciled current balance.
 *
 * Every account is included (even zero-balance) so the user can reconcile.
 * Results sorted by account sortOrder (same order as Settings).
 */
export function calculateExpectedBalances(
  allTransactions: Transaction[],
  accounts: Account[],
  asOfDate: string
): ExpectedBalanceRow[] {
  const netFlowCentavos = new Map<string, number>();

  for (const tx of allTransactions) {
    if (tx.date > asOfDate) continue;
    const amountCentavos = toCentavos(tx.amount);

    switch (tx.type) {
      case 'income':
        if (tx.toAccount) {
          netFlowCentavos.set(
            tx.toAccount,
            (netFlowCentavos.get(tx.toAccount) ?? 0) + amountCentavos
          );
        }
        break;
      case 'expense':
        if (tx.fromAccount) {
          netFlowCentavos.set(
            tx.fromAccount,
            (netFlowCentavos.get(tx.fromAccount) ?? 0) - amountCentavos
          );
        }
        if (tx.toAccount) {
          netFlowCentavos.set(
            tx.toAccount,
            (netFlowCentavos.get(tx.toAccount) ?? 0) + amountCentavos
          );
        }
        break;
      case 'transaction':
        // Transfer: source loses principal + atomic fee, destination gains
        // principal.
        if (tx.fromAccount) {
          const feeC = toCentavos(getTransferFeeAmount(tx));
          netFlowCentavos.set(
            tx.fromAccount,
            (netFlowCentavos.get(tx.fromAccount) ?? 0) - (amountCentavos + feeC)
          );
        }
        if (tx.toAccount) {
          netFlowCentavos.set(
            tx.toAccount,
            (netFlowCentavos.get(tx.toAccount) ?? 0) + amountCentavos
          );
        }
        break;
    }
  }

  // Build sort map from accounts (respect Settings reorder)
  const sortMap = new Map(accounts.map((a) => [a.id, a.sortOrder]));

  const rows: ExpectedBalanceRow[] = accounts.map((acct) => ({
    accountId: acct.id,
    accountName: acct.name,
    accountType: acct.accountType,
    expected: fromCentavos(
      toCentavos(acct.startingBalance) + (netFlowCentavos.get(acct.id) ?? 0)
    ),
  }));

  rows.sort((a, b) => (sortMap.get(a.accountId) ?? 0) - (sortMap.get(b.accountId) ?? 0));
  return rows;
}
