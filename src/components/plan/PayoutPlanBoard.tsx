// ============================================================
// PayoutPlanBoard — Rolling multi-payout cashflow board
//
// Top bar with title, cycle count, next payout date and + New
// Payout action. Mobile (<md) shows a horizontal chip selector
// with one clean column at a time; desktop (md+) renders a
// responsive horizontal rolling grid (up to 4 columns, scroll
// when >4). Cloning advances +7d and fractional labels.
// ============================================================

'use client';

import React, { useMemo, useRef, useState } from 'react';
import type { PayoutPlan } from '@/types';
import type { Account } from '@/types';
import type { InstallmentBillsSummary } from '@/lib/payout-plan';
import type { DerivedDueSuggestion } from '@/lib/due-suggestions';
import { calculatePayoutPlanSummary } from '@/lib/payout-plan';
import { getToday } from '@/lib/utils';
import { PayoutColumnCard, formatPayoutDateLabel } from './PayoutColumnCard';
import { PayoutPlanEditorModal } from './PayoutPlanEditorModal';
import { getRovingTabTarget } from '@/lib/roving-tablist';

export interface PayoutPlanBoardProps {
  plans: PayoutPlan[];
  accounts: Account[];
  installmentSummary?: InstallmentBillsSummary;
  isLoading?: boolean;
  error?: string | null;
  hideAmounts?: boolean;
  readOnly?: boolean;
  onAddPlan: (
    plan: Omit<PayoutPlan, 'id' | 'createdAt' | 'updatedAt'>,
  ) => Promise<unknown>;
  onUpdatePlan: (
    id: string,
    updates: Partial<Omit<PayoutPlan, 'id' | 'createdAt'>>,
  ) => Promise<unknown>;
  onDeletePlan: (id: string) => Promise<unknown>;
  onClonePlan: (id: string, days: number) => Promise<unknown>;
  paydayDueItems?: readonly DerivedDueSuggestion[];
}

interface EditorState {
  plan: PayoutPlan | null;
}

