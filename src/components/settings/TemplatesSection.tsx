// ============================================================
// TemplatesSection — Settings management for Quick Add templates
//
// Desktop (lg+): semantic table with reorder controls.
// Mobile/Tablet (<lg): stacked cards with >=44px action targets.
// Create/Edit uses a bounded modal; Delete uses ConfirmDialog with a
// verified-scope re-check before confirming.
// ============================================================

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { MaskedInput } from '@/components/common/MaskedInput';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useQuickAdd } from '@/context/QuickAddContext';
import { useDialogBehavior } from '@/hooks/useDialogBehavior';
import {
  getAccountPickerAccounts,
  getAccountPickerLabel,
} from '@/lib/account-types';
import { DEFAULT_TRANSFER_FEE_CATEGORY } from '@/lib/constants';
import { formatSignedPhp } from '@/lib/money';
import { getToday } from '@/lib/utils';
import {
  formatTemplateScheduleSummary,
  inspectTemplateReferences,
  templateToQuickAddForm,
  validateTransactionTemplate,
} from '@/lib/templates';
import {
  normalizeEntryKind,
  getFeeCategoryOptions,
  getTransactionTypeLabel,
} from '@/components/forms/TransactionFormFields';
import type {
  Account,
  Category,
  SemiMonthlyMode,
  TemplateCadence,
  TemplateEntryKind,
  TemplateSchedule,
  TransactionTemplate,
  TransactionType,
} from '@/types';

export interface TemplatesSectionProps {
  accounts: Account[];
  categories: Category[];
  templates: TransactionTemplate[];
  isLoading?: boolean;
  onAdd: (
    input: Omit<TransactionTemplate, 'id' | 'createdAt' | 'updatedAt' | 'sortOrder'> & {
      sortOrder?: number;
    },
  ) => Promise<TransactionTemplate>;
  onUpdate: (
    id: string,
    updates: Partial<Omit<TransactionTemplate, 'id' | 'createdAt'>>,
  ) => Promise<TransactionTemplate>;
  onDelete: (id: string) => Promise<void>;
  onMoveTo: (id: string, targetIndex: number) => Promise<void> | void;
}

function verifiedScopeMarker(
  authState: string,
  userId: string | null | undefined,
  authGeneration: number,
  isScopeVerified: boolean | undefined,
): string | null {
  if (!isScopeVerified) return null;
  return `${authState}\u0000${userId ?? ''}\u0000${authGeneration}`;
}

function typeLabel(type: TransactionType, entryKind: TemplateEntryKind): string {
  if (type === 'expense' && entryKind === 'refund') return 'Refund';
  return getTransactionTypeLabel(type);
}

const PRIMARY_BUTTON =
  'inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-3 py-2 text-xs font-semibold text-white transition-colors enabled:hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9';
const SECONDARY_BUTTON =
  'inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-xs font-semibold text-[var(--ink-secondary)] transition-colors enabled:hover:bg-[var(--surface-subtle)] enabled:hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9';
const DANGER_BUTTON =
  'inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-xs font-semibold text-[var(--semantic-danger)] transition-colors enabled:hover:bg-[var(--semantic-danger-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9';
const FIELD_CLASS =
  'min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus-visible:border-[var(--accent-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9';
const LABEL_CLASS = 'mb-1 block text-xs font-medium text-[var(--ink-muted)]';

function ReorderButtons({
  name,
  index,
  total,
  disabled,
  onMove,
}: {
  name: string;
  index: number;
  total: number;
  disabled?: boolean;
  onMove: (targetIndex: number) => void | Promise<void>;
}) {
  const baseClass =
    'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors enabled:hover:bg-[var(--surface-subtle)] enabled:hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:h-9 lg:w-9';
  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        data-testid="template-move-up"
        onClick={() => {
          void onMove(index - 1);
        }}
        disabled={disabled || index <= 0}
        aria-label={`Move ${name} up`}
        className={baseClass}
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.75l7.5-7.5 7.5 7.5" />
        </svg>
      </button>
      <button
        type="button"
        data-testid="template-move-down"
        onClick={() => {
          void onMove(index + 1);
        }}
        disabled={disabled || index >= total - 1}
        aria-label={`Move ${name} down`}
        className={baseClass}
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
        </svg>
      </button>
    </span>
  );
}

function brokenReferenceLabels(
  template: TransactionTemplate,
  accounts: readonly Account[],
  categories: readonly Category[],
): string[] {
  const info = inspectTemplateReferences(template, accounts, categories);
  const labels: string[] = [];
  const accountStates = [info.fromAccountState, info.toAccountState];
  if (accountStates.includes('archived')) labels.push('Account archived');
  if (accountStates.includes('missing')) labels.push('Account missing');
  if (info.categoryState === 'missing' || info.feeCategoryState === 'missing') {
    labels.push('Category missing');
  }
  return labels;
}

