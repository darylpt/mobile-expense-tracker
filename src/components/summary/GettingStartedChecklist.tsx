// ============================================================
// GettingStartedChecklist — First-run checklist on empty Overview
//
// Read-only checklist derived from existing local accounts and
// categories. Preserves the existing empty-state copy and the
// exact Open Settings link; adds deep links and a primary Quick
// Add CTA once account + expense-category prerequisites exist.
// ============================================================

'use client';

import React from 'react';
import Link from 'next/link';
import { useQuickAdd } from '@/context/QuickAddContext';
import type { Account, Category } from '@/types';
import { isArchivedAccount } from '@/lib/account-types';

export interface GettingStartedChecklistProps {
  accounts: readonly Account[];
  categories: readonly Category[];
}

function StepStatus({
  done,
  testId,
}: {
  done: boolean;
  testId: string;
}): React.JSX.Element {
  return (
    <span
      data-testid={testId}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
        done
          ? 'bg-semantic-positive-soft text-semantic-positive'
          : 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)]'
      }`}
    >
      {done ? (
        <svg aria-hidden="true" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
        </svg>
      ) : (
        <span aria-hidden="true" className="inline-block h-1.5 w-1.5 rounded-full bg-current" />
      )}
      {done ? 'Done' : 'To do'}
    </span>
  );
}

export function GettingStartedChecklist({
  accounts,
  categories,
}: GettingStartedChecklistProps): React.JSX.Element {
  const { openQuickAdd } = useQuickAdd();
  const hasActiveAccount = accounts.some((account) => !isArchivedAccount(account));
  const hasExpenseCategory = categories.some((category) => category.type === 'expense');
  const doneCount = (hasActiveAccount ? 1 : 0) + (hasExpenseCategory ? 1 : 0);
  const readyForTransaction = hasActiveAccount && hasExpenseCategory;
  const linkClass =
    'inline-flex min-h-11 items-center rounded-md px-2 text-sm font-semibold text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9';

  return (
    <section
      data-testid="getting-started-checklist"
      aria-labelledby="getting-started-heading"
      className="surface-card border-hairline mt-6 w-full max-w-md rounded-xl border p-4 text-left shadow-xs sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="getting-started-heading" className="text-sm font-semibold ink-primary">
          Getting started
        </h3>
        <span className="text-xs ink-muted">
          {doneCount} of 3 setup steps done
        </span>
      </div>
      <ol className="mt-3 space-y-3">
        <li data-testid="getting-started-step-account" className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words text-sm font-medium ink-primary">
              1. Add an account
            </span>
            <StepStatus done={hasActiveAccount} testId="getting-started-status-account" />
          </div>
          <Link href="/settings?section=accounts" className={linkClass}>
            {hasActiveAccount ? 'Manage accounts' : 'Add an account'}
          </Link>
        </li>
        <li data-testid="getting-started-step-categories" className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words text-sm font-medium ink-primary">
              2. Add expense categories
            </span>
            <StepStatus done={hasExpenseCategory} testId="getting-started-status-categories" />
          </div>
          <div className="flex flex-wrap items-center gap-x-2">
            <Link href="/settings?section=categories" className={linkClass}>
              {hasExpenseCategory ? 'Manage categories' : 'Add categories'}
            </Link>
            <span className="text-xs ink-muted">or</span>
            <Link href="/settings?section=data" className={linkClass}>
              Import a spreadsheet
            </Link>
          </div>
        </li>
        <li data-testid="getting-started-step-transaction" className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words text-sm font-medium ink-primary">
              3. Record your first transaction
            </span>
            {readyForTransaction ? (
              <button
                type="button"
                data-testid="getting-started-primary-cta"
                onClick={() => openQuickAdd()}
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)] lg:min-h-9"
              >
                Add transaction
              </button>
            ) : (
              <span className="text-xs ink-muted">
                Add an account and an expense category first.
              </span>
            )}
          </div>
          <Link href="/plan?tab=budgets" className={linkClass}>
            Set a monthly budget
          </Link>
        </li>
      </ol>
    </section>
  );
}
