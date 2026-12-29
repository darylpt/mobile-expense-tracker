// ============================================================
// CategoryBreakdown - Displays a breakdown of transactions by category
// Shows both category and account breakdowns.
// ============================================================

'use client';

import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import { useTransactions } from '@/hooks/useTransactions';
import { useCategories } from '@/hooks/useCategories';
import { useAccounts } from '@/hooks/useAccounts';
import { useTransactionContext } from '@/context/TransactionContext';
import { formatSignedPhp } from '@/lib/money';
import { accountLabel } from '@/lib/orphans';
import type { Account, TransactionType } from '@/types';

type BreakdownTab = 'category' | 'account';

export function CategoryBreakdown() {
  const { categoryBreakdown, accountBreakdown, monthTransactions, isLoading } = useTransactions();
  const { categories } = useCategories();
  const { accounts } = useAccounts();
  const { hideAmounts } = useTransactionContext();
  const [activeTab, setActiveTab] = useState<BreakdownTab>('category');

  // Merge categories with transactions — show every known category, even with ₱0.00
  const enrichedCategoryBreakdown = useMemo(() => {
    // Build a compound key "name|type" so same-name, different-type categories coexist
    const txMap = new Map(categoryBreakdown.map((c) => [`${c.category}|${c.type}`, c]));
    const seen = new Set<string>();
    const merged: typeof categoryBreakdown = [];

    for (const cat of categories) {
      const key = `${cat.name}|${cat.type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const existing = txMap.get(key);
      merged.push(existing ?? {
        category: cat.name,
        type: cat.type,
        totalAmount: 0,
        count: 0,
        percentage: 0,
      });
    }

    // Any categories from transactions not in the known list (orphaned data)
    for (const item of categoryBreakdown) {
      const key = `${item.category}|${item.type}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(item);
      }
    }

    return merged;
  }, [categoryBreakdown, categories]);

  // Build account ID → name lookup
  const accountNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of accounts) m.set(a.id, a.name);
    return m;
  }, [accounts]);

  // Merge known accounts into the breakdown while keeping raw IDs as keys.
  const enrichedAccountBreakdown = useMemo(() => {
    const seen = new Set<string>();
    const merged: typeof accountBreakdown = [];

    for (const acct of accounts) {
      const existing = accountBreakdown.find((a) => a.account === acct.id);
      seen.add(acct.id);
      merged.push(existing
        ? { ...existing }
        : { account: acct.id, totalIncome: 0, totalExpenses: 0, netFlow: 0 });
    }

    for (const item of accountBreakdown) {
      if (!seen.has(item.account)) {
        seen.add(item.account);
        merged.push(item);
      }
    }

    return merged;
  }, [accountBreakdown, accounts]);

  const hasMissingAccounts = accountBreakdown.some(
    (item) => !accountNameMap.has(item.account)
  );

  if (isLoading) {
    return (
      <section
        aria-label="Breakdown"
        className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
      >
        <div className="h-6 w-40 animate-pulse rounded bg-[var(--surface-subtle)]" />
        <div className="mt-4 space-y-3">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-10 animate-pulse rounded bg-[var(--surface-subtle)]" />
          ))}
        </div>
      </section>
    );
  }

  if (monthTransactions.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Breakdown"
      className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold ink-primary">
          Breakdown
        </h2>
        {/* Tabs */}
        <div className="border-hairline flex rounded-lg border p-0.5">
          <button
            type="button"
            onClick={() => setActiveTab('category')}
            aria-pressed={activeTab === 'category'}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 lg:min-w-9 ${
              activeTab === 'category'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'ink-secondary hover:text-[var(--ink-primary)]'
            }`}
          >
            Category
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('account')}
            aria-pressed={activeTab === 'account'}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 lg:min-w-9 ${
              activeTab === 'account'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'ink-secondary hover:text-[var(--ink-primary)]'
            }`}
          >
            Account
          </button>
        </div>
      </div>

      {activeTab === 'category' ? (
        <CategoryBreakdownList items={enrichedCategoryBreakdown} hideAmounts={hideAmounts} />
      ) : (
        <div>
          <AccountBreakdownList items={enrichedAccountBreakdown} hideAmounts={hideAmounts} accounts={accounts} />
          {hasMissingAccounts && (
            <p className="mt-3 text-sm">
              <Link
                href="/settings#orphan-review"
                className="font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                Review deleted-account transactions
              </Link>
            </p>
          )}
        </div>
      )}
    </section>
  );
}

// ============================================================
// Category breakdown list
// ============================================================

interface BreakdownListProps {
  items: { category: string; totalAmount: number; count: number; percentage: number; type: TransactionType }[];
  hideAmounts: boolean;
}

type GroupKey = TransactionType; // 'income' | 'expense' | 'transaction'

