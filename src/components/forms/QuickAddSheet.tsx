// ============================================================
// QuickAddSheet - Fast bottom-sheet / centered-modal transaction
// entry with inline math keypad, 1-tap account & category chips,
// prefill support, and sticky type/category/account memory.
// ============================================================

'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useQuickAdd, type QuickAddPrefill } from '@/context/QuickAddContext';
import { useTransactions } from '@/hooks/useTransactions';
import { useAccounts } from '@/hooks/useAccounts';
import { useCategories } from '@/hooks/useCategories';
import { useDialogBehavior } from '@/hooks/useDialogBehavior';
import { NumericKeypad, evaluateAmountExpression } from './NumericKeypad';
import {
  validateTransactionForm,
  normalizeEntryKind,
  getFeeCategoryOptions,
  formatTransferFeePreview,
  REFUND_HELPER_HINT,
  type FormState,
} from './TransactionFormFields';
import { formatCurrency, getToday } from '@/lib/utils';
import { DEFAULT_TRANSFER_FEE_CATEGORY } from '@/lib/constants';
import { fromCentavos, toCentavos } from '@/lib/money';
import {
  getAccountPickerAccounts,
  isLiabilityAccount,
  resolveActiveAccountId,
} from '@/lib/account-types';
import type { Account, Category, TransactionEntryKind, TransactionType } from '@/types';

const ARCHIVED_ACCOUNT_ERROR =
  'One or more selected accounts are archived or unavailable. Choose an active account.';

function sanitizeAccountSlots(
  form: FormState,
  accounts: readonly Account[]
): { form: FormState; cleared: boolean } {
  const fromAccount = resolveActiveAccountId(accounts, form.fromAccount);
  const toAccount = resolveActiveAccountId(accounts, form.toAccount);
  if (fromAccount === form.fromAccount && toAccount === form.toAccount) {
    return { form, cleared: false };
  }
  return {
    form: { ...form, fromAccount, toAccount },
    cleared: true,
  };
}

const TYPE_OPTIONS: {
  value: TransactionType;
  label: string;
  submitLabel: string;
  activeClass: string;
  submitClass: string;
}[] = [
  {
    value: 'expense',
    label: 'Outflow',
    submitLabel: 'Save Outflow',
    activeClass:
      'bg-[var(--accent-primary)] text-white shadow-xs',
    submitClass:
      'bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-primary-hover)] focus:ring-[var(--accent-ring)]',
  },
  {
    value: 'income',
    label: 'Inflow',
    submitLabel: 'Save Inflow',
    activeClass:
      'bg-[var(--accent-primary)] text-white shadow-xs',
    submitClass:
      'bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-primary-hover)] focus:ring-[var(--accent-ring)]',
  },
  {
    value: 'transaction',
    label: 'Transfer',
    submitLabel: 'Save Transfer',
    activeClass:
      'bg-[var(--accent-primary)] text-white shadow-xs',
    submitClass:
      'bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-primary-hover)] focus:ring-[var(--accent-ring)]',
  },
];

function createInitialFormState(): FormState {
  return {
    amount: '',
    date: getToday(),
    type: 'expense',
    category: '',
    fromAccount: '',
    toAccount: '',
    description: '',
    entryKind: 'standard',
    feeAmount: '',
    feeCategory: DEFAULT_TRANSFER_FEE_CATEGORY,
    feeEnabled: 'false',
  };
}

