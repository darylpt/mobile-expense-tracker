// ============================================================
// RecentTransactionsStrip - Overview selected-month activity
// ============================================================

'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { useTransactions } from '@/hooks/useTransactions';
import { useAccounts } from '@/hooks/useAccounts';
import { useCategories } from '@/hooks/useCategories';
import { useTransactionContext } from '@/context/TransactionContext';
import { useQuickAdd } from '@/context/QuickAddContext';
import { formatSignedPhp } from '@/lib/money';
import { accountLabel } from '@/lib/orphans';
import {
  getTransferFeeAmount,
  getTransferFeeCategory,
  isReconciliationAdjustment,
  isRefundTransaction,
  resolveCategoryDisplayName,
} from '@/lib/transaction-semantics';
import type { Account, Transaction } from '@/types';

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return isoDate;
  }
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatTransactionAccounts(tx: Transaction, accounts: Account[]): string {
  if (isRefundTransaction(tx)) {
    return accountLabel(tx.toAccount, accounts) || 'Unassigned';
  }

  const from = accountLabel(tx.fromAccount, accounts);
  const to = accountLabel(tx.toAccount, accounts);

  if (tx.type === 'income') {
    return to || 'Unassigned';
  }
  if (tx.type === 'transaction') {
    if (from && to) return `${from} \u2192 ${to}`;
    return from || to || 'Unassigned';
  }
  if (from && to) {
    return `${from} \u2192 ${to}`;
  }
  return from || 'Unassigned';
}

export function RecentTransactionsStrip(): React.JSX.Element | null {
  const { transactions, sortedTransactions, isLoading } = useTransactions();
  const { accounts } = useAccounts();
  const { categories } = useCategories();
  const { hideAmounts } = useTransactionContext();
  const { openQuickAdd } = useQuickAdd();

  const recentTransactions = useMemo(
    () => sortedTransactions.slice(0, 5),
    [sortedTransactions]
  );

  // Do not show while loading or during global empty-state onboarding
  if (isLoading || transactions.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Recent Transactions"
      className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold ink-primary">Recent Transactions</h2>
        <Link
          href="/transactions"
          className="inline-flex min-h-11 items-center py-1 text-xs font-medium text-accent transition-opacity hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-6 sm:text-sm"
        >
          View all in Ledger
        </Link>
      </div>

      {recentTransactions.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 py-6 text-center">
          <p className="text-sm ink-muted">No transactions recorded for this month.</p>
          <button
            type="button"
            onClick={() => openQuickAdd()}
            className="inline-flex min-h-11 items-center text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-6"
          >
            Add a transaction
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--border-hairline)]">
          {recentTransactions.map((tx) => {
            const trimmedDesc = tx.description?.trim() ?? '';
            const hasDescription = trimmedDesc.length > 0;
            const displayCategory = resolveCategoryDisplayName(
              tx.category,
              tx.categoryId,
              categories
            );
            const headline = hasDescription ? trimmedDesc : displayCategory;
            const accountSummary = formatTransactionAccounts(tx, accounts);
            const isRefund = isRefundTransaction(tx);
            const isAdjustment = isReconciliationAdjustment(tx);
            const feeAmount = getTransferFeeAmount(tx);
            const feeCategory = feeAmount > 0 ? getTransferFeeCategory(tx) : null;

            const amountText = isRefund
              ? formatSignedPhp(tx.amount, { showPlus: true, hideAmounts })
              : isAdjustment
                ? tx.type === 'income'
                  ? formatSignedPhp(tx.amount, { showPlus: true, hideAmounts })
                  : formatSignedPhp(-tx.amount, { hideAmounts })
                : tx.type === 'income'
                  ? formatSignedPhp(tx.amount, { showPlus: true, hideAmounts })
                  : tx.type === 'expense'
                    ? formatSignedPhp(-tx.amount, { hideAmounts })
                    : formatSignedPhp(tx.amount, { hideAmounts });

            const amountColorClass = isRefund
              ? 'text-semantic-positive'
              : isAdjustment
                ? tx.type === 'income'
                  ? 'text-semantic-positive'
                  : 'ink-primary'
                : tx.type === 'income'
                  ? 'text-semantic-positive'
                  : tx.type === 'transaction'
                    ? 'ink-secondary'
                    : 'ink-primary';

            const dotClass = isRefund
              ? 'bg-[var(--semantic-positive)]'
              : isAdjustment
                ? 'bg-[var(--semantic-warning)]'
                : tx.type === 'income'
                  ? 'bg-[var(--semantic-positive)]'
                  : tx.type === 'transaction'
                    ? 'bg-[var(--accent-primary)]'
                    : 'bg-[var(--semantic-danger)]';

            return (
              <li
                key={tx.id}
                className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="line-clamp-2 min-w-0 break-words text-sm font-medium ink-primary">
                        {headline}
                      </p>
                      {isRefund && (
                        <span className="shrink-0 rounded-full bg-semantic-positive-soft px-2 py-0.5 text-xs font-semibold text-semantic-positive">
                          Refund
                        </span>
                      )}
                      {isAdjustment && (
                        <span className="shrink-0 rounded-full bg-semantic-warning-soft px-2 py-0.5 text-xs font-semibold text-semantic-warning">
                          Adjustment
                        </span>
                      )}
                      {feeAmount > 0 && (
                        <span
                          title={feeCategory ?? undefined}
                          className="shrink-0 rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium ink-muted tabular-money"
                        >
                          +{formatSignedPhp(feeAmount, { hideAmounts })} fee
                        </span>
                      )}
                    </div>
                    <p className="flex min-w-0 items-center text-xs ink-muted">
                      <span className="min-w-0 break-words line-clamp-2">
                        {hasDescription ? `${displayCategory} \u00b7 ` : ''}
                        {accountSummary}
                      </span>
                      <span className="shrink-0 whitespace-nowrap">
                        {' \u00b7 '}
                        {formatShortDate(tx.date)}
                      </span>
                    </p>
                  </div>
                </div>
                <span className={`tabular-money shrink-0 text-sm font-semibold ${amountColorClass}`}>
                  {amountText}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
