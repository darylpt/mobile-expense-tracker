// ============================================================
// QuickAddSheet - Fast bottom-sheet / centered-modal transaction
// entry with inline math keypad, 1-tap account & category chips,
// prefill support, and sticky type/category/account memory.
// ============================================================

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useQuickAdd, type QuickAddPrefill } from '@/context/QuickAddContext';
import { useTransactions } from '@/hooks/useTransactions';
import { useAccounts } from '@/hooks/useAccounts';
import { useCategories } from '@/hooks/useCategories';
import { NumericKeypad, evaluateAmountExpression } from './NumericKeypad';
import { validateTransactionForm, type FormState } from './TransactionFormFields';
import { formatCurrency, getToday } from '@/lib/utils';
import { isLiabilityAccount } from '@/lib/account-types';
import type { Category, TransactionType } from '@/types';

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
      'bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900',
    submitClass:
      'bg-zinc-900 text-white hover:bg-zinc-800 focus:ring-zinc-500 disabled:bg-zinc-400 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200',
  },
  {
    value: 'income',
    label: 'Inflow',
    submitLabel: 'Save Inflow',
    activeClass:
      'bg-emerald-600 text-white shadow-xs dark:bg-emerald-500 dark:text-zinc-950',
    submitClass:
      'bg-emerald-600 text-white hover:bg-emerald-700 focus:ring-emerald-500 disabled:bg-emerald-400',
  },
  {
    value: 'transaction',
    label: 'Transfer',
    submitLabel: 'Save Transfer',
    activeClass:
      'bg-blue-600 text-white shadow-xs dark:bg-blue-500 dark:text-white',
    submitClass:
      'bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500 disabled:bg-blue-400',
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
  const typeChanged = nextType !== prev.type;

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

  return {
    amount: prefill?.amount ?? '',
    date: prefill?.date ?? getToday(),
    type: nextType,
    category: nextCategory,
    fromAccount: nextFromAccount,
    toAccount: nextToAccount,
    description: prefill?.description ?? '',
  };
}

