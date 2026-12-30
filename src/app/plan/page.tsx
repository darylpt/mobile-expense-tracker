// ============================================================
// Plan Hub (/plan) — Budgets, Rolling Payout & CC/BNPL Bills ("Precision Passbook")
//
// Segmented tabs (?tab=budgets|payout|bills inside <Suspense>):
//   - Budgets (default): Month selector synced with TransactionContext,
//     shared Monthly Budget watchlist, and shared BudgetEditor replacing
//     the watchlist while editing (This month override vs Monthly default).
//   - Payout: Rolling PayoutPlan board wired to accounts, linked CC/BNPL
//     weekly sinking shares, auto-split savings and transfer checklist,
//     plus a link to the legacy standalone /payout calculator.
//   - Bills & CC: InstallmentBillsPanel for CC/BNPL/loan tracking.
// ============================================================

'use client';

import React, { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Header } from '@/components/layout/Header';
import { Button } from '@/components/common/Button';
import { BudgetEditor } from '@/components/summary/BudgetEditor';
import type { BudgetPersistedChange, BudgetSaveOutcome, BudgetScopeSave } from '@/components/summary/BudgetEditor';
import { BudgetWatchlist } from '@/components/summary/BudgetWatchlist';
import {
  buildBudgetProgress,
  formatBudgetSaveMessage,
  getPreviousMonthSpendingByCategory,
  hasPreviousMonthBudgetHistory,
} from '@/lib/budgets';
import { PayoutPlanBoard } from '@/components/plan/PayoutPlanBoard';
import { InstallmentBillsPanel } from '@/components/plan/InstallmentBillsPanel';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useTransactions } from '@/hooks/useTransactions';
import { useCategories } from '@/hooks/useCategories';
import { useAccounts } from '@/hooks/useAccounts';
import { usePayoutPlans } from '@/hooks/usePayoutPlans';
import { useInstallmentBills } from '@/hooks/useInstallmentBills';
import { useTemplates } from '@/hooks/useTemplates';
import { useOccurrenceResolutions } from '@/hooks/useOccurrenceResolutions';
import { deriveDueSuggestions, type DerivedDueSuggestion } from '@/lib/due-suggestions';
import { getAllBudgetTargets, setBudgetTarget } from '@/lib/idb';
import { getAuthGeneration } from '@/lib/auth-scope';
import {
  formatMonthYear,
  getCurrentMonthYear,
  getNextMonthYear,
  getPreviousMonthYear,
  getToday,
} from '@/lib/utils';
import { useMonthRollover } from '@/hooks/useMonthRollover';
import type { BudgetTarget, MonthYear } from '@/types';
import { getRovingTabTarget } from '@/lib/roving-tablist';

type PlanTab = 'budgets' | 'payout' | 'bills';
const PLAN_TAB_ORDER: readonly PlanTab[] = ['budgets', 'payout', 'bills'];

export default function PlanPage() {
  return (
    <div className="flex flex-1 flex-col surface-canvas">
      <Header title="Plan" />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6"
      >
        <Suspense fallback={<PlanLoadingSkeleton />}>
          <PlanContent />
        </Suspense>
      </main>
    </div>
  );
}

function PlanContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const tabParam = searchParams.get('tab');
  const urlTab: PlanTab =
    tabParam === 'payout' ? 'payout' : tabParam === 'bills' ? 'bills' : 'budgets';
  const [tabOverride, setTabOverride] = useState<{
    tab: PlanTab;
    fromUrlTab: PlanTab;
  } | null>(null);
  const activeTab: PlanTab =
    tabOverride && tabOverride.fromUrlTab === urlTab ? tabOverride.tab : urlTab;

  const handleSelectTab = (next: PlanTab) => {
    setTabOverride({ tab: next, fromUrlTab: urlTab });
    router.replace(`/plan?tab=${next}`, {
      scroll: false,
    });
  };

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    current: PlanTab
  ) => {
    const next = getRovingTabTarget(event.key, PLAN_TAB_ORDER, current);
    if (!next) return;
    event.preventDefault();
    handleSelectTab(next);
    document.getElementById(`plan-tab-${next}`)?.focus();
  };

  return (
    <div className="space-y-6">
      {/* ── Top segmented tabs ── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="Plan sections"
          className="inline-flex w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-1 sm:w-auto"
        >
          <button
            type="button"
            role="tab"
            id="plan-tab-budgets"
            aria-selected={activeTab === 'budgets'}
            aria-controls={activeTab === 'budgets' ? 'plan-panel-budgets' : undefined}
            tabIndex={activeTab === 'budgets' ? 0 : -1}
            onClick={() => handleSelectTab('budgets')}
            onKeyDown={(event) => handleTabKeyDown(event, 'budgets')}
            className={`min-h-11 flex-1 rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] sm:flex-initial ${
              activeTab === 'budgets'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Budgets
          </button>
          <button
            type="button"
            role="tab"
            id="plan-tab-payout"
            aria-selected={activeTab === 'payout'}
            aria-controls={activeTab === 'payout' ? 'plan-panel-payout' : undefined}
            tabIndex={activeTab === 'payout' ? 0 : -1}
            onClick={() => handleSelectTab('payout')}
            onKeyDown={(event) => handleTabKeyDown(event, 'payout')}
            className={`min-h-11 flex-1 rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] sm:flex-initial ${
              activeTab === 'payout'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Payout
          </button>
          <button
            type="button"
            role="tab"
            id="plan-tab-bills"
            aria-selected={activeTab === 'bills'}
            aria-controls={activeTab === 'bills' ? 'plan-panel-bills' : undefined}
            tabIndex={activeTab === 'bills' ? 0 : -1}
            onClick={() => handleSelectTab('bills')}
            onKeyDown={(event) => handleTabKeyDown(event, 'bills')}
            className={`min-h-11 flex-1 rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] sm:flex-initial ${
              activeTab === 'bills'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Bills &amp; CC
          </button>
        </div>
      </div>

      {activeTab === 'budgets' ? (
        <div
          id="plan-panel-budgets"
          role="tabpanel"
          aria-labelledby="plan-tab-budgets"
        >
          <BudgetsTab />
        </div>
      ) : activeTab === 'payout' ? (
        <div
          id="plan-panel-payout"
          role="tabpanel"
          aria-labelledby="plan-tab-payout"
        >
          <PayoutTab />
        </div>
      ) : (
        <div
          id="plan-panel-bills"
          role="tabpanel"
          aria-labelledby="plan-tab-bills"
        >
          <BillsTab />
        </div>
      )}
    </div>
  );
}

// ============================================================
// Budgets Tab
// ============================================================

function BudgetsTab() {
  const {
    monthYear,
    setMonthYear,
    monthTransactions,
    isLoading: txLoading,
  } = useTransactions();
  const { isScopeVerified, hideAmounts, transactions } = useTransactionContext();
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const { categories, isLoading: categoriesLoading } = useCategories();

  const userId = user?.id ?? '';
  const canReadLocalData =
    isScopeVerified &&
    (authState === 'disabled' ||
      (authState === 'authenticated' && userId !== ''));
  const scopeKey = `${authState}\u0000${userId}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [budgetVersion, setBudgetVersion] = useState(0);
  const [targetsState, setTargetsState] = useState<{
    key: string;
    token: { kind: 'plan-budgets-scope' };
    verified: boolean;
    items: BudgetTarget[];
  }>(() => ({
    key: scopeKey,
    token: { kind: 'plan-budgets-scope' },
    verified: false,
    items: [],
  }));

  const [editingMonthStr, setEditingMonthStr] = useState<string | null>(null);
  const [editorFocusCategory, setEditorFocusCategory] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const editBudgetsButtonRef = useRef<HTMLButtonElement>(null);
  const restoreEditBudgetsFocusRef = useRef(false);
  const editorSessionRef = useRef(0);

  let activeTargetsState = targetsState;
  if (targetsState.key !== scopeKey) {
    activeTargetsState = {
      key: scopeKey,
      token: { kind: 'plan-budgets-scope' },
      verified: false,
      items: [],
    };
    setTargetsState(activeTargetsState);
    if (editingMonthStr !== null) setEditingMonthStr(null);
    if (editorFocusCategory !== null) setEditorFocusCategory(null);
    if (statusMsg !== null) setStatusMsg(null);
  }

  const scopeToken = activeTargetsState.token;
  const scopeTokenRef = useRef(scopeToken);
  useLayoutEffect(() => {
    scopeTokenRef.current = scopeToken;
  }, [scopeToken]);

  const monthStr = useMemo(
    () => `${monthYear.year}-${String(monthYear.month + 1).padStart(2, '0')}`,
    [monthYear]
  );
  const monthLabel = useMemo(() => formatMonthYear(monthYear), [monthYear]);
  const monthStrRef = useRef(monthStr);
  useLayoutEffect(() => {
    monthStrRef.current = monthStr;
  }, [monthStr]);
  const isEditingBudgets = editingMonthStr === monthStr;

  useEffect(() => {
    if (!canReadLocalData) return;
    const token = scopeToken;
    const generation = authGeneration;
    let cancelled = false;
    const isCurrent = () =>
      !cancelled &&
      getAuthGeneration() === generation &&
      scopeTokenRef.current === token;

    const loadTargets = () => {
      getAllBudgetTargets()
        .then((items) => {
          if (!isCurrent()) return;
          setTargetsState((prev) =>
            prev.token === token ? { ...prev, verified: true, items } : prev
          );
        })
        .catch(() => {
          if (!isCurrent()) return;
          setTargetsState((prev) =>
            prev.token === token ? { ...prev, verified: true, items: [] } : prev
          );
        });
    };

    loadTargets();
    window.addEventListener('sync-complete', loadTargets);
    return () => {
      cancelled = true;
      window.removeEventListener('sync-complete', loadTargets);
    };
  }, [canReadLocalData, scopeToken, authGeneration, budgetVersion]);

  // Restore focus to Edit Budgets after Cancel/Save closes the shared editor.
  useEffect(() => {
    if (isEditingBudgets) return;
    if (restoreEditBudgetsFocusRef.current) {
      restoreEditBudgetsFocusRef.current = false;
      editBudgetsButtonRef.current?.focus();
    }
  }, [isEditingBudgets]);

  const budgetTargets = useMemo(
    () => (canReadLocalData && activeTargetsState.verified ? activeTargetsState.items : []),
    [canReadLocalData, activeTargetsState]
  );

  const budgetSummary = useMemo(
    () => buildBudgetProgress(monthTransactions, categories, budgetTargets, monthStr),
    [monthTransactions, categories, budgetTargets, monthStr]
  );

  const previousMonthSpending = useMemo(
    () => getPreviousMonthSpendingByCategory(transactions, categories, monthStr),
    [transactions, categories, monthStr],
  );

  const previousMonthHasHistory = useMemo(
    () =>
      hasPreviousMonthBudgetHistory(categories, budgetTargets, transactions, monthStr),
    [categories, budgetTargets, transactions, monthStr],
  );

  const selectMonth = (nextMonthYear: MonthYear) => {
    editorSessionRef.current += 1;
    restoreEditBudgetsFocusRef.current = false;
    setEditingMonthStr(null);
    setEditorFocusCategory(null);
    setStatusMsg(null);
    setMonthYear(nextMonthYear);
  };

  useMonthRollover(monthYear, selectMonth);

  const closeEditor = (restoreFocus: boolean) => {
    restoreEditBudgetsFocusRef.current = restoreFocus;
    setEditingMonthStr(null);
    setEditorFocusCategory(null);
  };

  const openEditor = (focusCategory: string | null) => {
    if (!isScopeVerified) return;
    editorSessionRef.current += 1;
    setStatusMsg(null);
    restoreEditBudgetsFocusRef.current = false;
    setEditorFocusCategory(focusCategory);
    setEditingMonthStr(monthStr);
  };

  const handleOpenEditor = () => openEditor(null);
  const handleSetBudget = (category: string) => openEditor(category);

  const handleCancelEditor = () => {
    setStatusMsg(null);
    closeEditor(true);
  };

  const handleSaveBudgets = async (
    saves: BudgetScopeSave[]
  ): Promise<BudgetSaveOutcome> => {
    if (!isScopeVerified || !canReadLocalData || getAuthGeneration() !== authGeneration) {
      return { ok: false, message: 'Local data is locked to another account.' };
    }
    const token = scopeToken;
    const generation = authGeneration;
    const session = editorSessionRef.current;
    const startedMonthStr = monthStr;
    const isStaleEditor = () =>
      session !== editorSessionRef.current ||
      startedMonthStr !== monthStrRef.current;
    const hasChanges = saves.some((save) => save.changes.length > 0);
    if (!hasChanges) {
      if (!isStaleEditor()) {
        closeEditor(true);
        setStatusMsg('No budget changes to save.');
      }
      return { ok: true, message: 'No budget changes to save.' };
    }
    const persistedChanges: BudgetPersistedChange[] = [];
    try {
      for (const save of saves) {
        for (const change of save.changes) {
          if (getAuthGeneration() !== generation || scopeTokenRef.current !== token) {
            if (persistedChanges.length > 0) setBudgetVersion((v) => v + 1);
            return {
              ok: false,
              message: 'Account changed while saving. Please reload.',
              persistedChanges,
            };
          }
          if (save.scope === 'month') {
            await setBudgetTarget(change.category, change.amount, startedMonthStr);
          } else {
            await setBudgetTarget(change.category, change.amount);
          }
          persistedChanges.push({
            scope: save.scope,
            category: change.category,
            amount: change.amount,
          });
        }
      }
      if (getAuthGeneration() !== generation || scopeTokenRef.current !== token) {
        if (persistedChanges.length > 0) setBudgetVersion((v) => v + 1);
        return {
          ok: false,
          message: 'Account changed while saving. Please reload.',
          persistedChanges,
        };
      }
      const message = formatBudgetSaveMessage(
        saves.map((save) => ({ scope: save.scope, count: save.changes.length })),
        monthLabel
      );
      if (!isStaleEditor()) {
        closeEditor(true);
        setStatusMsg(message);
      }
      setBudgetVersion((v) => v + 1);
      return { ok: true, message };
    } catch {
      // Refresh persisted targets even after a partial write failure.
      setBudgetVersion((v) => v + 1);
      if (getAuthGeneration() !== generation || scopeTokenRef.current !== token) {
        return {
          ok: false,
          message: 'Account changed while saving. Please reload.',
          persistedChanges,
        };
      }
      return {
        ok: false,
        message: 'Failed to save budget targets. Please try again.',
        persistedChanges,
      };
    }
  };

  const handlePrevMonth = () => {
    selectMonth(getPreviousMonthYear(monthYear));
  };
  const handleNextMonth = () => {
    selectMonth(getNextMonthYear(monthYear));
  };
  const handleThisMonth = () => {
    selectMonth(getCurrentMonthYear());
  };
  const isCurrentCalendarMonth =
    monthStr ===
    `${getCurrentMonthYear().year}-${String(getCurrentMonthYear().month + 1).padStart(2, '0')}`;

  if (txLoading || categoriesLoading) {
    return <PlanLoadingSkeleton />;
  }

  return (
    <div className="space-y-6">
      {/* ── Month selector + quick action bar ── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={handlePrevMonth}
            aria-label="Previous month"
            className="min-h-11 min-w-11 lg:min-h-8 lg:min-w-8"
          >
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M15 19l-7-7 7-7"
              />
            </svg>
          </Button>
          <h2 className="min-w-[10rem] text-center text-base font-semibold text-[var(--ink-primary)] sm:text-left">
            {monthLabel}
          </h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleNextMonth}
            aria-label="Next month"
            className="min-h-11 min-w-11 lg:min-h-8 lg:min-w-8"
          >
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9 5l7 7-7 7"
              />
            </svg>
          </Button>
          {!isCurrentCalendarMonth && (
            <Button
              variant="secondary"
              size="sm"
              onClick={handleThisMonth}
              className="min-h-11 lg:min-h-9"
            >
              This month
            </Button>
          )}
        </div>

        {!isScopeVerified && (
          <span className="text-xs font-medium text-[var(--semantic-warning)]">
            Read-only: local data locked to another account
          </span>
        )}
      </div>

      {/* ── Status feedback ── */}
      {statusMsg && (
        <p
          role="status"
          aria-live="polite"
          data-testid="budget-save-status"
          className="rounded-lg border border-[var(--semantic-positive)]/30 bg-semantic-positive-soft px-3 py-2 text-sm text-semantic-positive"
        >
          {statusMsg}
        </p>
      )}

      {/* ── Shared Monthly Budget watchlist / BudgetEditor in the same slot ── */}
      {budgetSummary.rows.length === 0 ? (
        <section className="passbook-card p-6 text-center shadow-xs sm:p-8">
          <h3 className="text-base font-semibold text-[var(--ink-primary)]">
            No expense categories yet
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[var(--ink-secondary)]">
            Add expense categories in Settings to start setting monthly budget targets and tracking category spending.
          </p>
          <Link
            href="/settings?section=categories"
            className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          >
            Open Settings
          </Link>
        </section>
      ) : isEditingBudgets ? (
        <BudgetEditor
          rows={budgetSummary.rows}
          categories={categories}
          budgetTargets={budgetTargets}
          monthStr={monthStr}
          monthLabel={monthLabel}
          hideAmounts={hideAmounts}
          previousMonthSpending={previousMonthSpending}
          initialFocusCategory={editorFocusCategory}
          wideLayout
          onCancel={handleCancelEditor}
          onSave={handleSaveBudgets}
        />
      ) : (
        <BudgetWatchlist
          rows={budgetSummary.rows}
          totalPlanned={budgetSummary.totalPlanned}
          totalSpent={budgetSummary.totalSpent}
          totalDifference={budgetSummary.totalDifference}
          hideAmounts={hideAmounts}
          monthStr={monthStr}
          onEditBudgets={isScopeVerified ? handleOpenEditor : undefined}
          onSetBudget={isScopeVerified ? handleSetBudget : undefined}
          editButtonRef={editBudgetsButtonRef}
          wideLayout
          previousMonthHasHistory={previousMonthHasHistory}
        />
      )}
    </div>
  );
}

