'use client';

// ============================================================
// Account Detail (Passbook Statement) Page
//
// Static-export safe: reads `?id=<accountId>` (and optional
// `&reconcile=1`) from useSearchParams() inside <Suspense>.
// Never uses a dynamic [id] route segment.
// ============================================================

import React, { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Header } from '@/components/layout/Header';
import { AccountPassbookTable } from '@/components/accounts/AccountPassbookTable';
import { ReconcileDrawer } from '@/components/accounts/ReconcileDrawer';
import { EditTransactionModal } from '@/components/forms/EditTransactionModal';
import { useTransactionContext } from '@/context/TransactionContext';
import { useAuth } from '@/context/AuthContext';
import { useQuickAdd } from '@/context/QuickAddContext';
import { buildAccountPassbook, toDisplayLiabilityBalance } from '@/lib/passbook';
import { isCashAccount } from '@/lib/reconciliation';
import { formatSignedPhp } from '@/lib/money';
import { getPayLiabilityLabel } from '@/lib/account-labels';
import { getTransferCategoryName } from '@/lib/pay-prefill';
import {
  ACCOUNT_TYPE_LABELS,
  isArchivedAccount,
  isLiabilityAccount,
  normalizeAccountMetadata,
} from '@/lib/account-types';
import type { Transaction } from '@/types';

function DetailLoadingFallback() {
  return (
    <div className="space-y-4">
      <div className="h-5 w-32 animate-pulse rounded bg-[var(--surface-subtle)]" />
      <div className="passbook-card p-5">
        <div className="h-7 w-48 animate-pulse rounded bg-[var(--surface-subtle)]" />
        <div className="mt-2 h-8 w-40 animate-pulse rounded bg-[var(--surface-subtle)]" />
      </div>
      <div className="passbook-card space-y-3 p-5">
        {[1, 2, 3, 4].map((n) => (
          <div
            key={n}
            className="h-10 w-full animate-pulse rounded bg-[var(--surface-subtle)]"
          />
        ))}
      </div>
    </div>
  );
}

