// ============================================================
// AccountsSnapshot - Compact responsive Overview accounts list
//
// Replaces the wide horizontal-scroll accounts table on Overview
// at all breakpoints. Every account still shows Starting, Inflow,
// Outflow, and Ending values plus rollups, orphan row, and TOTAL.
// ============================================================

'use client';

import React from 'react';
import Link from 'next/link';
import type { Account, AccountBalanceRow } from '@/types';
import type { BalanceSheetSummary } from '@/lib/aggregations';
import { formatSignedPhp } from '@/lib/money';
import {
  ACCOUNT_TYPE_LABELS,
  isArchivedAccount,
  isLiabilityAccount,
  normalizeAccountMetadata,
} from '@/lib/account-types';
import { getPayLiabilityLabel } from '@/lib/account-labels';
import { toDisplayLiabilityBalance } from '@/lib/passbook';

export interface AccountsSnapshotProps {
  rows: AccountBalanceRow[];
  accounts: Account[];
  balanceSheet: BalanceSheetSummary;
  hideAmounts?: boolean;
  /** Opens prefilled QuickAdd payment for an active owed liability row. */
  onPayLiability?: (account: Account) => void;
}

export function AccountsSnapshot({
  rows,
  accounts,
  balanceSheet,
  hideAmounts = false,
  onPayLiability,
}: AccountsSnapshotProps): React.JSX.Element {
  if (rows.length === 0) {
    return (
      <SectionCard title="Accounts">
        <p className="py-4 text-center text-sm ink-muted">No accounts configured.</p>
      </SectionCard>
    );
  }

  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const dataRows = rows.filter((row) => row.accountId !== 'TOTAL');
  const totalRow = rows.find((row) => row.accountId === 'TOTAL');

  return (
    <SectionCard title="Accounts">
      <ul className="divide-y divide-[var(--border-hairline)]">
        {dataRows.map((row) => {
          if (row.accountId === '_orphaned') {
            return (
              <li
                key={row.accountId}
                data-testid="account-snapshot-row-_orphaned"
                className="ink-primary py-3 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 break-words font-medium ink-primary">
                    {row.accountName}
                  </span>
                  <div className="ml-auto min-w-0 text-right">
                    <p className="text-xs ink-muted">Ending</p>
                    <p
                      data-testid="account-snapshot-ending"
                      className={`tabular-money whitespace-nowrap text-base font-semibold ${
                        row.endingBalance >= 0 ? 'ink-primary' : 'text-semantic-danger'
                      }`}
                    >
                      {formatSignedPhp(row.endingBalance, { hideAmounts })}
                    </p>
                  </div>
                </div>
                <SnapshotValueGrid row={row} hideAmounts={hideAmounts} />
              </li>
            );
          }

          const account = accountById.get(row.accountId);
          const meta = account ? normalizeAccountMetadata(account) : null;
          const liability = meta ? isLiabilityAccount(meta) : false;
          const liabilityDisplay =
            liability && meta ? toDisplayLiabilityBalance(row.endingBalance) : null;
          const canPayLiability = Boolean(
            onPayLiability &&
              account &&
              meta &&
              !isArchivedAccount(account) &&
              isLiabilityAccount(meta) &&
              liabilityDisplay &&
              liabilityDisplay.amountOwed > 0,
          );
          const payLiabilityLabel = meta
            ? getPayLiabilityLabel(meta.accountType)
            : 'Pay Balance';

          return (
            <li
              key={row.accountId}
              data-testid={`account-snapshot-row-${row.accountId}`}
              className="ink-primary py-3 first:pt-0 last:pb-0"
            >
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link
                      href={`/accounts/detail/?id=${encodeURIComponent(row.accountId)}`}
                      className="inline-flex min-h-11 max-w-full items-center gap-1 py-1 font-medium ink-primary transition-colors hover:text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-6"
                    >
                      <span className="break-words">{row.accountName}</span>
                      <svg
                        aria-hidden="true"
                        className="h-3.5 w-3.5 shrink-0 ink-muted"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={2}
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                      </svg>
                    </Link>
                    {canPayLiability && account && meta && onPayLiability && (
                      <button
                        type="button"
                        onClick={() => onPayLiability(account)}
                        aria-label={`${payLiabilityLabel} for ${account.name}`}
                        className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-[var(--accent-primary)] bg-[var(--surface-card)] px-2.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                      >
                        {payLiabilityLabel}
                      </button>
                    )}
                  </div>
                  {liability && meta && liabilityDisplay && (
                    <div className="mt-1">
                      <span
                        className={`inline-flex max-w-full items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                          liabilityDisplay.isOverpayment
                            ? 'bg-semantic-positive-soft text-semantic-positive'
                            : 'bg-[var(--surface-subtle)] ink-secondary'
                        }`}
                      >
                        <span className="break-words">
                          {ACCOUNT_TYPE_LABELS[meta.accountType]}
                          {liabilityDisplay.amountOwed > 0
                            ? ` · Owed ${formatSignedPhp(liabilityDisplay.amountOwed, { hideAmounts })}`
                            : liabilityDisplay.isOverpayment
                              ? ` · Credit ${formatSignedPhp(liabilityDisplay.overpaymentAmount, { hideAmounts })}`
                              : ''}
                        </span>
                      </span>
                    </div>
                  )}
                </div>
                <div className="ml-auto min-w-0 text-right">
                  <p className="text-xs ink-muted">Ending</p>
                  <p
                    data-testid="account-snapshot-ending"
                    className={`tabular-money whitespace-nowrap text-base font-semibold ${
                      liability || row.endingBalance >= 0 ? 'ink-primary' : 'text-semantic-danger'
                    }`}
                  >
                    {liability ? (
                      <LiabilityBalanceValue
                        signedBalance={row.endingBalance}
                        hideAmounts={hideAmounts}
                      />
                    ) : (
                      formatSignedPhp(row.endingBalance, { hideAmounts })
                    )}
                  </p>
                </div>
              </div>
              <SnapshotValueGrid
                row={row}
                hideAmounts={hideAmounts}
                liability={liability}
              />
            </li>
          );
        })}

        {balanceSheet.rollups.map((rollup) => (
          <li
            key={`rollup-${rollup.groupName}`}
            data-testid={`account-snapshot-rollup-${rollup.groupName}`}
            className="surface-subtle -mx-2 rounded-md px-2 py-3 ink-secondary"
          >
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
                <span className="rounded-full bg-[var(--surface-card)] px-2 py-0.5 text-xs font-semibold ink-secondary">
                  Rollup
                </span>
                <span className="min-w-0 break-words font-medium ink-primary">
                  {rollup.groupName}
                </span>
              </span>
              <div className="ml-auto min-w-0 text-right">
                <p className="text-xs ink-muted">Ending</p>
                <p
                  data-testid="account-snapshot-ending"
                  className={`tabular-money whitespace-nowrap text-base font-semibold ${
                    rollup.endingBalance < 0 ? 'text-semantic-danger' : 'ink-primary'
                  }`}
                >
                  {formatSignedPhp(rollup.endingBalance, { hideAmounts })}
                </p>
              </div>
            </div>
            <SnapshotValueGrid
              row={{
                accountId: `rollup-${rollup.groupName}`,
                accountName: rollup.groupName,
                startingBalance: rollup.startingBalance,
                inflow: rollup.inflow,
                outflow: rollup.outflow,
                endingBalance: rollup.endingBalance,
              }}
              hideAmounts={hideAmounts}
            />
          </li>
        ))}

        {totalRow && (
          <li
            data-testid="account-snapshot-total"
            className="border-t-2 border-[var(--border-hairline)] pt-3 font-semibold"
          >
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <span className="text-sm font-semibold ink-primary">TOTAL</span>
              <div className="ml-auto min-w-0 text-right">
                <p className="text-xs font-medium ink-muted">Ending</p>
                <p
                  data-testid="account-snapshot-ending"
                  className={`tabular-money whitespace-nowrap text-base font-semibold ${
                    totalRow.endingBalance < 0 ? 'text-semantic-danger' : 'ink-primary'
                  }`}
                >
                  {formatSignedPhp(totalRow.endingBalance, { hideAmounts })}
                </p>
              </div>
            </div>
            <SnapshotValueGrid row={totalRow} hideAmounts={hideAmounts} />
          </li>
        )}
      </ul>

      {balanceSheet.internalTransfersTotal > 0 && (
        <p className="mt-3 text-xs ink-muted">
          Internal transfers ({formatSignedPhp(balanceSheet.internalTransfersTotal, { hideAmounts })}) are
          excluded from TOTAL inflow and outflow.
        </p>
      )}
      {dataRows.some((row) => row.accountId === '_orphaned') && (
        <p className="mt-3 text-sm">
          <Link
            href="/settings#orphan-review"
            className="font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          >
            Review deleted-account transactions
          </Link>
        </p>
      )}
    </SectionCard>
  );
}

