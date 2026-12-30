// ============================================================
// MonthlySummaryCard - Overview Dashboard screen
//
// Owns Overview data/orchestration (month, budgets, migration
// notice, loading/empty gates) and composes the loaded dashboard:
// Hero → BudgetWatchlist/editor → CashFlowTrendChart →
// RecentTransactionsStrip → BalanceSheetSummary → AccountsSnapshot →
// CategoryBreakdown.
// ============================================================

'use client';

import React, { useCallback, useState, useEffect, useMemo, useRef, useLayoutEffect } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useQuickAdd } from '@/context/QuickAddContext';
import { useTransactions } from '@/hooks/useTransactions';
import { useCategories } from '@/hooks/useCategories';
import { useAccounts } from '@/hooks/useAccounts';
import { getAllBudgetTargets, setBudgetTarget } from '@/lib/idb';
import { getAuthGeneration } from '@/lib/auth-scope';
import type { BalanceSheetSummary as BalanceSheetData } from '@/lib/aggregations';
import {
  buildBudgetProgress,
  formatBudgetSaveMessage,
  getPreviousMonthSpendingByCategory,
  hasPreviousMonthBudgetHistory,
} from '@/lib/budgets';
import { useMonthRollover } from '@/hooks/useMonthRollover';
import { fromCentavos, toCentavos } from '@/lib/money';
import { SAVINGS_MIGRATION_NOTICE_KEY } from '@/lib/constants';
import {
  formatMonthYear,
  getCurrentMonthYear,
  getPreviousMonthYear,
  getNextMonthYear,
} from '@/lib/utils';
import { OverviewHero } from './OverviewHero';
import { BudgetEditor } from './BudgetEditor';
import type { BudgetPersistedChange, BudgetSaveOutcome, BudgetScopeSave } from './BudgetEditor';
import { BudgetWatchlist } from './BudgetWatchlist';
import { AccountsSnapshot } from './AccountsSnapshot';
import { RecentTransactionsStrip } from './RecentTransactionsStrip';
import { BalanceSheetSummary } from './BalanceSheetSummary';
import { CashFlowTrendChart } from './CashFlowTrendChart';
import { CategoryBreakdown } from './CategoryBreakdown';
import { DueSuggestionsCard } from './DueSuggestionsCard';
import { GettingStartedChecklist } from './GettingStartedChecklist';
import { calculateOverviewTrends } from '@/lib/trends';
import { buildLiabilityPayPrefill, getTransferCategoryName } from '@/lib/pay-prefill';
import { isArchivedAccount } from '@/lib/account-types';
import type { Account, BudgetTarget, MonthYear } from '@/types';

const EMPTY_BALANCE_SHEET: BalanceSheetData = {
  spendableCash: 0,
  savingsAndGoals: 0,
  custodialTotal: 0,
  creditOwed: 0,
  creditOwedWithLimit: 0,
  creditLimitTotal: 0,
  creditOverpayment: 0,
  netWorth: 0,
  grossTotalWithCustodial: 0,
  rollups: [],
  monthlySaved: 0,
  internalTransfersTotal: 0,
};