const GROUP_ORDER: readonly GroupKey[] = ['expense', 'income', 'transaction'];

const GROUP_LABEL: Record<GroupKey, string> = {
  income: 'Income',
  expense: 'Expenses',
  transaction: 'Transfers',
};

const DOT_CLASS: Record<GroupKey, string> = {
  income: 'bg-[var(--semantic-positive)]',
  expense: 'bg-[var(--semantic-danger)]',
  transaction: 'bg-[var(--accent-primary)]',
};

const BAR_CLASS: Record<GroupKey, string> = {
  income: 'bg-[var(--semantic-positive)]',
  expense: 'bg-[var(--semantic-danger)]',
  transaction: 'bg-[var(--accent-primary)]',
};

const AMOUNT_CLASS: Record<GroupKey, string> = {
  income: 'text-semantic-positive',
  expense: 'ink-primary',
  transaction: 'ink-secondary',
};

function CategoryBreakdownList({ items, hideAmounts }: BreakdownListProps) {
  // Group by TransactionType ('income' | 'expense' | 'transaction'), preserving order
  const groups = useMemo(() => {
    const g: Record<GroupKey, typeof items> = { income: [], expense: [], transaction: [] };
    for (const item of items) {
      if (g[item.type]) {
        g[item.type].push(item);
      }
    }
    return g;
  }, [items]);

  if (items.length === 0) {
    return (
      <p className="py-4 text-center text-sm ink-muted">
        No transactions this month.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      {GROUP_ORDER.map((type) => {
        const group = groups[type];
        if (group.length === 0) return null;
        const maxAmount = Math.max(0, ...group.map((i) => (Number.isFinite(i.totalAmount) ? i.totalAmount : 0)));
        return (
          <section key={type} aria-label={GROUP_LABEL[type]}>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider ink-muted">
              {GROUP_LABEL[type]}
            </h3>
            <div className="space-y-2.5">
              {group.map((item) => {
                const isZero = item.totalAmount === 0;
                const widthPct =
                  maxAmount > 0 && Number.isFinite(item.totalAmount)
                    ? Math.min(100, Math.max(0, (item.totalAmount / maxAmount) * 100))
                    : 0;
                const safePct = Number.isFinite(item.percentage) ? item.percentage : 0;

                return (
                  <div key={`${type}-${item.category}`} >
                    <div className="mb-1 flex items-center justify-between text-sm">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                            isZero ? 'bg-[var(--surface-subtle)]' : DOT_CLASS[type]
                          }`}
                        />
                        <span className={`truncate font-medium ${isZero ? 'ink-muted' : 'ink-primary'}`}>
                          {item.category}
                        </span>
                      </div>
                      <span className={`tabular-money shrink-0 font-medium ${isZero ? 'ink-muted' : AMOUNT_CLASS[type]}`}>
                        {formatSignedPhp(item.totalAmount, { hideAmounts })}
                      </span>
                    </div>
                    {/* Progress bar */}
                    <div className="surface-subtle h-2 w-full overflow-hidden rounded-full">
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 ${
                          isZero ? 'bg-[var(--surface-subtle)]' : BAR_CLASS[type]
                        }`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                    <div className="mt-0.5 flex justify-between text-xs ink-muted">
                      <span>{item.count} {item.count === 1 ? 'entry' : 'entries'}</span>
                      <span className="tabular-money">{safePct.toFixed(1)}% of total</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ============================================================
// Account breakdown list
// ============================================================

function AccountBreakdownList({
  items,
  hideAmounts,
  accounts,
}: {
  items: { account: string; totalIncome: number; totalExpenses: number; netFlow: number }[];
  hideAmounts: boolean;
  accounts: Account[];
}) {
  if (items.length === 0) {
    return (
      <p className="py-4 text-center text-sm ink-muted">
        No transactions this month.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((item) => (
        <div
          key={item.account}
          className="surface-subtle border-hairline rounded-lg border p-3"
        >
          <div className="flex items-center justify-between">
            <span className="font-medium ink-primary">
              {accountLabel(item.account, accounts)}
            </span>
            <span
              className={`tabular-money text-sm font-semibold ${
                item.netFlow >= 0
                  ? 'text-semantic-positive'
                  : 'text-semantic-danger'
              }`}
            >
              {formatSignedPhp(item.netFlow, {
                showPlus: item.netFlow > 0,
                hideAmounts,
              })}
            </span>
          </div>
          <div className="tabular-money mt-1.5 flex gap-4 text-xs ink-secondary">
            <span>In: {formatSignedPhp(item.totalIncome, { hideAmounts })}</span>
            <span>Out: {formatSignedPhp(item.totalExpenses, { hideAmounts })}</span>
          </div>
        </div>
      ))}
    </div>
  );
}
