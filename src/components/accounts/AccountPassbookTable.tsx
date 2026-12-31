'use client';

// ============================================================
// AccountPassbookTable — Running-balance passbook statement
//
// Renders a single account's PassbookStatement in both desktop
// table and mobile passbook card layouts with consumer
// ("OUT / IN") vs accounting ("Debit / Credit") column modes.
// ============================================================

import React, { useMemo, useState } from 'react';
import type { Account, Category, MonthYear, Transaction } from '@/types';
import {
  buildAccountPassbook,
  getPassbookHeaders,
  toDisplayLiabilityBalance,
  type PassbookRow,
  type PassbookStatement,
} from '@/lib/passbook';
import { formatSignedPhp } from '@/lib/money';
import { resolveCategoryDisplayName } from '@/lib/transaction-semantics';
import {
  formatMonthYear,
  getNextMonthYear,
  getPreviousMonthYear,
} from '@/lib/utils';
import { usePassbookMode } from '@/hooks/usePassbookMode';
import { useTransactions } from '@/hooks/useTransactions';
import { useTransactionContext } from '@/context/TransactionContext';

export type PassbookScopeFilter = 'month' | 'all';

export interface AccountPassbookTableProps {
  /** Account whose passbook statement is rendered */
  account: Account;
  /** Optional transaction list override (defaults to TransactionContext) */
  allTransactions?: Transaction[];
  /** Optional accounts list override (defaults to TransactionContext) */
  accounts?: Account[];
  /** Optional categories list for resolving renamed category labels by UUID */
  categories?: Pick<Category, 'id' | 'name'>[];
  /** Optional monthYear override (defaults to useTransactions().monthYear) */
  monthYear?: MonthYear;
  /** Optional hideAmounts override (defaults to TransactionContext) */
  hideAmounts?: boolean;
  /** Whether this account is a liability account (defaults to false) */
  isLiability?: boolean;
  /** Initial period filter: 'month' (Selected Month) or 'all' (All Time) */
  initialScope?: PassbookScopeFilter;
  /** Optional callback invoked when a passbook row is clicked */
  onRowClick?: (row: PassbookRow) => void;
  /** Optional callback invoked when the expanded row's Edit action is used */
  onEditTransaction?: (transaction: Transaction) => void;
}

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/** Format an ISO YYYY-MM-DD date string without timezone shifts. */
function formatPassbookDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(monthIdx) ||
    !Number.isFinite(day) ||
    monthIdx < 0 ||
    monthIdx > 11
  ) {
    return isoDate;
  }
  return `${SHORT_MONTHS[monthIdx]} ${day}, ${year}`;
}

/** Return the primary headline for a passbook row — never "No description". */
function getRowHeadline(
  row: PassbookRow,
  resolvedCategory?: string
): {
  headline: string;
  showCategoryBadge: boolean;
} {
  const trimmedDesc = row.description.trim();
  const trimmedCat = (resolvedCategory ?? row.category).trim();
  if (trimmedDesc.length > 0) {
    return {
      headline: trimmedDesc,
      showCategoryBadge: trimmedCat.length > 0,
    };
  }
  return {
    headline: trimmedCat.length > 0 ? trimmedCat : 'Uncategorized',
    showCategoryBadge: false,
  };
}

function getTypeLabel(type: PassbookRow['type']): string {
  switch (type) {
    case 'income':
      return 'Income';
    case 'expense':
      return 'Expense';
    case 'transaction':
      return 'Transfer';
  }
}

