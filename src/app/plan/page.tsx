// ============================================================
// Plan Hub (/plan) — Budgets & Payout workspace ("Precision Passbook")
//
// Segmented tabs (?tab=budgets|payout inside <Suspense>):
//   - Budgets (default): Month selector synced with TransactionContext,
//     full BudgetWatchlist, and inline Edit Budgets form saving to
//     setBudgetTarget(category, amount, monthStr).
//   - Payout: Card linking into the Payout Calculator (/payout) plus
//     roadmap note for Phase 2B rolling PayoutPlan & CC/BNPL tracker.
// ============================================================

'use client';

import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Header } from '@/components/layout/Header';
import { Button } from '@/components/common/Button';
import { Input } from '@/components/common/Input';
import { BudgetWatchlist } from '@/components/summary/BudgetWatchlist';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useTransactions } from '@/hooks/useTransactions';
import { useCategories } from '@/hooks/useCategories';
import { getAllBudgetTargets, setBudgetTarget } from '@/lib/idb';
import { getAuthGeneration } from '@/lib/auth-scope';
import { buildBudgetProgress } from '@/lib/budgets';
import { formatSignedPhp, fromCentavos, toCentavos } from '@/lib/money';
import {
  formatMonthYear,
  getNextMonthYear,
  getPreviousMonthYear,
} from '@/lib/utils';
import type { BudgetTarget } from '@/types';

type PlanTab = 'budgets' | 'payout';