// ============================================================
// Payout Tab
// ============================================================

function PayoutTab() {
  const { isScopeVerified, hideAmounts, transactions, categories } = useTransactionContext();
  const { accounts } = useAccounts();
  const {
    payoutPlans,
    isLoading,
    error,
    addPayoutPlan,
    updatePayoutPlan,
    deletePayoutPlan,
    clonePayoutPlan,
  } = usePayoutPlans();
  const { summary: installmentSummary, installmentBills } = useInstallmentBills();
  const { templates } = useTemplates();
  const { resolutions } = useOccurrenceResolutions();
  const paydayDueItems = useMemo<DerivedDueSuggestion[]>(() => {
    const derived = deriveDueSuggestions({
      today: getToday(),
      templates,
      payoutPlans,
      installmentBills,
      accounts,
      categories,
      transactions,
      resolutions,
    });
    return [
      ...derived.active.filter((item) => item.sourceKind === 'payout_payday'),
      ...derived.handled.filter((item) => item.sourceKind === 'payout_payday'),
    ];
  }, [
    templates,
    payoutPlans,
    installmentBills,
    accounts,
    categories,
    transactions,
    resolutions,
  ]);

  return (
    <div className="space-y-5">
      <PayoutPlanBoard
        plans={payoutPlans}
        accounts={accounts}
        installmentSummary={installmentSummary}
        isLoading={isLoading}
        error={error}
        hideAmounts={hideAmounts}
        readOnly={!isScopeVerified}
        onAddPlan={addPayoutPlan}
        onUpdatePlan={updatePayoutPlan}
        onDeletePlan={deletePayoutPlan}
        onClonePlan={clonePayoutPlan}
        paydayDueItems={paydayDueItems}
      />

      {/* ── Legacy standalone calculator link ── */}
      <section className="passbook-card flex flex-col gap-3 p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[var(--ink-primary)]">
            Legacy Payout Calculator
          </h3>
          <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
            Need a quick one-off percentage or fixed-amount splitter? Open the standalone
            calculator without creating ledger transactions.
          </p>
        </div>
        <Link
          href="/payout"
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-xs font-semibold text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
        >
          Open legacy payout calculator
        </Link>
      </section>
    </div>
  );
}

