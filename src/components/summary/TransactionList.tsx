'use client';

import React, { useState, useMemo, useEffect, useRef, useId } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useQuickAdd } from '@/context/QuickAddContext';
import {
  formatMonthYear,
  getPreviousMonthYear,
  getNextMonthYear,
  getCurrentMonthYear,
  getToday,
  calculateMonthlySummary,
} from '@/lib/utils';
import { formatSignedPhp, fromCentavos, toCentavos } from '@/lib/money';
import {
  getTransferFeeAmount,
  getTransferFeeCategory,
  isReconciliationAdjustment,
  isRefundTransaction,
  resolveCategoryDisplayName,
} from '@/lib/transaction-semantics';
import { getPassbookHeaders } from '@/lib/passbook';
import { usePassbookMode } from '@/hooks/usePassbookMode';
import { isSameMonthYear, useMonthRollover } from '@/hooks/useMonthRollover';
import { Button } from '@/components/common/Button';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EditTransactionModal } from '@/components/forms/EditTransactionModal';
import { useTransactionFilterState } from '@/components/summary/useTransactionFilterState';
import type { Category, MonthYear, Transaction, TransactionType } from '@/types';
import { DELETED_ACCOUNT_LABEL } from '@/lib/orphans';

function formatMonthParam(m: MonthYear): string {
  return `${m.year}-${String(m.month + 1).padStart(2, '0')}`;
}

function parseMonthParam(monthParam: string): MonthYear | null {
  const match = /^(\d{4})-(\d{2})$/.exec(monthParam);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10) - 1;
  if (Number.isNaN(year) || Number.isNaN(month) || month < 0 || month > 11) return null;
  return { year, month };
}

function parseLocalDate(dateStr: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? new Date(`${dateStr}T00:00:00`) : new Date(dateStr);
}

function matchesMonth(txDate: string, target: MonthYear): boolean {
  const prefix = formatMonthParam(target);
  if (/^\d{4}-\d{2}/.test(txDate)) {
    return txDate.startsWith(prefix);
  }
  const d = parseLocalDate(txDate);
  return d.getFullYear() === target.year && d.getMonth() === target.month;
}

function formatShortMonthYear(m: MonthYear): string {
  return new Date(m.year, m.month, 1).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });
}

function typeDotClass(tx: Pick<Transaction, 'type' | 'entryKind'>): string {
  if (isRefundTransaction(tx)) return 'bg-[var(--semantic-positive)]';
  if (isReconciliationAdjustment(tx)) return 'bg-[var(--semantic-warning)]';
  if (tx.type === 'income') return 'bg-[var(--semantic-positive)]';
  if (tx.type === 'transaction') return 'bg-[var(--accent-primary)]';
  return 'bg-[var(--semantic-danger)]';
}

