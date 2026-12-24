// ============================================================
// Main Application Page (Overview)
// Displays Quick Add, Monthly Summary & Budget Watchlist,
// Recent Transactions strip, and mobile Category Breakdown.
// ============================================================

'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { Header } from '@/components/layout/Header';
import { QuickAddForm } from '@/components/forms/QuickAddForm';
import { MonthlySummaryCard } from '@/components/summary/MonthlySummaryCard';
import { CategoryBreakdown } from '@/components/summary/CategoryBreakdown';
import { useTransactions } from '@/hooks/useTransactions';
import { useAccounts } from '@/hooks/useAccounts';
import { useTransactionContext } from '@/context/TransactionContext';
import { useQuickAdd } from '@/context/QuickAddContext';
import { formatSignedPhp } from '@/lib/money';
import { accountLabel } from '@/lib/orphans';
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

function RecentTransactionsStrip() {
  const { transactions, sortedTransactions, isLoading } = useTransactions();
  const { accounts } = useAccounts();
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
          className="text-xs font-medium text-semantic-jade transition-opacity hover:underline sm:text-sm"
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
            className="text-xs font-medium text-semantic-jade hover:underline"
          >
            Add a transaction
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--border-hairline)]">
          {recentTransactions.map((tx) => {
            const trimmedDesc = tx.description?.trim() ?? '';
            const hasDescription = trimmedDesc.length > 0;
            const headline = hasDescription ? trimmedDesc : tx.category;
            const accountSummary = formatTransactionAccounts(tx, accounts);

            const amountText =
              tx.type === 'income'
                ? formatSignedPhp(tx.amount, { showPlus: true, hideAmounts })
                : tx.type === 'expense'
                  ? formatSignedPhp(-tx.amount, { hideAmounts })
                  : formatSignedPhp(tx.amount, { hideAmounts });

            const amountColorClass =
              tx.type === 'income'
                ? 'text-semantic-jade'
                : tx.type === 'transaction'
                  ? 'text-slate-600 dark:text-slate-400'
                  : 'ink-primary';

            const dotClass =
              tx.type === 'income'
                ? 'bg-[var(--semantic-jade)]'
                : tx.type === 'transaction'
                  ? 'bg-slate-500 dark:bg-slate-400'
                  : 'bg-[var(--ink-primary)]';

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
                    <p className="truncate text-sm font-medium ink-primary">
                      {headline}
                    </p>
                    <p className="truncate text-xs ink-muted">
                      {hasDescription ? `${tx.category} \u00b7 ` : ''}
                      {accountSummary}
                      {' \u00b7 '}
                      {formatShortDate(tx.date)}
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

export default function Home() {
  return (
    <div className="surface-canvas flex min-h-screen flex-col">
      <Header />

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-6 pb-24 sm:px-6 md:pb-6">
        {/* Quick Add Form (desktop inline + mobile disclosure) */}
        <section>
          <QuickAddForm />
        </section>

        {/* Overview Summary, Accounts & Shared Budget Watchlist */}
        <section>
          <MonthlySummaryCard />
        </section>

        {/* Compact Recent Transactions Strip */}
        <RecentTransactionsStrip />

        {/* Category & Account Breakdown — mobile only (desktop uses tables + watchlist) */}
        <section className="md:hidden">
          <CategoryBreakdown />
        </section>
      </main>

      {/* Footer */}
      <footer className="border-hairline border-t py-4 text-center text-xs ink-muted">
        Expense Tracker &middot; Local-first sync &middot; Data stored locally &amp; synced when online
      </footer>
    </div>
  );
}