// ============================================================
// Bills & CC Tab
// ============================================================

function BillsTab() {
  const { isScopeVerified, hideAmounts, transactions, categories } = useTransactionContext();
  const { accounts } = useAccounts();
  const {
    installmentBills,
    summary,
    isLoading,
    error,
    addInstallmentBill,
    updateInstallmentBill,
    deleteInstallmentBill,
    markTermPaid,
  } = useInstallmentBills();
  const { payoutPlans } = usePayoutPlans();
  const { templates } = useTemplates();
  const { resolutions } = useOccurrenceResolutions();
  const dueByAccountId = useMemo(() => {
    const derived = deriveDueSuggestions({
      today: getToday(),
      templates,
      payoutPlans,
      installmentBills,
      accounts,
      categories,
      transactions,
      resolutions,
    });
    const map = new Map<string, DerivedDueSuggestion>();
    for (const item of [...derived.active, ...derived.handled]) {
      if (item.sourceKind === 'liability_bill') {
        map.set(item.sourceId, item);
      }
    }
    return map;
  }, [
    templates,
    payoutPlans,
    installmentBills,
    accounts,
    categories,
    transactions,
    resolutions,
  ]);

  return (
    <InstallmentBillsPanel
      accounts={accounts}
      bills={installmentBills}
      summary={summary}
      isLoading={isLoading}
      error={error}
      hideAmounts={hideAmounts}
      readOnly={!isScopeVerified}
      onAddBill={addInstallmentBill}
      onUpdateBill={updateInstallmentBill}
      onDeleteBill={deleteInstallmentBill}
      onMarkTermPaid={markTermPaid}
      dueByAccountId={dueByAccountId}
    />
  );
}

// ============================================================
// Loading skeleton
// ============================================================

function PlanLoadingSkeleton() {
  return (
    <div className="space-y-6">
      <div className="h-10 w-56 animate-pulse rounded-xl bg-[var(--surface-subtle)]" />
      <div className="passbook-card p-6">
        <div className="mb-4 h-5 w-40 animate-pulse rounded bg-[var(--surface-subtle)]" />
        <div className="space-y-3">
          <div className="h-10 animate-pulse rounded bg-[var(--surface-subtle)]" />
          <div className="h-10 animate-pulse rounded bg-[var(--surface-subtle)]" />
          <div className="h-10 animate-pulse rounded bg-[var(--surface-subtle)]" />
        </div>
      </div>
    </div>
  );
}
