// ============================================================
// InstallmentBillsPanel — CC / BNPL Installment Bills Tracker
//
// Precision Passbook UI: 3-card KPI strip, account-grouped cards
// with desktop table + mobile stacked cards, 1-tap "+1 Paid",
// pause/resume, edit/delete, and weekly sinking (÷4) shares that
// PayoutPlan allocation lines can link to dynamically.
// ============================================================

'use client';

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ACCOUNT_TYPE_LABELS } from '@/lib/account-types';
import { formatSignedPhp } from '@/lib/money';
import type {
  InstallmentAccountSummary,
  InstallmentBillsSummary,
} from '@/lib/payout-plan';
import type { Account, InstallmentBill } from '@/types';
import { InstallmentBillModal } from './InstallmentBillModal';
import { useQuickAdd } from '@/context/QuickAddContext';
import type { DerivedDueSuggestion } from '@/lib/due-suggestions';
import { getToday } from '@/lib/utils';

export interface InstallmentBillsPanelProps {
  accounts: Account[];
  bills: InstallmentBill[];
  summary: InstallmentBillsSummary;
  isLoading?: boolean;
  error?: string | null;
  hideAmounts?: boolean;
  readOnly?: boolean;
  onAddBill: (
    bill: Omit<InstallmentBill, 'id' | 'createdAt' | 'updatedAt'>,
  ) => Promise<unknown>;
  onUpdateBill: (
    id: string,
    updates: Partial<Omit<InstallmentBill, 'id' | 'createdAt'>>,
  ) => Promise<unknown>;
  onDeleteBill: (id: string) => Promise<unknown>;
  onMarkTermPaid: (id: string) => Promise<unknown>;
  dueByAccountId?: ReadonlyMap<string, DerivedDueSuggestion>;
}

type ModalState =
  | { mode: 'create' }
  | { mode: 'edit'; bill: InstallmentBill };

function getOrdinalSuffix(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return 'th';
  switch (day % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

function formatBillingDay(day: number | null | undefined): string | null {
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 1) return null;
  return `Every ${day}${getOrdinalSuffix(day)}`;
}

function getAccountTypeLabel(account: Account | undefined): string | null {
  if (!account) return null;
  if (account.accountType && ACCOUNT_TYPE_LABELS[account.accountType]) {
    return ACCOUNT_TYPE_LABELS[account.accountType];
  }
  if (account.accountClass === 'liability') return 'Liability';
  return null;
}

function formatDueShortDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const MOBILE_QUERY = '(max-width: 767px)';

function subscribeToMobile(onChange: () => void): () => void {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return () => undefined;
  }
  const query = window.matchMedia(MOBILE_QUERY);
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }
  if (typeof query.addListener === 'function') {
    query.addListener(onChange);
    return () => query.removeListener(onChange);
  }
  return () => undefined;
}

function getMobileSnapshot(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia(MOBILE_QUERY).matches;
}

function getServerMobileSnapshot(): boolean {
  return false;
}

