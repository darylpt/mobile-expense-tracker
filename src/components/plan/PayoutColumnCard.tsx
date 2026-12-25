// ============================================================
// PayoutColumnCard — Single rolling payout cycle column
//
// Displays one PayoutPlan ("Precision Passbook"):
//   - Header: label/date + quick actions (Edit, Clone +7d, Delete)
//   - Income sources + Total Income (jade)
//   - Account-grouped bill allocations with inline checkboxes,
//     fraction pills, due-day pills, linked CC/BNPL badges and
//     Total Expenses
//   - Signed Net Savings + clamped auto-split savings targets
//   - Highlighted Transfer Checklist with 1-tap Prefill Transfer
// ============================================================

'use client';

import React, { useMemo, useState } from 'react';
import type { Account, PayoutPlan } from '@/types';
import type {
  ComputedPayoutAllocation,
  PayoutPlanSummary,
} from '@/lib/payout-plan';
import { formatSignedPhp } from '@/lib/money';
import { useQuickAdd } from '@/context/QuickAddContext';

export interface PayoutColumnCardProps {
  plan: PayoutPlan;
  summary: PayoutPlanSummary;
  accounts: Account[];
  hideAmounts?: boolean;
  readOnly?: boolean;
  isCloning?: boolean;
  isDeleting?: boolean;
  /** True while an allocation-array update for this plan is in flight. */
  allocationsLocked?: boolean;
  /** True while a savings-split-array update for this plan is in flight. */
  savingsLocked?: boolean;
  onEdit?: (plan: PayoutPlan) => void;
  onClone?: (plan: PayoutPlan, days: number) => void;
  onDelete?: (plan: PayoutPlan) => void;
  onToggleAllocationCheck?: (plan: PayoutPlan, allocationId: string) => void;
  onToggleSavingsCheck?: (plan: PayoutPlan, splitId: string) => void;
}