function brokenReferenceHint(warnings: readonly string[]): string {
  const hasAccountIssue = warnings.some(
    (warning) => warning === 'Account archived' || warning === 'Account missing',
  );
  const hasCategoryIssue = warnings.includes('Category missing');
  if (hasAccountIssue && hasCategoryIssue) {
    return 'Edit template to pick an active account or category.';
  }
  if (hasCategoryIssue) {
    return 'Edit template to pick an active category.';
  }
  return 'Edit template to pick an active account.';
}

interface EditorValues {
  name: string;
  type: TransactionType;
  entryKind: TemplateEntryKind;
  amount: string;
  category: string;
  fromAccount: string;
  toAccount: string;
  description: string;
  feeEnabled: boolean;
  feeAmount: string;
  feeCategory: string;
  scheduleEnabled: boolean;
  cadence: TemplateCadence;
  dayOfMonth: string;
  semiMonthlyDays: SemiMonthlyMode;
  anchorDate: string;
  active: boolean;
}

function createEditorValues(template: TransactionTemplate | null): EditorValues {
  if (!template) {
    return {
      name: '',
      type: 'expense',
      entryKind: 'standard',
      amount: '',
      category: '',
      fromAccount: '',
      toAccount: '',
      description: '',
      feeEnabled: false,
      feeAmount: '',
      feeCategory: DEFAULT_TRANSFER_FEE_CATEGORY,
      scheduleEnabled: false,
      cadence: 'monthly',
      dayOfMonth: '1',
      semiMonthlyDays: '15_and_last',
      anchorDate: getToday(),
      active: true,
    };
  }
  const schedule = template.schedule;
  return {
    name: template.name,
    type: template.type,
    entryKind: template.entryKind,
    amount: template.amount !== null ? String(template.amount) : '',
    category: template.category,
    fromAccount: template.fromAccount ?? '',
    toAccount: template.toAccount ?? '',
    description: template.description,
    feeEnabled: template.feeAmount > 0,
    feeAmount: template.feeAmount > 0 ? String(template.feeAmount) : '',
    feeCategory: template.feeCategory ?? DEFAULT_TRANSFER_FEE_CATEGORY,
    scheduleEnabled: schedule !== null,
    cadence: schedule?.cadence ?? 'monthly',
    dayOfMonth:
      schedule?.cadence === 'monthly'
        ? schedule.isLastDay
          ? 'last'
          : String(schedule.dayOfMonth ?? 1)
        : '1',
    semiMonthlyDays: schedule?.semiMonthlyDays ?? '15_and_last',
    anchorDate: schedule?.anchorDate ?? getToday(),
    active: schedule?.active ?? true,
  };
}