function AccountDetailContent() {
  const searchParams = useSearchParams();
  const accountId = searchParams.get('id')?.trim() ?? '';
  const initialReconcile = searchParams.get('reconcile') === '1' || searchParams.get('reconcile') === 'true';

  const {
    accounts,
    transactions,
    categories,
    isLoading,
    isScopeVerified,
    hideAmounts = false,
  } = useTransactionContext();
  const { state: authState, user } = useAuth();
  const { openQuickAdd } = useQuickAdd();

  const [showReconcile, setShowReconcile] = useState(initialReconcile);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  const canReadLocalData =
    isScopeVerified &&
    (authState === 'disabled' ||
      (authState === 'authenticated' && Boolean(user?.id)));

  const account = useMemo(
    () => (canReadLocalData && accountId ? accounts.find((a) => a.id === accountId) ?? null : null),
    [canReadLocalData, accounts, accountId]
  );

  // Current all-time ending balance across all recorded transactions for this account
  const currentEndingBalance = useMemo(() => {
    if (!account || !canReadLocalData) return 0;
    return buildAccountPassbook(transactions, account, accounts, null).closingBalance;
  }, [account, canReadLocalData, transactions, accounts]);

  const transferCategory = useMemo(
    () => getTransferCategoryName(categories),
    [categories]
  );

  if (isLoading || !canReadLocalData) {
    return <DetailLoadingFallback />;
  }

  if (!accountId || !account) {
    return (
      <div className="passbook-card mx-auto max-w-lg px-6 py-12 text-center">
        <h2 className="text-base font-semibold text-[var(--ink-primary)]">
          Account not found
        </h2>
        <p className="mt-2 text-sm text-[var(--ink-secondary)]">
          {accountId
            ? 'We could not find an account matching that link. It may have been removed or renamed.'
            : 'Select an account from the Accounts hub to view its running-balance passbook.'}
        </p>
        <Link
          href="/accounts"
          className="mt-5 inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)]"
        >
          <span aria-hidden="true">←</span>
          <span>Back to Accounts</span>
        </Link>
      </div>
    );
  }

  const cashBadge = isCashAccount(account);
  const archived = isArchivedAccount(account);
  const meta = normalizeAccountMetadata(account);
  const liability = isLiabilityAccount(account);
  const liabilityDisplay = toDisplayLiabilityBalance(currentEndingBalance);
  const typeLabel = account.accountType ? ACCOUNT_TYPE_LABELS[account.accountType] : null;
  const creditLimit = meta.creditLimit;
  const utilizationPct =
    liability && creditLimit !== null && creditLimit > 0
      ? (liabilityDisplay.amountOwed / creditLimit) * 100
      : null;

  return (
    <div className="space-y-6">
      {/* Back navigation */}
      <div className="flex items-center gap-2 text-xs font-medium text-[var(--ink-secondary)]">
        <Link
          href="/accounts"
          className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
        >
          <span aria-hidden="true">←</span>
          <span>Back to Accounts</span>
        </Link>
        <span className="text-[var(--ink-muted)]">/</span>
        <span className="truncate text-[var(--ink-primary)]">{account.name}</span>
      </div>

      {/* Account Summary Header */}
      <div className="passbook-card p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold tracking-tight text-[var(--ink-primary)] sm:text-2xl">
                {account.name}
              </h2>
              {(typeLabel || cashBadge) && (
                <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ink-secondary)]">
                  {typeLabel ?? 'Cash'}
                </span>
              )}
              {liability && meta.statementDay !== null && (
                <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                  Statement day {meta.statementDay}
                </span>
              )}
              {liability && meta.paymentDueDay !== null && (
                <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ink-secondary)]">
                  Due day {meta.paymentDueDay}
                </span>
              )}
              {archived && (
                <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ink-secondary)]">
                  Archived
                </span>
              )}
            </div>
            <p className="mt-1 text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
              {liability ? 'Amount Owed' : 'Current Ending Balance'}
            </p>
            <p
              className={`mt-0.5 text-2xl font-bold tabular-money ${
                liability
                  ? 'text-[var(--ink-primary)]'
                  : currentEndingBalance < 0
                    ? 'text-[var(--semantic-danger)]'
                    : 'text-[var(--ink-primary)]'
              }`}
            >
              {liability
                ? formatSignedPhp(liabilityDisplay.amountOwed, { hideAmounts })
                : formatSignedPhp(currentEndingBalance, { hideAmounts })}
            </p>
            {liability && liabilityDisplay.isOverpayment && (
              <span className="mt-1.5 inline-flex rounded-full bg-semantic-positive-soft px-2 py-0.5 text-xs font-semibold text-semantic-positive">
                Credit balance {formatSignedPhp(liabilityDisplay.overpaymentAmount, { hideAmounts })}
              </span>
            )}
            {utilizationPct !== null && creditLimit !== null && (
              <div className="mt-3 max-w-xs">
                <div className="mb-1 flex items-center justify-between text-xs text-[var(--ink-muted)]">
                  <span>Credit utilization</span>
                  <span
                    className={`tabular-money font-semibold ${
                      utilizationPct >= 80
                        ? 'text-[var(--semantic-danger)]'
                        : utilizationPct >= 50
                          ? 'text-[var(--semantic-warning)]'
                          : 'text-[var(--ink-secondary)]'
                    }`}
                  >
                    {Math.round(utilizationPct)}% of{' '}
                    {formatSignedPhp(creditLimit, { hideAmounts })}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={`${account.name} credit utilization`}
                  aria-valuemin={0}
                  aria-valuemax={Math.max(100, Math.ceil(utilizationPct))}
                  aria-valuenow={Math.max(0, Math.round(utilizationPct))}
                  aria-valuetext={`${Math.max(0, Math.round(utilizationPct))}% used`}
                  className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]"
                >
                  <div
                    className={`h-full rounded-full ${
                      utilizationPct >= 80
                        ? 'bg-[var(--semantic-danger)]'
                        : utilizationPct >= 50
                          ? 'bg-[var(--semantic-warning)]'
                          : 'bg-[var(--ink-secondary)]'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, utilizationPct))}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {archived && (
              <span className="text-xs font-medium text-[var(--ink-muted)]">
                Archived — no new entries.
              </span>
            )}
            {liability && (
              <button
                type="button"
                disabled={archived}
                onClick={() => {
                  if (archived) return;
                  openQuickAdd({
                    type: 'transaction',
                    accountContext: { accountId: account.id, direction: 'in' },
                    category: transferCategory,
                    description: `Pay ${account.name}`,
                  });
                }}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] disabled:opacity-100"
              >
                <span>{getPayLiabilityLabel(account.accountType)}</span>
              </button>
            )}

            <button
              type="button"
              disabled={archived}
              onClick={() => {
                if (archived) return;
                openQuickAdd({ accountContext: { accountId: account.id } });
              }}
              className={
                liability
                  ? 'inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3.5 py-2 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] disabled:opacity-100'
                  : 'inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] disabled:opacity-100'
              }
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
                className="h-3.5 w-3.5"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 4.5v15m7.5-7.5h-15"
                />
              </svg>
              <span>Add Entry</span>
            </button>

            <button
              type="button"
              onClick={() => setShowReconcile((open) => !open)}
              aria-expanded={showReconcile}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                showReconcile
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--ink-primary)] hover:bg-[var(--surface-subtle)]'
              }`}
            >
              <span>{showReconcile ? 'Hide Reconcile' : 'Reconcile'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Inline Reconcile Drawer */}
      {showReconcile && (
        <ReconcileDrawer
          account={account}
          onClose={() => setShowReconcile(false)}
        />
      )}

      {/* Main Passbook Statement */}
      <AccountPassbookTable
        account={account}
        onEditTransaction={(transaction) => setEditingTx(transaction)}
      />

      <EditTransactionModal
        transaction={editingTx}
        onClose={() => setEditingTx(null)}
      />
    </div>
  );
}

export default function AccountDetailPage() {
  return (
    <div className="flex flex-1 flex-col surface-canvas">
      <Header title="Account Statement" />

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 sm:px-6 focus:outline-none"
      >
        <Suspense fallback={<DetailLoadingFallback />}>
          <AccountDetailContent />
        </Suspense>
      </main>
    </div>
  );
}