export function PayoutPlanBoard({
  plans,
  accounts,
  installmentSummary,
  isLoading = false,
  error = null,
  hideAmounts = false,
  readOnly = false,
  onAddPlan,
  onUpdatePlan,
  onDeletePlan,
  onClonePlan,
  paydayDueItems = [],
}: PayoutPlanBoardProps): React.JSX.Element {
  const [mobileSelectedId, setMobileSelectedId] = useState<string | null>(null);
  const [editorState, setEditorState] = useState<EditorState | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingKeys, setPendingKeys] = useState<Set<string>>(() => new Set());
  const pendingRef = useRef<Set<string>>(new Set());

  const setBusy = (key: string, busy: boolean) => {
    if (busy) pendingRef.current.add(key);
    else pendingRef.current.delete(key);
    setPendingKeys(new Set(pendingRef.current));
  };

  const isBusy = (key: string) => pendingKeys.has(key);

  const sortedPlans = useMemo(
    () =>
      [...plans].sort((a, b) => {
        const dateCmp = String(a.payoutDate ?? '').localeCompare(
          String(b.payoutDate ?? ''),
        );
        if (dateCmp !== 0) return dateCmp;
        const createdCmp = (a.createdAt ?? 0) - (b.createdAt ?? 0);
        if (createdCmp !== 0) return createdCmp;
        return String(a.id).localeCompare(String(b.id));
      }),
    [plans],
  );

  const summaries = useMemo(
    () =>
      sortedPlans.map((plan) => ({
        plan,
        summary: calculatePayoutPlanSummary(plan, installmentSummary),
      })),
    [sortedPlans, installmentSummary],
  );

  const nextPayoutDate = useMemo(() => {
    if (sortedPlans.length === 0) return null;
    const today = getToday();
    const upcoming = sortedPlans.find((plan) => plan.payoutDate >= today);
    return (upcoming ?? sortedPlans[0]).payoutDate;
  }, [sortedPlans]);

  const effectiveMobileSelectedId =
    mobileSelectedId && plans.some((plan) => plan.id === mobileSelectedId)
      ? mobileSelectedId
      : sortedPlans[0]?.id ?? null;

  const handleCycleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentId: string,
  ) => {
    const nextId = getRovingTabTarget(
      event.key,
      sortedPlans.map((plan) => plan.id),
      currentId,
    );
    if (!nextId) return;
    event.preventDefault();
    setMobileSelectedId(nextId);
    document.getElementById(`payout-cycle-tab-${nextId}`)?.focus();
  };

  const openNewPlan = () => {
    if (readOnly) return;
    setActionError(null);
    setEditorState({ plan: null });
  };

  const openEditPlan = (plan: PayoutPlan) => {
    if (readOnly) return;
    setActionError(null);
    setEditorState({ plan });
  };

  const handleToggleAllocationCheck = async (
    plan: PayoutPlan,
    allocationId: string,
  ) => {
    if (readOnly) return;
    // Lock the whole allocations array for this plan: two concurrent toggles
    // on sibling rows would each map from the same stale plan snapshot and
    // the second update would overwrite the first.
    const key = `${plan.id}:alloc`;
    if (pendingRef.current.has(key)) return;
    setBusy(key, true);
    setActionError(null);
    try {
      const nextAllocations = (plan.allocations ?? []).map((item) =>
        item.id === allocationId ? { ...item, checked: !item.checked } : item,
      );
      await onUpdatePlan(plan.id, { allocations: nextAllocations });
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Failed to update allocation checkmark.',
      );
    } finally {
      setBusy(key, false);
    }
  };

  const handleToggleSavingsCheck = async (
    plan: PayoutPlan,
    splitId: string,
  ) => {
    if (readOnly) return;
    // Same plan-array lock for savings splits to avoid stale-array overwrites.
    const key = `${plan.id}:savings`;
    if (pendingRef.current.has(key)) return;
    setBusy(key, true);
    setActionError(null);
    try {
      const nextSplits = (plan.savingsSplits ?? []).map((split) =>
        split.id === splitId ? { ...split, checked: !split.checked } : split,
      );
      await onUpdatePlan(plan.id, { savingsSplits: nextSplits });
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Failed to update savings checkmark.',
      );
    } finally {
      setBusy(key, false);
    }
  };

  const handleClonePlan = async (plan: PayoutPlan, days: number) => {
    if (readOnly) return;
    const key = `${plan.id}:clone`;
    if (pendingRef.current.has(key)) return;
    setBusy(key, true);
    setActionError(null);
    try {
      await onClonePlan(plan.id, days);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to clone payout plan.',
      );
    } finally {
      setBusy(key, false);
    }
  };

  const handleDeletePlan = async (plan: PayoutPlan) => {
    if (readOnly) return;
    const key = `${plan.id}:delete`;
    if (pendingRef.current.has(key)) return;
    setBusy(key, true);
    setActionError(null);
    try {
      await onDeletePlan(plan.id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to delete payout plan.',
      );
    } finally {
      setBusy(key, false);
    }
  };

  const handleEditorSubmit = async (
    draft: Omit<PayoutPlan, 'id' | 'createdAt' | 'updatedAt'>,
  ) => {
    if (editorState?.plan) {
      await onUpdatePlan(editorState.plan.id, draft);
    } else {
      await onAddPlan(draft);
    }
  };

  const displayedError = actionError || error;

  return (
    <div data-testid="payout-plan-board" className="space-y-5">
      {/* ── Top bar ── */}
      <div className="passbook-card flex flex-col gap-3 p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-[var(--ink-primary)]">
              Rolling Payout Plan
            </h2>
            <span
              data-testid="payout-cycle-count"
              className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-secondary)]"
            >
              {plans.length} cycle{plans.length === 1 ? '' : 's'}
            </span>
            {nextPayoutDate && (
              <span
                data-testid="next-payout-date"
                className="tabular-money rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-text)]"
              >
                Next: {formatPayoutDateLabel(nextPayoutDate)}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-[var(--ink-secondary)]">
            Income, account-grouped bills, CC/BNPL weekly sinking splits and savings targets in one rolling view.
          </p>
        </div>

        <button
          type="button"
          data-testid="btn-new-payout"
          disabled={readOnly}
          onClick={openNewPlan}
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-9"
        >
          + New Payout
        </button>
      </div>

      {readOnly && (
        <p className="rounded-lg bg-[var(--semantic-warning-soft)] px-3 py-2 text-xs font-medium text-[var(--semantic-warning)]">
          Read-only: local data is locked to another account.
        </p>
      )}

      {displayedError && (
        <p
          role="alert"
          className="rounded-lg border border-[var(--semantic-danger)]/30 bg-[var(--semantic-danger-soft)] px-3 py-2 text-sm text-[var(--semantic-danger)]"
        >
          {displayedError}
        </p>
      )}

      {isLoading ? (
        <div className="passbook-card space-y-3 p-6">
          <div className="h-5 w-40 animate-pulse rounded bg-[var(--surface-subtle)]" />
          <div className="h-24 animate-pulse rounded bg-[var(--surface-subtle)]" />
          <div className="h-24 animate-pulse rounded bg-[var(--surface-subtle)]" />
        </div>
      ) : plans.length === 0 ? (
        <section className="passbook-card p-6 text-center shadow-xs sm:p-8">
          <h3 className="text-base font-semibold text-[var(--ink-primary)]">
            No payout cycles yet
          </h3>
          <p className="mx-auto mt-1.5 max-w-lg text-sm text-[var(--ink-secondary)]">
            Create your first rolling payout plan to map paycheck income sources against
            account-grouped bills (Cash, GCash, GoTyme), link credit card or BNPL
            installments to their weekly sinking share (monthly bill ÷ 4), and auto-split
            remaining savings into your real accounts.
          </p>
          <button
            type="button"
            data-testid="btn-create-first-payout"
            disabled={readOnly}
            onClick={openNewPlan}
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-9"
          >
            Create First Payout Plan
          </button>
        </section>
      ) : (
        <>
          {/* ── Mobile payout selector strip (< md) ── */}
          <div
            role="tablist"
            aria-label="Select payout cycle"
            className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 md:hidden"
          >
            {sortedPlans.map((plan) => {
              const selected = plan.id === effectiveMobileSelectedId;
              return (
                <button
                  key={plan.id}
                  type="button"
                  role="tab"
                  id={`payout-cycle-tab-${plan.id}`}
                  aria-selected={selected}
                  aria-controls={`payout-cycle-panel-${plan.id}`}
                  tabIndex={selected ? 0 : -1}
                  data-testid={`payout-chip-${plan.id}`}
                  onClick={() => setMobileSelectedId(plan.id)}
                  onKeyDown={(event) => handleCycleTabKeyDown(event, plan.id)}
                  className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                    selected
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span className="tabular-money">
                    {formatPayoutDateLabel(plan.payoutDate)}
                  </span>
                  {plan.label?.trim() && (
                    <span className="ml-1 inline-block max-w-[140px] truncate align-bottom font-normal text-[var(--ink-muted)]">
                      · {plan.label.trim()}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* ── Rolling columns: one visible on mobile, grid on md+ ── */}
          <div
            data-testid="payout-columns-grid"
            className={`flex flex-col gap-4 md:grid ${
              plans.length > 4
                ? 'md:grid-flow-col md:auto-cols-[minmax(280px,1fr)] md:overflow-x-auto md:pb-2'
                : ''
            }`}
            style={
              plans.length <= 4
                ? {
                    gridTemplateColumns: `repeat(${Math.max(plans.length, 1)}, minmax(0, 1fr))`,
                  }
                : undefined
            }
          >
            {summaries.map(({ plan, summary }) => {
              const isMobileSelected =
                plan.id === effectiveMobileSelectedId;
              const paydayDueItem =
                paydayDueItems.find(
                  (item) =>
                    item.sourceKind === 'payout_payday' && item.sourceId === plan.id,
                ) ?? null;
              return (
                <div
                  key={plan.id}
                  id={`payout-cycle-panel-${plan.id}`}
                  role="tabpanel"
                  aria-labelledby={`payout-cycle-tab-${plan.id}`}
                  className={`${
                    isMobileSelected ? 'flex' : 'hidden'
                  } min-w-0 w-full flex-col md:flex md:w-auto`}
                >
                  <PayoutColumnCard
                    plan={plan}
                    summary={summary}
                    accounts={accounts}
                    hideAmounts={hideAmounts}
                    readOnly={readOnly}
                    isCloning={isBusy(`${plan.id}:clone`)}
                    isDeleting={isBusy(`${plan.id}:delete`)}
                    allocationsLocked={isBusy(`${plan.id}:alloc`)}
                    savingsLocked={isBusy(`${plan.id}:savings`)}
                    onEdit={openEditPlan}
                    onClone={handleClonePlan}
                    onDelete={handleDeletePlan}
                    onToggleAllocationCheck={handleToggleAllocationCheck}
                    onToggleSavingsCheck={handleToggleSavingsCheck}
                    paydayDueItem={paydayDueItem}
                  />
                </div>
              );
            })}
          </div>
        </>
      )}

      {editorState && (
        <PayoutPlanEditorModal
          key={editorState.plan?.id ?? 'new'}
          isOpen
          plan={editorState.plan}
          accounts={accounts}
          installmentSummary={installmentSummary}
          readOnly={readOnly}
          hideAmounts={hideAmounts}
          onClose={() => setEditorState(null)}
          onSubmit={handleEditorSubmit}
        />
      )}
    </div>
  );
}
