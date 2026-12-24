// ============================================================
// MonthlySummaryCard - Overview Dashboard screen
//
// Month nav → Hero Net Cash Flow + Metric Cards → Accounts
// Then: Shared BudgetWatchlist (mobile + desktop) + Income Breakdown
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
import { calculateIncomeBreakdown } from '@/lib/aggregations';
import { buildBudgetProgress } from '@/lib/budgets';
import { formatSignedPhp, fromCentavos, toCentavos } from '@/lib/money';
import {
  formatMonthYear,
  getPreviousMonthYear,
  getNextMonthYear,
} from '@/lib/utils';
import { Button } from '@/components/common/Button';
import { BudgetWatchlist } from './BudgetWatchlist';
import type { BudgetTarget } from '@/types';

export function MonthlySummaryCard() {
  const {
    summary,
    monthYear,
    setMonthYear,
    isLoading,
    accountBalances,
    monthTransactions,
  } = useTransactions();

  const ctx = useTransactionContext();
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
  const [editingBudgets, setEditingBudgets] = useState(false);
  const [budgetEdits, setBudgetEdits] = useState<Record<string, string>>({});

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

  // Compute income breakdown with all income categories (including zero-amount)
  const incomeBreakdown = useMemo(
    () => calculateIncomeBreakdown(
      monthTransactions,
      getCategoriesByType('income').map((c) => c.name)
    ),
    [monthTransactions, getCategoriesByType]
  );

  // Compute monthly budget progress across all expense categories
  const budgetSummary = useMemo(
    () => buildBudgetProgress(monthTransactions, categories, rawBudgetTargets, monthStr),
    [monthTransactions, categories, rawBudgetTargets, monthStr]
  );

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
    setEditingBudgets(false);
    setBudgetVersion((v) => v + 1); // trigger re-fetch
  };

  const handlePrevMonth = () => {
    setEditingBudgets(false);
    setMonthYear(getPreviousMonthYear(monthYear));
  };

  const handleNextMonth = () => {
    setEditingBudgets(false);
    setMonthYear(getNextMonthYear(monthYear));
  };

  if (isLoading || !canReadLocalData) {
    return <LoadingSkeleton />;
  }

  if (ctx.transactions.length === 0) {
    return (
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
          className="mt-4 rounded-lg bg-[var(--semantic-jade)] px-5 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90"
        >
          Open Settings
        </Link>
      </div>
    );
  }

  const monthLabel = formatMonthYear(monthYear);
  const totalTxCount = summary.incomeCount + summary.expenseCount + summary.transferCount;
  const netColorClass = summary.netBalance >= 0 ? 'text-semantic-jade' : 'text-semantic-crimson';

  return (
    <div className="space-y-6">
      {/* ── Month navigation — full width, left-aligned ── */}
      <div className="flex items-center justify-start gap-4">
        <Button variant="ghost" size="sm" onClick={handlePrevMonth} aria-label="Previous month">
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </Button>
        <h2 className="text-base font-semibold ink-primary">
          {monthLabel}
        </h2>
        <Button variant="ghost" size="sm" onClick={handleNextMonth} aria-label="Next month">
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>

      {/* ── Hero Net Cash Flow + Metric Cards ── */}
      <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider ink-muted">
              Net Cash Flow
            </p>
            <p className={`tabular-money mt-1 text-2xl font-bold sm:text-3xl ${netColorClass}`}>
              {formatSignedPhp(summary.netBalance, {
                showPlus: summary.netBalance > 0,
                hideAmounts,
              })}
            </p>
          </div>
          <p className="text-xs ink-muted">
            {totalTxCount} {totalTxCount === 1 ? 'transaction' : 'transactions'}
            {' \u00b7 '}
            {summary.transferCount} {summary.transferCount === 1 ? 'transfer' : 'transfers'}
          </p>
        </div>

        <div className="border-hairline grid grid-cols-2 gap-3 border-t pt-4 lg:grid-cols-4 lg:gap-4">
          <StatCard
            label="Income"
            value={formatSignedPhp(summary.totalIncome, { hideAmounts })}
            sub={`${summary.incomeCount} ${summary.incomeCount === 1 ? 'entry' : 'entries'}`}
            color="text-semantic-jade"
          />
          <StatCard
            label="Expenses"
            value={formatSignedPhp(summary.totalExpenses, { hideAmounts })}
            sub={`${summary.expenseCount} ${summary.expenseCount === 1 ? 'entry' : 'entries'}`}
            color="ink-primary"
          />
          <StatCard
            label="Net"
            value={formatSignedPhp(summary.netBalance, {
              showPlus: summary.netBalance > 0,
              hideAmounts,
            })}
            sub={`${summary.transferCount} transfer${summary.transferCount !== 1 ? 's' : ''}`}
            color={netColorClass}
          />
          <StatCard
            label="Transactions"
            value={String(totalTxCount)}
            sub="this month"
            color="ink-primary"
          />
        </div>
      </div>

      {/* ── Accounts Summary Table ── */}
      <AccountsTable rows={accountBalances} hideAmounts={hideAmounts} />

      {/* ── Budget Watchlist (always visible on mobile & desktop) + Income Breakdown (desktop) ── */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <BudgetWatchlist
          rows={budgetSummary.rows}
          totalPlanned={budgetSummary.totalPlanned}
          totalSpent={budgetSummary.totalSpent}
          totalDifference={budgetSummary.totalDifference}
          hideAmounts={hideAmounts}
          monthLabel={monthLabel}
          onEditBudgets={editingBudgets ? undefined : handleEditBudgets}
        />
        <div className="hidden md:block">
          <IncomeBreakdownTable rows={incomeBreakdown} hideAmounts={hideAmounts} />
        </div>
      </div>

      {/* ── Budget Targets Editor — works on both mobile and desktop ── */}
      {editingBudgets && (
        <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
          <h2 className="mb-1 text-base font-semibold ink-primary">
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
                    className="tabular-money surface-card border-hairline ink-primary w-full rounded-lg border py-1.5 pl-8 pr-3 text-sm transition-colors focus:border-[var(--semantic-jade)] focus:outline-none focus:ring-2 focus:ring-[var(--semantic-jade)]/20"
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setEditingBudgets(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleSaveBudgets}>
              Save Budgets
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// Loading skeleton
// ============================================================

function LoadingSkeleton() {
  return (
    <div className="space-y-6">
      {/* Month nav skeleton */}
      <div className="flex items-center justify-start gap-4">
        <div className="h-8 w-8 animate-pulse rounded bg-zinc-200 dark:bg-zinc-700" />
        <div className="h-6 w-48 animate-pulse rounded bg-zinc-200 dark:bg-zinc-700" />
        <div className="h-8 w-8 animate-pulse rounded bg-zinc-200 dark:bg-zinc-700" />
      </div>
      {/* Hero + metric card skeletons */}
      <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
        <div className="mb-4 h-10 w-44 animate-pulse rounded bg-zinc-200 dark:bg-zinc-700" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-20 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
          ))}
        </div>
      </div>
      {/* Accounts table skeleton */}
      <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
        <div className="mb-4 h-6 w-24 animate-pulse rounded bg-zinc-200 dark:bg-zinc-700" />
        <div className="h-32 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
      </div>
      {[1, 2].map((i) => (
        <div
          key={i}
          className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
        >
          <div className="mb-4 h-6 w-40 animate-pulse rounded bg-zinc-200 dark:bg-zinc-700" />
          <div className="h-32 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
        </div>
      ))}
    </div>
  );
}

// ============================================================
// Compact stat card (used in the metric row)
// ============================================================

interface StatCardProps {
  label: string;
  value: string;
  sub: string;
  color: string;
}

function StatCard({ label, value, sub, color }: StatCardProps) {
  return (
    <div className="surface-subtle border-hairline rounded-lg border p-3">
      <p className="text-xs font-medium ink-muted">{label}</p>
      <p className={`tabular-money mt-1 text-base font-semibold ${color}`}>{value}</p>
      <p className="mt-0.5 text-xs ink-secondary">{sub}</p>
    </div>
  );
}

// ============================================================
// Accounts table
// ============================================================

interface AccountRow {
  accountId: string;
  accountName: string;
  startingBalance: number;
  inflow: number;
  outflow: number;
  endingBalance: number;
}

function AccountsTable({ rows, hideAmounts }: { rows: AccountRow[]; hideAmounts: boolean }) {
  if (rows.length === 0) {
    return (
      <SectionCard title="Accounts">
        <p className="py-4 text-center text-sm ink-muted">No accounts configured.</p>
      </SectionCard>
    );
  }

  // Separate data rows from the TOTAL row
  const dataRows = rows.filter((r) => r.accountId !== 'TOTAL');
  const totalRow = rows.find((r) => r.accountId === 'TOTAL');

  return (
    <SectionCard title="Accounts">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-hairline border-b text-xs uppercase ink-muted">
              <th scope="col" className="py-2 pr-4 font-medium">Account</th>
              <th scope="col" className="py-2 px-2 text-right font-medium">Starting Balance</th>
              <th scope="col" className="py-2 px-2 text-right font-medium">Inflow</th>
              <th scope="col" className="py-2 px-2 text-right font-medium">Outflow</th>
              <th scope="col" className="py-2 pl-2 text-right font-medium">Ending Balance</th>
            </tr>
          </thead>
          <tbody>
            {dataRows.map((row) => (
              <tr
                key={row.accountId}
                className="border-hairline border-b ink-primary last:border-0"
              >
                <td className="py-2 pr-4 font-medium">
                  {row.accountId === '_orphaned' ? (
                    row.accountName
                  ) : (
                    <Link
                      href={`/accounts/detail/?id=${encodeURIComponent(row.accountId)}`}
                      className="inline-flex items-center gap-1 font-medium ink-primary transition-colors hover:text-[var(--semantic-jade)] hover:underline"
                    >
                      <span>{row.accountName}</span>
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
                  )}
                </td>
                <td className="tabular-money py-2 px-2 text-right ink-secondary">
                  {formatSignedPhp(row.startingBalance, { hideAmounts })}
                </td>
                <td className="tabular-money py-2 px-2 text-right text-semantic-jade">
                  {formatSignedPhp(row.inflow, { hideAmounts })}
                </td>
                <td className="tabular-money py-2 px-2 text-right ink-primary">
                  {formatSignedPhp(row.outflow, { hideAmounts })}
                </td>
                <td
                  className={`tabular-money py-2 pl-2 text-right font-semibold ${
                    row.endingBalance < 0 ? 'text-semantic-crimson' : 'ink-primary'
                  }`}
                >
                  {formatSignedPhp(row.endingBalance, { hideAmounts })}
                </td>
              </tr>
            ))}
            {totalRow && (
              <tr className="border-hairline surface-subtle border-t-2 font-semibold">
                <td className="py-2.5 pr-4 text-sm ink-primary">TOTAL</td>
                <td className="tabular-money py-2.5 px-2 text-right ink-primary">
                  {formatSignedPhp(totalRow.startingBalance, { hideAmounts })}
                </td>
                <td className="tabular-money py-2.5 px-2 text-right text-semantic-jade">
                  {formatSignedPhp(totalRow.inflow, { hideAmounts })}
                </td>
                <td className="tabular-money py-2.5 px-2 text-right ink-primary">
                  {formatSignedPhp(totalRow.outflow, { hideAmounts })}
                </td>
                <td
                  className={`tabular-money py-2.5 pl-2 text-right ${
                    totalRow.endingBalance < 0 ? 'text-semantic-crimson' : 'ink-primary'
                  }`}
                >
                  {formatSignedPhp(totalRow.endingBalance, { hideAmounts })}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {dataRows.some((row) => row.accountId === '_orphaned') && (
        <p className="mt-3 text-sm">
          <Link
            href="/settings#orphan-review"
            className="font-medium text-semantic-jade hover:underline"
          >
            Review deleted-account transactions
          </Link>
        </p>
      )}
    </SectionCard>
  );
}

// ============================================================
// Income Breakdown table
// ============================================================

interface IncomeRow {
  category: string;
  amount: number;
  percentage: number;
}

function IncomeBreakdownTable({ rows, hideAmounts }: { rows: IncomeRow[]; hideAmounts: boolean }) {
  return (
    <SectionCard title="Income Breakdown">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-hairline border-b text-xs uppercase ink-muted">
              <th scope="col" className="py-2 pr-4 font-medium">Category</th>
              <th scope="col" className="py-2 px-2 text-right font-medium">Amount</th>
              <th scope="col" className="py-2 pl-2 text-right font-medium">% of Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const isTotal = row.category === 'Total';
              const safePct = Number.isFinite(row.percentage) ? row.percentage : 0;
              return (
                <tr
                  key={row.category}
                  className={
                    isTotal
                      ? 'border-hairline surface-subtle border-t-2 font-semibold'
                      : 'border-hairline border-b ink-primary last:border-0'
                  }
                >
                  <td className="py-2 pr-4 ink-primary">
                    {row.category}
                  </td>
                  <td
                    className={`tabular-money py-2 px-2 text-right ${
                      isTotal ? 'ink-primary' : 'text-semantic-jade'
                    }`}
                  >
                    {formatSignedPhp(row.amount, { hideAmounts })}
                  </td>
                  <td className="tabular-money py-2 pl-2 text-right ink-secondary">
                    {safePct.toFixed(1)}%
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

// ============================================================
// Shared section card wrapper
// ============================================================

function SectionCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6">
      <h2 className="mb-4 text-base font-semibold ink-primary">{title}</h2>
      {children}
    </div>
  );
}