function SnapshotValueGrid({
  row,
  hideAmounts,
  liability = false,
}: {
  row: AccountBalanceRow;
  hideAmounts: boolean;
  liability?: boolean;
}): React.JSX.Element {
  return (
    <dl className="mt-2 grid grid-cols-1 gap-1 border-t border-[var(--border-hairline)] pt-2 text-xs min-[380px]:grid-cols-2 min-[380px]:gap-2 sm:grid-cols-3">
      <div className="min-w-0">
        <dt className="ink-muted">Starting</dt>
        <dd
          data-testid="account-snapshot-starting"
          className="tabular-money mt-0.5 whitespace-nowrap ink-secondary"
        >
          {liability ? (
            <LiabilityBalanceValue
              signedBalance={row.startingBalance}
              hideAmounts={hideAmounts}
            />
          ) : (
            formatSignedPhp(row.startingBalance, { hideAmounts })
          )}
        </dd>
      </div>
      <div className="min-w-0">
        <dt className="ink-muted">Inflow</dt>
        <dd
          data-testid="account-snapshot-inflow"
          className="tabular-money mt-0.5 whitespace-nowrap text-semantic-positive"
        >
          {formatSignedPhp(row.inflow, { hideAmounts })}
        </dd>
      </div>
      <div className="min-w-0">
        <dt className="ink-muted">Outflow</dt>
        <dd
          data-testid="account-snapshot-outflow"
          className="tabular-money mt-0.5 whitespace-nowrap ink-primary"
        >
          {formatSignedPhp(row.outflow, { hideAmounts })}
        </dd>
      </div>
    </dl>
  );
}

function LiabilityBalanceValue({
  signedBalance,
  hideAmounts,
}: {
  signedBalance: number;
  hideAmounts: boolean;
}): React.JSX.Element {
  const display = toDisplayLiabilityBalance(signedBalance);
  return (
    <span className="inline-flex min-w-0 max-w-full flex-wrap items-center justify-end gap-x-1 gap-y-0.5">
      <span className="tabular-money shrink-0 whitespace-nowrap">
        {formatSignedPhp(display.amountOwed, { hideAmounts })}
      </span>
      {display.isOverpayment && (
        <span className="tabular-money inline-block min-w-0 max-w-full rounded-full bg-semantic-positive-soft px-1 py-0.5 text-xs font-semibold leading-tight text-semantic-positive min-[360px]:px-1.5">
          Credit <wbr />
          {formatSignedPhp(display.overpaymentAmount, { hideAmounts })}
        </span>
      )}
    </span>
  );
}

function SectionCard({ title, children }: { title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section
      aria-label={title}
      className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
    >
      <h2 className="mb-4 text-base font-semibold ink-primary">{title}</h2>
      {children}
    </section>
  );
}