/** Render a signed liability balance as positive Amount Owed plus a Credit pill when overpaid. */
function LiabilityBalanceValue({
  signedBalance,
  hideAmounts,
  align = 'end',
}: {
  signedBalance: number;
  hideAmounts: boolean;
  align?: 'start' | 'end';
}) {
  const display = toDisplayLiabilityBalance(signedBalance);
  return (
    <span
      className={`inline-flex min-w-0 max-w-full flex-wrap items-center gap-1.5 ${
        align === 'start' ? 'justify-start' : 'justify-end'
      }`}
    >
      <span className="tabular-money shrink-0 whitespace-nowrap">
        {formatSignedPhp(display.amountOwed, { hideAmounts })}
      </span>
      {display.isOverpayment && (
        <span className="tabular-money inline-block min-w-0 max-w-full rounded-full bg-semantic-positive-soft px-1.5 py-0.5 text-xs font-semibold leading-tight text-semantic-positive">
          Credit <wbr />
          {formatSignedPhp(display.overpaymentAmount, { hideAmounts })}
        </span>
      )}
    </span>
  );
}

export function AccountPassbookTable({
  account,
  allTransactions: allTransactionsProp,
  accounts: accountsProp,
  categories: categoriesProp,
  monthYear: monthYearProp,
  hideAmounts: hideAmountsProp,
  isLiability = false,
  initialScope = 'month',
  onRowClick,
  onEditTransaction,
}: AccountPassbookTableProps) {
  const txHook = useTransactions();
  const txCtx = useTransactionContext();
  const [mode, setMode] = usePassbookMode();
  const [scope, setScope] = useState<PassbookScopeFilter>(initialScope);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  const allTransactions = allTransactionsProp ?? txHook.transactions;
  const allAccounts = accountsProp ?? txCtx.accounts;
  const allCategories = categoriesProp ?? txCtx.categories ?? [];
  const activeMonthYear = monthYearProp ?? txHook.monthYear;
  const hideAmounts = hideAmountsProp ?? txCtx.hideAmounts ?? false;

  const monthStr =
    scope === 'month'
      ? `${activeMonthYear.year}-${String(activeMonthYear.month + 1).padStart(2, '0')}`
      : null;

  const statement: PassbookStatement = useMemo(
    () => buildAccountPassbook(allTransactions, account, allAccounts, monthStr),
    [allTransactions, account, allAccounts, monthStr]
  );

  const effectiveIsLiability = statement.isLiability || isLiability;

  const headers = useMemo(
    () => getPassbookHeaders(mode, effectiveIsLiability),
    [mode, effectiveIsLiability]
  );

  const handleRowSelect = (row: PassbookRow) => {
    setExpandedRowId((prev) => (prev === row.id ? null : row.id));
    onRowClick?.(row);
  };

  const ledgerHref = `/transactions?account=${encodeURIComponent(account.id)}&month=all`;

  const openingCaption =
    scope === 'month'
      ? `Carried forward before ${formatMonthYear(activeMonthYear)}`
      : 'Account starting balance';

  return (
    <section aria-label={`${account.name} passbook statement`} className="space-y-4">
      {/* Controls bar: Period filter + Mode toggle */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Month filter toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Statement period"
            className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5"
          >
            <button
              type="button"
              onClick={() => setScope('month')}
              aria-pressed={scope === 'month'}
              className={`min-h-11 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                scope === 'month'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              Selected Month
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              aria-pressed={scope === 'all'}
              className={`min-h-11 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                scope === 'all'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              All Time
            </button>
          </div>

          {scope === 'month' && (
            <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-1.5 py-1">
              {!monthYearProp && (
                <button
                  type="button"
                  onClick={() =>
                    txHook.setMonthYear(getPreviousMonthYear(activeMonthYear))
                  }
                  aria-label="Previous month"
                  className="inline-flex h-11 w-11 items-center justify-center rounded text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="h-4 w-4"
                  >
                    <path
                      fillRule="evenodd"
                      d="M12.79 5.23a.75.75 0 01-.02 1.06L8.832 10l3.938 3.71a.75.75 0 11-1.04 1.08l-4.5-4.25a.75.75 0 010-1.08l4.5-4.25a.75.75 0 011.06.02z"
                      clipRule="evenodd"
                    />
                  </svg>
                </button>
              )}
              <span className="px-2 text-xs font-medium text-[var(--ink-primary)]">
                {formatMonthYear(activeMonthYear)}
              </span>
              {!monthYearProp && (
                <button
                  type="button"
                  onClick={() =>
                    txHook.setMonthYear(getNextMonthYear(activeMonthYear))
                  }
                  aria-label="Next month"
                  className="inline-flex h-11 w-11 items-center justify-center rounded text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="h-4 w-4"
                  >
                    <path
                      fillRule="evenodd"
                      d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
                      clipRule="evenodd"
                    />
                  </svg>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Passbook column label mode toggle */}
        <div
          role="group"
          aria-label="Column label mode"
          className="inline-flex self-start rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5 sm:self-auto"
        >
          <button
            type="button"
            onClick={() => setMode('consumer')}
            aria-pressed={mode === 'consumer'}
            className={`min-h-11 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
              mode === 'consumer'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            OUT / IN
          </button>
          <button
            type="button"
            onClick={() => setMode('accounting')}
            aria-pressed={mode === 'accounting'}
            className={`min-h-11 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
              mode === 'accounting'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Debit / Credit
          </button>
        </div>
      </div>

      {/* Explicit accounting mode legend */}
      {mode === 'accounting' && headers.legend && (
        <div
          role="note"
          className="flex items-start gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--ink-secondary)]"
        >
          <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--surface-card)] text-xs font-bold text-[var(--ink-primary)]">
            i
          </span>
          <span>{headers.legend}</span>
        </div>
      )}

      {/* Statement Summary Bar */}
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
        <div className="passbook-card min-w-0 p-3 sm:p-3.5">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
            {effectiveIsLiability ? 'Opening Owed' : 'Opening Balance'}
          </p>
          <p
            className={`mt-1 whitespace-nowrap text-sm font-bold tabular-money sm:text-base ${
              effectiveIsLiability
                ? 'text-[var(--ink-primary)]'
                : statement.openingBalance < 0
                  ? 'text-[var(--semantic-danger)]'
                  : 'text-[var(--ink-primary)]'
            }`}
          >
            {effectiveIsLiability ? (
              <LiabilityBalanceValue
                signedBalance={statement.openingBalance}
                hideAmounts={hideAmounts}
                align="start"
              />
            ) : (
              formatSignedPhp(statement.openingBalance, { hideAmounts })
            )}
          </p>
        </div>

        <div className="passbook-card min-w-0 p-3 sm:p-3.5">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
            {effectiveIsLiability ? 'Payments' : 'Inflow'}
          </p>
          <p className="mt-1 whitespace-nowrap text-sm font-bold tabular-money text-semantic-positive sm:text-base">
            {formatSignedPhp(statement.totalInflow, {
              showPlus: statement.totalInflow > 0,
              hideAmounts,
            })}
          </p>
        </div>

        <div className="passbook-card min-w-0 p-3 sm:p-3.5">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
            {effectiveIsLiability ? 'Charges' : 'Outflow'}
          </p>
          <p className="mt-1 whitespace-nowrap text-sm font-bold tabular-money text-[var(--ink-primary)] sm:text-base">
            {formatSignedPhp(statement.totalOutflow, { hideAmounts })}
          </p>
        </div>

        <div className="passbook-card min-w-0 p-3 sm:p-3.5">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
            {effectiveIsLiability ? 'Closing Owed' : 'Closing Balance'}
          </p>
          <p
            className={`mt-1 whitespace-nowrap text-sm font-bold tabular-money sm:text-base ${
              effectiveIsLiability
                ? 'text-[var(--ink-primary)]'
                : statement.closingBalance < 0
                  ? 'text-[var(--semantic-danger)]'
                  : 'text-[var(--ink-primary)]'
            }`}
          >
            {effectiveIsLiability ? (
              <LiabilityBalanceValue
                signedBalance={statement.closingBalance}
                hideAmounts={hideAmounts}
                align="start"
              />
            ) : (
              formatSignedPhp(statement.closingBalance, { hideAmounts })
            )}
          </p>
        </div>
      </div>

      {/* Desktop Passbook Table */}
      <div className="hidden overflow-hidden passbook-card md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">
              {account.name} passbook statement
            </caption>
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)]/70 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                <th scope="col" className="py-3 pl-4 pr-3">Date</th>
                <th scope="col" className="py-3 px-3">Particulars &amp; Category</th>
                <th scope="col" className="py-3 px-3">Counterparty</th>
                <th scope="col" className="py-3 px-3 text-right">{headers.outLabel}</th>
                <th scope="col" className="py-3 px-3 text-right">{headers.inLabel}</th>
                <th scope="col" className="py-3 pl-3 pr-4 text-right">{headers.balanceLabel}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {statement.rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-8 text-center text-sm text-[var(--ink-muted)]"
                  >
                    No transactions recorded for this period.
                  </td>
                </tr>
              ) : (
                statement.rows.map((row) => {
                  const displayCategory = resolveCategoryDisplayName(
                    row.category,
                    row.transaction.categoryId,
                    allCategories
                  );
                  const { headline, showCategoryBadge } = getRowHeadline(
                    row,
                    displayCategory
                  );
                  const isExpanded = expandedRowId === row.id;
                  const detailsId = `passbook-details-${row.id}`;
                  const counterpartyText = row.counterpartyAccountName
                    ? row.outflow !== null && row.inflow === null
                      ? `→ ${row.counterpartyAccountName}`
                      : `← ${row.counterpartyAccountName}`
                    : '—';

                  return (
                    <React.Fragment key={row.id}>
                      <tr
                        onClick={() => handleRowSelect(row)}
                        className="cursor-pointer transition-colors hover:bg-[var(--surface-subtle)]/60"
                      >
                        <td className="whitespace-nowrap py-3 pl-4 pr-3 text-xs tabular-money text-[var(--ink-secondary)]">
                          {formatPassbookDate(row.date)}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRowSelect(row);
                              }}
                              aria-expanded={isExpanded}
                              aria-controls={detailsId}
                              aria-label={`Toggle details for ${headline}`}
                              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:h-9 lg:w-9"
                            >
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                viewBox="0 0 20 20"
                                fill="currentColor"
                                aria-hidden="true"
                                className={`h-4 w-4 ${isExpanded ? 'rotate-180' : ''}`}
                              >
                                <path
                                  fillRule="evenodd"
                                  d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                                  clipRule="evenodd"
                                />
                              </svg>
                            </button>
                            <span className="font-medium text-[var(--ink-primary)]">
                              {headline}
                            </span>
                            {showCategoryBadge && (
                              <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                                {displayCategory}
                              </span>
                            )}
                            {row.entryKind === 'refund' && (
                              <span className="rounded-full bg-semantic-positive-soft px-2 py-0.5 text-xs font-semibold text-semantic-positive">
                                Refund
                              </span>
                            )}
                            {row.entryKind === 'reconciliation_adjustment' && (
                              <span className="rounded-full bg-semantic-warning-soft px-2 py-0.5 text-xs font-semibold text-semantic-warning">
                                Adjustment
                              </span>
                            )}
                            {row.feeAmount > 0 && (
                              <span
                                title={row.feeCategory ?? undefined}
                                className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-muted)]"
                              >
                                {row.outflow !== null
                                  ? `incl. ${formatSignedPhp(row.feeAmount, { hideAmounts })} fee`
                                  : `fee ${formatSignedPhp(row.feeAmount, { hideAmounts })}`}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap py-3 px-3 text-xs text-[var(--ink-secondary)]">
                          {counterpartyText}
                        </td>
                        <td className="whitespace-nowrap py-3 px-3 text-right tabular-money text-[var(--ink-primary)]">
                          {row.outflow !== null
                            ? formatSignedPhp(row.outflow, { hideAmounts })
                            : <span className="text-[var(--ink-muted)]">—</span>}
                        </td>
                        <td className="whitespace-nowrap py-3 px-3 text-right tabular-money text-semantic-positive">
                          {row.inflow !== null
                            ? formatSignedPhp(row.inflow, {
                                showPlus: row.inflow > 0,
                                hideAmounts,
                              })
                            : <span className="text-[var(--ink-muted)]">—</span>}
                        </td>
                        <td
                          className={`whitespace-nowrap py-3 pl-3 pr-4 text-right font-semibold tabular-money ${
                            effectiveIsLiability
                              ? 'text-[var(--ink-primary)]'
                              : row.runningBalance < 0
                                ? 'text-[var(--semantic-danger)]'
                                : 'text-[var(--ink-primary)]'
                          }`}
                        >
                          {effectiveIsLiability ? (
                            <LiabilityBalanceValue
                              signedBalance={row.runningBalance}
                              hideAmounts={hideAmounts}
                            />
                          ) : (
                            formatSignedPhp(row.runningBalance, { hideAmounts })
                          )}
                        </td>
                      </tr>

                      <tr
                        id={detailsId}
                        hidden={!isExpanded}
                        className={isExpanded ? 'bg-[var(--surface-subtle)]/40' : 'hidden'}
                      >
                        {isExpanded && (
                          <td colSpan={6} className="px-4 py-3 text-xs text-[var(--ink-secondary)]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                <span>
                                  <strong className="text-[var(--ink-primary)]">Type:</strong>{' '}
                                  {getTypeLabel(row.type)}
                                </span>
                                <span>
                                  <strong className="text-[var(--ink-primary)]">Category:</strong>{' '}
                                  {displayCategory || 'Uncategorized'}
                                </span>
                                {row.entryKind === 'refund' && (
                                  <span>
                                    <strong className="text-[var(--ink-primary)]">Kind:</strong>{' '}
                                    Refund / Reimbursement
                                  </span>
                                )}
                                {row.entryKind === 'reconciliation_adjustment' && (
                                  <span>
                                    <strong className="text-[var(--ink-primary)]">Kind:</strong>{' '}
                                    Reconciliation Adjustment
                                  </span>
                                )}
                                {row.feeAmount > 0 && (
                                  <span>
                                    <strong className="text-[var(--ink-primary)]">Fee:</strong>{' '}
                                    {formatSignedPhp(row.feeAmount, { hideAmounts })}
                                    {row.feeCategory ? ` (${row.feeCategory})` : ''}
                                  </span>
                                )}
                                <span>
                                  <strong className="text-[var(--ink-primary)]">Date:</strong>{' '}
                                  {row.date}
                                </span>
                                {row.counterpartyAccountName && (
                                  <span>
                                    <strong className="text-[var(--ink-primary)]">
                                      Counterparty:
                                    </strong>{' '}
                                    {row.counterpartyAccountName}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                {onEditTransaction && (
                                  <button
                                    type="button"
                                    data-testid={`passbook-edit-${row.id}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onEditTransaction(row.transaction);
                                    }}
                                    className="inline-flex min-h-11 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                                  >
                                    Edit
                                  </button>
                                )}
                                <a
                                  href={ledgerHref}
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex min-h-11 items-center rounded-sm font-semibold text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                                >
                                  View in Ledger →
                                </a>
                              </div>
                            </div>
                          </td>
                        )}
                      </tr>
                    </React.Fragment>
                  );
                })
              )}
            </tbody>

            {/* Explicit Opening Balance footer row at chronological start */}
            <tfoot>
              <tr className="border-t-2 border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60">
                <td className="py-3 pl-4 pr-3 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  {effectiveIsLiability ? 'Opening Owed' : 'Opening'}
                </td>
                <td colSpan={4} className="py-3 px-3 text-xs text-[var(--ink-secondary)]">
                  <span className="font-semibold text-[var(--ink-primary)]">
                    {effectiveIsLiability ? 'Opening Owed' : 'Opening Balance'}
                  </span>
                  <span className="ml-2 text-[var(--ink-muted)]">
                    ({openingCaption})
                  </span>
                </td>
                <td
                  className={`whitespace-nowrap py-3 pl-3 pr-4 text-right text-sm font-bold tabular-money ${
                    effectiveIsLiability
                      ? 'text-[var(--ink-primary)]'
                      : statement.openingBalance < 0
                        ? 'text-[var(--semantic-danger)]'
                        : 'text-[var(--ink-primary)]'
                  }`}
                >
                  {effectiveIsLiability ? (
                    <LiabilityBalanceValue
                      signedBalance={statement.openingBalance}
                      hideAmounts={hideAmounts}
                    />
                  ) : (
                    formatSignedPhp(statement.openingBalance, { hideAmounts })
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Mobile Passbook Cards */}
      <div className="space-y-2.5 md:hidden">
        {statement.rows.length === 0 ? (
          <div className="passbook-card px-4 py-8 text-center text-sm text-[var(--ink-muted)]">
            No transactions recorded for this period.
          </div>
        ) : (
          statement.rows.map((row) => {
            const displayCategory = resolveCategoryDisplayName(
              row.category,
              row.transaction.categoryId,
              allCategories
            );
            const { headline, showCategoryBadge } = getRowHeadline(
              row,
              displayCategory
            );
            const isExpanded = expandedRowId === row.id;
            const mobileDetailsId = `passbook-mobile-details-${row.id}`;

            let signedAmountDisplay: string;
            let amountColorClass: string;
            if (row.inflow !== null && row.outflow === null) {
              signedAmountDisplay = formatSignedPhp(row.inflow, {
                showPlus: row.inflow > 0,
                hideAmounts,
              });
              amountColorClass = 'text-semantic-positive';
            } else if (row.outflow !== null && row.inflow === null) {
              signedAmountDisplay = formatSignedPhp(-row.outflow, {
                hideAmounts,
              });
              amountColorClass = 'text-[var(--ink-primary)]';
            } else {
              // Both inflow & outflow (self-transfer)
              const net = (row.inflow ?? 0) - (row.outflow ?? 0);
              signedAmountDisplay = formatSignedPhp(net, {
                showPlus: net > 0,
                hideAmounts,
              });
              amountColorClass = 'text-[var(--ink-secondary)]';
            }

            return (
              <div
                key={row.id}
                data-testid={`passbook-mobile-card-${row.id}`}
                className="passbook-card overflow-hidden transition-colors hover:border-[var(--accent-ring)]/40"
              >
                <button
                  type="button"
                  data-testid={`passbook-mobile-toggle-${row.id}`}
                  onClick={() => handleRowSelect(row)}
                  aria-expanded={isExpanded}
                  aria-controls={mobileDetailsId}
                  className="flex min-h-11 w-full items-start justify-between gap-3 p-3.5 text-left transition-colors hover:bg-[var(--surface-subtle)]/70 active:bg-[var(--surface-subtle)]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-ring)]"
                >
                  <span className="sr-only">Toggle details for </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-[var(--ink-muted)]">
                      {formatPassbookDate(row.date)}
                    </div>
                    <div className="mt-0.5 line-clamp-2 break-words text-sm font-semibold text-[var(--ink-primary)]">
                      {headline}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {showCategoryBadge && (
                        <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                          {displayCategory}
                        </span>
                      )}
                      {row.entryKind === 'refund' && (
                        <span className="rounded-full bg-semantic-positive-soft px-2 py-0.5 text-xs font-semibold text-semantic-positive">
                          Refund
                        </span>
                      )}
                      {row.entryKind === 'reconciliation_adjustment' && (
                        <span className="rounded-full bg-semantic-warning-soft px-2 py-0.5 text-xs font-semibold text-semantic-warning">
                          Adjustment
                        </span>
                      )}
                      {row.feeAmount > 0 && (
                        <span
                          title={row.feeCategory ?? undefined}
                          className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-muted)]"
                        >
                          {row.outflow !== null
                            ? `incl. ${formatSignedPhp(row.feeAmount, { hideAmounts })} fee`
                            : `fee ${formatSignedPhp(row.feeAmount, { hideAmounts })}`}
                        </span>
                      )}
                      {row.counterpartyAccountName && (
                        <span className="text-xs text-[var(--ink-muted)]">
                          {row.outflow !== null && row.inflow === null ? '→' : '←'}{' '}
                          {row.counterpartyAccountName}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    <div
                      className={`text-sm font-semibold tabular-money ${amountColorClass}`}
                    >
                      {signedAmountDisplay}
                    </div>
                    <div
                      className={`mt-0.5 text-xs tabular-money ${
                        effectiveIsLiability
                          ? 'text-[var(--ink-primary)]'
                          : row.runningBalance < 0
                            ? 'text-[var(--semantic-danger)]'
                            : 'text-[var(--ink-muted)]'
                      }`}
                    >
                      {effectiveIsLiability ? (
                        <>
                          Bal:{' '}
                          <LiabilityBalanceValue
                            signedBalance={row.runningBalance}
                            hideAmounts={hideAmounts}
                          />
                        </>
                      ) : (
                        `Bal: ${formatSignedPhp(row.runningBalance, { hideAmounts })}`
                      )}
                    </div>
                  </div>
                </button>

                {isExpanded && (
                  <div
                    id={mobileDetailsId}
                    className="border-t border-[var(--border-hairline)] px-3.5 py-2.5 text-xs text-[var(--ink-secondary)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 break-words">
                        {row.entryKind === 'refund'
                          ? 'Refund'
                          : row.entryKind === 'reconciliation_adjustment'
                            ? 'Adjustment'
                            : getTypeLabel(row.type)}{' '}
                        · {displayCategory || 'Uncategorized'}
                        {row.feeAmount > 0
                          ? ` · Fee ${formatSignedPhp(row.feeAmount, { hideAmounts })}${row.feeCategory ? ` (${row.feeCategory})` : ''}`
                          : ''}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {onEditTransaction && (
                          <button
                            type="button"
                            data-testid={`passbook-mobile-edit-${row.id}`}
                            onClick={() => onEditTransaction(row.transaction)}
                            className="inline-flex min-h-11 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                          >
                            Edit
                          </button>
                        )}
                        <a
                          href={ledgerHref}
                          className="inline-flex min-h-11 items-center rounded-sm font-semibold text-[var(--accent-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                        >
                          View in Ledger →
                        </a>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Explicit Opening Balance card at chronological start */}
        <div className="flex items-center justify-between rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 px-3.5 py-3">
          <div>
            <div className="text-xs font-semibold text-[var(--ink-primary)]">
              {effectiveIsLiability ? 'Opening Owed' : 'Opening Balance'}
            </div>
            <div className="text-xs text-[var(--ink-muted)]">
              {openingCaption}
            </div>
          </div>
          <div
            className={`text-sm font-bold tabular-money ${
              effectiveIsLiability
                ? 'text-[var(--ink-primary)]'
                : statement.openingBalance < 0
                  ? 'text-[var(--semantic-danger)]'
                  : 'text-[var(--ink-primary)]'
            }`}
          >
            {effectiveIsLiability ? (
              <LiabilityBalanceValue
                signedBalance={statement.openingBalance}
                hideAmounts={hideAmounts}
              />
            ) : (
              formatSignedPhp(statement.openingBalance, { hideAmounts })
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