export function MonthlySummaryCard() {
  const {
    summary,
    monthYear,
    setMonthYear,
    isLoading,
    accountBalances,
    monthTransactions,
    balanceSheet,
  } = useTransactions();

  const ctx = useTransactionContext();
  const balanceSheetSummary = balanceSheet ?? EMPTY_BALANCE_SHEET;
  const { hideAmounts, isScopeVerified } = ctx;
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const userId = user?.id ?? '';
  const canReadLocalData =
    isScopeVerified &&
    (authState === 'disabled' ||
      (authState === 'authenticated' && userId !== ''));
  const scopeKey = `${authState}\u0000${userId}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const { categories } = useCategories();
  const { accounts } = useAccounts();
  const { openQuickAdd } = useQuickAdd();
  const transferCategory = useMemo(
    () => getTransferCategoryName(categories),
    [categories],
  );
  const handlePayLiability = useCallback(
    (account: Account) => {
      if (!canReadLocalData || getAuthGeneration() !== authGeneration) return;
      if (isArchivedAccount(account)) return;
      openQuickAdd(buildLiabilityPayPrefill(account, transferCategory));
    },
    [canReadLocalData, authGeneration, openQuickAdd, transferCategory],
  );
  const currentCalendarMonth = getCurrentMonthYear();
  const isCurrentMonth =
    monthYear.year === currentCalendarMonth.year &&
    monthYear.month === currentCalendarMonth.month;
  const [editingBudgets, setEditingBudgets] = useState(false);
  const [editorFocusCategory, setEditorFocusCategory] = useState<string | null>(null);
  const [budgetStatusMsg, setBudgetStatusMsg] = useState<string | null>(null);
  const editBudgetsButtonRef = useRef<HTMLButtonElement>(null);
  const restoreEditBudgetsFocusRef = useRef(false);
  const editorSessionRef = useRef(0);
  const [migrationState, setMigrationState] = useState<{
    scopeKey: string;
    notice: string | null;
    bootstrapped: boolean;
    hadVerifiedScope: boolean;
  }>(() => ({
    scopeKey,
    notice: null,
    bootstrapped: false,
    hadVerifiedScope: canReadLocalData,
  }));

  // Never carry User A's migration notice into another auth scope. A locked
  // first render may transition to the first verified scope and still needs
  // its one-time localStorage read; leaving an already-verified scope clears
  // the notice immediately and suppresses any re-read.
  let activeMigrationState = migrationState;
  if (migrationState.scopeKey !== scopeKey) {
    activeMigrationState = {
      scopeKey,
      notice: null,
      bootstrapped: migrationState.hadVerifiedScope,
      hadVerifiedScope: migrationState.hadVerifiedScope || canReadLocalData,
    };
    setMigrationState(activeMigrationState);
  }
  const migrationNotice = activeMigrationState.notice;

  // One-time client-only savings migration notice (IDB v17) for the first
  // verified scope only; never re-read across a user switch.
  /* eslint-disable react-hooks/set-state-in-effect -- localStorage is read after mount */
  useEffect(() => {
    if (!canReadLocalData) return;
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(SAVINGS_MIGRATION_NOTICE_KEY);
    } catch {
      raw = null;
    }
    setMigrationState((prev) => {
      if (prev.scopeKey !== scopeKey || prev.bootstrapped) return prev;
      return {
        ...prev,
        notice: raw,
        bootstrapped: true,
        hadVerifiedScope: true,
      };
    });
  }, [scopeKey, canReadLocalData]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const dismissMigrationNotice = () => {
    try {
      window.localStorage.removeItem(SAVINGS_MIGRATION_NOTICE_KEY);
    } catch {
      // localStorage unavailable — ignore
    }
    setMigrationState((prev) =>
      prev.scopeKey === scopeKey
        ? { ...prev, notice: null, bootstrapped: true, hadVerifiedScope: true }
        : prev
    );
  };

  const migrationBanner =
    migrationNotice !== null ? (
      <div
        role="status"
        data-testid="savings-migration-notice"
        className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-4 py-3 text-sm ink-secondary"
      >
        <p>
          <span className="font-semibold ink-primary">{migrationNotice}</span>{' '}
          legacy savings-expense{' '}
          {migrationNotice === '1' ? 'entry was' : 'entries were'} reclassified as
          Transfers so monthly expenses reflect true spending only.
        </p>
        <button
          type="button"
          onClick={dismissMigrationNotice}
          className="shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-accent hover:bg-[var(--surface-card)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
        >
          Dismiss
        </button>
      </div>
    ) : null;

  // ── Budget target persistence (scope-fenced) ────────────────
  const [budgetState, setBudgetState] = useState<{
    key: string;
    token: { kind: 'summary-budget-scope' };
    items: BudgetTarget[];
  }>(() => ({
    key: scopeKey,
    token: { kind: 'summary-budget-scope' },
    items: [],
  }));

  let activeBudgetState = budgetState;
  if (budgetState.key !== scopeKey) {
    activeBudgetState = {
      key: scopeKey,
      token: { kind: 'summary-budget-scope' },
      items: [],
    };
    setBudgetState(activeBudgetState);
    if (editingBudgets) setEditingBudgets(false);
    if (editorFocusCategory !== null) setEditorFocusCategory(null);
    if (budgetStatusMsg !== null) setBudgetStatusMsg(null);
  }

  const scopeToken = activeBudgetState.token;
  const scopeTokenRef = useRef(scopeToken);
  useLayoutEffect(() => {
    scopeTokenRef.current = scopeToken;
  }, [scopeToken]);

  const rawBudgetTargets = useMemo(
    () => (canReadLocalData ? activeBudgetState.items : []),
    [canReadLocalData, activeBudgetState.items]
  );
  // Bump this counter after save to re-fetch targets from IndexedDB
  const [budgetVersion, setBudgetVersion] = useState(0);

  // Format month as "YYYY-MM" for the budget target lookup and save
  const monthStr = useMemo(() => {
    const m = monthYear.month + 1;
    return `${monthYear.year}-${String(m).padStart(2, '0')}`;
  }, [monthYear]);
  const monthStrRef = useRef(monthStr);
  useLayoutEffect(() => {
    monthStrRef.current = monthStr;
  }, [monthStr]);

  // Fetch budget targets from IndexedDB only when auth scope is verified
  useEffect(() => {
    if (!canReadLocalData) return;
    const token = scopeToken;
    const generation = authGeneration;
    let cancelled = false;
    const isCurrent = () =>
      !cancelled &&
      getAuthGeneration() === generation &&
      scopeTokenRef.current === token;

    async function load() {
      try {
        const all = await getAllBudgetTargets();
        if (!isCurrent()) return;
        setBudgetState((prev) => (prev.token === token ? { ...prev, items: all } : prev));
      } catch {
        if (!isCurrent()) return;
        setBudgetState((prev) => (prev.token === token ? { ...prev, items: [] } : prev));
      }
    }

    load();
    window.addEventListener('sync-complete', load);
    return () => {
      cancelled = true;
      window.removeEventListener('sync-complete', load);
    };
  }, [canReadLocalData, scopeToken, authGeneration, monthStr, budgetVersion]);

  // Compute monthly budget progress across all expense categories
  const budgetSummary = useMemo(
    () => buildBudgetProgress(monthTransactions, categories, rawBudgetTargets, monthStr),
    [monthTransactions, categories, rawBudgetTargets, monthStr]
  );

  const trendSeries = useMemo(
    () => calculateOverviewTrends(ctx.transactions, ctx.accounts, monthYear, 6),
    [ctx.transactions, ctx.accounts, monthYear]
  );

  const previousMonthSpending = useMemo(
    () =>
      getPreviousMonthSpendingByCategory(ctx.transactions, categories, monthStr),
    [ctx.transactions, categories, monthStr]
  );

  const previousMonthHasHistory = useMemo(
    () =>
      hasPreviousMonthBudgetHistory(
        categories,
        rawBudgetTargets,
        ctx.transactions,
        monthStr,
      ),
    [categories, rawBudgetTargets, ctx.transactions, monthStr],
  );

  const resetEditorForMonthChange = () => {
    editorSessionRef.current += 1;
    restoreEditBudgetsFocusRef.current = false;
    setEditingBudgets(false);
    setEditorFocusCategory(null);
    setBudgetStatusMsg(null);
  };

  const selectMonth = (nextMonthYear: MonthYear) => {
    resetEditorForMonthChange();
    setMonthYear(nextMonthYear);
  };

  useMonthRollover(monthYear, selectMonth);

  // Restore focus to the Edit Budgets button after Cancel/Save closes the
  // shared editor (the editor itself focuses the heading or target input).
  useEffect(() => {
    if (editingBudgets) return;
    if (restoreEditBudgetsFocusRef.current) {
      restoreEditBudgetsFocusRef.current = false;
      editBudgetsButtonRef.current?.focus();
    }
  }, [editingBudgets]);

  // ── Editor handlers ─────────────────────────────────────────

  const closeEditor = (restoreFocus: boolean) => {
    restoreEditBudgetsFocusRef.current = restoreFocus;
    setEditingBudgets(false);
    setEditorFocusCategory(null);
  };

  const openEditor = (focusCategory: string | null) => {
    if (!canReadLocalData) return;
    if (budgetSummary.rows.length === 0) return;
    editorSessionRef.current += 1;
    setBudgetStatusMsg(null);
    restoreEditBudgetsFocusRef.current = false;
    setEditorFocusCategory(focusCategory);
    setEditingBudgets(true);
  };

  const handleEditBudgets = () => {
    openEditor(null);
  };

  const handleSetBudget = (category: string) => {
    openEditor(category);
  };

  const handleSaveBudgets = async (
    saves: BudgetScopeSave[]
  ): Promise<BudgetSaveOutcome> => {
    if (!canReadLocalData || getAuthGeneration() !== authGeneration) {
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
        setBudgetStatusMsg('No budget changes to save.');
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
        setBudgetStatusMsg(message);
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

  const handleCancelBudgets = () => {
    setBudgetStatusMsg(null);
    closeEditor(true);
  };

  const handlePrevMonth = () => {
    selectMonth(getPreviousMonthYear(monthYear));
  };

  const handleNextMonth = () => {
    selectMonth(getNextMonthYear(monthYear));
  };

  const handleSelectTrendMonth = (nextMonthYear: MonthYear) => {
    selectMonth(nextMonthYear);
  };

  const handleThisMonth = () => {
    selectMonth(getCurrentMonthYear());
  };

  if (isLoading || !canReadLocalData) {
    return <LoadingSkeleton />;
  }

  if (ctx.transactions.length === 0) {
    return (
      <div className="space-y-4">
        {migrationBanner}
        {isCurrentMonth && <DueSuggestionsCard />}
        <div className="flex flex-col items-center justify-center px-4 py-16 text-center">
          <p className="text-base font-medium ink-primary">
            No data yet
          </p>
          <p className="mt-2 max-w-md text-sm ink-secondary">
            Add accounts and categories in Settings, then record transactions with Quick Add. To
            import a Google Sheets export, open Settings and choose Data Tools (Import / Export Data
            on mobile), then Import from Google Sheets.
          </p>
          <Link
            href="/settings"
            className="mt-4 rounded-lg bg-[var(--accent-primary)] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          >
            Open Settings
          </Link>
          <GettingStartedChecklist accounts={accounts} categories={categories} />
        </div>
      </div>
    );
  }

  const monthLabel = formatMonthYear(monthYear);
  let transferCentavos = 0;
  for (const tx of monthTransactions) {
    if (tx.type === 'transaction') transferCentavos += toCentavos(tx.amount);
  }
  const transferVolume = fromCentavos(transferCentavos);

  return (
    <div className="space-y-6">
      {migrationBanner}

      <OverviewHero
        summary={summary}
        monthYear={monthYear}
        monthLabel={monthLabel}
        transferVolume={transferVolume}
        monthlySaved={balanceSheetSummary.monthlySaved}
        hideAmounts={hideAmounts}
        allTransactions={ctx.transactions}
        onPreviousMonth={handlePrevMonth}
        onNextMonth={handleNextMonth}
        onThisMonth={handleThisMonth}
      />

      {isCurrentMonth && <DueSuggestionsCard />}

      {/*
        DOM/reading order (mobile and desktop):
        Hero → Due & Payday (conditional) → Budget/editor →
        Cash Flow Trend → Recent → Balance Sheet → Accounts → Breakdown.
        Desktop pairs the Budget/editor + Trend left column with the
        Recent + Balance Sheet right column; Accounts and Breakdown
        span full width below.
      */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-7">
          {budgetStatusMsg && !editingBudgets && (
            <p
              role="status"
              aria-live="polite"
              data-testid="budget-save-status"
              className="rounded-lg border border-[var(--semantic-positive)]/30 bg-semantic-positive-soft px-3 py-2 text-sm text-semantic-positive"
            >
              {budgetStatusMsg}
            </p>
          )}
          {editingBudgets ? (
            <BudgetEditor
              rows={budgetSummary.rows}
              categories={categories}
              budgetTargets={rawBudgetTargets}
              monthStr={monthStr}
              monthLabel={monthLabel}
              hideAmounts={hideAmounts}
              previousMonthSpending={previousMonthSpending}
              initialFocusCategory={editorFocusCategory}
              onCancel={handleCancelBudgets}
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
              onEditBudgets={
                budgetSummary.rows.length > 0 ? handleEditBudgets : undefined
              }
              onSetBudget={handleSetBudget}
              editButtonRef={editBudgetsButtonRef}
              showHealthSummary
              prioritizeAlerts
              previousMonthHasHistory={previousMonthHasHistory}
            />
          )}
          <CashFlowTrendChart
            series={trendSeries}
            selectedMonthKey={monthStr}
            hideAmounts={hideAmounts}
            onSelectMonth={handleSelectTrendMonth}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-6 lg:col-span-5">
          <RecentTransactionsStrip />
          <BalanceSheetSummary
            balanceSheet={balanceSheetSummary}
            hideAmounts={hideAmounts}
            trendSeries={trendSeries}
          />
        </div>

        <div className="min-w-0 lg:col-span-12">
          <AccountsSnapshot
            rows={accountBalances}
            accounts={ctx.accounts}
            balanceSheet={balanceSheetSummary}
            hideAmounts={hideAmounts}
            onPayLiability={handlePayLiability}
          />
        </div>

        <div className="min-w-0 lg:col-span-12">
          <CategoryBreakdown />
        </div>
      </div>
    </div>
  );
}

// ============================================================
// Loading skeleton
// ============================================================

function LoadingSkeleton() {
  return (
    <div className="space-y-6">
      {/* Hero skeleton */}
      <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 animate-pulse rounded bg-[var(--surface-subtle)]" />
            <div className="space-y-2">
              <div className="h-5 w-36 animate-pulse rounded bg-[var(--surface-subtle)]" />
              <div className="h-3 w-28 animate-pulse rounded bg-[var(--surface-subtle)]" />
            </div>
            <div className="h-9 w-9 animate-pulse rounded bg-[var(--surface-subtle)]" />
          </div>
          <div className="h-10 w-36 animate-pulse rounded bg-[var(--surface-subtle)]" />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded bg-[var(--surface-subtle)]" />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-7">
          <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
            <div className="mb-4 h-6 w-36 animate-pulse rounded bg-[var(--surface-subtle)]" />
            <div className="h-40 animate-pulse rounded bg-[var(--surface-subtle)]" />
          </div>
          <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
            <div className="mb-4 h-6 w-40 animate-pulse rounded bg-[var(--surface-subtle)]" />
            <div className="h-36 animate-pulse rounded bg-[var(--surface-subtle)]" />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-5">
          <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
            <div className="mb-4 h-6 w-40 animate-pulse rounded bg-[var(--surface-subtle)]" />
            <div className="h-32 animate-pulse rounded bg-[var(--surface-subtle)]" />
          </div>
          <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
            <div className="mb-4 h-6 w-32 animate-pulse rounded bg-[var(--surface-subtle)]" />
            <div className="h-32 animate-pulse rounded bg-[var(--surface-subtle)]" />
          </div>
        </div>
        <div className="min-w-0 lg:col-span-12">
          <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
            <div className="mb-4 h-6 w-24 animate-pulse rounded bg-[var(--surface-subtle)]" />
            <div className="h-40 animate-pulse rounded bg-[var(--surface-subtle)]" />
          </div>
        </div>
        <div className="min-w-0 lg:col-span-12">
          <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
            <div className="mb-4 h-6 w-28 animate-pulse rounded bg-[var(--surface-subtle)]" />
            <div className="h-40 animate-pulse rounded bg-[var(--surface-subtle)]" />
          </div>
        </div>
      </div>
    </div>
  );
}