export function InstallmentBillsPanel({
  accounts,
  bills,
  summary,
  isLoading = false,
  error = null,
  hideAmounts = false,
  readOnly = false,
  onAddBill,
  onUpdateBill,
  onDeleteBill,
  onMarkTermPaid,
  dueByAccountId,
}: InstallmentBillsPanelProps): React.JSX.Element {
  const { openQuickAdd } = useQuickAdd();
  const [showInactive, setShowInactive] = useState(false);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingBillIds, setPendingBillIds] = useState<Set<string>>(
    () => new Set(),
  );
  const pendingBillRef = useRef<Set<string>>(new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const deleteTriggersRef = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const restoreDeleteFocusRef = useRef<string | null>(null);
  const previousConfirmDeleteIdRef = useRef<string | null>(null);
  const isMobile = useSyncExternalStore(
    subscribeToMobile,
    getMobileSnapshot,
    getServerMobileSnapshot,
  );

  const accountById = useMemo(() => {
    const map = new Map<string, Account>();
    for (const account of accounts) map.set(account.id, account);
    return map;
  }, [accounts]);

  const hasLiabilityAccounts = useMemo(
    () =>
      accounts.some(
        (account) =>
          account.accountClass === 'liability' ||
          account.accountType === 'credit_card' ||
          account.accountType === 'bnpl' ||
          account.accountType === 'loan',
      ),
    [accounts],
  );

  const visibleGroups = useMemo(() => {
    const result: Array<{
      group: InstallmentAccountSummary;
      visibleBills: InstallmentBill[];
    }> = [];
    for (const group of summary.byAccount) {
      const visibleBills = showInactive
        ? [...group.activeBills, ...group.inactiveBills]
        : group.activeBills;
      if (visibleBills.length === 0) continue;
      result.push({ group, visibleBills });
    }
    return result;
  }, [summary.byAccount, showInactive]);

  const runBillMutation = async (
    billId: string,
    operation: () => Promise<unknown>,
    fallback: string,
  ) => {
    if (pendingBillRef.current.has(billId)) return;
    pendingBillRef.current.add(billId);
    setPendingBillIds(new Set(pendingBillRef.current));
    setActionError(null);
    try {
      await operation();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : fallback);
    } finally {
      pendingBillRef.current.delete(billId);
      setPendingBillIds(new Set(pendingBillRef.current));
    }
  };

  const handleMarkPaid = (billId: string) => {
    if (readOnly) return;
    void runBillMutation(
      billId,
      () => onMarkTermPaid(billId),
      'Failed to mark term paid.',
    );
  };

  const handleToggleActive = (bill: InstallmentBill) => {
    if (readOnly) return;
    void runBillMutation(
      bill.id,
      () => onUpdateBill(bill.id, { active: !bill.active }),
      'Failed to update installment bill.',
    );
  };

  useEffect(() => {
    const previous = previousConfirmDeleteIdRef.current;
    previousConfirmDeleteIdRef.current = confirmDeleteId;
    if (confirmDeleteId) {
      cancelDeleteRef.current?.focus();
      return;
    }
    if (previous && restoreDeleteFocusRef.current === previous) {
      restoreDeleteFocusRef.current = null;
      deleteTriggersRef.current.get(previous)?.focus();
    }
  }, [confirmDeleteId]);

  const handleDelete = (billId: string) => {
    if (readOnly) return;
    restoreDeleteFocusRef.current = null;
    setConfirmDeleteId(null);
    void runBillMutation(
      billId,
      () => onDeleteBill(billId),
      'Failed to delete installment bill.',
    );
  };

  const handleModalSave = async (
    payload: Omit<InstallmentBill, 'id' | 'createdAt' | 'updatedAt'>,
  ) => {
    if (!modal) return;
    if (modal.mode === 'edit') {
      await onUpdateBill(modal.bill.id, payload);
    } else {
      await onAddBill(payload);
    }
  };

  const renderTermBadge = (bill: InstallmentBill) => {
    const hasTotalTerms =
      bill.totalTerms !== undefined && bill.totalTerms !== null;
    if (!hasTotalTerms) {
      return (
        <span
          data-testid={`term-badge-${bill.id}`}
          className="inline-flex items-center rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold ink-secondary"
        >
          Recurring
        </span>
      );
    }
    const totalTerms = bill.totalTerms as number;
    const remaining = Math.max(0, totalTerms - bill.paidTerms);
    const isCompleted = bill.paidTerms >= totalTerms;
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span
          data-testid={`term-badge-${bill.id}`}
          className="tabular-money inline-flex items-center rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent-text)]"
        >
          {bill.paidTerms}/{totalTerms}
        </span>
        {isCompleted ? (
          <span
            data-testid={`paid-off-badge-${bill.id}`}
            className="inline-flex items-center rounded-full bg-[var(--semantic-positive-soft)] px-2 py-0.5 text-xs font-semibold text-semantic-positive"
          >
            Paid Off
          </span>
        ) : (
          <span className="text-xs ink-muted">{remaining} left</span>
        )}
      </span>
    );
  };

  const renderActions = (bill: InstallmentBill) => {
    const hasTotalTerms =
      bill.totalTerms !== undefined && bill.totalTerms !== null;
    const isCompleted = hasTotalTerms && bill.paidTerms >= (bill.totalTerms as number);
    const isPending = pendingBillIds.has(bill.id);
    const markPaidDisabled =
      readOnly || !bill.active || isCompleted || isPending;
    const controlsDisabled = readOnly || isPending;

    return (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid={`btn-mark-term-paid-${bill.id}`}
          disabled={markPaidDisabled}
          onClick={() => handleMarkPaid(bill.id)}
          title={
            isCompleted
              ? 'Bill is paid off'
              : !bill.active
                ? 'Resume the bill to mark terms paid'
                : undefined
          }
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md bg-[var(--accent-soft)] px-2 py-1 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9"
        >
          +1 Paid
        </button>
        <button
          type="button"
          data-testid={`btn-toggle-active-${bill.id}`}
          disabled={controlsDisabled}
          onClick={() => handleToggleActive(bill)}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1 text-xs font-medium ink-secondary transition-colors hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9"
        >
          {bill.active ? 'Pause' : 'Resume'}
        </button>
        <button
          type="button"
          data-testid={`btn-edit-bill-${bill.id}`}
          disabled={controlsDisabled}
          onClick={() => setModal({ mode: 'edit', bill })}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1 text-xs font-medium ink-secondary transition-colors hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9"
        >
          Edit
        </button>
        {confirmDeleteId === bill.id ? (
          <>
            <button
              ref={cancelDeleteRef}
              type="button"
              data-testid={`btn-cancel-delete-bill-${bill.id}`}
              disabled={controlsDisabled}
              onClick={() => {
                restoreDeleteFocusRef.current = bill.id;
                setConfirmDeleteId(null);
              }}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1 text-xs font-medium ink-secondary transition-colors hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid={`btn-confirm-delete-bill-${bill.id}`}
              disabled={controlsDisabled}
              onClick={() => handleDelete(bill.id)}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-[var(--semantic-danger)] bg-[var(--semantic-danger-soft)] px-2 py-1 text-xs font-semibold text-semantic-danger transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9"
            >
              {isPending ? 'Deleting…' : 'Confirm'}
            </button>
          </>
        ) : (
          <button
            ref={(node) => {
              deleteTriggersRef.current.set(bill.id, node);
            }}
            type="button"
            data-testid={`btn-delete-bill-${bill.id}`}
            disabled={controlsDisabled}
            onClick={() => setConfirmDeleteId(bill.id)}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1 text-xs font-medium text-semantic-danger transition-colors hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9"
          >
            Delete
          </button>
        )}
      </div>
    );
  };

  return (
    <section
      data-testid="installment-bills-panel"
      aria-label="Installment Bills"
      className="space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold ink-primary">
            Installment Bills
          </h2>
          <p className="mt-0.5 text-xs ink-muted">
            Track credit card, BNPL, and loan installments, your monthly share,
            and weekly set-aside amounts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="btn-toggle-inactive-bills"
            aria-pressed={showInactive}
            onClick={() => setShowInactive((previous) => !previous)}
            className={`inline-flex min-h-11 items-center justify-center rounded-lg border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 ${
              showInactive
                ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--surface-card)] ink-secondary hover:text-[var(--ink-primary)]'
            }`}
          >
            Show Completed / Inactive
          </button>
          <button
            type="button"
            data-testid="btn-add-bill"
            disabled={readOnly}
            onClick={() => setModal({ mode: 'create' })}
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9"
          >
            + Add Bill
          </button>
        </div>
      </div>

      {readOnly && (
        <p
          data-testid="installment-bills-readonly-banner"
          className="rounded-lg bg-[var(--semantic-warning-soft)] px-3 py-2 text-xs font-medium text-[var(--semantic-warning)]"
        >
          Read-only: local data is locked to another account.
        </p>
      )}

      {error && (
        <div
          role="alert"
          data-testid="installment-bills-error"
          className="passbook-card px-4 py-3 text-sm font-medium text-semantic-danger"
        >
          {error}
        </div>
      )}
      {actionError && (
        <div
          role="alert"
          data-testid="installment-bills-action-error"
          className="passbook-card px-4 py-3 text-sm font-medium text-semantic-danger"
        >
          {actionError}
        </div>
      )}

      {/* KPI Summary Strip — compact 3-col grid on mobile so bills stay near the fold */}
      <div
        data-testid="installment-bills-summary"
        className="grid grid-cols-2 gap-2 min-[380px]:grid-cols-3 sm:gap-3"
      >
        <div className="passbook-card min-w-0 p-2 sm:p-4">
          <p className="break-words text-xs font-semibold uppercase tracking-wide ink-muted">
            Combined Monthly Bill
          </p>
          <p
            data-testid="combined-monthly-total"
            className="tabular-money mt-1 whitespace-nowrap text-xs font-bold text-[var(--ink-primary)] sm:text-lg"
          >
            {formatSignedPhp(summary.combinedMonthlyTotal, { hideAmounts })}
          </p>
        </div>
        <div className="passbook-card min-w-0 p-2 sm:p-4">
          <p className="break-words text-xs font-semibold uppercase tracking-wide ink-muted">
            Your Monthly Share
          </p>
          <p
            data-testid="combined-half-total"
            className="tabular-money mt-1 whitespace-nowrap text-xs font-bold ink-primary sm:text-lg"
          >
            {formatSignedPhp(summary.combinedHalfTotal, { hideAmounts })}
          </p>
        </div>
        <div className="passbook-card min-w-0 p-2 sm:p-4">
          <p className="break-words text-xs font-semibold uppercase tracking-wide ink-muted">
            Shared Monthly Total
          </p>
          <p
            data-testid="combined-shared-total"
            className="tabular-money mt-1 whitespace-nowrap text-xs font-bold ink-primary sm:text-lg"
          >
            {formatSignedPhp(summary.combinedSharedTotal, { hideAmounts })}
          </p>
        </div>
      </div>

      {isLoading && bills.length === 0 ? (
        <div
          role="status"
          data-testid="installment-bills-loading"
          className="passbook-card px-4 py-8 text-center text-sm ink-muted"
        >
          Loading installment bills…
        </div>
      ) : bills.length === 0 ? (
        <div className="passbook-card px-6 py-10 text-center">
          <h3 className="text-base font-semibold ink-primary">
            No installment bills yet
          </h3>
          <p className="mx-auto mt-1 max-w-md text-sm ink-muted">
            Add a credit card or BNPL installment to track its monthly bill,
            your monthly share, and weekly set-aside amount.
          </p>
          {!hasLiabilityAccounts && (
            <p
              data-testid="empty-no-liability-note"
              className="mx-auto mt-3 max-w-md rounded-lg bg-[var(--semantic-warning-soft)] px-3 py-2 text-xs text-semantic-warning"
            >
              You don&apos;t have a liability account yet.{' '}
              <Link
                href="/settings?section=accounts"
                className="rounded font-semibold underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                Add a Credit Card, BNPL, or Loan in Settings
              </Link>
              .
            </p>
          )}
          <button
            type="button"
            data-testid="btn-add-first-bill"
            disabled={readOnly}
            onClick={() => setModal({ mode: 'create' })}
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)]"
          >
            + Add First Installment Bill
          </button>
        </div>
      ) : visibleGroups.length === 0 ? (
        <div className="passbook-card px-6 py-8 text-center text-sm ink-muted">
          No active installment bills. Toggle &ldquo;Show Completed /
          Inactive&rdquo; to view paused or paid-off bills.
        </div>
      ) : (
        <div className="space-y-5">
          {visibleGroups.map(({ group, visibleBills }) => {
            const account = accountById.get(group.accountId);
            const accountName = account?.name ?? 'Unknown Account';
            const typeLabel = getAccountTypeLabel(account);
            const billingDay =
              group.billingDay ?? visibleBills[0]?.billingDay ?? null;
            const billingDayLabel = formatBillingDay(billingDay);
            const dueItem = dueByAccountId?.get(group.accountId) ?? null;
            const dueStatusLabel = dueItem
              ? dueItem.resolution !== null
                ? dueItem.resolution.status === 'logged'
                  ? 'Logged'
                  : 'Skipped'
                : dueItem.urgency === 'overdue'
                  ? 'Overdue'
                  : dueItem.urgency === 'today'
                    ? 'Due today'
                    : `Due ${formatDueShortDate(dueItem.dueDate)}`
              : null;
            const dueStatusClass = dueItem
              ? dueItem.resolution !== null
                ? dueItem.resolution.status === 'logged'
                  ? 'bg-semantic-positive-soft text-semantic-positive'
                  : 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)]'
                : dueItem.urgency === 'overdue'
                  ? 'border border-[var(--semantic-danger)]/40 bg-[var(--surface-card)] text-semantic-danger'
                  : dueItem.urgency === 'today'
                    ? 'bg-semantic-warning-soft text-semantic-warning'
                    : 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)]'
              : '';

            return (
              <section
                key={group.accountId}
                data-testid={`account-bills-group-${group.accountId}`}
                aria-label={accountName}
                className="passbook-card overflow-hidden"
              >
                {/* Account header */}
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-4 py-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3 className="break-words text-sm font-semibold leading-snug ink-primary sm:text-base">
                      {accountName}
                    </h3>
                    {typeLabel && (
                      <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent-text)]">
                        {typeLabel}
                      </span>
                    )}
                    {billingDayLabel && (
                      <span
                        data-testid={`account-billing-day-${group.accountId}`}
                        className="rounded-full border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-0.5 text-xs font-medium ink-secondary"
                      >
                        {billingDayLabel}
                      </span>
                    )}
                    {dueItem && dueStatusLabel && (
                      <>
                        <span
                          data-testid={`bill-due-pill-${group.accountId}`}
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${dueStatusClass}`}
                        >
                          {dueStatusLabel}
                        </span>
                        {dueItem.resolution === null && (
                          <button
                            type="button"
                            data-testid={`btn-review-due-account-${group.accountId}`}
                            disabled={readOnly}
                            onClick={() => {
                              if (readOnly) return;
                              openQuickAdd({ ...dueItem.prefill, date: getToday() });
                            }}
                            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors enabled:hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9"
                          >
                            Review &amp; Log
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  <div
                    data-testid={`account-weekly-sinking-${group.accountId}`}
                    title="PayoutPlan allocation lines can link to this weekly set-aside share (monthlyTotal ÷ 4)"
                    className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full bg-[var(--semantic-positive-soft)] px-3 py-1 text-xs font-semibold text-semantic-positive"
                  >
                    <span>Weekly Set-Aside (÷4)</span>
                    <span className="tabular-money">
                      {formatSignedPhp(group.weeklySinkingShare, {
                        hideAmounts,
                      })}
                    </span>
                  </div>
                </div>

                {/* Bills: desktop table vs mobile stacked cards */}
                {isMobile ? (
                  <div className="space-y-3 p-3">
                    {visibleBills.map((bill) => {
                      const isInactive = !bill.active;
                      return (
                        <article
                          key={bill.id}
                          data-testid={`bill-card-${bill.id}`}
                          className="surface-card rounded-lg border border-[var(--border-hairline)] p-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h4 className="break-words text-sm font-semibold leading-snug ink-primary">
                                {bill.product}
                              </h4>
                              <p className="tabular-money mt-0.5 text-xs ink-muted">
                                {bill.purchaseDate}
                                {formatBillingDay(bill.billingDay)
                                  ? ` · ${formatBillingDay(bill.billingDay)}`
                                  : ''}
                              </p>
                            </div>
                            <div className="shrink-0 text-right">
                              <div className="tabular-money text-sm font-semibold text-[var(--ink-primary)]">
                                {formatSignedPhp(bill.monthlyBill, {
                                  hideAmounts,
                                })}
                              </div>
                              <div className="text-xs ink-muted">
                                Monthly Bill
                              </div>
                            </div>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            {renderTermBadge(bill)}
                            {bill.sharedSplitRatio !== 1 && (
                              <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium ink-secondary">
                                {Math.round(bill.sharedSplitRatio * 100)}% shared
                              </span>
                            )}
                            {isInactive && (
                              <span className="rounded-full bg-[var(--semantic-warning-soft)] px-2 py-0.5 text-xs font-semibold text-semantic-warning">
                                Inactive
                              </span>
                            )}
                          </div>
                          <div className="mt-3">{renderActions(bill)}</div>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <caption className="sr-only">
                        Installment bills for {accountName}
                      </caption>
                      <thead>
                        <tr className="border-b border-[var(--border-hairline)] text-left text-xs font-semibold uppercase tracking-wide ink-muted">
                          <th scope="col" className="px-4 py-2">Date</th>
                          <th scope="col" className="px-3 py-2">Product</th>
                          <th scope="col" className="px-3 py-2 text-right">Total Amount</th>
                          <th scope="col" className="px-3 py-2">Term</th>
                          <th scope="col" className="px-3 py-2 text-right">Monthly Bill</th>
                          <th scope="col" className="px-4 py-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleBills.map((bill) => {
                          const isInactive = !bill.active;
                          return (
                            <tr
                              key={bill.id}
                              data-testid={`bill-row-${bill.id}`}
                              className="border-b border-[var(--border-hairline)] last:border-b-0"
                            >
                              <td className="tabular-money whitespace-nowrap px-4 py-3 text-xs ink-secondary">
                                {bill.purchaseDate}
                              </td>
                              <td className="px-3 py-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium ink-primary">
                                    {bill.product}
                                  </span>
                                  {bill.sharedSplitRatio !== 1 && (
                                    <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium ink-secondary">
                                      {Math.round(bill.sharedSplitRatio * 100)}%
                                      shared
                                    </span>
                                  )}
                                  {isInactive && (
                                    <span className="rounded-full bg-[var(--semantic-warning-soft)] px-2 py-0.5 text-xs font-semibold text-semantic-warning">
                                      Inactive
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="tabular-money whitespace-nowrap px-3 py-3 text-right ink-primary">
                                {bill.totalAmount !== undefined &&
                                bill.totalAmount !== null
                                  ? formatSignedPhp(bill.totalAmount, {
                                      hideAmounts,
                                    })
                                  : '—'}
                              </td>
                              <td className="whitespace-nowrap px-3 py-3">
                                {renderTermBadge(bill)}
                              </td>
                              <td className="tabular-money whitespace-nowrap px-3 py-3 text-right font-semibold text-[var(--ink-primary)]">
                                {formatSignedPhp(bill.monthlyBill, {
                                  hideAmounts,
                                })}
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex justify-end">
                                  {renderActions(bill)}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Per-account footer */}
                <div className="grid grid-cols-1 gap-2 border-t border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-4 py-3 text-xs sm:grid-cols-3">
                  <div className="flex items-center justify-between gap-2 sm:flex-col sm:items-start">
                    <span className="ink-muted">Account Monthly Total</span>
                    <span
                      data-testid={`account-monthly-total-${group.accountId}`}
                      className="tabular-money font-semibold text-[var(--ink-primary)]"
                    >
                      {formatSignedPhp(group.monthlyTotal, { hideAmounts })}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:flex-col sm:items-start">
                    <span className="ink-muted">Half (50%)</span>
                    <span
                      data-testid={`account-half-total-${group.accountId}`}
                      className="tabular-money font-semibold ink-primary"
                    >
                      {formatSignedPhp(group.halfMonthlyTotal, {
                        hideAmounts,
                      })}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:flex-col sm:items-start">
                    <span className="ink-muted">Weekly Set-Aside (÷4)</span>
                    <span
                      data-testid={`account-footer-weekly-sinking-${group.accountId}`}
                      className="tabular-money font-semibold text-semantic-positive"
                    >
                      {formatSignedPhp(group.weeklySinkingShare, {
                        hideAmounts,
                      })}
                    </span>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {modal && (
        <InstallmentBillModal
          key={modal.mode === 'edit' ? modal.bill.id : 'new'}
          open
          bill={modal.mode === 'edit' ? modal.bill : null}
          accounts={accounts}
          hideAmounts={hideAmounts}
          onClose={() => setModal(null)}
          onSave={handleModalSave}
        />
      )}
    </section>
  );
}