export function QuickAddSheet(): React.JSX.Element | null {
  const { isOpen, prefill, closeQuickAdd } = useQuickAdd();
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const { isScopeVerified } = useTransactionContext();
  const { addTransaction, isLoading: isTxLoading } = useTransactions();
  const { accounts } = useAccounts();
  const { categories, getCategoriesByType } = useCategories();

  const scopeKey = `${authState}\u0000${user?.id ?? ''}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [form, setForm] = useState<FormState>(createInitialFormState);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showKeypad, setShowKeypad] = useState(true);
  const submittingRef = useRef(false);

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

  if (isOpen && (!prevOpen || prefill !== prevPrefill)) {
    const nextForm = applyPrefill(form, prefill, getCategoriesByType);
    setPrevOpen(true);
    setPrevPrefill(prefill);
    setForm(nextForm);
    setError(null);
    setShowKeypad(true);
  } else if (!isOpen && prevOpen) {
    setPrevOpen(false);
    setPrevPrefill(null);
  }

  // Escape key closes the sheet
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeQuickAdd();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, closeQuickAdd]);

  const handleTypeChange = useCallback(
    (nextType: TransactionType) => {
      setError(null);
      setForm((prev) => {
        if (prev.type === nextType) return prev;
        const cats = getCategoriesByType(nextType);
        return {
          ...prev,
          type: nextType,
          category: cats.length > 0 ? cats[0].name : '',
          fromAccount: nextType === 'income' ? '' : prev.fromAccount,
          toAccount: nextType === 'expense' ? '' : prev.toAccount,
        };
      });
    },
    [getCategoriesByType]
  );

  const handleCategorySelect = useCallback(
    (categoryName: string) => {
      setError(null);
      setForm((prev) => ({
        ...prev,
        category: categoryName,
        toAccount: prev.type === 'expense' ? '' : prev.toAccount,
      }));
    },
    []
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting) return;
    setError(null);

    const evaluated = evaluateAmountExpression(form.amount);
    const resolvedAmountStr = evaluated.value !== null ? String(evaluated.value) : '';

    const hasFrom = form.type === 'expense' || form.type === 'transaction';
    const hasTo = form.type === 'income' || form.type === 'transaction';

    const sanitizedForm: FormState = {
      ...form,
      amount: resolvedAmountStr,
      fromAccount: hasFrom ? form.fromAccount : '',
      toAccount: hasTo ? form.toAccount : '',
    };

    const validationError = validateTransactionForm(sanitizedForm);
    if (validationError) {
      setError(validationError);
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await addTransaction({
        amount: evaluated.value!,
        date: sanitizedForm.date,
        type: sanitizedForm.type,
        category: sanitizedForm.category,
        fromAccount: hasFrom ? sanitizedForm.fromAccount || null : null,
        toAccount: hasTo ? sanitizedForm.toAccount || null : null,
        description: sanitizedForm.description.trim() || undefined,
      });

      // Clear amount & description while keeping type, category, and accounts sticky
      setForm((prev) => ({
        amount: '',
        date: getToday(),
        type: prev.type,
        category: prev.category,
        fromAccount: prev.fromAccount,
        toAccount: prev.toAccount,
        description: '',
      }));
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

  if (!isOpen) return null;

  const activeTypeConfig =
    TYPE_OPTIONS.find((opt) => opt.value === form.type) ?? TYPE_OPTIONS[0];

  const evaluated = evaluateAmountExpression(form.amount);
  const filteredCategories = categories.filter((c) => c.type === form.type);

  const showFromAccount =
    form.type === 'expense' || form.type === 'transaction';
  // New savings moves must use Transfer; never render a destination account for expenses.
  const showToAccount = form.type === 'income' || form.type === 'transaction';

  const selectedToAccount = accounts.find((acc) => acc.id === form.toAccount);
  const isLiabilityPayment =
    form.type === 'transaction' &&
    selectedToAccount !== undefined &&
    isLiabilityAccount(selectedToAccount);

  const chipBase =
    'shrink-0 rounded-full px-3.5 py-2 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-zinc-400';
  const chipSelected =
    'bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900';
  const chipUnselected =
    'bg-zinc-100 text-zinc-700 hover:bg-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700';

  return (
    <div
      data-testid="quick-add-backdrop"
      className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeQuickAdd();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick Add Transaction"
        className="fixed inset-x-0 bottom-0 z-50 max-h-[92dvh] overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl dark:bg-zinc-900 md:inset-auto md:top-1/2 md:left-1/2 md:w-full md:max-w-lg md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:p-6"
      >
        {/* Drag handle on mobile */}
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700 md:hidden" />

        {/* Header */}
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Quick Add
          </h2>
          <button
            type="button"
            onClick={closeQuickAdd}
            aria-label="Close"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Segmented Type Toggle */}
          <div
            role="group"
            aria-label="Transaction type"
            className="grid grid-cols-3 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800"
          >
            {TYPE_OPTIONS.map((opt) => {
              const isSelected = form.type === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleTypeChange(opt.value)}
                  className={`rounded-lg py-2 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-zinc-400 ${
                    isSelected
                      ? opt.activeClass
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Amount Display + Direct Input */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 px-4 py-3 dark:border-zinc-700/80 dark:bg-zinc-800/50">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold text-zinc-400 dark:text-zinc-500">
                ₱
              </span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Amount"
                placeholder="0.00"
                value={form.amount}
                onChange={(e) => {
                  setError(null);
                  setForm((prev) => ({ ...prev, amount: e.target.value }));
                }}
                className="w-full bg-transparent font-mono text-3xl font-semibold tabular-nums text-zinc-900 placeholder:text-zinc-300 focus:outline-none dark:text-zinc-50 dark:placeholder:text-zinc-600"
              />
              <button
                type="button"
                onClick={() => setShowKeypad((prev) => !prev)}
                aria-expanded={showKeypad}
                className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
              >
                {showKeypad ? 'Hide pad' : 'Keypad'}
              </button>
            </div>

            {evaluated.hasOperator && evaluated.value !== null && (
              <div
                data-testid="amount-evaluated-preview"
                className="mt-1 font-mono text-sm font-medium tabular-nums text-zinc-500 dark:text-zinc-400"
              >
                = {formatCurrency(evaluated.value)}
              </div>
            )}
          </div>

          {/* Inline Numeric Keypad */}
          {showKeypad && (
            <div className="rounded-xl bg-zinc-50 p-2 dark:bg-zinc-800/40">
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
              <div className="mb-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                From Account
              </div>
              <div
                role="group"
                aria-label="From Account"
                className="flex gap-2 overflow-x-auto pb-1"
              >
                {accounts.length === 0 ? (
                  <span className="text-xs text-zinc-400">No accounts available</span>
                ) : (
                  accounts.map((acc) => {
                    const selected = form.fromAccount === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        aria-pressed={selected}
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
              </div>
            </div>
          )}

          {showToAccount && (
            <div>
              <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                <span>To Account</span>
                {isLiabilityPayment && (
                  <span className="rounded-full bg-semantic-plum-soft px-2 py-0.5 text-[10px] font-semibold text-semantic-plum">
                    Pay Card / Debt
                  </span>
                )}
              </div>
              <div
                role="group"
                aria-label="To Account"
                className="flex gap-2 overflow-x-auto pb-1"
              >
                {accounts.length === 0 ? (
                  <span className="text-xs text-zinc-400">No accounts available</span>
                ) : (
                  accounts.map((acc) => {
                    const selected = form.toAccount === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        aria-pressed={selected}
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
              </div>
            </div>
          )}

          {/* Category Chips */}
          <div>
            <div className="mb-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Category
            </div>
            <div
              role="group"
              aria-label="Category"
              className="flex gap-2 overflow-x-auto pb-1"
            >
              {filteredCategories.length === 0 ? (
                <span className="text-xs text-zinc-400">No categories for this type</span>
              ) : (
                filteredCategories.map((cat) => {
                  const selected = form.category === cat.name;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleCategorySelect(cat.name)}
                      className={`${chipBase} ${selected ? chipSelected : chipUnselected}`}
                    >
                      {cat.name}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Compact Date & Note Row */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[150px_1fr]">
            <div>
              <label
                htmlFor="quick-add-date"
                className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400"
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
                className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </div>

            <div>
              <label
                htmlFor="quick-add-note"
                className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400"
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
                className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
            </div>
          </div>

          {/* Error Banner */}
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-400"
            >
              {error}
            </div>
          )}

          {/* Submit Button */}
          <button
            type="submit"
            disabled={isSubmitting || isTxLoading}
            className={`w-full rounded-xl py-3 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${activeTypeConfig.submitClass}`}
          >
            {isSubmitting ? 'Saving...' : activeTypeConfig.submitLabel}
          </button>
        </form>
      </div>
    </div>
  );
}