function applyPrefill(
  prev: FormState,
  prefill: QuickAddPrefill | null,
  getCategoriesByType: (type: TransactionType) => Category[]
): FormState {
  // If prefill passes fromAccount without an explicit type while sticky type is 'income',
  // switch to 'expense' so fromAccount is valid and visible.
  let nextType: TransactionType = prefill?.type ?? prev.type;
  if (prefill?.fromAccount !== undefined && prefill?.type === undefined && nextType === 'income') {
    nextType = 'expense';
  }
  if (prefill?.entryKind === 'refund' && prefill?.type === undefined) {
    nextType = 'expense';
  }
  const typeChanged = nextType !== prev.type;

  // Resolve Phase 3 entry kind, resetting refund mode whenever we leave expense.
  let nextEntryKind: TransactionEntryKind = 'standard';
  if (prefill?.entryKind !== undefined) {
    nextEntryKind = normalizeEntryKind(prefill.entryKind);
  } else if (nextType === 'expense' && prefill?.type === undefined && !typeChanged) {
    nextEntryKind = normalizeEntryKind(prev.entryKind);
  }
  if (nextType !== 'expense') {
    nextEntryKind = 'standard';
  }

  let nextCategory = prev.category;
  if (prefill?.category !== undefined) {
    nextCategory = prefill.category;
  } else if (typeChanged) {
    const cats = getCategoriesByType(nextType);
    nextCategory = cats.length > 0 ? cats[0].name : '';
  }

  let nextFromAccount = prev.fromAccount;
  let nextToAccount = prev.toAccount;

  if (typeChanged) {
    if (nextType === 'income') {
      nextFromAccount = '';
    } else if (nextType === 'expense') {
      nextToAccount = '';
    }
  }

  if (prefill?.fromAccount !== undefined) {
    nextFromAccount = prefill.fromAccount;
  }
  if (prefill?.toAccount !== undefined) {
    nextToAccount = prefill.toAccount;
    if (
      prefill?.fromAccount === undefined &&
      nextFromAccount === prefill.toAccount
    ) {
      nextFromAccount = '';
    }
  }
  if (nextType === 'income') {
    nextFromAccount = '';
  }

  // Refund entries credit the destination account and never carry a source.
  if (nextType === 'expense' && nextEntryKind === 'refund') {
    if (prefill?.toAccount === undefined && prefill?.fromAccount !== undefined) {
      nextToAccount = prefill.fromAccount;
    } else if (!nextToAccount && nextFromAccount) {
      nextToAccount = nextFromAccount;
    }
    nextFromAccount = '';
  }

  const feeEnabled =
    nextType === 'transaction' &&
    nextEntryKind === 'standard' &&
    prefill?.feeAmount !== undefined
      ? 'true'
      : 'false';
  const feeAmount =
    feeEnabled === 'true' && prefill?.feeAmount !== undefined
      ? prefill.feeAmount
      : '';
  const feeCategory =
    prefill?.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY;

  return {
    amount: prefill?.amount ?? '',
    date: prefill?.date ?? getToday(),
    type: nextType,
    category: nextCategory,
    fromAccount: nextFromAccount,
    toAccount: nextToAccount,
    description: prefill?.description ?? '',
    entryKind: nextEntryKind,
    feeAmount,
    feeCategory,
    feeEnabled,
  };
}

