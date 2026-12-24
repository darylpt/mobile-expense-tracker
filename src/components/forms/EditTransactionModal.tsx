// ============================================================
// EditTransactionModal - Modal overlay for editing a transaction
// Portal-based, focus-trapped, pre-populated form that calls
// updateTransaction on save.
// ============================================================

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTransactions } from '@/hooks/useTransactions';
import { useCategories } from '@/hooks/useCategories';
import { useAccounts } from '@/hooks/useAccounts';
import {
  TransactionFormFields,
  validateTransactionForm,
  normalizeEntryKind,
  type FormState,
} from './TransactionFormFields';
import { Button } from '@/components/common/Button';
import { DEFAULT_TRANSFER_FEE_CATEGORY } from '@/lib/constants';
import { fromCentavos, toCentavos } from '@/lib/money';
import type { Category, Transaction, TransactionType } from '@/types';

// ============================================================
// Props
// ============================================================

interface EditTransactionModalProps {
  transaction: Transaction | null;
  onClose: () => void;
  mode?: 'edit' | 'create';
}

// ============================================================
// EditTransactionModal Component
// ============================================================

const FOCUSABLE_SELECTOR = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Resolve a category UUID only when (name, type) matches exactly one category. */
function resolveUnambiguousCategoryId(
  categories: Pick<Category, 'id' | 'name' | 'type'>[],
  name: string,
  type: TransactionType
): string | null {
  const matches = categories.filter(
    (category) => category.type === type && category.name === name
  );
  return matches.length === 1 ? matches[0].id : null;
}