export function TransactionList() {
  const { state: authState, user } = useAuth();
  const { openQuickAdd } = useQuickAdd();
  const userId = user?.id ?? null;
  const ctx = useTransactionContext();
  const hideAmounts = Boolean(ctx.hideAmounts);
  const [passbookMode, setPassbookMode] = usePassbookMode();
  const passbookHeaders = useMemo(
    () => getPassbookHeaders(passbookMode, false),
    [passbookMode]
  );

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [actionMenuId, setActionMenuId] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);

  const canMirrorFilters = authState === 'authenticated' || authState === 'disabled';
  const { params: filterParams, setParam, clearFilters, normalizePage } = useTransactionFilterState({
    canMirror: canMirrorFilters,
    userId,
  });

  const removeParam = (name: string) => setParam(name, null);

  const urlQ = filterParams.get('q') ?? '';

  const [searchValue, setSearchValue] = useState(urlQ);
  const [lastUrlQ, setLastUrlQ] = useState(urlQ);
  if (lastUrlQ !== urlQ) {
    setLastUrlQ(urlQ);
    setSearchValue(urlQ);
  }

  const commitSearch = (value: string) => {
    setParam('q', value || null);
  };

  const getMonthParam = () => filterParams.get('month');
  const isAllMode = filterParams.get('month') === 'all';
  const getTypeParam = (): TransactionType[] => {
    const p = filterParams.get('type');
    return p ? (p.split(',').filter(Boolean) as TransactionType[]) : ['income', 'expense', 'transaction'];
  };
  const getAccountParam = () => filterParams.get('account');
  const getCatParam = () => filterParams.get('cat');
  const getQParam = () => filterParams.get('q');
  const getGroupParam = () => filterParams.get('group');
  const PAGE_SIZE = 50;
  const getPageParam = () => {
    const p = filterParams.get('page');
    return p ? Math.max(1, parseInt(p, 10)) : 1;
  };

  // ==================================================================
  // Derived state
  // ==================================================================

  // Account name lookups
  const accountMap = useMemo(() => new Map(ctx.accounts.map(a => [a.id, a.name])), [ctx.accounts]);
  const categoriesForDisplay = ctx.categories ?? [];

  // Shared app-wide month from TransactionContext (defensive fallback if omitted in mocks)
  const sharedMonthYear = useMemo<MonthYear>(
    () => ctx.monthYear ?? getCurrentMonthYear(),
    [ctx.monthYear]
  );
  const sharedMonthParam = formatMonthParam(sharedMonthYear);

  // Current month displayed in the month selector
  const displayMonthYear = useMemo<MonthYear>(() => {
    const monthParam = filterParams.get('month');
    if (monthParam && monthParam !== 'all') {
      return parseMonthParam(monthParam) ?? sharedMonthYear;
    }
    return sharedMonthYear;
  }, [filterParams, sharedMonthYear]);

  const monthParamValue = filterParams.get('month');
  const isSyncedToSharedMonth = monthParamValue === null;
  const isDifferentFromSharedMonth =
    monthParamValue !== null &&
    (monthParamValue === 'all' || monthParamValue !== sharedMonthParam);

  const currentCalendarMonth = getCurrentMonthYear();
  const isViewingCurrentMonth =
    !isAllMode && isSameMonthYear(displayMonthYear, currentCalendarMonth);

  const goToThisMonth = () => {
    const now = getCurrentMonthYear();
    setParam('month', formatMonthParam(now));
    ctx.setMonthYear?.(now);
  };

  useMonthRollover(
    displayMonthYear,
    (next) => {
      setParam('month', formatMonthParam(next));
      ctx.setMonthYear?.(next);
    },
    { enabled: !isAllMode },
  );

  // Unique categories derived from transactions (for desktop category filter)
  const uniqueCategories = useMemo(
    () => [...new Set(ctx.transactions.map(tx => tx.category))].sort(),
    [ctx.transactions]
  );

  // Active filter counts
  const monthForCount = getMonthParam();
  const activeFilterCount = [
    monthForCount && monthForCount !== 'all' ? monthForCount : null,
    getAccountParam(), getCatParam(), getQParam()
  ].filter(Boolean).length;
  const typeFilterActive = getTypeParam().length < 3;
  const totalActiveFilters = activeFilterCount + (typeFilterActive ? 1 : 0);

  // Type toggle handler
  const toggleType = (type: TransactionType) => {
    const current = getTypeParam();
    if (current.includes(type)) {
      const next = current.filter(t => t !== type);
      setParam('type', next.length > 0 && next.length < 3 ? next.join(',') : null);
    } else {
      setParam('type', [...current, type].join(','));
    }
  };

  // Month navigation (keeps shared TransactionContext monthYear in sync too)
  const goToPrevMonth = () => {
    const prev = getPreviousMonthYear(displayMonthYear);
    setParam('month', formatMonthParam(prev));
    ctx.setMonthYear?.(prev);
  };
  const goToNextMonth = () => {
    const next = getNextMonthYear(displayMonthYear);
    setParam('month', formatMonthParam(next));
    ctx.setMonthYear?.(next);
  };

  // ==================================================================
  // Filter logic
  // ==================================================================

  const filteredTransactions = useMemo(() => {
    let result = ctx.transactions;

    // Month filter
    const monthParam = filterParams.get('month');
    if (monthParam === 'all') {
      // no month filter — show all
    } else if (monthParam) {
      const targetMonth = parseMonthParam(monthParam) ?? sharedMonthYear;
      result = result.filter(tx => matchesMonth(tx.date, targetMonth));
    } else {
      // No explicit month param → sync with shared app month (defaults to current month)
      result = result.filter(tx => matchesMonth(tx.date, sharedMonthYear));
    }

    // Type filter
    const typeRaw = filterParams.get('type');
    const selectedTypes = typeRaw ? (typeRaw.split(',').filter(Boolean) as TransactionType[]) : ['income', 'expense', 'transaction'];
    if (selectedTypes.length < 3) {
      result = result.filter(tx => selectedTypes.includes(tx.type));
    }

    // Account filter
    const accountParam = filterParams.get('account');
    if (accountParam) {
      const selectedAccounts = accountParam.split(',');
      result = result.filter(tx =>
        selectedAccounts.includes(tx.fromAccount ?? '') ||
        selectedAccounts.includes(tx.toAccount ?? '')
      );
    }

    // Category filter
    const catParam = filterParams.get('cat');
    if (catParam) {
      result = result.filter(tx => tx.category === catParam);
    }

    // Search text filter
    const qParam = filterParams.get('q');
    if (qParam) {
      const lower = qParam.toLowerCase();
      result = result.filter(tx =>
        (tx.description ?? '').toLowerCase().includes(lower) ||
        tx.category.toLowerCase().includes(lower)
      );
    }

    // Sort by date descending (newest first), tie-breaking by createdAt descending
    return [...result].sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt - a.createdAt;
    });
  }, [ctx.transactions, filterParams, sharedMonthYear]);

  // ==================================================================
  // Pagination & grouping state
  // ==================================================================

  const hasActiveFilters = useMemo(() => {
    const typeRaw = filterParams.get('type');
    const selectedTypes = typeRaw ? (typeRaw.split(',').filter(Boolean) as TransactionType[]) : ['income', 'expense', 'transaction'];
    const monthParam = filterParams.get('month');
    const monthActive = monthParam !== null && monthParam !== 'all';
    return monthActive || !!filterParams.get('account') || !!filterParams.get('cat') || !!filterParams.get('q') || selectedTypes.length < 3;
  }, [filterParams]);

  const totalPages = hasActiveFilters ? 1 : Math.max(1, Math.ceil(filteredTransactions.length / PAGE_SIZE));
  const page = hasActiveFilters ? 1 : Math.min(getPageParam(), totalPages);

  const pageTransactions = useMemo(() => {
    if (hasActiveFilters) return filteredTransactions;
    const start = (page - 1) * PAGE_SIZE;
    return filteredTransactions.slice(start, start + PAGE_SIZE);
  }, [filteredTransactions, hasActiveFilters, page]);

  const grouped = useMemo(() => {
    if (!filterParams.get('group')) return null;
    const groups: { date: string; displayDate: string; txs: Transaction[] }[] = [];
    let currentDate = '';
    let currentGroup: Transaction[] = [];
    const formatGroupDate = (d: string) =>
      parseLocalDate(d).toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
    for (const tx of pageTransactions) {
      if (tx.date !== currentDate) {
        if (currentGroup.length > 0) {
          groups.push({ date: currentDate, displayDate: formatGroupDate(currentDate), txs: currentGroup });
        }
        currentDate = tx.date;
        currentGroup = [tx];
      } else {
        currentGroup.push(tx);
      }
    }
    if (currentGroup.length > 0) {
      groups.push({ date: currentDate, displayDate: formatGroupDate(currentDate), txs: currentGroup });
    }
    return groups;
  }, [pageTransactions, filterParams]);

  useEffect(() => {
    normalizePage(hasActiveFilters);
  }, [hasActiveFilters, normalizePage]);

  // Exact centavo-quantized summary stats for desktop KPI cards.
  // Uses Phase 3 monthly summary semantics: refunds net spending, transfer
  // fees are included in expenses, and reconciliation adjustments are excluded.
  const summaryStats = useMemo(() => {
    const summary = calculateMonthlySummary(filteredTransactions);
    let transfersC = 0;
    for (const tx of filteredTransactions) {
      if (tx.type === 'transaction') transfersC += toCentavos(tx.amount);
    }
    return {
      income: summary.totalIncome,
      expenses: summary.totalExpenses,
      net: summary.netBalance,
      transfers: fromCentavos(transfersC),
    };
  }, [filteredTransactions]);

  // ==================================================================
  // Edit / Delete handlers
  // ==================================================================

  const handleDelete = (id: string) => {
    setActionMenuId(null);
    setPendingDeleteId(id);
  };

  const handleConfirmDelete = async () => {
    const id = pendingDeleteId;
    if (!id || deletingId) return;
    setDeletingId(id);
    try {
      await ctx.deleteTransaction(id);
    } catch {
      // Error is handled in context
    } finally {
      setDeletingId(null);
      setPendingDeleteId(null);
    }
  };

  const handleCancelDelete = () => {
    if (deletingId) return;
    setPendingDeleteId(null);
  };

  const handleEdit = (tx: Transaction) => {
    setActionMenuId(null);
    setEditingTx(tx);
  };

  const handleRepeat = (tx: Transaction) => {
    if (isReconciliationAdjustment(tx)) return;
    setActionMenuId(null);
    const displayCategory = resolveCategoryDisplayName(
      tx.category,
      tx.categoryId,
      categoriesForDisplay,
    );
    const feeAmount = getTransferFeeAmount(tx);
    const prefill = {
      type: tx.type,
      ...(isRefundTransaction(tx) ? { entryKind: 'refund' as const } : {}),
      amount: String(tx.amount),
      date: getToday(),
      category: displayCategory,
      fromAccount: tx.fromAccount ?? '',
      toAccount: tx.toAccount ?? '',
      description: tx.description ?? '',
      ...(feeAmount > 0
        ? {
            feeAmount: String(feeAmount),
            feeCategory: getTransferFeeCategory(tx),
          }
        : {}),
    };
    openQuickAdd(prefill);
  };

  // ==================================================================
  // Type chip config (Precision Passbook calm semantics)
  // ==================================================================

  const typeChips: { type: TransactionType; label: string; dotColor: string; activeClass: string; inactiveClass: string }[] = [
    {
      type: 'income',
      label: 'Income',
      dotColor: 'bg-[var(--semantic-positive)]',
      activeClass: 'bg-[var(--accent-soft)] text-[var(--accent-text)] ring-1 ring-inset ring-[var(--accent-ring)]/30',
      inactiveClass: 'bg-[var(--surface-subtle)] ink-secondary hover:bg-[var(--border-hairline)]/60 hover:text-[var(--ink-primary)]',
    },
    {
      type: 'expense',
      label: 'Expense',
      dotColor: 'bg-[var(--semantic-danger)]',
      activeClass: 'bg-[var(--accent-soft)] text-[var(--accent-text)] ring-1 ring-inset ring-[var(--accent-ring)]/30',
      inactiveClass: 'bg-[var(--surface-subtle)] ink-secondary hover:bg-[var(--border-hairline)]/60 hover:text-[var(--ink-primary)]',
    },
    {
      type: 'transaction',
      label: 'Transfer',
      dotColor: 'bg-[var(--accent-primary)]',
      activeClass: 'bg-[var(--accent-soft)] text-[var(--accent-text)] ring-1 ring-inset ring-[var(--accent-ring)]/30',
      inactiveClass: 'bg-[var(--surface-subtle)] ink-secondary hover:bg-[var(--border-hairline)]/60 hover:text-[var(--ink-primary)]',
    },
  ];

  // ==================================================================
  // Render
  // ==================================================================

  if (ctx.isLoading) {
    return (
      <div className="passbook-card p-4 shadow-xs sm:p-6">
        <div className="h-6 w-36 animate-pulse rounded bg-[var(--surface-subtle)]" />
        <div className="mt-4 space-y-3">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="h-12 animate-pulse rounded bg-[var(--surface-subtle)]" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="passbook-card p-4 shadow-xs sm:p-6">
      <div className="mb-4 flex items-center justify-between lg:hidden">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold ink-primary">
            Transactions
          </h2>
        </div>
        <LedgerAddButton />
      </div>

      {/* Mobile/tablet month control row — always visible below the title */}
      <div
        className="mb-3 flex flex-wrap items-center gap-2 lg:hidden"
        data-testid="ledger-mobile-month-controls"
      >
        <button
          type="button"
          onClick={goToPrevMonth}
          aria-label="Previous month"
          className="inline-flex h-11 w-11 items-center justify-center rounded ink-secondary hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
        >
          <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <span className="min-w-0 flex-1 text-center text-sm font-medium ink-primary">
          {isAllMode ? 'All time' : formatMonthYear(displayMonthYear)}
        </span>
        <button
          type="button"
          onClick={goToNextMonth}
          aria-label="Next month"
          className="inline-flex h-11 w-11 items-center justify-center rounded ink-secondary hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
        >
          <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => isAllMode ? removeParam('month') : setParam('month', 'all')}
          className={`inline-flex min-h-11 items-center rounded px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${isAllMode ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]' : 'ink-secondary hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]'}`}
        >
          All time
        </button>
        {!isViewingCurrentMonth && (
          <button
            type="button"
            onClick={goToThisMonth}
            className="inline-flex min-h-11 items-center rounded border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 py-1 text-xs font-medium ink-secondary transition-colors hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          >
            This month
          </button>
        )}
        {isSyncedToSharedMonth ? (
          <span
            aria-label={`Synced with shared month (${formatMonthYear(sharedMonthYear)})`}
            className="inline-flex min-h-11 items-center rounded-full bg-semantic-positive-soft px-2 py-0.5 text-xs font-medium text-semantic-positive"
            title={`Synced with shared month (${formatMonthYear(sharedMonthYear)})`}
          >
            Synced
          </span>
        ) : isDifferentFromSharedMonth ? (
          <button
            type="button"
            onClick={() => removeParam('month')}
            aria-label={`Sync to ${formatMonthYear(sharedMonthYear)}`}
            className="inline-flex min-h-11 items-center rounded-full border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-medium ink-secondary transition-colors hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          >
            Sync {formatShortMonthYear(sharedMonthYear)}
          </button>
        ) : null}
      </div>

      {ctx.error && (
        <div className="mb-3 rounded-lg bg-semantic-danger-soft p-3 text-sm text-semantic-danger">
          {ctx.error}
        </div>
      )}

      {/* ponytail: aria-live region announces filter/sort changes to screen readers */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {filteredTransactions.length === 0
          ? 'No transactions match your filters.'
          : `${filteredTransactions.length} transaction${filteredTransactions.length === 1 ? '' : 's'} shown.`}
      </div>

      {/* ================================================================ */}
      {/* Desktop header row — title + count + month nav + passbook mode   */}
      {/* ================================================================ */}
      <div className="hidden lg:flex lg:items-center lg:justify-between lg:gap-4 lg:mb-4">
        <h2 className="text-lg font-semibold ink-primary">
          Transactions
          <span className="ml-2 rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-sm font-medium ink-secondary tabular-money">
            {filteredTransactions.length}
          </span>
        </h2>
        <div className="flex items-center gap-2">
          <LedgerAddButton className="whitespace-nowrap" />

          <div
            role="group"
            aria-label="Passbook column labels"
            className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => setPassbookMode('consumer')}
              aria-pressed={passbookMode === 'consumer'}
              className={`min-h-8 rounded-md px-2 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                passbookMode === 'consumer'
                  ? 'bg-[var(--surface-card)] ink-primary shadow-xs'
                  : 'ink-secondary hover:text-[var(--ink-primary)]'
              }`}
            >
              OUT / IN
            </button>
            <button
              type="button"
              onClick={() => setPassbookMode('accounting')}
              aria-pressed={passbookMode === 'accounting'}
              className={`min-h-8 rounded-md px-2 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                passbookMode === 'accounting'
                  ? 'bg-[var(--surface-card)] ink-primary shadow-xs'
                  : 'ink-secondary hover:text-[var(--ink-primary)]'
              }`}
            >
              Debit / Credit
            </button>
          </div>

          <span className="h-5 w-px bg-[var(--border-hairline)]" />

          <button type="button" onClick={goToPrevMonth} className="inline-flex h-11 w-11 items-center justify-center rounded ink-secondary hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:h-8 lg:w-8" aria-label="Previous month">
            <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
          </button>
          <span className="min-w-[140px] text-center text-sm font-medium ink-primary">
            {isAllMode ? 'All time' : formatMonthYear(displayMonthYear)}
          </span>
          <button type="button" onClick={goToNextMonth} className="inline-flex h-11 w-11 items-center justify-center rounded ink-secondary hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:h-8 lg:w-8" aria-label="Next month">
            <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
          </button>
          <button
            type="button"
            onClick={() => isAllMode ? removeParam('month') : setParam('month', 'all')}
            className={`inline-flex min-h-8 items-center rounded px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${isAllMode ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]' : 'ink-secondary hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]'}`}
          >
            All time
          </button>
          {!isViewingCurrentMonth && (
            <button
              type="button"
              onClick={goToThisMonth}
              className="inline-flex min-h-8 items-center rounded border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 py-1 text-xs font-medium ink-secondary transition-colors hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
            >
              This month
            </button>
          )}
          {isSyncedToSharedMonth ? (
            <span
              className="inline-flex items-center rounded-full bg-semantic-positive-soft px-2 py-0.5 text-xs font-medium text-semantic-positive"
              title={`Synced with shared month (${formatMonthYear(sharedMonthYear)})`}
            >
              Shared Month
            </span>
          ) : isDifferentFromSharedMonth ? (
            <button
              type="button"
              onClick={() => removeParam('month')}
              aria-label={`Sync to ${formatMonthYear(sharedMonthYear)}`}
              className="inline-flex min-h-8 items-center rounded-full border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-medium ink-secondary transition-colors hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
            >
              Sync {formatShortMonthYear(sharedMonthYear)}
            </button>
          ) : null}
        </div>
      </div>

      {/* ================================================================ */}
      {/* Summary stats — 4 metric cards (signed Net, calm ink), all widths */}
      {/* ================================================================ */}
      <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4 lg:gap-4">
        <StatCard
          label="Income"
          value={formatSignedPhp(summaryStats.income, { hideAmounts })}
          color="text-semantic-positive"
        />
        <StatCard
          label="Expenses"
          value={formatSignedPhp(summaryStats.expenses, { hideAmounts })}
          color="ink-primary"
        />
        <StatCard
          label="Net"
          value={formatSignedPhp(summaryStats.net, { showPlus: true, hideAmounts })}
          color={summaryStats.net >= 0 ? 'text-semantic-positive' : 'text-semantic-danger'}
        />
        <StatCard
          label="Transfers"
          value={formatSignedPhp(summaryStats.transfers, { hideAmounts })}
          color="ink-secondary"
        />
      </div>

      {/* ================================================================ */}
      {/* Filter Bar — mobile vs desktop layouts                           */}
      {/* ================================================================ */}

      {/* ---- Mobile: chips row + toggle + collapsible panel ---- */}
      <div className="lg:hidden mb-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            {typeChips.map(({ type, label, dotColor, activeClass, inactiveClass }) => {
              const isActive = getTypeParam().includes(type);
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => toggleType(type)}
                  aria-pressed={isActive}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                    isActive ? activeClass : inactiveClass
                  }`}
                >
                  <span className={`inline-block h-2 w-2 rounded-full ${dotColor} ${isActive ? '' : 'opacity-65'}`} />
                  {label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setParam('group', getGroupParam() ? null : 'date')}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ring-1 ring-inset ${
              getGroupParam()
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] ring-[var(--accent-ring)]/30'
                : 'bg-[var(--surface-subtle)] ink-secondary ring-[var(--border-hairline)] hover:bg-[var(--border-hairline)]/60 hover:text-[var(--ink-primary)]'
            }`}
          >
            {getGroupParam() ? 'Grouped' : 'Group by date'}
          </button>

          <div className="flex-1" />

          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowFilters(!showFilters)}
            aria-expanded={showFilters}
            className="relative min-h-11 gap-1 lg:hidden"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
            </svg>
            Filters
            {activeFilterCount > 0 && (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--accent-primary)] px-1.5 text-xs font-medium text-white">
                {activeFilterCount}
              </span>
            )}
            <svg className={`h-4 w-4 transition-transform ${showFilters ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </Button>
        </div>

        {!showFilters && activeFilterCount > 0 && (
          <FilterPills
            monthParam={getMonthParam()}
            accountParam={getAccountParam()}
            catParam={getCatParam()}
            qParam={getQParam()}
            displayMonthYear={displayMonthYear}
            accountMap={accountMap}
            onRemoveMonth={() => removeParam('month')}
            onRemoveAccount={() => removeParam('account')}
            onRemoveCat={() => removeParam('cat')}
            onRemoveQ={() => removeParam('q')}
          />
        )}

        {totalActiveFilters >= 2 && (
          <button type="button" onClick={clearFilters} className="inline-flex min-h-11 items-center text-xs font-medium text-accent hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">
            Clear all
          </button>
        )}

        <div className={`grid transition-[grid-template-rows] duration-200 ${showFilters ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'} lg:grid-rows-[1fr]`}>
          <div className="overflow-hidden min-h-0 space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row">
              <select value={getAccountParam() ?? ''} onChange={(e) => setParam('account', e.target.value || null)} aria-label="Filter by account" className="block min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm ink-primary focus:border-[var(--accent-ring)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-ring)] sm:w-48">
                <option value="">All accounts</option>
                {ctx.accounts.map(acct => (<option key={acct.id} value={acct.id}>{acct.name}</option>))}
              </select>
              <div className="relative flex-1">
                <svg className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 ink-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                <input type="text" value={searchValue} onChange={(e) => setSearchValue(e.target.value)} onBlur={(e) => commitSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') commitSearch(searchValue); }} aria-label="Search transactions" placeholder="Search description or category..." className="block min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] py-2 pl-10 pr-3 text-sm ink-primary placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-ring)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-ring)]" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ---- Desktop: single horizontal filter row ---- */}
      <div className="hidden lg:flex lg:items-center lg:gap-3 lg:mb-2">
        {/* Type chips */}
        <div className="flex items-center gap-1 shrink-0">
          {typeChips.map(({ type, label, dotColor, activeClass, inactiveClass }) => {
            const isActive = getTypeParam().includes(type);
            return (
              <button
                key={type}
                type="button"
                onClick={() => toggleType(type)}
                aria-pressed={isActive}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                  isActive ? activeClass : inactiveClass
                }`}
              >
                <span className={`inline-block h-2 w-2 rounded-full ${dotColor} ${isActive ? '' : 'opacity-65'}`} />
                {label}
              </button>
            );
          })}
        </div>

        <span className="h-6 w-px bg-[var(--border-hairline)]" />

        {/* ponytail: view toggle separated from type filters by a divider */}
        <button
          type="button"
          onClick={() => setParam('group', getGroupParam() ? null : 'date')}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ring-1 ring-inset ${
            getGroupParam()
              ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] ring-[var(--accent-ring)]/30'
              : 'bg-[var(--surface-subtle)] ink-secondary ring-[var(--border-hairline)] hover:bg-[var(--border-hairline)]/60 hover:text-[var(--ink-primary)]'
          }`}
        >
          {getGroupParam() ? 'Grouped' : 'Group by date'}
        </button>

        <span className="h-6 w-px bg-[var(--border-hairline)]" />

        {/* Search input */}
        <div className="relative flex-1 max-w-[260px]">
          <svg className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ink-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
          <input type="text" value={searchValue} onChange={(e) => setSearchValue(e.target.value)} onBlur={(e) => commitSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') commitSearch(searchValue); }} placeholder="Search description…" aria-label="Search transactions" className="block w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] py-1.5 pl-8 pr-3 text-sm ink-primary placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-ring)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-ring)]" />
        </div>

        {/* Account dropdown */}
        <select value={getAccountParam() ?? ''} onChange={(e) => setParam('account', e.target.value || null)} aria-label="Filter by account" className="block w-44 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1.5 text-sm ink-primary focus:border-[var(--accent-ring)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-ring)]">
          <option value="">All accounts</option>
          {ctx.accounts.map(acct => (<option key={acct.id} value={acct.id}>{acct.name}</option>))}
        </select>

        {/* Category dropdown */}
        <select value={getCatParam() ?? ''} onChange={(e) => setParam('cat', e.target.value || null)} aria-label="Filter by category" className="block w-44 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1.5 text-sm ink-primary focus:border-[var(--accent-ring)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-ring)]">
          <option value="">All categories</option>
          {uniqueCategories.map(cat => (<option key={cat} value={cat}>{cat}</option>))}
        </select>
      </div>

      {/* ---- Desktop active filter pills row ---- */}
      <div className="hidden lg:flex lg:items-center lg:gap-2 lg:mb-3 lg:min-h-[28px]">
        {totalActiveFilters > 0 && (
          <>
            <span className="text-xs font-medium ink-muted">Filters:</span>
            {getTypeParam().length < 3 && getTypeParam().map(t => (
              <span key={t} className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                {t.charAt(0).toUpperCase() + t.slice(1)}
                <button onClick={() => toggleType(t)} aria-label={`Remove ${t} filter`} className="inline-flex h-6 w-6 items-center justify-center rounded-full leading-none hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">×</button>
              </span>
            ))}
            {getMonthParam() && getMonthParam() !== 'all' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                {formatMonthYear(displayMonthYear)}
                <button onClick={() => removeParam('month')} aria-label="Remove month filter" className="inline-flex h-6 w-6 items-center justify-center rounded-full leading-none hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">×</button>
              </span>
            )}
            {getAccountParam() && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                {getAccountParam()!.split(',').map(id => accountMap.get(id)).filter(Boolean).join(', ')}
                <button onClick={() => removeParam('account')} aria-label="Remove account filter" className="inline-flex h-6 w-6 items-center justify-center rounded-full leading-none hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">×</button>
              </span>
            )}
            {getCatParam() && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                {getCatParam()}
                <button onClick={() => removeParam('cat')} aria-label="Remove category filter" className="inline-flex h-6 w-6 items-center justify-center rounded-full leading-none hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">×</button>
              </span>
            )}
            {getQParam() && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                &ldquo;{getQParam()}&rdquo;
                <button onClick={() => removeParam('q')} aria-label="Remove search filter" className="inline-flex h-6 w-6 items-center justify-center rounded-full leading-none hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">×</button>
              </span>
            )}
            {totalActiveFilters >= 2 && (
              <button type="button" onClick={clearFilters} className="inline-flex min-h-8 items-center text-xs font-medium text-accent hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">
                Clear all
              </button>
            )}
          </>
        )}
      </div>

      {/* ---- Desktop accounting mode legend ---- */}
      {passbookMode === 'accounting' && passbookHeaders.legend && (
        <div
          role="note"
          className="hidden lg:flex lg:items-center lg:gap-2 mb-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs ink-secondary"
        >
          <span className="font-semibold ink-primary">Debit / Credit:</span>
          <span>{passbookHeaders.legend}</span>
        </div>
      )}

      {/* ================================================================ */}
      {/* Transaction List                                                 */}
      {/* ================================================================ */}

      {ctx.transactions.length === 0 ? (
        <div className="px-4 py-8 text-center">
          <p className="text-sm font-medium ink-primary">
            No data yet
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm ink-secondary">
            Add accounts and categories in Settings, then use Add to record your first transaction.
            To import a Google Sheets export, open Settings and choose Data Tools (Import / Export
            Data on mobile), then Import from Google Sheets.
          </p>
          <Link
            href="/settings"
            className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[var(--accent-primary-hover)]"
          >
            Open Settings
          </Link>
        </div>
      ) : filteredTransactions.length === 0 ? (
        <div className="py-4 text-center">
          <p className="text-sm ink-muted">
            No transactions match your filters.
          </p>
          <button
            onClick={clearFilters}
            className="mt-2 inline-flex min-h-11 items-center text-xs font-medium text-accent hover:opacity-80"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <>
          {/* ---- Mobile: card layout ---- */}
          {grouped ? (
            <div className="lg:hidden">
              {grouped.map((group, gi) => (
                <div key={group.date}>
                  <div className={`mb-2 text-xs font-semibold ink-muted${gi > 0 ? ' mt-4' : ''}`}>
                    {group.displayDate}
                  </div>
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {group.txs.map(tx => (
                      <MobileTransactionRow
                        key={tx.id}
                        tx={tx}
                        categories={categoriesForDisplay}
                        showDate={false}
                        hideAmounts={hideAmounts}
                        accountMap={accountMap}
                        isMenuOpen={actionMenuId === tx.id}
                        onToggleMenu={() => setActionMenuId(actionMenuId === tx.id ? null : tx.id)}
                        onCloseMenu={() => setActionMenuId(null)}
                        onRepeat={() => handleRepeat(tx)}
                        onEdit={() => handleEdit(tx)}
                        onDelete={() => handleDelete(tx.id)}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] lg:hidden">
              {pageTransactions.map((tx) => (
                <MobileTransactionRow
                  key={tx.id}
                  tx={tx}
                  categories={categoriesForDisplay}
                  showDate={true}
                  hideAmounts={hideAmounts}
                  accountMap={accountMap}
                  isMenuOpen={actionMenuId === tx.id}
                  onToggleMenu={() => setActionMenuId(actionMenuId === tx.id ? null : tx.id)}
                  onCloseMenu={() => setActionMenuId(null)}
                  onRepeat={() => handleRepeat(tx)}
                  onEdit={() => handleEdit(tx)}
                  onDelete={() => handleDelete(tx.id)}
                />
              ))}
            </div>
          )}

          {/* ---- Desktop: passbook table layout ---- */}
          <div className="hidden overflow-x-auto pb-1 lg:block">
          <table className="w-full min-w-[760px]">
            <caption className="sr-only">Transactions list</caption>
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-left text-xs font-medium uppercase tracking-wide ink-muted">
                <th scope="col" className="w-7 pb-2 pr-3"><span className="sr-only">Type</span></th>
                <th scope="col" className="pb-2 pr-4">Date</th>
                <th scope="col" className="pb-2 pr-4">Description</th>
                <th scope="col" className="pb-2 pr-4">Category</th>
                <th scope="col" className="pb-2 pr-4">Account</th>
                <th scope="col" className="pb-2 pl-4 text-right">{passbookHeaders.outLabel}</th>
                <th scope="col" className="pb-2 pl-4 text-right">{passbookHeaders.inLabel}</th>
                <th scope="col" className="w-28 pb-2 pl-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {grouped ? (
                grouped.flatMap((group) => [
                  <tr key={`hdr-${group.date}`} className="border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)]/50">
                    <td colSpan={8} className="px-2 py-1.5 text-xs font-semibold ink-secondary">
                      {group.displayDate}
                    </td>
                  </tr>,
                  ...group.txs.map(tx => (
                    <DesktopTransactionRow
                      key={tx.id}
                      tx={tx}
                      categories={categoriesForDisplay}
                      hideAmounts={hideAmounts}
                      accountMap={accountMap}
                      isDeleting={deletingId === tx.id}
                      onRepeat={() => handleRepeat(tx)}
                      onEdit={() => handleEdit(tx)}
                      onDelete={() => handleDelete(tx.id)}
                    />
                  )),
                ])
              ) : (
                pageTransactions.map(tx => (
                  <DesktopTransactionRow
                    key={tx.id}
                    tx={tx}
                    categories={categoriesForDisplay}
                    hideAmounts={hideAmounts}
                    accountMap={accountMap}
                    isDeleting={deletingId === tx.id}
                    onRepeat={() => handleRepeat(tx)}
                    onEdit={() => handleEdit(tx)}
                    onDelete={() => handleDelete(tx.id)}
                  />
                ))
              )}
            </tbody>
          </table>
          </div>
        </>
      )}

      {/* Table footer — counts + pagination */}
      <div className="flex items-center justify-between mt-4">
        <span className="text-xs ink-muted">
          Showing {pageTransactions.length} of {ctx.transactions.length} transaction{ctx.transactions.length !== 1 ? 's' : ''}
        </span>
        {totalPages > 1 && (
          <div className="flex items-center gap-3">
            <span className="text-xs ink-muted tabular-money">
              Page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setParam('page', String(page - 1))}>
                Previous
              </Button>
              <Button variant="ghost" size="sm" disabled={page >= totalPages} onClick={() => setParam('page', String(page + 1))}>
                Next
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Edit transaction modal */}
      <EditTransactionModal
        transaction={editingTx}
        onClose={() => setEditingTx(null)}
        mode="edit"
        hideAmounts={hideAmounts}
      />

      <ConfirmDialog
        open={pendingDeleteId !== null}
        title="Delete Transaction"
        description="This transaction will be permanently removed. This action cannot be undone."
        confirmLabel="Delete Transaction"
        variant="danger"
        isLoading={deletingId !== null}
        onConfirm={handleConfirmDelete}
        onCancel={handleCancelDelete}
      />
    </div>
  );
}

// ============================================================
// Sub-components
// ============================================================

function AccountLink({
  accountId,
  accountMap,
}: {
  accountId: string | null;
  accountMap: Map<string, string>;
}) {
  if (!accountId) return null;
  const name = accountMap.get(accountId);
  if (!name) {
    return <span className="ink-muted">{DELETED_ACCOUNT_LABEL}</span>;
  }
  return (
    <Link
      href={`/accounts/detail/?id=${encodeURIComponent(accountId)}`}
      className="inline-flex min-h-11 items-center rounded py-0.5 hover:text-[var(--accent-text)] hover:underline underline-offset-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-6 lg:py-0"
    >
      {name}
    </Link>
  );
}

function AccountFlow({
  tx,
  accountMap,
}: {
  tx: Transaction;
  accountMap: Map<string, string>;
}) {
  const flowClass = 'inline-flex flex-wrap items-center gap-x-2 gap-y-2';
  if (isRefundTransaction(tx)) {
    return (
      <span className={flowClass}>
        <span aria-hidden="true">→</span>
        <AccountLink accountId={tx.toAccount} accountMap={accountMap} />
      </span>
    );
  }
  if (tx.type === 'income') {
    return (
      <span className={flowClass}>
        <span aria-hidden="true">→</span>
        <AccountLink accountId={tx.toAccount} accountMap={accountMap} />
      </span>
    );
  }
  if (tx.type === 'expense') {
    if (tx.toAccount) {
      return (
        <span className={flowClass}>
          <AccountLink accountId={tx.fromAccount} accountMap={accountMap} />
          <span aria-hidden="true">→</span>
          <AccountLink accountId={tx.toAccount} accountMap={accountMap} />
        </span>
      );
    }
    return (
      <span className={flowClass}>
        <AccountLink accountId={tx.fromAccount} accountMap={accountMap} />
      </span>
    );
  }
  return (
    <span className={flowClass}>
      <AccountLink accountId={tx.fromAccount} accountMap={accountMap} />
      <span aria-hidden="true">→</span>
      <AccountLink accountId={tx.toAccount} accountMap={accountMap} />
    </span>
  );
}

function MobileTransactionRow({
  tx,
  categories,
  showDate,
  hideAmounts,
  accountMap,
  isMenuOpen,
  onToggleMenu,
  onCloseMenu,
  onRepeat,
  onEdit,
  onDelete,
}: {
  tx: Transaction;
  categories: Pick<Category, 'id' | 'name'>[];
  showDate: boolean;
  hideAmounts: boolean;
  accountMap: Map<string, string>;
  isMenuOpen: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onRepeat: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const trimmedDesc = tx.description?.trim() ?? '';
  const hasDescription = trimmedDesc.length > 0;
  const displayCategory = resolveCategoryDisplayName(
    tx.category,
    tx.categoryId,
    categories
  );
  const isRefund = isRefundTransaction(tx);
  const isAdjustment = isReconciliationAdjustment(tx);
  const feeAmount = getTransferFeeAmount(tx);
  const feeCategory = feeAmount > 0 ? getTransferFeeCategory(tx) : null;
  const headline = hasDescription ? trimmedDesc : displayCategory;

  const formattedAmount = isRefund
    ? formatSignedPhp(tx.amount, { showPlus: true, hideAmounts })
    : tx.type === 'income'
      ? formatSignedPhp(tx.amount, { showPlus: true, hideAmounts })
      : tx.type === 'expense'
        ? formatSignedPhp(-tx.amount, { hideAmounts })
        : formatSignedPhp(tx.amount, { hideAmounts });

  const amountColorClass = isRefund
    ? 'text-semantic-positive'
    : tx.type === 'income'
      ? 'text-semantic-positive'
      : tx.type === 'expense'
        ? isAdjustment
          ? 'text-semantic-warning'
          : 'ink-primary'
        : 'ink-secondary';

  const shortDate = parseLocalDate(tx.date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });

  const showCategoryInSubtitle = hasDescription;
  const showSubtitle =
    showDate ||
    showCategoryInSubtitle ||
    tx.type === 'transaction' ||
    isRefund ||
    isAdjustment ||
    feeAmount > 0;

  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseMenuRef = useRef(onCloseMenu);
  useEffect(() => {
    onCloseMenuRef.current = onCloseMenu;
  }, [onCloseMenu]);

  useEffect(() => {
    if (!isMenuOpen) return;
    const menu = menuRef.current;
    const firstItem = menu?.querySelector<HTMLElement>('[role="menuitem"]');
    firstItem?.focus();

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      onCloseMenuRef.current();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseMenuRef.current();
        triggerRef.current?.focus();
        return;
      }
      if (event.key === 'Tab') {
        onCloseMenuRef.current();
        triggerRef.current?.focus();
        return;
      }
      const currentMenu = menuRef.current;
      if (!currentMenu) return;
      const items = Array.from(
        currentMenu.querySelectorAll<HTMLElement>('[role="menuitem"]')
      );
      if (items.length === 0) return;
      const active = document.activeElement as HTMLElement | null;
      const currentIndex = active ? items.indexOf(active) : -1;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        items[(currentIndex + 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        items[(currentIndex - 1 + items.length) % items.length]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        items[items.length - 1]?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMenuOpen]);

  return (
    <div className="cursor-default py-2.5 transition-colors hover:bg-[var(--surface-subtle)]/50">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${typeDotClass(tx)}`} />
          <span className="line-clamp-2 min-w-0 break-words text-sm font-semibold ink-primary">
            {headline}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className={`text-sm font-semibold tabular-money ${amountColorClass}`}>
            {formattedAmount}
          </span>
          <div className="relative">
            <button
              ref={triggerRef}
              type="button"
              onClick={onToggleMenu}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg ink-secondary hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              aria-label="Transaction actions"
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              aria-controls={menuId}
            >
              <svg aria-hidden="true" className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
                <path d="M10 6a2 2 0 110-4 2 2 0 010 4zM10 12a2 2 0 110-4 2 2 0 010 4zM10 18a2 2 0 110-4 2 2 0 010 4z" />
              </svg>
            </button>
            {!isMenuOpen && <div id={menuId} hidden />}
            {isMenuOpen && (
              <div
                ref={menuRef}
                id={menuId}
                role="menu"
                aria-label="Transaction actions"
                className="absolute right-0 top-full z-20 mt-1 w-36 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] py-1 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => {
                    // Restore focus to the row trigger before the menu item
                    // unmounts so dialogs capture/return focus to the row.
                    triggerRef.current?.focus();
                    onCloseMenu();
                    onEdit();
                  }}
                  className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm ink-primary hover:bg-[var(--surface-subtle)] focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-ring)]"
                >
                  Edit
                </button>
                {!isAdjustment && (
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    onClick={() => {
                      triggerRef.current?.focus();
                      onCloseMenu();
                      onRepeat();
                    }}
                    className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm ink-primary hover:bg-[var(--surface-subtle)] focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-ring)]"
                  >
                    Repeat
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => {
                    triggerRef.current?.focus();
                    onCloseMenu();
                    onDelete();
                  }}
                  className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm text-semantic-danger hover:bg-[var(--surface-subtle)] focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-ring)]"
                >
                  Delete
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {showSubtitle && (
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 pl-4 text-xs ink-muted">
          {showDate && <span className="tabular-money">{shortDate}</span>}
          {showDate && showCategoryInSubtitle && <span aria-hidden="true">·</span>}
          {showCategoryInSubtitle && (
            <span className="font-medium ink-secondary">{displayCategory}</span>
          )}
          {isRefund && (
            <span className="rounded-full bg-semantic-positive-soft px-1.5 py-0.5 text-xs font-semibold text-semantic-positive">
              Refund
            </span>
          )}
          {isAdjustment && (
            <span className="rounded-full bg-semantic-warning-soft px-1.5 py-0.5 text-xs font-semibold text-semantic-warning">
              Adjustment
            </span>
          )}
          {tx.type === 'transaction' && (
            <span className="rounded-full bg-[var(--surface-subtle)] px-1.5 py-0.5 text-xs font-medium ink-secondary">
              Transfer
            </span>
          )}
          {feeAmount > 0 && (
            <span
              title={feeCategory ?? undefined}
              className="text-xs font-medium text-[var(--ink-muted)] tabular-money"
            >
              + {formatSignedPhp(feeAmount, { hideAmounts })} fee
            </span>
          )}
        </div>
      )}

      <div className="mt-0.5 pl-4 text-xs ink-muted">
        <AccountFlow tx={tx} accountMap={accountMap} />
      </div>
    </div>
  );
}

function DesktopTransactionRow({
  tx,
  categories,
  hideAmounts,
  accountMap,
  isDeleting,
  onRepeat,
  onEdit,
  onDelete,
}: {
  tx: Transaction;
  categories: Pick<Category, 'id' | 'name'>[];
  hideAmounts: boolean;
  accountMap: Map<string, string>;
  isDeleting: boolean;
  onRepeat: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const trimmedDesc = tx.description?.trim() ?? '';
  const displayCategory = resolveCategoryDisplayName(
    tx.category,
    tx.categoryId,
    categories
  );
  const isRefund = isRefundTransaction(tx);
  const isAdjustment = isReconciliationAdjustment(tx);
  const feeAmount = getTransferFeeAmount(tx);
  const feeCategory = feeAmount > 0 ? getTransferFeeCategory(tx) : null;
  const formattedDate = parseLocalDate(tx.date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <tr className="cursor-default border-b border-[var(--border-hairline)] last:border-b-0 transition-colors hover:bg-[var(--surface-subtle)]/50">
      <td className="py-2.5 pr-3">
        <span className={`block h-2 w-2 rounded-full ${typeDotClass(tx)}`} />
      </td>
      <td className="whitespace-nowrap py-2.5 pr-4 text-sm ink-muted tabular-money">
        {formattedDate}
      </td>
      <td className="py-2.5 pr-4 text-sm">
        {trimmedDesc ? (
          <span className="ink-primary">{trimmedDesc}</span>
        ) : (
          <span className="ink-muted">—</span>
        )}
      </td>
      <td className="py-2.5 pr-4 text-sm font-medium ink-primary">
        <div className="flex flex-wrap items-center gap-1.5">
          <span>{displayCategory}</span>
          {isRefund && (
            <span className="rounded-full bg-semantic-positive-soft px-2 py-0.5 text-xs font-semibold text-semantic-positive">
              Refund
            </span>
          )}
          {isAdjustment && (
            <span className="rounded-full bg-semantic-warning-soft px-2 py-0.5 text-xs font-semibold text-semantic-warning">
              Adjustment
            </span>
          )}
        </div>
      </td>
      <td className="whitespace-nowrap py-2.5 pr-4 text-sm ink-secondary">
        <AccountFlow tx={tx} accountMap={accountMap} />
      </td>
      {isRefund ? (
        <>
          <td className="whitespace-nowrap py-2.5 pl-4 text-right text-sm ink-muted tabular-money">
            —
          </td>
          <td className="whitespace-nowrap py-2.5 pl-4 text-right text-sm font-semibold text-semantic-positive tabular-money">
            {formatSignedPhp(tx.amount, { showPlus: true, hideAmounts })}
          </td>
        </>
      ) : tx.type === 'expense' ? (
        <>
          <td className="whitespace-nowrap py-2.5 pl-4 text-right text-sm font-semibold ink-primary tabular-money">
            {formatSignedPhp(tx.amount, { hideAmounts })}
          </td>
          <td className="whitespace-nowrap py-2.5 pl-4 text-right text-sm ink-muted tabular-money">
            —
          </td>
        </>
      ) : tx.type === 'income' ? (
        <>
          <td className="whitespace-nowrap py-2.5 pl-4 text-right text-sm ink-muted tabular-money">
            —
          </td>
          <td className="whitespace-nowrap py-2.5 pl-4 text-right text-sm font-semibold text-semantic-positive tabular-money">
            {formatSignedPhp(tx.amount, { hideAmounts })}
          </td>
        </>
      ) : (
        <td colSpan={2} className="whitespace-nowrap py-2.5 pl-4 text-right text-sm tabular-money">
          <span className="inline-flex flex-col items-end gap-0.5">
            <span className="inline-flex items-center justify-end gap-2">
              <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium ink-secondary">
                Transfer
              </span>
              <span className="font-medium ink-secondary">
                {formatSignedPhp(tx.amount, { hideAmounts })}
              </span>
            </span>
            {feeAmount > 0 && (
              <span
                title={feeCategory ?? undefined}
                className="text-xs font-medium text-[var(--ink-muted)] tabular-money"
              >
                + {formatSignedPhp(feeAmount, { hideAmounts })} fee
              </span>
            )}
          </span>
        </td>
      )}
      <td className="whitespace-nowrap py-2.5 pl-4 text-right">
        {!isAdjustment && (
          <button
            type="button"
            onClick={onRepeat}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg ink-secondary hover:bg-[var(--surface-subtle)] hover:text-[var(--accent-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
            aria-label="Repeat transaction"
          >
            <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 4v6h6M20 20v-6h-6M20 9A8 8 0 006.3 5.3L4 7m16 10a8 8 0 01-13.7 3.7L4 17"
              />
            </svg>
          </button>
        )}
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg ink-secondary hover:bg-[var(--surface-subtle)] hover:text-[var(--accent-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          aria-label="Edit transaction"
        >
          <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
          </svg>
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg ink-secondary hover:bg-[var(--surface-subtle)] hover:text-[var(--semantic-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          aria-label="Delete transaction"
        >
          <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
        </button>
        {isDeleting && (
          <span className="ml-1 inline-block h-3 w-3 animate-spin rounded-full border-2 border-[var(--border-hairline)] border-t-[var(--accent-primary)]" />
        )}
      </td>
    </tr>
  );
}

function FilterPills({
  monthParam, accountParam, catParam, qParam, displayMonthYear, accountMap,
  onRemoveMonth, onRemoveAccount, onRemoveCat, onRemoveQ,
}: {
  monthParam: string | null;
  accountParam: string | null;
  catParam: string | null;
  qParam: string | null;
  displayMonthYear: MonthYear;
  accountMap: Map<string, string>;
  onRemoveMonth: () => void;
  onRemoveAccount: () => void;
  onRemoveCat: () => void;
  onRemoveQ: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {monthParam && monthParam !== 'all' && (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
          {formatMonthYear(displayMonthYear)}
          <button onClick={onRemoveMonth} aria-label="Remove month filter" className="inline-flex h-11 w-11 items-center justify-center rounded-full leading-none hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">×</button>
        </span>
      )}
      {accountParam && (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
          {accountParam.split(',').map(id => accountMap.get(id)).filter(Boolean).join(', ')}
          <button onClick={onRemoveAccount} aria-label="Remove account filter" className="inline-flex h-11 w-11 items-center justify-center rounded-full leading-none hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">×</button>
        </span>
      )}
      {catParam && (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
          {catParam}
          <button onClick={onRemoveCat} aria-label="Remove category filter" className="inline-flex h-11 w-11 items-center justify-center rounded-full leading-none hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">×</button>
        </span>
      )}
      {qParam && (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
          &ldquo;{qParam}&rdquo;
          <button onClick={onRemoveQ} aria-label="Remove search filter" className="inline-flex h-11 w-11 items-center justify-center rounded-full leading-none hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]">×</button>
        </span>
      )}
    </div>
  );
}

function LedgerAddButton({ className = '' }: { className?: string }) {
  const { openQuickAdd } = useQuickAdd();
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => openQuickAdd()}
      className={`min-h-11 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 ${className}`.trim()}
    >
      + Add
    </Button>
  );
}

function StatCard({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="passbook-card min-w-0 p-3 shadow-xs">
      <p className="text-xs font-medium ink-muted">{label}</p>
      <p className={`mt-1 whitespace-nowrap text-sm font-semibold tabular-money sm:text-base ${color}`}>
        {value}
      </p>
    </div>
  );
}