/** Deterministic "Dec 15, 2026" formatting from YYYY-MM-DD (UTC-safe). */
export function formatPayoutDateLabel(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function ordinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

interface AllocationGroup {
  key: string;
  name: string;
  items: ComputedPayoutAllocation[];
}

const MINI_BUTTON_CLASS =
  'rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] disabled:cursor-not-allowed disabled:opacity-50';

export function PayoutColumnCard({
  plan,
  summary,
  accounts,
  hideAmounts = false,
  readOnly = false,
  isCloning = false,
  isDeleting = false,
  allocationsLocked = false,
  savingsLocked = false,
  onEdit,
  onClone,
  onDelete,
  onToggleAllocationCheck,
  onToggleSavingsCheck,
}: PayoutColumnCardProps): React.JSX.Element {
  const { openQuickAdd } = useQuickAdd();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const accountById = useMemo(() => {
    const map = new Map<string, Account>();
    for (const account of accounts) map.set(account.id, account);
    return map;
  }, [accounts]);

  const groupedAllocations = useMemo<AllocationGroup[]>(() => {
    const accountOrder = new Map<string, number>();
    accounts.forEach((account, index) => accountOrder.set(account.id, index));

    const groups = new Map<string, AllocationGroup>();
    for (const item of summary.allocations) {
      const account = item.accountId ? accountById.get(item.accountId) : undefined;
      const key = account
        ? account.id
        : item.accountId
          ? `unknown:${item.accountId}`
          : '__unassigned__';
      const name = account ? account.name : 'Unassigned';
      let group = groups.get(key);
      if (!group) {
        group = { key, name, items: [] };
        groups.set(key, group);
      }
      group.items.push(item);
    }

    return Array.from(groups.values()).sort((a, b) => {
      const indexA = accountOrder.get(a.key);
      const indexB = accountOrder.get(b.key);
      if (indexA === undefined && indexB === undefined) {
        if (a.key === '__unassigned__') return 1;
        if (b.key === '__unassigned__') return -1;
        return a.key.localeCompare(b.key);
      }
      if (indexA === undefined) return 1;
      if (indexB === undefined) return -1;
      return indexA - indexB;
    });
  }, [summary.allocations, accounts, accountById]);

  const transferItems = useMemo(
    () =>
      summary.allocations.filter(
        (item) => item.includeInTransferChecklist === true,
      ),
    [summary.allocations],
  );

  const transferAccount = plan.transferChecklistAccountId
    ? accountById.get(plan.transferChecklistAccountId)
    : undefined;
  const transferAccountName = transferAccount
    ? transferAccount.name
    : plan.transferChecklistAccountId
      ? 'Selected account'
      : null;
  const transferTitle = transferAccountName
    ? `Transfer to ${transferAccountName}`
    : 'Transfer Checklist';

  const canPrefillTransfer =
    !readOnly && summary.transferChecklistTotal > 0;

  const headerTitle = plan.label?.trim() || formatPayoutDateLabel(plan.payoutDate);
  const netSavingsNegative = summary.netSavings < 0;

  const handlePrefillTransfer = () => {
    if (!canPrefillTransfer) return;
    openQuickAdd({
      type: 'transaction',
      amount: summary.transferChecklistTotal.toFixed(2),
      toAccount: transferAccount?.id,
      date: plan.payoutDate,
      description: `Transfer checklist — ${plan.label?.trim() || plan.payoutDate}`,
    });
  };

  return (
    <article
      data-testid={`payout-column-${plan.id}`}
      className="passbook-card flex w-full flex-col overflow-hidden shadow-xs"
    >
      {/* ── Header ── */}
      <header className="border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-[var(--ink-primary)]">
              {headerTitle}
            </h3>
            <p className="tabular-money mt-0.5 text-xs text-[var(--ink-muted)]">
              {plan.payoutDate}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            {!readOnly && onEdit && (
              <button
                type="button"
                data-testid="btn-edit-payout"
                className={MINI_BUTTON_CLASS}
                onClick={() => onEdit(plan)}
              >
                Edit
              </button>
            )}
            {!readOnly && onClone && (
              <button
                type="button"
                data-testid="btn-clone-payout"
                className={MINI_BUTTON_CLASS}
                disabled={isCloning || isDeleting}
                onClick={() => onClone(plan, 7)}
              >
                {isCloning ? 'Cloning…' : 'Clone +7d'}
              </button>
            )}
            {!readOnly && onDelete && !confirmDelete && (
              <button
                type="button"
                data-testid="btn-delete-payout"
                className={`${MINI_BUTTON_CLASS} hover:text-[var(--semantic-danger)]`}
                disabled={isCloning || isDeleting}
                onClick={() => setConfirmDelete(true)}
              >
                Delete
              </button>
            )}
            {!readOnly && onDelete && confirmDelete && (
              <>
                <button
                  type="button"
                  data-testid="btn-confirm-delete-payout"
                  className="rounded-md border border-[var(--semantic-danger)] bg-[var(--semantic-danger-soft)] px-2 py-1 text-xs font-semibold text-[var(--semantic-danger)] transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={isDeleting}
                  onClick={() => {
                    setConfirmDelete(false);
                    onDelete(plan);
                  }}
                >
                  {isDeleting ? 'Deleting…' : 'Confirm'}
                </button>
                <button
                  type="button"
                  className={MINI_BUTTON_CLASS}
                  disabled={isDeleting}
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        </div>

        {plan.notes && (
          <p className="mt-2 text-xs text-[var(--ink-muted)]">{plan.notes}</p>
        )}
      </header>

      <div className="flex flex-1 flex-col gap-4 p-4">
        {/* ── Income ── */}
        <section aria-label="Income sources">
          <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
            Income
          </h4>
          {plan.incomeSources.length === 0 ? (
            <p className="text-xs text-[var(--ink-muted)]">No income sources yet.</p>
          ) : (
            <ul className="space-y-1">
              {plan.incomeSources.map((source) => (
                <li
                  key={source.id}
                  className="flex items-baseline justify-between gap-2 text-sm"
                >
                  <span className="min-w-0 truncate text-[var(--ink-secondary)]">
                    {source.label || 'Income'}
                  </span>
                  <span className="tabular-money shrink-0 text-[var(--ink-primary)]">
                    {formatSignedPhp(source.amount, { hideAmounts })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex items-baseline justify-between border-t border-[var(--border-hairline)] pt-2 text-sm font-semibold">
            <span className="text-[var(--ink-primary)]">Total Income</span>
            <span
              data-testid="total-income-value"
              className="tabular-money text-semantic-positive"
            >
              {formatSignedPhp(summary.totalIncome, { hideAmounts })}
            </span>
          </div>
        </section>

        {/* ── Account-grouped bill allocations ── */}
        <section aria-label="Bill allocations">
          <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
            Bills &amp; Allocations
          </h4>
          {groupedAllocations.length === 0 ? (
            <p className="text-xs text-[var(--ink-muted)]">No allocations yet.</p>
          ) : (
            <div className="space-y-3">
              {groupedAllocations.map((group) => (
                <div key={group.key}>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--ink-secondary)]">
                      {group.name}
                    </span>
                  </div>
                  <ul className="divide-y divide-[var(--border-hairline)] rounded-lg border border-[var(--border-hairline)]">
                    {group.items.map((item) => {
                      return (
                        <li
                          key={item.id}
                          className={`flex items-start gap-2 px-2.5 py-2 ${
                            item.checked ? 'bg-[var(--surface-subtle)]' : ''
                          }`}
                        >
                          <input
                            type="checkbox"
                            data-testid={`allocation-check-${item.id}`}
                            aria-label={`Mark ${item.label || 'allocation'} as done`}
                            checked={item.checked}
                            disabled={readOnly || allocationsLocked}
                            onChange={() =>
                              onToggleAllocationCheck?.(plan, item.id)
                            }
                            className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border-hairline)] accent-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`min-w-0 break-words text-sm ${
                                  item.checked
                                    ? 'line-through text-[var(--ink-muted)]'
                                    : 'text-[var(--ink-primary)]'
                                }`}
                              >
                                {item.label || 'Allocation'}
                              </span>
                              {item.checked && (
                                <span
                                  data-testid={`allocation-done-${item.id}`}
                                  className="text-semantic-positive text-xs font-bold"
                                  aria-hidden="true"
                                >
                                  /
                                </span>
                              )}
                              {item.fractionLabel && (
                                <span className="tabular-money rounded-full bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-secondary)]">
                                  {item.fractionLabel}
                                </span>
                              )}
                              {typeof item.dueDay === 'number' && (
                                <span className="rounded-full bg-[var(--semantic-warning-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--semantic-warning)]">
                                  Due {ordinalDay(item.dueDay)}
                                </span>
                              )}
                              {item.isLinked && (
                                <span className="rounded-full bg-[var(--semantic-positive-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-semantic-positive">
                                  Linked CC/BNPL (÷4)
                                </span>
                              )}
                            </div>
                          </div>
                          <span className="tabular-money shrink-0 text-right text-sm font-medium text-[var(--ink-primary)]">
                            {formatSignedPhp(item.effectiveAmount, { hideAmounts })}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
          <div className="mt-2 flex items-baseline justify-between border-t border-[var(--border-hairline)] pt-2 text-sm font-semibold">
            <span className="text-[var(--ink-primary)]">Total Expenses</span>
            <span
              data-testid="total-expenses-value"
              className="tabular-money text-[var(--ink-primary)]"
            >
              {formatSignedPhp(summary.totalExpenses, { hideAmounts })}
            </span>
          </div>
        </section>

        {/* ── Net Savings & Auto-Split ── */}
        <section aria-label="Net savings and auto-split">
          <div className="flex items-baseline justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3 py-2">
            <span className="text-sm font-semibold text-[var(--ink-primary)]">
              Net Savings
            </span>
            <span
              data-testid="net-savings-value"
              className={`tabular-money text-sm font-semibold ${
                netSavingsNegative
                  ? 'text-semantic-danger'
                  : 'text-semantic-positive'
              }`}
            >
              {formatSignedPhp(summary.netSavings, {
                showPlus: true,
                hideAmounts,
              })}
            </span>
          </div>

          {netSavingsNegative && (
            <p
              data-testid="deficit-note"
              className="mt-1.5 rounded-md bg-[var(--semantic-danger-soft)] px-2.5 py-1.5 text-xs font-medium text-[var(--semantic-danger)]"
            >
              Deficit — savings splits clamped to ₱0.00
            </p>
          )}

          <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <h4 className="text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Auto-Split Savings
              </h4>
              {summary.savingsSplitPctTotal > 100 && (
                <span
                  data-testid="savings-over-100-warning"
                  className="rounded-full bg-[var(--semantic-warning-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--semantic-warning)]"
                >
                  Splits total {summary.savingsSplitPctTotal}% (&gt;100%)
                </span>
              )}
            </div>

            {summary.savingsSplits.length === 0 ? (
              <p className="text-xs text-[var(--ink-muted)]">
                No savings splits configured.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {summary.savingsSplits.map((split) => {
                  const account = split.accountId
                    ? accountById.get(split.accountId)
                    : undefined;
                  const targetName =
                    account?.name || split.label?.trim() || 'Unassigned';
                  return (
                    <li
                      key={split.id}
                      className="flex items-center gap-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        data-testid={`savings-check-${split.id}`}
                        aria-label={`Mark ${targetName} savings done`}
                        checked={split.checked}
                        disabled={readOnly || savingsLocked}
                        onChange={() =>
                          onToggleSavingsCheck?.(plan, split.id)
                        }
                        className="h-4 w-4 shrink-0 rounded border-[var(--border-hairline)] accent-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                      />
                      <span
                        className={`min-w-0 flex-1 truncate text-sm ${
                          split.checked
                            ? 'line-through text-[var(--ink-muted)]'
                            : 'text-[var(--ink-primary)]'
                        }`}
                      >
                        {targetName}
                      </span>
                      <span className="tabular-money shrink-0 text-xs text-[var(--ink-muted)]">
                        {split.pct}%
                      </span>
                      <span className="tabular-money shrink-0 text-right text-sm font-medium text-[var(--ink-primary)]">
                        {formatSignedPhp(split.amount, { hideAmounts })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* ── Highlighted Transfer Checklist ── */}
        <section
          aria-label="Transfer checklist"
          className="rounded-lg border border-[var(--accent-ring)]/30 bg-[var(--accent-soft)] p-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h4 className="truncate text-sm font-semibold text-[var(--accent-text)]">
                {transferTitle}
              </h4>
              <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
                <span data-testid="transfer-checklist-count" className="tabular-money">
                  {summary.transferChecklistCheckedCount} /{' '}
                  {summary.transferChecklistItemCount}
                </span>{' '}
                items ready
                {transferItems.length > 0 && plan.transferChecklistAccountId
                  ? ' for holding transfer'
                  : ''}
              </p>
            </div>
            <span
              data-testid="transfer-checklist-total"
              className="tabular-money shrink-0 text-right text-sm font-semibold text-[var(--accent-text)]"
            >
              {formatSignedPhp(summary.transferChecklistTotal, { hideAmounts })}
            </span>
          </div>

          {transferItems.length > 0 && (
            <ul className="mt-2 space-y-0.5">
              {transferItems.map((item) => (
                <li
                  key={item.id}
                  className="flex items-baseline justify-between gap-2 text-xs text-[var(--ink-secondary)]"
                >
                  <span className="min-w-0 truncate">
                    {item.checked ? '/ ' : '· '}
                    {item.label || 'Allocation'}
                  </span>
                  <span className="tabular-money shrink-0">
                    {formatSignedPhp(item.effectiveAmount, { hideAmounts })}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <button
            type="button"
            data-testid="btn-prefill-transfer"
            disabled={!canPrefillTransfer}
            onClick={handlePrefillTransfer}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            Prefill Transfer
          </button>
          <p className="mt-1.5 text-[11px] text-[var(--ink-muted)]">
            Opens Quick Add prefilled — nothing is posted until you confirm.
          </p>
        </section>
      </div>
    </article>
  );
}