function createEmptyForm(): FormState {
  return {
    amount: '',
    date: '',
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

export function EditTransactionModal({ transaction, onClose, mode = 'edit' }: EditTransactionModalProps) {
  const { updateTransaction, addTransaction } = useTransactions();
  const { categories } = useCategories();
  const { accounts } = useAccounts();

  // Derive form state from a Transaction object
  const initForm = useCallback((tx: Transaction): FormState => {
    const entryKind =
      tx.entryKind === 'refund' || tx.entryKind === 'reconciliation_adjustment'
        ? tx.entryKind
        : 'standard';
    const hasFee = typeof tx.feeAmount === 'number' && tx.feeAmount > 0;
    return {
      amount: String(tx.amount),
      date: tx.date,
      type: tx.type,
      category: tx.category,
      fromAccount: tx.fromAccount ?? '',
      toAccount: tx.toAccount ?? '',
      description: tx.description ?? '',
      entryKind,
      feeAmount: hasFee ? String(tx.feeAmount) : '',
      feeCategory: tx.feeCategory?.trim()
        ? tx.feeCategory
        : DEFAULT_TRANSFER_FEE_CATEGORY,
      feeEnabled: hasFee ? 'true' : 'false',
    };
  }, []);

  const [form, setForm] = useState<FormState>(() =>
    transaction ? initForm(transaction) : createEmptyForm()
  );
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);

  // Sync form when transaction prop changes (modal reused in list, not remounted)
  // ponytail: intentional — modal stays mounted; key-based remount would be heavier
  useEffect(() => {
    if (transaction) setForm(initForm(transaction)); // eslint-disable-line react-hooks/set-state-in-effect
  }, [transaction, initForm]);

  // Focus trap + Escape key handler
  useEffect(() => {
    if (!transaction && mode !== 'create') return;

    const modal = modalRef.current;
    if (!modal) return;

    // Focus the first focusable element inside the modal
    const firstFocusable = modal.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    firstFocusable?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }

      if (e.key === 'Tab') {
        const focusables = modal.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [transaction, mode, onClose]);

  // Update a single form field (same side effects as QuickAddForm)
  const updateField = useCallback(
    (field: keyof FormState, value: string) => {
      setForm((prev) => {
        const next: FormState = { ...prev, [field]: value };

        // Reset category and Phase 3 semantics when type changes
        if (field === 'type') {
          const nextType = value as TransactionType;
          const filtered = categories.filter((c) => c.type === nextType);
          next.category = filtered.length > 0 ? filtered[0].name : '';
          next.entryKind = 'standard';
          next.feeEnabled = 'false';
          next.feeAmount = '';
          next.feeCategory = DEFAULT_TRANSFER_FEE_CATEGORY;
          if (nextType === 'income') {
            next.fromAccount = '';
          } else if (nextType === 'expense') {
            next.toAccount = '';
          }
        } else if (field === 'entryKind') {
          if (value === 'refund') {
            // Move the currently selected account to the Refund To Account slot.
            next.toAccount = prev.toAccount || prev.fromAccount;
            next.fromAccount = '';
            next.feeEnabled = 'false';
            next.feeAmount = '';
          } else {
            next.fromAccount = prev.fromAccount || prev.toAccount;
            next.toAccount = '';
          }
        } else if (field === 'feeEnabled') {
          if (value === 'true') {
            if (!prev.feeCategory?.trim()) {
              next.feeCategory = DEFAULT_TRANSFER_FEE_CATEGORY;
            }
          } else {
            next.feeAmount = '';
          }
        }

        return next;
      });
    },
    [categories]
  );

  const buildCreatePayload = (
    amountNum: number
  ): Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'> => {
    const entryKindOut = normalizeEntryKind(form.entryKind);
    const isRefund = form.type === 'expense' && entryKindOut === 'refund';
    const isTransfer = form.type === 'transaction';
    const feeOn = isTransfer && entryKindOut === 'standard' && form.feeEnabled === 'true';
    const feeAmountNum = feeOn
      ? fromCentavos(toCentavos(parseFloat(form.feeAmount || '0')))
      : 0;
    const feeCategory =
      feeAmountNum > 0
        ? form.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY
        : null;
    const categoryId = resolveUnambiguousCategoryId(
      categories,
      form.category,
      form.type
    );
    const feeCategoryId =
      feeAmountNum > 0 && feeCategory
        ? resolveUnambiguousCategoryId(categories, feeCategory, 'expense')
        : null;

    return {
      amount: amountNum,
      date: form.date,
      type: form.type,
      entryKind: isRefund ? 'refund' : 'standard',
      category: form.category,
      categoryId,
      fromAccount: isRefund || form.type === 'income' ? null : form.fromAccount || null,
      toAccount: form.toAccount || null,
      feeAmount: isRefund ? 0 : feeAmountNum,
      feeCategory: isRefund ? null : feeCategory,
      feeCategoryId,
      description: form.description.trim() || undefined,
    };
  };

  const buildUpdatePayload = (tx: Transaction, amountNum: number): Transaction => {
    const entryKindOut = normalizeEntryKind(form.entryKind);

    // Preserve reconciliation adjustment invariants — only amount/date/description change.
    if (entryKindOut === 'reconciliation_adjustment') {
      return {
        ...tx,
        amount: amountNum,
        date: form.date,
        entryKind: 'reconciliation_adjustment',
        feeAmount: 0,
        feeCategory: null,
        feeCategoryId: null,
        description: form.description.trim() || undefined,
        updatedAt: Date.now(),
      };
    }

    const isRefund = form.type === 'expense' && entryKindOut === 'refund';
    const isTransfer = form.type === 'transaction';
    const feeOn = isTransfer && form.feeEnabled === 'true';
    const feeAmountNum = feeOn
      ? fromCentavos(toCentavos(parseFloat(form.feeAmount || '0')))
      : 0;
    const feeCategory =
      feeAmountNum > 0
        ? form.feeCategory?.trim() || DEFAULT_TRANSFER_FEE_CATEGORY
        : null;

    const categoryChanged = form.type !== tx.type || form.category !== tx.category;
    const resolvedCategoryId = resolveUnambiguousCategoryId(
      categories,
      form.category,
      form.type
    );
    const categoryId =
      resolvedCategoryId ?? (categoryChanged ? null : tx.categoryId ?? null);

    const feeChanged = feeCategory !== (tx.feeCategory ?? null) || feeAmountNum <= 0;
    const resolvedFeeCategoryId =
      feeAmountNum > 0 && feeCategory
        ? resolveUnambiguousCategoryId(categories, feeCategory, 'expense')
        : null;
    const feeCategoryId =
      feeAmountNum > 0
        ? resolvedFeeCategoryId ?? (feeChanged ? null : tx.feeCategoryId ?? null)
        : null;

    return {
      ...tx,
      amount: amountNum,
      date: form.date,
      type: form.type,
      entryKind: isRefund ? 'refund' : 'standard',
      category: form.category,
      categoryId,
      fromAccount: isRefund || form.type === 'income' ? null : form.fromAccount || null,
      toAccount: form.toAccount || null,
      feeAmount: isRefund ? 0 : feeAmountNum,
      feeCategory: isRefund ? null : feeCategory,
      feeCategoryId,
      description: form.description.trim() || undefined,
      updatedAt: Date.now(),
    };
  };

  // Validate and save
  const handleSave = async () => {
    if (!transaction && mode !== 'create') return;
    setError(null);

    const validationError = validateTransactionForm(form);
    if (validationError) {
      setError(validationError);
      return;
    }

    const amountNum = fromCentavos(toCentavos(parseFloat(form.amount)));
    setIsSubmitting(true);
    try {
      if (mode === 'create') {
        await addTransaction(buildCreatePayload(amountNum));
      } else {
        if (!transaction) return; // TS safety — guarded above for edit mode
        await updateTransaction(buildUpdatePayload(transaction, amountNum));
      }
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save transaction';
      setError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Save current entry and reset form for another (create mode only)
  const handleCreateAndNew = async () => {
    if (mode !== 'create') return;
    setError(null);

    const validationError = validateTransactionForm(form);
    if (validationError) {
      setError(validationError);
      return;
    }

    const amountNum = fromCentavos(toCentavos(parseFloat(form.amount)));
    setIsSubmitting(true);
    try {
      await addTransaction(buildCreatePayload(amountNum));
      setForm(createEmptyForm());
      setError(null);
      // Focus the first input after reset
      requestAnimationFrame(() => {
        const modal = modalRef.current;
        if (!modal) return;
        const firstFocusable = modal.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
        firstFocusable?.focus();
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save transaction';
      setError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Close on backdrop click (not on modal body click)
  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  if (!transaction && mode !== 'create') return null;

  return createPortal(
    <div
      key={transaction?.id ?? 'create-transaction-modal'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onClick={handleBackdropClick}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-transaction-heading"
        className="relative mx-4 w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6 shadow-xl"
      >
        {/* Close button (X) */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300"
        >
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>

        {/* Heading */}
        <h2
          id="edit-transaction-heading"
          className="mb-4 text-lg font-semibold text-zinc-900 dark:text-zinc-100"
        >
          {mode === 'create' ? 'Add Transaction' : 'Edit Transaction'}
        </h2>

        {/* Form fields */}
        <TransactionFormFields
          form={form}
          onFieldChange={updateField}
          error={error}
          categories={categories}
          accounts={accounts}
        />

        {/* Action buttons */}
        <div className="mt-4 flex items-center justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          {mode === 'create' && (
            <Button variant="secondary" isLoading={isSubmitting} onClick={handleCreateAndNew}>
              Create &amp; New
            </Button>
          )}
          <Button variant="primary" isLoading={isSubmitting} onClick={handleSave}>
            {mode === 'create' ? 'Add Transaction' : 'Save Changes'}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}