export default function PlanPage() {
  return (
    <div className="flex min-h-screen flex-col surface-canvas">
      <Header title="Plan" />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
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
  const urlTab: PlanTab = tabParam === 'payout' ? 'payout' : 'budgets';
  const [tabOverride, setTabOverride] = useState<{
    tab: PlanTab;
    fromUrlTab: PlanTab;
  } | null>(null);
  const activeTab: PlanTab =
    tabOverride && tabOverride.fromUrlTab === urlTab ? tabOverride.tab : urlTab;

  const handleSelectTab = (next: PlanTab) => {
    setTabOverride({ tab: next, fromUrlTab: urlTab });
    router.replace(next === 'payout' ? '/plan?tab=payout' : '/plan?tab=budgets', {
      scroll: false,
    });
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
            aria-controls="plan-panel-budgets"
            onClick={() => handleSelectTab('budgets')}
            className={`flex-1 rounded-lg px-4 py-2 text-sm font-semibold transition-colors sm:flex-initial ${
              activeTab === 'budgets'
                ? 'bg-[var(--surface-card)] text-[var(--semantic-jade)] shadow-xs'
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
            aria-controls="plan-panel-payout"
            onClick={() => handleSelectTab('payout')}
            className={`flex-1 rounded-lg px-4 py-2 text-sm font-semibold transition-colors sm:flex-initial ${
              activeTab === 'payout'
                ? 'bg-[var(--surface-card)] text-[var(--semantic-jade)] shadow-xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Payout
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
      ) : (
        <div
          id="plan-panel-payout"
          role="tabpanel"
          aria-labelledby="plan-tab-payout"
        >
          <PayoutTab />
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
  const { isScopeVerified, hideAmounts } = useTransactionContext();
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
  const [budgetEdits, setBudgetEdits] = useState<Record<string, string>>({});
  const [initialPlanned, setInitialPlanned] = useState<Record<string, number>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  const budgetTargets = useMemo(
    () => (canReadLocalData && activeTargetsState.verified ? activeTargetsState.items : []),
    [canReadLocalData, activeTargetsState]
  );

  const budgetSummary = useMemo(
    () => buildBudgetProgress(monthTransactions, categories, budgetTargets, monthStr),
    [monthTransactions, categories, budgetTargets, monthStr]
  );

  const handleOpenEditor = useCallback(() => {
    setStatusMsg(null);
    setErrorMsg(null);
    if (!isScopeVerified) {
      setErrorMsg('Local data is locked to another account.');
      return;
    }
    const edits: Record<string, string> = {};
    const initials: Record<string, number> = {};
    for (const row of budgetSummary.rows) {
      edits[row.category] = row.planned > 0 ? String(row.planned) : '';
      initials[row.category] = row.planned;
    }
    setBudgetEdits(edits);
    setInitialPlanned(initials);
    setEditingMonthStr(monthStr);
  }, [budgetSummary.rows, isScopeVerified, monthStr]);

  const handleCancelEditor = () => {
    setEditingMonthStr(null);
    setErrorMsg(null);
  };

  const draftTotalPlanned = useMemo(() => {
    let totalCentavos = 0;
    for (const raw of Object.values(budgetEdits)) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) {
        totalCentavos += toCentavos(parsed);
      }
    }
    return fromCentavos(totalCentavos);
  }, [budgetEdits]);

  const handleSaveBudgets = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);

    if (!isScopeVerified) {
      setErrorMsg('Local data is locked to another account.');
      return;
    }

    const updates: Array<{ category: string; amount: number }> = [];
    for (const [category, raw] of Object.entries(budgetEdits)) {
      const trimmed = raw.trim();
      let amount = 0;
      if (trimmed !== '') {
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed) || parsed < 0) {
          setErrorMsg(`Invalid budget amount for "${category}". Enter 0 or a positive number.`);
          return;
        }
        amount = fromCentavos(toCentavos(parsed));
      }
      const prevAmount = initialPlanned[category] ?? 0;
      if (toCentavos(amount) !== toCentavos(prevAmount)) {
        updates.push({ category, amount });
      }
    }

    if (updates.length === 0) {
      setEditingMonthStr(null);
      setStatusMsg('No budget changes to save.');
      return;
    }

    if (!canReadLocalData || getAuthGeneration() !== authGeneration) {
      setErrorMsg('Local data is locked to another account.');
      return;
    }

    const token = scopeToken;
    const generation = authGeneration;
    setIsSaving(true);
    try {
      for (const item of updates) {
        if (getAuthGeneration() !== generation || scopeTokenRef.current !== token) {
          setErrorMsg('Account changed while saving. Please reload.');
          return;
        }
        await setBudgetTarget(item.category, item.amount, monthStr);
      }
      if (getAuthGeneration() !== generation || scopeTokenRef.current !== token) return;
      setEditingMonthStr(null);
      setBudgetVersion((v) => v + 1);
      setStatusMsg(
        `Saved ${updates.length} budget target${updates.length === 1 ? '' : 's'} for ${monthLabel}.`
      );
    } catch {
      if (getAuthGeneration() === generation && scopeTokenRef.current === token) {
        setErrorMsg('Failed to save budget targets. Please try again.');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handlePrevMonth = () => setMonthYear(getPreviousMonthYear(monthYear));
  const handleNextMonth = () => setMonthYear(getNextMonthYear(monthYear));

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
        </div>

        {!isScopeVerified && (
          <span className="text-xs font-medium text-[var(--semantic-amber)]">
            Read-only: local data locked to another account
          </span>
        )}
      </div>

      {/* ── Status / Error feedback ── */}
      {statusMsg && (
        <p
          role="status"
          aria-live="polite"
          className="rounded-lg border border-teal-200 bg-[var(--semantic-jade-soft)] px-3 py-2 text-sm text-[var(--semantic-jade)] dark:border-teal-900/50"
        >
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <p
          role="alert"
          className="rounded-lg border border-rose-200 bg-[var(--semantic-crimson-soft)] px-3 py-2 text-sm text-[var(--semantic-crimson)] dark:border-rose-900/50"
        >
          {errorMsg}
        </p>
      )}

      {/* ── Inline Edit Budgets form ── */}
      {isEditingBudgets && (
        <section
          aria-label={`Edit budgets for ${monthLabel}`}
          className="passbook-card p-4 shadow-xs sm:p-6"
        >
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-[var(--ink-primary)]">
                Edit Budgets — {monthLabel}
              </h3>
              <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                Changes save as monthly targets for {monthStr}. Leave blank or set to 0 for unbudgeted categories.
              </p>
            </div>
            <div className="text-sm text-[var(--ink-secondary)]">
              Draft total:{' '}
              <span className="font-semibold text-[var(--ink-primary)] tabular-money">
                {formatSignedPhp(draftTotalPlanned, { hideAmounts })}
              </span>
            </div>
          </div>

          <form onSubmit={handleSaveBudgets} className="space-y-4">
            <div className="divide-y divide-[var(--border-hairline)]">
              {budgetSummary.rows.map((row) => (
                <div
                  key={row.category}
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <label
                      htmlFor={`budget-input-${row.category}`}
                      className="block truncate text-sm font-medium text-[var(--ink-primary)]"
                    >
                      {row.category}
                    </label>
                    <p className="text-xs text-[var(--ink-muted)]">
                      Spent this month:{' '}
                      <span className="tabular-money">
                        {formatSignedPhp(row.spent, { hideAmounts })}
                      </span>
                    </p>
                  </div>
                  <div className="w-full sm:w-44">
                    <Input
                      id={`budget-input-${row.category}`}
                      type="number"
                      step="any"
                      min={0}
                      placeholder="0.00"
                      aria-label={`Budget target for ${row.category}`}
                      leading={<span>₱</span>}
                      className="tabular-money"
                      value={budgetEdits[row.category] ?? ''}
                      onChange={(e) =>
                        setBudgetEdits((prev) => ({
                          ...prev,
                          [row.category]: e.target.value,
                        }))
                      }
                      disabled={isSaving || !isScopeVerified}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] pt-4">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleCancelEditor}
                disabled={isSaving}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                isLoading={isSaving}
                disabled={!isScopeVerified || isSaving}
              >
                {isSaving ? 'Saving…' : 'Save Budgets'}
              </Button>
            </div>
          </form>
        </section>
      )}

      {/* ── Full Budget Watchlist or Empty State ── */}
      {budgetSummary.rows.length === 0 ? (
        <section className="passbook-card p-6 text-center shadow-xs sm:p-8">
          <h3 className="text-base font-semibold text-[var(--ink-primary)]">
            No expense categories yet
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[var(--ink-secondary)]">
            Add expense categories in Settings to start setting monthly budget targets and tracking category spending.
          </p>
          <Link
            href="/settings"
            className="mt-4 inline-flex items-center rounded-lg bg-[var(--semantic-jade)] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-95"
          >
            Open Settings
          </Link>
        </section>
      ) : (
        <BudgetWatchlist
          rows={budgetSummary.rows}
          totalPlanned={budgetSummary.totalPlanned}
          totalSpent={budgetSummary.totalSpent}
          totalDifference={budgetSummary.totalDifference}
          hideAmounts={hideAmounts}
          monthLabel={monthLabel}
          onEditBudgets={isScopeVerified && !isEditingBudgets ? handleOpenEditor : undefined}
          showAllByDefault
        />
      )}
    </div>
  );
}

// ============================================================
// Payout Tab
// ============================================================

function PayoutTab() {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* ── Payout Calculator Card ── */}
      <section className="passbook-card flex flex-col justify-between p-5 shadow-xs sm:p-6">
        <div>
          <span className="inline-flex items-center rounded-full bg-[var(--semantic-jade-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--semantic-jade)]">
            Available Now
          </span>
          <h2 className="mt-3 text-lg font-semibold text-[var(--ink-primary)]">
            Payout Calculator
          </h2>
          <p className="mt-1.5 text-sm text-[var(--ink-secondary)]">
            Split a total payout across people or buckets by percentage or fixed amount,
            with optional savings sub-splits (Emergency, Wants, Investment, Motor).
          </p>
          <p className="mt-2 text-xs text-[var(--ink-muted)]">
            Standalone calculator — saving a payout records the breakdown without creating ledger transactions.
          </p>
        </div>

        <div className="mt-6">
          <Link
            href="/payout"
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--semantic-jade)] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-opacity hover:opacity-95"
          >
            <span>Open Payout Calculator</span>
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={2}
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3"
              />
            </svg>
          </Link>
        </div>
      </section>

      {/* ── Phase 2B Roadmap Card ── */}
      <section className="passbook-card flex flex-col justify-between border-dashed p-5 sm:p-6">
        <div>
          <span className="inline-flex items-center rounded-full bg-[var(--semantic-amber-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--semantic-amber)]">
            Coming in Phase 2B
          </span>
          <h2 className="mt-3 text-lg font-semibold text-[var(--ink-primary)]">
            Rolling PayoutPlan &amp; CC / BNPL Tracker
          </h2>
          <p className="mt-1.5 text-sm text-[var(--ink-secondary)]">
            The rolling PayoutPlan schedule and credit-card / BNPL statement &amp; installment
            tracker arrive in Phase 2B. You will be able to map recurring paycheck allocations
            against upcoming due dates and statement balances right inside this tab.
          </p>
        </div>

        <div className="mt-6 rounded-lg bg-[var(--surface-subtle)] px-3 py-2.5 text-xs text-[var(--ink-muted)]">
          Phase 1 keeps the existing Payout Calculator intact while unifying planning tools under Plan.
        </div>
      </section>
    </div>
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