function TemplateEditorModal({
  template,
  accounts,
  categories,
  existingTemplates,
  isSaving,
  hideAmounts = false,
  onClose,
  onSave,
}: {
  template: TransactionTemplate | null;
  accounts: Account[];
  categories: Category[];
  existingTemplates: readonly TransactionTemplate[];
  isSaving: boolean;
  hideAmounts?: boolean;
  onClose: () => void;
  onSave: (
    payload: Omit<TransactionTemplate, 'id' | 'createdAt' | 'updatedAt' | 'sortOrder'>,
    id: string | null,
  ) => Promise<void>;
}) {
  const [values, setValues] = useState<EditorValues>(() => createEditorValues(template));
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const titleId = React.useId();

  const isBusy = isSaving || submitting;
  const patch = (next: Partial<EditorValues>) => {
    setError(null);
    setValues((prev) => ({ ...prev, ...next }));
  };

  useDialogBehavior(dialogRef, {
    isOpen: true,
    onClose,
    canClose: !isBusy,
    initialFocusRef: nameInputRef,
  });

  const entryKind = values.type === 'expense' ? values.entryKind : 'standard';
  const isRefund = values.type === 'expense' && entryKind === 'refund';
  const isStandardTransfer = values.type === 'transaction' && entryKind === 'standard';
  const preserveAccountIds = template
    ? [template.fromAccount, template.toAccount].filter((id): id is string => Boolean(id))
    : [];
  const pickerAccounts = getAccountPickerAccounts(accounts, preserveAccountIds);
  const activeAccountIds = new Set(
    accounts.filter((account) => account.archived !== true).map((account) => account.id),
  );
  const filteredCategories = categories.filter((category) => category.type === values.type);
  const categoryMissing =
    values.category.trim() !== '' &&
    !filteredCategories.some((category) => category.name === values.category);
  const feeCategoryOptions = getFeeCategoryOptions(categories, values.feeCategory);
  const anchorDayOptions = Array.from({ length: 31 }, (_, index) => index + 1);

  const showFromAccount = (values.type === 'expense' && !isRefund) || values.type === 'transaction';
  const showToAccount = values.type === 'income' || values.type === 'transaction' || isRefund;
  const toAccountLabel = isRefund ? 'Refund To Account' : 'To Account';

  const handleSave = async () => {
    if (isBusy) return;
    setError(null);

    const trimmedName = values.name.trim();
    if (!trimmedName) {
      setError('Template name is required.');
      nameInputRef.current?.focus();
      return;
    }
    if (!values.category.trim()) {
      setError('Please select a category.');
      return;
    }
    if (categoryMissing) {
      setError('Select an active category.');
      return;
    }
    if (showFromAccount) {
      if (!values.fromAccount) {
        setError('Please select a From Account.');
        return;
      }
      if (!activeAccountIds.has(values.fromAccount)) {
        setError('Select an active From Account.');
        return;
      }
    }
    if (showToAccount) {
      if (!values.toAccount) {
        setError(`Please select a ${toAccountLabel}.`);
        return;
      }
      if (!activeAccountIds.has(values.toAccount)) {
        setError(`Select an active ${toAccountLabel}.`);
        return;
      }
    }
    if (values.type === 'transaction' && values.fromAccount === values.toAccount) {
      setError('From Account and To Account must be different.');
      return;
    }

    let amount: number | null = null;
    if (values.amount.trim() !== '') {
      const parsed = Number(values.amount);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setError('Please enter a valid positive amount.');
        return;
      }
      amount = parsed;
    }

    let feeAmount = 0;
    if (isStandardTransfer && values.feeEnabled) {
      if (values.feeAmount.trim() !== '') {
        const parsedFee = Number(values.feeAmount);
        if (!Number.isFinite(parsedFee) || parsedFee < 0) {
          setError('Please enter a valid fee amount (0 or greater).');
          return;
        }
        feeAmount = parsedFee;
      }
    }

    let schedule: TemplateSchedule | null = null;
    if (values.scheduleEnabled) {
      if (!values.anchorDate) {
        setError('Please choose a schedule start date.');
        return;
      }
      if (values.cadence === 'monthly') {
        schedule = {
          cadence: 'monthly',
          dayOfMonth: values.dayOfMonth === 'last' ? null : Number(values.dayOfMonth),
          isLastDay: values.dayOfMonth === 'last',
          anchorDate: values.anchorDate,
          active: values.active,
        };
      } else if (values.cadence === 'semi_monthly') {
        schedule = {
          cadence: 'semi_monthly',
          semiMonthlyDays: values.semiMonthlyDays,
          anchorDate: values.anchorDate,
          active: values.active,
        };
      } else {
        schedule = {
          cadence: values.cadence,
          anchorDate: values.anchorDate,
          active: values.active,
        };
      }
    }

    const categoryId =
      categories.find(
        (category) => category.type === values.type && category.name === values.category,
      )?.id ?? null;
    const feeCategory =
      feeAmount > 0
        ? values.feeCategory.trim() || DEFAULT_TRANSFER_FEE_CATEGORY
        : null;
    const feeCategoryId =
      feeCategory !== null
        ? categories.find(
            (category) =>
              category.type === 'expense' && category.name === feeCategory,
          )?.id ?? null
        : null;

    const payload: Omit<
      TransactionTemplate,
      'id' | 'createdAt' | 'updatedAt' | 'sortOrder'
    > = {
      name: trimmedName,
      type: values.type,
      entryKind: isRefund ? 'refund' : 'standard',
      amount,
      category: values.category,
      categoryId,
      fromAccount:
        values.type === 'income' || isRefund
          ? null
          : values.fromAccount || null,
      toAccount:
        values.type === 'expense' && !isRefund
          ? null
          : values.toAccount || null,
      description: values.description.trim(),
      feeAmount: isRefund ? 0 : feeAmount,
      feeCategory: isRefund ? null : feeCategory,
      feeCategoryId: isRefund ? null : feeCategoryId,
      schedule,
    };

    const validationError = validateTransactionTemplate(
      { ...payload, id: template?.id ?? '' },
      existingTemplates,
    );
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitting(true);
    try {
      await onSave(payload, template?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save template.');
    } finally {
      setSubmitting(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      data-testid="template-editor-backdrop"
      className="fixed inset-0 z-[60] flex cursor-default items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="template-editor-modal"
        tabIndex={-1}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-xl focus:outline-none sm:rounded-2xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3 sm:px-5">
          <h2 id={titleId} className="text-base font-semibold text-[var(--ink-primary)]">
            {template ? 'Edit Template' : 'New Template'}
          </h2>
          <button
            type="button"
            onClick={() => {
              if (!isBusy) onClose();
            }}
            disabled={isBusy}
            aria-label="Close"
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:h-9 lg:w-9"
          >
            <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          <div>
            <label htmlFor="template-name-input" className={LABEL_CLASS}>
              Template Name
            </label>
            <input
              ref={nameInputRef}
              id="template-name-input"
              data-testid="template-name-input"
              type="text"
              maxLength={40}
              value={values.name}
              onChange={(e) => patch({ name: e.target.value })}
              placeholder="e.g. Morning Coffee…"
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <span className={LABEL_CLASS}>Type</span>
            <div
              role="group"
              aria-label="Template type"
              className="grid grid-cols-3 gap-2"
            >
              {(
                [
                  { value: 'expense', label: getTransactionTypeLabel('expense') },
                  { value: 'income', label: getTransactionTypeLabel('income') },
                  { value: 'transaction', label: getTransactionTypeLabel('transaction') },
                ] as const
              ).map((option) => {
                const selected = values.type === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      patch({
                        type: option.value,
                        entryKind: 'standard',
                        category: '',
                        fromAccount:
                          option.value === 'income'
                            ? ''
                            : option.value === 'transaction'
                              ? values.fromAccount
                              : values.fromAccount,
                        toAccount:
                          option.value === 'expense' ? '' : values.toAccount,
                        feeEnabled: option.value === 'transaction' ? values.feeEnabled : false,
                      });
                    }}
                    className={`min-h-11 rounded-lg px-2 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 ${
                      selected
                        ? 'bg-[var(--accent-primary)] text-white'
                        : 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          {values.type === 'expense' && (
            <label className="flex min-h-11 items-center gap-2 text-xs font-medium text-[var(--ink-secondary)]">
              <input
                type="checkbox"
                data-testid="template-refund-toggle"
                checked={isRefund}
                onChange={(e) => {
                  if (e.target.checked) {
                    patch({
                      entryKind: 'refund',
                      toAccount: values.toAccount || values.fromAccount,
                      fromAccount: '',
                      feeEnabled: false,
                    });
                  } else {
                    patch({
                      entryKind: 'standard',
                      fromAccount: values.fromAccount || values.toAccount,
                      toAccount: '',
                    });
                  }
                }}
                className="h-5 w-5 rounded border-[var(--border-hairline)] accent-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              />
              Refund / Reimbursement
            </label>
          )}

          <div>
            <label htmlFor="template-amount-input" className={LABEL_CLASS}>
              Default Amount (₱)
            </label>
            <MaskedInput
              masked={hideAmounts}
              id="template-amount-input"
              data-testid="template-amount-input"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              placeholder="Optional"
              value={values.amount}
              onChange={(e) => patch({ amount: e.target.value })}
              className={`${FIELD_CLASS} tabular-money`}
            />
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              Optional — always editable in Quick Add.
            </p>
          </div>

          <div>
            <label htmlFor="template-category-select" className={LABEL_CLASS}>
              Category
            </label>
            <select
              id="template-category-select"
              data-testid="template-category-select"
              value={values.category}
              onChange={(e) => patch({ category: e.target.value })}
              className={FIELD_CLASS}
            >
              <option value="">Select category</option>
              {categoryMissing && (
                <option value={values.category}>{values.category} (missing)</option>
              )}
              {filteredCategories.map((category) => (
                <option key={category.id} value={category.name}>
                  {category.name}
                </option>
              ))}
            </select>
            {categoryMissing && (
              <p role="alert" className="mt-1 text-xs font-medium text-[var(--semantic-warning)]">
                This category was removed. Pick an active category.
              </p>
            )}
          </div>

          {showFromAccount && (
            <div>
              <label htmlFor="template-from-account-select" className={LABEL_CLASS}>
                From Account
              </label>
              <select
                id="template-from-account-select"
                data-testid="template-from-account-select"
                value={values.fromAccount}
                onChange={(e) => patch({ fromAccount: e.target.value })}
                className={FIELD_CLASS}
              >
                <option value="">Select account</option>
                {pickerAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {getAccountPickerLabel(account)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {showToAccount && (
            <div>
              <label htmlFor="template-to-account-select" className={LABEL_CLASS}>
                {toAccountLabel}
              </label>
              <select
                id="template-to-account-select"
                data-testid="template-to-account-select"
                value={values.toAccount}
                onChange={(e) => patch({ toAccount: e.target.value })}
                className={FIELD_CLASS}
              >
                <option value="">Select account</option>
                {pickerAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {getAccountPickerLabel(account)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {isStandardTransfer && (
            <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/50 p-3">
              <label className="flex min-h-11 items-center gap-2 text-xs font-medium text-[var(--ink-secondary)]">
                <input
                  type="checkbox"
                  data-testid="template-fee-toggle"
                  checked={values.feeEnabled}
                  onChange={(e) => patch({ feeEnabled: e.target.checked })}
                  className="h-5 w-5 rounded border-[var(--border-hairline)] accent-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                />
                + Transfer Fee
              </label>
              {values.feeEnabled && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="template-fee-amount-input" className={LABEL_CLASS}>
                      Fee Amount (₱)
                    </label>
                    <MaskedInput
                      masked={hideAmounts}
                      id="template-fee-amount-input"
                      data-testid="template-fee-amount-input"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      placeholder="15"
                      value={values.feeAmount}
                      onChange={(e) => patch({ feeAmount: e.target.value })}
                      className={`${FIELD_CLASS} tabular-money`}
                    />
                  </div>
                  <div>
                    <label htmlFor="template-fee-category-select" className={LABEL_CLASS}>
                      Fee Category
                    </label>
                    <select
                      id="template-fee-category-select"
                      data-testid="template-fee-category-select"
                      value={values.feeCategory}
                      onChange={(e) => patch({ feeCategory: e.target.value })}
                      className={FIELD_CLASS}
                    >
                      {feeCategoryOptions.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <label htmlFor="template-description-input" className={LABEL_CLASS}>
              Default Note
            </label>
            <input
              id="template-description-input"
              data-testid="template-description-input"
              type="text"
              maxLength={160}
              value={values.description}
              onChange={(e) => patch({ description: e.target.value })}
              className={FIELD_CLASS}
            />
          </div>

          <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/50 p-3">
            <label className="flex min-h-11 items-center gap-2 text-xs font-medium text-[var(--ink-secondary)]">
              <input
                type="checkbox"
                data-testid="template-schedule-toggle"
                checked={values.scheduleEnabled}
                onChange={(e) => patch({ scheduleEnabled: e.target.checked })}
                className="h-5 w-5 rounded border-[var(--border-hairline)] accent-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              />
              Schedule / Reminder
            </label>
            {values.scheduleEnabled && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="template-cadence-select" className={LABEL_CLASS}>
                    Cadence
                  </label>
                  <select
                    id="template-cadence-select"
                    data-testid="template-cadence-select"
                    value={values.cadence}
                    onChange={(e) => patch({ cadence: e.target.value as TemplateCadence })}
                    className={FIELD_CLASS}
                  >
                    <option value="monthly">Monthly</option>
                    <option value="semi_monthly">Semi-monthly</option>
                    <option value="weekly">Weekly</option>
                    <option value="biweekly">Bi-weekly</option>
                  </select>
                </div>

                {values.cadence === 'monthly' && (
                  <div>
                    <label htmlFor="template-day-select" className={LABEL_CLASS}>
                      Day of Month
                    </label>
                    <select
                      id="template-day-select"
                      data-testid="template-day-select"
                      value={values.dayOfMonth}
                      onChange={(e) => patch({ dayOfMonth: e.target.value })}
                      className={FIELD_CLASS}
                    >
                      {anchorDayOptions.map((day) => (
                        <option key={day} value={String(day)}>
                          {day}
                        </option>
                      ))}
                      <option value="last">Last day of month</option>
                    </select>
                  </div>
                )}

                {values.cadence === 'semi_monthly' && (
                  <div>
                    <label htmlFor="template-semi-select" className={LABEL_CLASS}>
                      Pay Dates
                    </label>
                    <select
                      id="template-semi-select"
                      data-testid="template-semi-select"
                      value={values.semiMonthlyDays}
                      onChange={(e) => patch({ semiMonthlyDays: e.target.value as SemiMonthlyMode })}
                      className={FIELD_CLASS}
                    >
                      <option value="15_and_last">15th &amp; last day</option>
                      <option value="1_and_15">1st &amp; 15th</option>
                    </select>
                  </div>
                )}

                <div>
                  <label htmlFor="template-anchor-input" className={LABEL_CLASS}>
                    Start Date (Anchor)
                  </label>
                  <input
                    id="template-anchor-input"
                    data-testid="template-anchor-input"
                    type="date"
                    value={values.anchorDate}
                    onChange={(e) => patch({ anchorDate: e.target.value })}
                    className={FIELD_CLASS}
                  />
                </div>

                <label className="flex min-h-11 items-center gap-2 text-xs font-medium text-[var(--ink-secondary)]">
                  <input
                    type="checkbox"
                    data-testid="template-active-toggle"
                    checked={values.active}
                    onChange={(e) => patch({ active: e.target.checked })}
                    className="h-5 w-5 rounded border-[var(--border-hairline)] accent-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  />
                  Active (uncheck to pause reminders)
                </label>
                <p className="text-xs text-[var(--ink-muted)]">
                  Days 29–31 and Last day clamp to the end of shorter months
                  (for example, February 28).
                </p>
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg bg-semantic-danger-soft px-3 py-2 text-sm text-semantic-danger"
            >
              {error}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={() => {
              if (!isBusy) onClose();
            }}
            disabled={isBusy}
            className={SECONDARY_BUTTON}
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="btn-save-template-modal"
            disabled={isBusy}
            onClick={() => {
              void handleSave();
            }}
            className={PRIMARY_BUTTON}
          >
            {isBusy ? 'Saving…' : 'Save Template'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function TemplatesSection({
  accounts,
  categories,
  templates,
  isLoading = false,
  onAdd,
  onUpdate,
  onDelete,
  onMoveTo,
}: TemplatesSectionProps): React.JSX.Element {
  const { isScopeVerified, hideAmounts } = useTransactionContext();
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const { openQuickAdd } = useQuickAdd();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [modalState, setModalState] = useState<
    | { mode: 'create'; marker: string | null }
    | { mode: 'edit'; template: TransactionTemplate; marker: string | null }
    | null
  >(null);
  const [pendingDelete, setPendingDelete] = useState<{
    template: TransactionTemplate;
    marker: string | null;
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const readOnly = !isScopeVerified;
  const currentMarker = verifiedScopeMarker(
    authState,
    user?.id ?? null,
    authGeneration,
    isScopeVerified,
  );
  const currentMarkerRef = useRef<string | null>(currentMarker);
  useEffect(() => {
    currentMarkerRef.current = currentMarker;
  }, [currentMarker]);
  const [prevMarker, setPrevMarker] = useState<string | null>(currentMarker);
  if (prevMarker !== currentMarker) {
    setPrevMarker(currentMarker);
    setModalState(null);
    setPendingDelete(null);
    setIsSaving(false);
    setIsDeleting(false);
    setActionError(null);
    setStatusMessage(null);
  }

  const handleUseTemplate = useCallback(
    (template: TransactionTemplate) => {
      const { form: resolved } = templateToQuickAddForm(
        template,
        getToday(),
        accounts,
        categories,
      );
      openQuickAdd({
        templateId: template.id,
        type: resolved.type,
        amount: resolved.amount || undefined,
        date: getToday(),
        category: resolved.category,
        fromAccount: resolved.fromAccount || undefined,
        toAccount: resolved.toAccount || undefined,
        description: resolved.description,
        entryKind: normalizeEntryKind(resolved.entryKind),
        feeAmount:
          resolved.feeEnabled === 'true' ? resolved.feeAmount || undefined : undefined,
        feeCategory: resolved.feeCategory,
      });
    },
    [accounts, categories, openQuickAdd],
  );

  const handleMove = useCallback(
    async (id: string, targetIndex: number) => {
      if (readOnly) return;
      const startedMarker = currentMarker;
      setActionError(null);
      try {
        await onMoveTo(id, targetIndex);
      } catch (err) {
        if (currentMarkerRef.current === startedMarker) {
          setActionError(err instanceof Error ? err.message : 'Failed to reorder templates.');
        }
      }
    },
    [currentMarker, onMoveTo, readOnly],
  );

  const handleEditorSave = useCallback(
    async (
      payload: Omit<TransactionTemplate, 'id' | 'createdAt' | 'updatedAt' | 'sortOrder'>,
      id: string | null,
      openedMarker: string | null,
    ) => {
      if (
        readOnly ||
        openedMarker === null ||
        openedMarker !== currentMarker
      ) {
        setModalState(null);
        setActionError('Local data is locked to another account.');
        throw new Error('Local data is locked to another account.');
      }
      setIsSaving(true);
      try {
        if (id) {
          const updated = await onUpdate(id, payload);
          if (currentMarkerRef.current === openedMarker) {
            setStatusMessage(`Updated template “${updated.name}”.`);
            setModalState(null);
          }
        } else {
          const created = await onAdd(payload);
          if (currentMarkerRef.current === openedMarker) {
            setStatusMessage(`Saved template “${created.name}”.`);
            setModalState(null);
          }
        }
      } finally {
        if (currentMarkerRef.current === openedMarker) {
          setIsSaving(false);
        }
      }
    },
    [currentMarker, onAdd, onUpdate, readOnly],
  );

  const requestDelete = (template: TransactionTemplate) => {
    if (readOnly) return;
    setActionError(null);
    setPendingDelete({ template, marker: currentMarker });
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    if (
      pendingDelete.marker === null ||
      pendingDelete.marker !== currentMarker ||
      readOnly
    ) {
      setPendingDelete(null);
      setActionError('Local data is locked to another account.');
      return;
    }
    const deletingLast = templates.length <= 1;
    const name = pendingDelete.template.name;
    const templateId = pendingDelete.template.id;
    const pendingMarker = pendingDelete.marker;
    setIsDeleting(true);
    try {
      await onDelete(templateId);
      if (currentMarkerRef.current === pendingMarker) {
        setPendingDelete(null);
        setStatusMessage(`Deleted template “${name}”.`);
        if (deletingLast) {
          setTimeout(() => headingRef.current?.focus(), 0);
        }
      }
    } catch (err) {
      if (currentMarkerRef.current === pendingMarker) {
        setPendingDelete(null);
        setActionError(err instanceof Error ? err.message : 'Failed to delete template.');
      }
    } finally {
      if (currentMarkerRef.current === pendingMarker) {
        setIsDeleting(false);
      }
    }
  };

  const emptyState = templates.length === 0 && !isLoading;
  const statusRegion = (
    <p
      role="status"
      aria-live="polite"
      className="sr-only"
      data-testid="templates-status"
    >
      {statusMessage ?? ''}
    </p>
  );

  return (
    <section
      aria-labelledby="settings-templates-heading"
      data-testid="templates-section"
      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6"
    >
      {statusRegion}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              ref={headingRef}
              id="settings-templates-heading"
              tabIndex={-1}
              className="text-base font-semibold text-[var(--ink-primary)] focus:outline-none"
            >
              Templates
            </h2>
            <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ink-secondary)]">
              {templates.length}
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--ink-secondary)]">
            Prefill Quick Add in one tap for frequent expenses, transfers, or paydays.
          </p>
        </div>
        <button
          type="button"
          data-testid="btn-new-template"
          disabled={readOnly}
          onClick={() => {
            if (readOnly) return;
            setActionError(null);
            setModalState({ mode: 'create', marker: currentMarker });
          }}
          className={PRIMARY_BUTTON}
        >
          + New Template
        </button>
      </div>

      {readOnly && (
        <p
          data-testid="templates-readonly-banner"
          className="mt-3 rounded-lg bg-[var(--semantic-warning-soft)] px-3 py-2 text-xs font-medium text-[var(--semantic-warning)]"
        >
          Read-only: local data is locked to another account.
        </p>
      )}

      {actionError && (
        <div
          role="alert"
          className="mt-3 rounded-lg bg-semantic-danger-soft px-3 py-2 text-sm text-semantic-danger"
        >
          {actionError}
        </div>
      )}

      {emptyState ? (
        <div className="mt-6 rounded-xl border border-dashed border-[var(--border-hairline)] px-4 py-8 text-center">
          <h3 className="text-base font-semibold text-[var(--ink-primary)]">
            No templates yet
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[var(--ink-secondary)]">
            Save frequent expenses, transfers, or paydays to prefill Quick Add in
            one tap.
          </p>
          <button
            type="button"
            data-testid="btn-new-template-empty"
            disabled={readOnly}
            onClick={() => {
              if (readOnly) return;
              setActionError(null);
              setModalState({ mode: 'create', marker: currentMarker });
            }}
            className={`${PRIMARY_BUTTON} mt-4`}
          >
            + New Template
          </button>
        </div>
      ) : templates.length > 0 ? (
        <>
          {/* ── Desktop semantic table (lg+) ── */}
          <div className="mt-4 hidden min-w-0 overflow-x-auto lg:block">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Quick Add transaction templates</caption>
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-xs uppercase text-[var(--ink-muted)]">
                  <th scope="col" className="py-2 pr-1 text-left font-medium">
                    <span className="sr-only">Reorder</span>
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">Name</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Type</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Accounts &amp; Category</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Amount</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Schedule</th>
                  <th scope="col" className="whitespace-nowrap py-2 pl-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {templates.map((template, index) => {
                  const reference = inspectTemplateReferences(
                    template,
                    accounts,
                    categories,
                  );
                  const warnings = brokenReferenceLabels(template, accounts, categories);
                  const sourceAccount = template.fromAccount
                    ? accounts.find((account) => account.id === template.fromAccount)?.name
                    : null;
                  const targetAccount = template.toAccount
                    ? accounts.find((account) => account.id === template.toAccount)?.name
                    : null;
                  const accountParts = [sourceAccount, targetAccount].filter(Boolean);
                  return (
                    <tr
                      key={template.id}
                      data-testid={`template-row-${template.id}`}
                      className="border-b border-[var(--border-hairline)] text-[var(--ink-primary)] last:border-0"
                    >
                      <td className="py-2 pr-1 text-[var(--ink-muted)]">
                        <ReorderButtons
                          name={template.name}
                          index={index}
                          total={templates.length}
                          disabled={readOnly}
                          onMove={(targetIndex) => handleMove(template.id, targetIndex)}
                        />
                      </td>
                      <td className="max-w-[16rem] py-2 pr-3">
                        <div className="break-words font-medium">{template.name}</div>
                        {template.description.trim() !== '' && (
                          <div className="break-words text-xs text-[var(--ink-muted)]">
                            {template.description}
                          </div>
                        )}
                        {warnings.length > 0 && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {warnings.map((warning) => (
                              <span
                                key={warning}
                                className="rounded-full bg-[var(--semantic-warning-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--semantic-warning)]"
                              >
                                {warning}
                              </span>
                            ))}
                            <span className="text-xs text-[var(--semantic-warning)]">
                              {brokenReferenceHint(warnings)}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                            {typeLabel(template.type, template.entryKind)}
                          </span>
                          {template.feeAmount > 0 && (
                            <span className="tabular-money rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                              Fee {formatSignedPhp(template.feeAmount, { hideAmounts })}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 pr-3">
                        <div className="min-w-0">
                          <div className="break-words text-xs text-[var(--ink-secondary)]">
                            {[reference.resolvedCategoryName, ...accountParts]
                              .filter((part) => part && part.trim() !== '')
                              .join(' · ') || '—'}
                          </div>
                        </div>
                      </td>
                      <td className="tabular-money whitespace-nowrap py-2 pr-3 text-right">
                        {template.amount === null
                          ? 'Variable'
                          : formatSignedPhp(template.amount, { hideAmounts })}
                      </td>
                      <td className="py-2 pr-3 text-xs text-[var(--ink-secondary)]">
                        {formatTemplateScheduleSummary(template.schedule)}
                      </td>
                      <td className="whitespace-nowrap py-2 pl-2">
                        <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => handleUseTemplate(template)}
                            className={`${SECONDARY_BUTTON} whitespace-nowrap lg:px-2`}
                          >
                            Use in Quick Add
                          </button>
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => {
                              if (readOnly) return;
                              setActionError(null);
                              setModalState({ mode: 'edit', template, marker: currentMarker });
                            }}
                            className={`${SECONDARY_BUTTON} whitespace-nowrap lg:px-2`}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => requestDelete(template)}
                            className={`${DANGER_BUTTON} whitespace-nowrap lg:px-2`}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* ── Mobile / tablet stacked cards (<lg) ── */}
          <div className="mt-4 space-y-2 lg:hidden">
            {templates.map((template, index) => {
              const reference = inspectTemplateReferences(template, accounts, categories);
              const warnings = brokenReferenceLabels(template, accounts, categories);
              const sourceAccount = template.fromAccount
                ? accounts.find((account) => account.id === template.fromAccount)?.name
                : null;
              const targetAccount = template.toAccount
                ? accounts.find((account) => account.id === template.toAccount)?.name
                : null;
              return (
                <article
                  key={template.id}
                  data-testid={`template-card-${template.id}`}
                  className="passbook-card p-3 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h3 className="break-words text-sm font-semibold text-[var(--ink-primary)]">
                        {template.name}
                      </h3>
                      {template.description.trim() !== '' && (
                        <p className="mt-0.5 break-words text-xs text-[var(--ink-secondary)]">
                          {template.description}
                        </p>
                      )}
                    </div>
                    <span className="tabular-money shrink-0 whitespace-nowrap text-sm font-semibold text-[var(--ink-primary)]">
                      {template.amount === null
                        ? 'Variable'
                        : formatSignedPhp(template.amount, { hideAmounts })}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                      {typeLabel(template.type, template.entryKind)}
                    </span>
                    {template.feeAmount > 0 && (
                      <span className="tabular-money rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                        Fee {formatSignedPhp(template.feeAmount, { hideAmounts })}
                      </span>
                    )}
                    <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                      {formatTemplateScheduleSummary(template.schedule)}
                    </span>
                  </div>

                  <p className="mt-2 break-words text-xs text-[var(--ink-secondary)]">
                    {[reference.resolvedCategoryName, sourceAccount, targetAccount]
                      .filter((part) => part && part.trim() !== '')
                      .join(' · ') || '—'}
                  </p>

                  {warnings.length > 0 && (
                    <div className="mt-2 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {warnings.map((warning) => (
                          <span
                            key={warning}
                            className="rounded-full bg-[var(--semantic-warning-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--semantic-warning)]"
                          >
                            {warning}
                          </span>
                        ))}
                      </div>
                      <p className="text-xs text-[var(--semantic-warning)]">
                        {brokenReferenceHint(warnings)}
                      </p>
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => handleUseTemplate(template)}
                      className={SECONDARY_BUTTON}
                    >
                      Use in Quick Add
                    </button>
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => {
                        if (readOnly) return;
                        setActionError(null);
                        setModalState({ mode: 'edit', template, marker: currentMarker });
                      }}
                      className={SECONDARY_BUTTON}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={readOnly || index <= 0}
                      aria-label={`Move ${template.name} up`}
                      onClick={() => {
                        void handleMove(template.id, index - 1);
                      }}
                      className={SECONDARY_BUTTON}
                    >
                      Move up
                    </button>
                    <button
                      type="button"
                      disabled={readOnly || index >= templates.length - 1}
                      aria-label={`Move ${template.name} down`}
                      onClick={() => {
                        void handleMove(template.id, index + 1);
                      }}
                      className={SECONDARY_BUTTON}
                    >
                      Move down
                    </button>
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => requestDelete(template)}
                      className={DANGER_BUTTON}
                    >
                      Delete
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      ) : null}

      {modalState && (
        <TemplateEditorModal
          key={`${modalState.marker ?? 'locked'}:${
            modalState.mode === 'edit' ? modalState.template.id : 'new'
          }`}
          template={modalState.mode === 'edit' ? modalState.template : null}
          accounts={accounts}
          categories={categories}
          existingTemplates={templates}
          isSaving={isSaving}
          hideAmounts={hideAmounts}
          onClose={() => {
            if (!isSaving) setModalState(null);
          }}
          onSave={(payload, id) =>
            handleEditorSave(payload, id, modalState.marker)
          }
        />
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={
          pendingDelete
            ? `Delete template “${pendingDelete.template.name}”?`
            : 'Delete template?'
        }
        description="This removes the Quick Add shortcut. Past transactions created from this template will not be affected."
        confirmLabel="Delete Template"
        variant="danger"
        isLoading={isDeleting}
        onConfirm={confirmDelete}
        onCancel={() => {
          if (!isDeleting) setPendingDelete(null);
        }}
      />
    </section>
  );
}