function ChipStrip({
  label,
  selectedKey = null,
  children,
}: {
  label: string;
  selectedKey?: string | null;
  children: React.ReactNode;
}): React.JSX.Element {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [fades, setFades] = useState({ left: false, right: false });

  const updateFades = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const maxScroll = track.scrollWidth - track.clientWidth;
    const hasOverflow = maxScroll > 1;
    const left = hasOverflow && track.scrollLeft > 1;
    const right = hasOverflow && track.scrollLeft < maxScroll - 1;
    setFades((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right },
    );
  }, []);

  useLayoutEffect(() => {
    updateFades();
  }, [children, selectedKey, updateFades]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const onScroll = () => updateFades();
    track.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => updateFades());
      observer.observe(track);
    }
    return () => {
      track.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      observer?.disconnect();
    };
  }, [updateFades]);

  useEffect(() => {
    if (selectedKey === null) return;
    const track = trackRef.current;
    if (!track) return;
    const selected = track.querySelector<HTMLElement>('[data-chip-selected="true"]');
    if (!selected || typeof selected.scrollIntoView !== 'function') return;
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    selected.scrollIntoView({
      inline: 'nearest',
      block: 'nearest',
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
    updateFades();
  }, [selectedKey, updateFades]);

  return (
    <div ref={wrapperRef} className="relative min-w-0 max-w-full">
      <div
        ref={trackRef}
        role="group"
        aria-label={label}
        className="flex max-w-full snap-x snap-proximity gap-2 overflow-x-auto overscroll-x-contain pb-1"
      >
        {children}
      </div>
      {fades.left && (
        <div
          aria-hidden="true"
          data-testid="chip-fade-left"
          className="pointer-events-none absolute inset-y-0 left-0 w-8 rounded-l-xl"
          style={{ background: 'linear-gradient(to right, var(--surface-card), transparent)' }}
        />
      )}
      {fades.right && (
        <div
          aria-hidden="true"
          data-testid="chip-fade-right"
          className="pointer-events-none absolute inset-y-0 right-0 w-8 rounded-r-xl"
          style={{ background: 'linear-gradient(to left, var(--surface-card), transparent)' }}
        />
      )}
    </div>
  );
}

export function QuickAddSheet(): React.JSX.Element | null {
  const { isOpen, prefill, closeQuickAdd } = useQuickAdd();
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const { isScopeVerified } = useTransactionContext();
  const { addTransaction, isLoading: isTxLoading } = useTransactions();
  const { accounts, isLoading: accountsLoading } = useAccounts();
  const { categories, getCategoriesByType } = useCategories();

  const scopeKey = `${authState}\u0000${user?.id ?? ''}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [form, setForm] = useState<FormState>(createInitialFormState);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showKeypad, setShowKeypad] = useState(true);
  const submittingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const amountInputRef = useRef<HTMLInputElement>(null);

  // Reset sticky form state and close sheet on auth/scope transitions
  const [prevScopeKey, setPrevScopeKey] = useState(scopeKey);
  if (prevScopeKey !== scopeKey) {
    setPrevScopeKey(scopeKey);
    setForm(createInitialFormState());
    setError(null);
  }
  useEffect(() => {
    if (isOpen && !isScopeVerified) {
      closeQuickAdd();
    }
  }, [isOpen, isScopeVerified, scopeKey, closeQuickAdd]);

  // Sync open / prefill transitions during render (avoids setState-in-effect)
  const [prevOpen, setPrevOpen] = useState(false);
  const [prevPrefill, setPrevPrefill] = useState<QuickAddPrefill | null>(null);
  const accountsSignature = accounts
    .map((account) => `${account.id}:${account.archived === true ? '1' : '0'}`)
    .join('|');
  const [prevAccountsSignature, setPrevAccountsSignature] =
    useState(accountsSignature);
  const [prevAccountsLoading, setPrevAccountsLoading] = useState(accountsLoading);

  const openingOrPrefillChanged =
    isOpen && (!prevOpen || prefill !== prevPrefill);
  const accountsChangedWhileOpen =
    isOpen &&
    (prevAccountsSignature !== accountsSignature ||
      prevAccountsLoading !== accountsLoading);

  if (openingOrPrefillChanged || accountsChangedWhileOpen) {
    let nextForm = form;
    if (openingOrPrefillChanged) {
      nextForm = applyPrefill(form, prefill, getCategoriesByType);
    }
    let accountCleared = false;
    if (!accountsLoading) {
      const sanitized = sanitizeAccountSlots(nextForm, accounts);
      nextForm = sanitized.form;
      accountCleared = sanitized.cleared;
    }

    if (openingOrPrefillChanged) {
      setPrevOpen(true);
      setPrevPrefill(prefill);
      setShowKeypad(true);
      setForm(nextForm);
      setError(accountCleared ? ARCHIVED_ACCOUNT_ERROR : null);
    } else if (accountCleared) {
      setForm(nextForm);
      setError(ARCHIVED_ACCOUNT_ERROR);
    }
    setPrevAccountsSignature(accountsSignature);
    setPrevAccountsLoading(accountsLoading);
  } else if (!isOpen && prevOpen) {
    setPrevOpen(false);
    setPrevPrefill(null);
  }

  useDialogBehavior(dialogRef, {
    isOpen,
    onClose: closeQuickAdd,
    canClose: !isSubmitting,
    initialFocusRef: amountInputRef,
  });

  const handleTypeChange = useCallback(
    (nextType: TransactionType) => {
      setError(null);
      setForm((prev) => {
        if (prev.type === nextType) return prev;
        const cats = getCategoriesByType(nextType);
        return {
          ...prev,
          type: nextType,
          entryKind: 'standard',
          category: cats.length > 0 ? cats[0].name : '',
          fromAccount: nextType === 'income' ? '' : prev.fromAccount,
          toAccount: nextType === 'expense' ? '' : prev.toAccount,
          feeEnabled: 'false',
          feeAmount: '',
          feeCategory: prev.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY,
        };
      });
    },
    [getCategoriesByType]
  );

  const handleToggleRefund = useCallback(() => {
    setError(null);
    setForm((prev) => {
      const nextIsRefund = !(
        prev.type === 'expense' && normalizeEntryKind(prev.entryKind) === 'refund'
      );
      if (nextIsRefund) {
        return {
          ...prev,
          entryKind: 'refund',
          toAccount: prev.toAccount || prev.fromAccount,
          fromAccount: '',
          feeEnabled: 'false',
          feeAmount: '',
        };
      }
      return {
        ...prev,
        entryKind: 'standard',
        fromAccount: prev.fromAccount || prev.toAccount,
        toAccount: '',
      };
    });
  }, []);

  const handleToggleFee = useCallback(() => {
    setError(null);
    setForm((prev) => {
      const enabled = prev.feeEnabled === 'true';
      if (enabled) {
        return {
          ...prev,
          feeEnabled: 'false',
          feeAmount: '',
          feeCategory: prev.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY,
        };
      }
      return {
        ...prev,
        feeEnabled: 'true',
        feeCategory: prev.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY,
      };
    });
  }, []);

  const handleCategorySelect = useCallback(
    (categoryName: string) => {
      setError(null);
      setForm((prev) => ({
        ...prev,
        category: categoryName,
        toAccount:
          prev.type === 'expense' && normalizeEntryKind(prev.entryKind) !== 'refund'
            ? ''
            : prev.toAccount,
      }));
    },
    []
  );

  const submitForm = async () => {
    if (submittingRef.current || isSubmitting || isTxLoading || accountsLoading) {
      return;
    }
    setError(null);

    if (!accountsLoading) {
      const accountCheck = sanitizeAccountSlots(form, accounts);
      if (accountCheck.cleared) {
        setForm(accountCheck.form);
        setError(ARCHIVED_ACCOUNT_ERROR);
        return;
      }
    }

    const evaluated = evaluateAmountExpression(form.amount);
    const resolvedAmountStr = evaluated.value !== null ? String(evaluated.value) : '';

    const entryKind = normalizeEntryKind(form.entryKind);
    const isRefund = form.type === 'expense' && entryKind === 'refund';
    const hasFrom = (form.type === 'expense' && !isRefund) || form.type === 'transaction';
    const hasTo = form.type === 'income' || form.type === 'transaction' || isRefund;

    const sanitizedForm: FormState = {
      ...form,
      amount: resolvedAmountStr,
      entryKind: isRefund ? 'refund' : 'standard',
      fromAccount: hasFrom ? form.fromAccount : '',
      toAccount: hasTo ? form.toAccount : '',
    };

    const validationError = validateTransactionForm(sanitizedForm);
    if (validationError) {
      setError(validationError);
      return;
    }

    const feeEnabled =
      sanitizedForm.type === 'transaction' &&
      sanitizedForm.entryKind === 'standard' &&
      sanitizedForm.feeEnabled === 'true';
    const feeAmountNum = feeEnabled
      ? fromCentavos(toCentavos(parseFloat(sanitizedForm.feeAmount || '0')))
      : 0;
    const feeCategory =
      sanitizedForm.type === 'transaction' && feeAmountNum > 0
        ? sanitizedForm.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY
        : null;

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await addTransaction({
        amount: evaluated.value!,
        date: sanitizedForm.date,
        type: sanitizedForm.type,
        entryKind: isRefund ? 'refund' : 'standard',
        category: sanitizedForm.category,
        fromAccount: isRefund || sanitizedForm.type === 'income'
          ? null
          : sanitizedForm.fromAccount || null,
        toAccount: sanitizedForm.toAccount || null,
        feeAmount: isRefund ? 0 : feeAmountNum,
        feeCategory: isRefund ? null : feeCategory,
        description: sanitizedForm.description.trim() || undefined,
      });

      // Clear amount, note, and transfer fee while keeping type, category, and accounts sticky
      setForm((prev) => {
        const wasRefund =
          prev.type === 'expense' && normalizeEntryKind(prev.entryKind) === 'refund';
        return {
          amount: '',
          date: getToday(),
          type: prev.type,
          entryKind: 'standard',
          category: prev.category,
          fromAccount: wasRefund ? prev.toAccount : prev.fromAccount,
          toAccount: prev.type === 'expense' ? '' : prev.toAccount,
          description: '',
          feeEnabled: 'false',
          feeAmount: '',
          feeCategory: prev.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY,
        };
      });
      setError(null);
      closeQuickAdd();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to add transaction';
      setError(message);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitForm();
  };

  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void submitForm();
    }
  };

  if (!isOpen) return null;

  const activeTypeConfig =
    TYPE_OPTIONS.find((opt) => opt.value === form.type) ?? TYPE_OPTIONS[0];

  const evaluated = evaluateAmountExpression(form.amount);
  const filteredCategories = categories.filter((c) => c.type === form.type);
  const entryKind = normalizeEntryKind(form.entryKind);
  const isRefund = form.type === 'expense' && entryKind === 'refund';
  const isStandardTransfer =
    form.type === 'transaction' && entryKind === 'standard';
  const feeEnabled = isStandardTransfer && form.feeEnabled === 'true';

  const showFromAccount =
    (form.type === 'expense' && !isRefund) || form.type === 'transaction';
  // New savings moves must use Transfer; refunds credit their destination account.
  const showToAccount =
    form.type === 'income' || form.type === 'transaction' || isRefund;
  const toAccountLabel = isRefund ? 'Refund To Account' : 'To Account';
  const pickerAccounts = getAccountPickerAccounts(accounts);

  const selectedToAccount = accounts.find((acc) => acc.id === form.toAccount);
  const isLiabilityPayment =
    form.type === 'transaction' &&
    selectedToAccount !== undefined &&
    isLiabilityAccount(selectedToAccount);

  const feeCategoryOptions = getFeeCategoryOptions(categories, form.feeCategory);
  const feeCategoryValue =
    (form.feeCategory ?? '').trim() || DEFAULT_TRANSFER_FEE_CATEGORY;
  const feeAmountNum = parseFloat(form.feeAmount ?? '');
  const amountNum =
    evaluated.value !== null ? evaluated.value : parseFloat(form.amount);
  const showFeePreview =
    feeEnabled &&
    Number.isFinite(amountNum) &&
    amountNum > 0 &&
    Number.isFinite(feeAmountNum) &&
    feeAmountNum >= 0;
  const fromAccountName =
    accounts.find((acc) => acc.id === form.fromAccount)?.name ?? 'From Account';
  const toAccountName =
    accounts.find((acc) => acc.id === form.toAccount)?.name ?? 'To Account';

  const chipBase =
    'inline-flex min-h-11 shrink-0 snap-start items-center rounded-full px-3.5 py-2 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] lg:min-h-9';
  const chipSelected =
    'bg-[var(--accent-primary)] text-white shadow-xs';
  const chipUnselected =
    'bg-[var(--surface-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--border-hairline)] hover:text-[var(--ink-primary)]';

  return (
    <div
      data-testid="quick-add-backdrop"
      className="fixed inset-0 z-50 cursor-default bg-black/50 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) closeQuickAdd();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Quick Add Transaction"
        tabIndex={-1}
        className="fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col overflow-hidden rounded-t-2xl bg-[var(--surface-card)] shadow-2xl focus:outline-none md:inset-auto md:top-1/2 md:left-1/2 md:w-full md:max-w-lg md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl"
      >
        {/* Fixed header: drag handle, title/close, type tabs */}
        <div className="shrink-0 px-5 pt-4 md:px-6 md:pt-5">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-hairline)] md:hidden" />
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[var(--ink-primary)]">
              Quick Add
            </h2>
            <button
              type="button"
              onClick={() => { if (!isSubmitting) closeQuickAdd(); }}
              disabled={isSubmitting}
              aria-label="Close"
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:text-[var(--ink-disabled)] lg:h-9 lg:w-9"
            >
              <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          </div>

          {/* Segmented Type Toggle */}
          <div
            role="group"
            aria-label="Transaction type"
            className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-[var(--surface-subtle)] p-1"
          >
            {TYPE_OPTIONS.map((opt) => {
              const isSelected = form.type === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleTypeChange(opt.value)}
                  className={`min-h-11 rounded-lg py-2 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] lg:min-h-9 ${
                    isSelected
                      ? opt.activeClass
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <form onSubmit={handleSubmit} onKeyDown={handleFormKeyDown} className="flex min-h-0 flex-1 flex-col">
          <div
            data-testid="quick-add-scroll-body"
            className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 md:px-6"
          >

          {/* Refund / Reimbursement toggle (expense only) */}
          {form.type === 'expense' && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="toggle-refund-mode"
                  aria-pressed={isRefund}
                  onClick={handleToggleRefund}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]/40 lg:min-h-9 ${
                    isRefund
                      ? 'bg-semantic-positive-soft text-semantic-positive ring-1 ring-inset ring-[var(--semantic-positive)]/30'
                      : 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  Refund / Reimbursement
                </button>
                {isRefund && (
                  <span className="text-xs font-medium text-semantic-positive">
                    Reduces category spend
                  </span>
                )}
              </div>
              {isRefund && (
                <p className="text-xs text-[var(--ink-muted)]">
                  {REFUND_HELPER_HINT}
                </p>
              )}
            </div>
          )}

          {/* Amount Display + Direct Input */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/60 px-4 py-3 transition focus-within:border-[var(--accent-ring)] focus-within:ring-2 focus-within:ring-[var(--accent-ring)]">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold text-[var(--ink-muted)]">
                ₱
              </span>
              <input
                ref={amountInputRef}
                type="text"
                inputMode="decimal"
                aria-label="Amount"
                placeholder="0.00"
                value={form.amount}
                onChange={(e) => {
                  setError(null);
                  setForm((prev) => ({ ...prev, amount: e.target.value }));
                }}
                className="w-full bg-transparent font-mono text-3xl font-semibold tabular-nums text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKeypad((prev) => !prev)}
                aria-expanded={showKeypad}
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg px-2 py-1 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-card)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 lg:min-w-9"
              >
                {showKeypad ? 'Hide pad' : 'Keypad'}
              </button>
            </div>

            {evaluated.hasOperator && evaluated.value !== null && (
              <div
                data-testid="amount-evaluated-preview"
                className="mt-1 font-mono text-sm font-medium tabular-nums text-[var(--ink-secondary)]"
              >
                = {formatCurrency(evaluated.value)}
              </div>
            )}
          </div>

          {/* Inline Numeric Keypad */}
          {showKeypad && (
            <div className="rounded-xl bg-[var(--surface-subtle)]/70 p-2">
              <NumericKeypad
                value={form.amount}
                onChange={(next) => {
                  setError(null);
                  setForm((prev) => ({ ...prev, amount: next }));
                }}
                onDone={() => setShowKeypad(false)}
              />
            </div>
          )}

          {/* Account Chips */}
          {showFromAccount && (
            <div>
              <div className="mb-1.5 text-xs font-medium text-[var(--ink-muted)]">
                From Account
              </div>
              <ChipStrip label="From Account" selectedKey={form.fromAccount || null}>
                {pickerAccounts.length === 0 ? (
                  <span className="text-xs text-[var(--ink-muted)]">No accounts available</span>
                ) : (
                  pickerAccounts.map((acc) => {
                    const selected = form.fromAccount === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        aria-pressed={selected}
                        data-chip-selected={selected ? 'true' : 'false'}
                        onClick={() => {
                          setError(null);
                          setForm((prev) => ({ ...prev, fromAccount: acc.id }));
                        }}
                        className={`${chipBase} ${selected ? chipSelected : chipUnselected}`}
                      >
                        {acc.name}
                      </button>
                    );
                  })
                )}
              </ChipStrip>
            </div>
          )}

          {showToAccount && (
            <div>
              <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-[var(--ink-muted)]">
                <span>{toAccountLabel}</span>
                {isLiabilityPayment && (
                  <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold ink-secondary">
                    Pay Card / Debt
                  </span>
                )}
              </div>
              <ChipStrip label={toAccountLabel} selectedKey={form.toAccount || null}>
                {pickerAccounts.length === 0 ? (
                  <span className="text-xs text-[var(--ink-muted)]">No accounts available</span>
                ) : (
                  pickerAccounts.map((acc) => {
                    const selected = form.toAccount === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        aria-pressed={selected}
                        data-chip-selected={selected ? 'true' : 'false'}
                        onClick={() => {
                          setError(null);
                          setForm((prev) => ({ ...prev, toAccount: acc.id }));
                        }}
                        className={`${chipBase} ${selected ? chipSelected : chipUnselected}`}
                      >
                        {acc.name}
                      </button>
                    );
                  })
                )}
              </ChipStrip>
            </div>
          )}

          {/* + Fee chip on standard transfers */}
          {isStandardTransfer && (
            <div className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/50 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="toggle-transfer-fee"
                  aria-pressed={feeEnabled}
                  onClick={handleToggleFee}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]/40 lg:min-h-9 ${
                    feeEnabled
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] ring-1 ring-inset ring-[var(--accent-ring)]/30'
                      : 'bg-[var(--surface-card)] text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  + Fee
                </button>
                <span className="text-xs text-[var(--ink-muted)]">
                  Deducted from source &middot; Recorded together with this transfer
                </span>
              </div>

              {feeEnabled && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="quick-add-fee-amount"
                        className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
                      >
                        Fee Amount (₱)
                      </label>
                      <input
                        id="quick-add-fee-amount"
                        data-testid="input-transfer-fee"
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min="0"
                        placeholder="15"
                        value={form.feeAmount ?? ''}
                        onChange={(e) => {
                          setError(null);
                          setForm((prev) => ({
                            ...prev,
                            feeAmount: e.target.value,
                          }));
                        }}
                        className="min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm tabular-money text-[var(--ink-primary)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                      />
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setForm((prev) => ({ ...prev, feeAmount: '15' }));
                          }}
                          className="inline-flex min-h-11 items-center rounded-full bg-[var(--surface-card)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)] hover:text-[var(--ink-primary)] lg:min-h-9"
                        >
                          ₱15 <span className="text-xs text-[var(--ink-muted)]">InstaPay</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setForm((prev) => ({ ...prev, feeAmount: '25' }));
                          }}
                          className="inline-flex min-h-11 items-center rounded-full bg-[var(--surface-card)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)] hover:text-[var(--ink-primary)] lg:min-h-9"
                        >
                          ₱25
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="quick-add-fee-category"
                        className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
                      >
                        Fee Category
                      </label>
                      <select
                        id="quick-add-fee-category"
                        data-testid="select-fee-category"
                        aria-label="Fee Category"
                        value={feeCategoryValue}
                        onChange={(e) => {
                          setError(null);
                          setForm((prev) => ({
                            ...prev,
                            feeCategory: e.target.value,
                          }));
                        }}
                        className="min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                      >
                        {feeCategoryOptions.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {showFeePreview && (
                    <p
                      data-testid="transfer-fee-preview"
                      className="rounded-lg bg-[var(--surface-card)] px-3 py-2 text-xs tabular-money text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)]"
                    >
                      {formatTransferFeePreview({
                        amount: amountNum,
                        feeAmount: feeAmountNum,
                        fromAccountName,
                        toAccountName,
                      })}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Category Chips */}
          <div>
            <div className="mb-1.5 text-xs font-medium text-[var(--ink-muted)]">
              Category
            </div>
            <ChipStrip label="Category" selectedKey={form.category || null}>
              {filteredCategories.length === 0 ? (
                <span className="text-xs text-[var(--ink-muted)]">No categories for this type</span>
              ) : (
                filteredCategories.map((cat) => {
                  const selected = form.category === cat.name;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      aria-pressed={selected}
                      data-chip-selected={selected ? 'true' : 'false'}
                      onClick={() => handleCategorySelect(cat.name)}
                      className={`${chipBase} ${selected ? chipSelected : chipUnselected}`}
                    >
                      {cat.name}
                    </button>
                  );
                })
              )}
            </ChipStrip>
          </div>

          {/* Compact Date & Note Row */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[150px_1fr]">
            <div>
              <label
                htmlFor="quick-add-date"
                className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
              >
                Date
              </label>
              <input
                id="quick-add-date"
                type="date"
                value={form.date}
                onChange={(e) => {
                  setError(null);
                  setForm((prev) => ({ ...prev, date: e.target.value }));
                }}
                className="min-h-11 w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
              />
            </div>

            <div>
              <label
                htmlFor="quick-add-note"
                className="mb-1 block text-xs font-medium text-[var(--ink-muted)]"
              >
                Note
              </label>
              <input
                id="quick-add-note"
                type="text"
                placeholder="Add a note (optional)"
                value={form.description}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, description: e.target.value }))
                }
                className="min-h-11 w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
              />
            </div>
          </div>

          </div>

          {/* Sticky footer: validation error + full-width Submit CTA */}
          <div
            data-testid="quick-add-sticky-footer"
            className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6"
          >
            {error && (
              <div
                role="alert"
                className="mb-3 rounded-xl bg-semantic-danger-soft px-3.5 py-2.5 text-sm text-semantic-danger"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting || isTxLoading || Boolean(accountsLoading)}
              className={`min-h-11 w-full rounded-xl py-3 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-[var(--surface-card)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] ${activeTypeConfig.submitClass}`}
            >
              {isSubmitting ? 'Saving…' : activeTypeConfig.submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
