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

import React, { useState, useEffect, useMemo, useRef, useLayoutEffect } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useTransactions } from '@/hooks/useTransactions';
import { useCategories } from '@/hooks/useCategories';
import { getAllBudgetTargets, setBudgetTarget } from '@/lib/idb';
import { getAuthGeneration } from '@/lib/auth-scope';
import type { BalanceSheetSummary as BalanceSheetData } from '@/lib/aggregations';
import { buildBudgetProgress } from '@/lib/budgets';
import { fromCentavos, toCentavos } from '@/lib/money';
import { SAVINGS_MIGRATION_NOTICE_KEY } from '@/lib/constants';
import {
  formatMonthYear,
  getCurrentMonthYear,
  getPreviousMonthYear,
  getNextMonthYear,
} from '@/lib/utils';
import { Button } from '@/components/common/Button';
import { OverviewHero } from './OverviewHero';
import { BudgetWatchlist } from './BudgetWatchlist';
import { AccountsSnapshot } from './AccountsSnapshot';
import { RecentTransactionsStrip } from './RecentTransactionsStrip';
import { BalanceSheetSummary } from './BalanceSheetSummary';
import { CashFlowTrendChart } from './CashFlowTrendChart';
import { CategoryBreakdown } from './CategoryBreakdown';
import { DueSuggestionsCard } from './DueSuggestionsCard';
import { calculateOverviewTrends } from '@/lib/trends';
import type { BudgetTarget, MonthYear } from '@/types';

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

  const { categories, getCategoriesByType } = useCategories();
  const currentCalendarMonth = getCurrentMonthYear();
  const isCurrentMonth =
    monthYear.year === currentCalendarMonth.year &&
    monthYear.month === currentCalendarMonth.month;
  const [editingBudgets, setEditingBudgets] = useState(false);
  const [budgetEdits, setBudgetEdits] = useState<Record<string, string>>({});
  const editBudgetsButtonRef = useRef<HTMLButtonElement>(null);
  const budgetEditorHeadingRef = useRef<HTMLHeadingElement>(null);
  const restoreEditBudgetsFocusRef = useRef(false);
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

  // Move focus into the inline editor on open (it replaces BudgetWatchlist),
  // and restore focus to the Edit Budgets button after Cancel/Save.
  useEffect(() => {
    if (editingBudgets) {
      budgetEditorHeadingRef.current?.focus();
      return;
    }
    if (restoreEditBudgetsFocusRef.current) {
      restoreEditBudgetsFocusRef.current = false;
      editBudgetsButtonRef.current?.focus();
    }
  }, [editingBudgets]);

  // ── Editor handlers ─────────────────────────────────────────

  const handleEditBudgets = () => {
    if (!canReadLocalData) return;
    const cats = getCategoriesByType('expense');
    if (cats.length === 0) return;
    const plannedByCategory = new Map(
      budgetSummary.rows.map((row) => [row.category, row.planned])
    );
    const edits: Record<string, string> = {};
    for (const c of cats) {
      edits[c.name] = String(plannedByCategory.get(c.name) ?? 0);
    }
    restoreEditBudgetsFocusRef.current = false;
    setBudgetEdits(edits);
    setEditingBudgets(true);
  };

  const handleSaveBudgets = async () => {
    if (!canReadLocalData || getAuthGeneration() !== authGeneration) return;
    const token = scopeToken;
    const generation = authGeneration;
    for (const [cat, val] of Object.entries(budgetEdits)) {
      if (getAuthGeneration() !== generation || scopeTokenRef.current !== token) return;
      const parsed = parseFloat(val);
      const amount =
        Number.isFinite(parsed) && parsed >= 0 ? fromCentavos(toCentavos(parsed)) : 0;
      await setBudgetTarget(cat, amount, monthStr);
    }
    if (getAuthGeneration() !== generation || scopeTokenRef.current !== token) return;
    restoreEditBudgetsFocusRef.current = true;
    setEditingBudgets(false);
    setBudgetVersion((v) => v + 1); // trigger re-fetch
  };

  const handleCancelBudgets = () => {
    restoreEditBudgetsFocusRef.current = true;
    setEditingBudgets(false);
  };

  const handlePrevMonth = () => {
    restoreEditBudgetsFocusRef.current = false;
    setEditingBudgets(false);
    setMonthYear(getPreviousMonthYear(monthYear));
  };

  const handleNextMonth = () => {
    restoreEditBudgetsFocusRef.current = false;
    setEditingBudgets(false);
    setMonthYear(getNextMonthYear(monthYear));
  };

  const handleSelectTrendMonth = (nextMonthYear: MonthYear) => {
    restoreEditBudgetsFocusRef.current = false;
    setEditingBudgets(false);
    setMonthYear(nextMonthYear);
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

  const budgetEditor = (
    <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
      <h2
        ref={budgetEditorHeadingRef}
        tabIndex={-1}
        className="mb-1 text-base font-semibold ink-primary focus:outline-none"
      >
        Budget Targets
      </h2>
      <p className="mb-4 text-xs ink-muted">
        Monthly targets for {monthLabel}
      </p>
      <div className="space-y-3">
        {Object.entries(budgetEdits).map(([cat, value]) => (
          <div key={cat} className="flex items-center gap-4">
            <span className="w-36 shrink-0 truncate text-sm font-medium ink-secondary">
              {cat}
            </span>
            <div className="relative max-w-48 flex-1">
              <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-sm ink-muted">
                ₱
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                aria-label={`${cat} budget target`}
                value={value}
                onChange={(e) =>
                  setBudgetEdits({ ...budgetEdits, [cat]: e.target.value })
                }
                className="tabular-money surface-card border-hairline ink-primary min-h-11 w-full rounded-lg border py-1.5 pl-8 pr-3 text-sm transition-colors focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
              />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={handleCancelBudgets}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" onClick={handleSaveBudgets}>
          Save Budgets
        </Button>
      </div>
    </div>
  );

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
          {editingBudgets ? (
            budgetEditor
          ) : (
            <BudgetWatchlist
              rows={budgetSummary.rows}
              totalPlanned={budgetSummary.totalPlanned}
              totalSpent={budgetSummary.totalSpent}
              totalDifference={budgetSummary.totalDifference}
              hideAmounts={hideAmounts}
              monthLabel={monthLabel}
              onEditBudgets={handleEditBudgets}
              editButtonRef={editBudgetsButtonRef}
              showHealthSummary
              prioritizeAlerts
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
