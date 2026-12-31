// ============================================================
// TransactionFormFields - Shared field grid for add/edit forms
// Renders the 2-column grid of Input/Dropdown fields with
// conditional account visibility, Phase 3 refund / transfer fee
// controls, reconciliation adjustment badge, and error display.
// ============================================================

'use client';

import React from 'react';
import { Input } from '@/components/common/Input';
import { Dropdown } from '@/components/common/Dropdown';
import { DEFAULT_TRANSFER_FEE_CATEGORY } from '@/lib/constants';
import {
  getAccountPickerAccounts,
  getAccountPickerLabel,
} from '@/lib/account-types';
import { formatSignedPhp, fromCentavos, toCentavos } from '@/lib/money';
import type { TransactionEntryKind, TransactionType, Category, Account } from '@/types';

// ============================================================
// Form state type (shared between QuickAddSheet and EditTransactionModal)
// ============================================================

export interface FormState {
  amount: string;
  date: string;
  type: TransactionType;
  category: string;
  fromAccount: string;
  toAccount: string;
  description: string;
  /** Phase 3 entry kind: 'standard' | 'refund' | 'reconciliation_adjustment'. */
  entryKind?: string;
  /** Atomic transfer fee amount as user-entered text. */
  feeAmount?: string;
  /** Transfer fee expense category label. */
  feeCategory?: string;
  /** 'true' when the + Fee chip is enabled on a standard transfer. */
  feeEnabled?: string;
}

// ============================================================
// Props
// ============================================================

interface TransactionFormFieldsProps {
  form: FormState;
  onFieldChange: (field: keyof FormState, value: string) => void;
  error: string | null;
  categories: Category[];
  accounts: Account[];
  /** Archived account ids preserved for the current record (edit mode only). */
  preserveAccountIds?: readonly string[];
  /** Masks read-only computed previews while leaving inputs editable. */
  hideAmounts?: boolean;
}

// ============================================================
// Constants & shared helpers
// ============================================================

export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  expense: 'Expense',
  income: 'Income',
  transaction: 'Transfer',
};

/** Visible entry-surface transaction-type label (Expense / Income / Transfer). */
export function getTransactionTypeLabel(type: TransactionType): string {
  return TRANSACTION_TYPE_LABELS[type] ?? TRANSACTION_TYPE_LABELS.transaction;
}

const TYPE_OPTIONS = [
  { value: 'expense', label: TRANSACTION_TYPE_LABELS.expense },
  { value: 'income', label: TRANSACTION_TYPE_LABELS.income },
  { value: 'transaction', label: TRANSACTION_TYPE_LABELS.transaction },
];

export const REFUND_HELPER_HINT =
  "Credits this account (or lowers card owed) and reduces this category's spending without inflating income";

export function normalizeEntryKind(
  value: string | null | undefined
): TransactionEntryKind {
  if (value === 'refund' || value === 'reconciliation_adjustment') return value;
  return 'standard';
}

/** Expense category options for the fee selector, always defaulting to Bank Fees. */
export function getFeeCategoryOptions(
  categories: Pick<Category, 'name' | 'type'>[],
  currentFeeCategory?: string | null
): string[] {
  const names = [DEFAULT_TRANSFER_FEE_CATEGORY];
  for (const category of categories) {
    if (category.type === 'expense' && !names.includes(category.name)) {
      names.push(category.name);
    }
  }
  const current = currentFeeCategory?.trim();
  if (current && !names.includes(current)) {
    names.push(current);
  }
  return names;
}

/** Build the live "Total deducted..." preview line using centavo math. */
export function formatTransferFeePreview(params: {
  amount: number;
  feeAmount: number;
  fromAccountName: string;
  toAccountName: string;
  hideAmounts?: boolean;
}): string {
  const amountC = toCentavos(params.amount);
  const feeC = toCentavos(params.feeAmount);
  const total = fromCentavos(amountC + feeC);
  const amount = fromCentavos(amountC);
  const fee = fromCentavos(feeC);
  const fmt = (value: number) =>
    formatSignedPhp(value, { hideAmounts: params.hideAmounts });
  return `Total deducted from ${params.fromAccountName}: ${fmt(total)} · ${params.toAccountName} receives: ${fmt(amount)} · Fee expense: ${fmt(fee)}`;
}

// ============================================================
// Shared validation — used by QuickAddSheet and EditTransactionModal
// ============================================================

export type TransactionFormField =
  | 'amount'
  | 'date'
  | 'category'
  | 'fromAccount'
  | 'toAccount'
  | 'refundToAccount'
  | 'feeAmount'
  | 'bothAccounts'
  | 'sameAccount';

export interface TransactionFormValidationError {
  message: string;
  field: TransactionFormField;
}

/** Returns a structured field-aware error if the form is invalid, or null if OK. */
export function validateTransactionFormWithField(
  form: FormState
): TransactionFormValidationError | null {
  const amountNum = parseFloat(form.amount);
  if (isNaN(amountNum) || amountNum <= 0) {
    return { message: 'Please enter a valid positive amount.', field: 'amount' };
  }
  if (!form.date) return { message: 'Please select a date.', field: 'date' };
  if (!form.category) return { message: 'Please select a category.', field: 'category' };

  const entryKind = normalizeEntryKind(form.entryKind);

  // Reconciliation adjustments keep their original account/type invariants;
  // only amount, date, and description are edited.
  if (entryKind === 'reconciliation_adjustment') {
    return null;
  }

  if (form.type === 'income') {
    if (!form.toAccount) {
      return {
        message: 'Please select a destination account (To Account).',
        field: 'toAccount',
      };
    }
  } else if (form.type === 'expense') {
    if (entryKind === 'refund') {
      if (!form.toAccount) {
        return {
          message: 'Please select a refund destination account (Refund To Account).',
          field: 'refundToAccount',
        };
      }
    } else if (!form.fromAccount) {
      return {
        message: 'Please select a source account (From Account).',
        field: 'fromAccount',
      };
    }
  } else if (form.type === 'transaction') {
    if (!form.fromAccount || !form.toAccount) {
      return {
        message: 'Please select both From Account and To Account.',
        field: 'bothAccounts',
      };
    }
    if (form.fromAccount === form.toAccount) {
      return {
        message: 'From Account and To Account must be different.',
        field: 'sameAccount',
      };
    }

    if (form.feeEnabled === 'true') {
      const rawFee = (form.feeAmount ?? '').trim();
      const feeNum = rawFee === '' ? NaN : parseFloat(rawFee);
      if (!Number.isFinite(feeNum) || feeNum < 0) {
        return {
          message: 'Please enter a valid fee amount (0 or greater).',
          field: 'feeAmount',
        };
      }
    }
  }

  return null;
}

/** Returns an error string if the form is invalid, or null if OK. */
export function validateTransactionForm(form: FormState): string | null {
  return validateTransactionFormWithField(form)?.message ?? null;
}

// ============================================================
// TransactionFormFields Component
// ============================================================

export function TransactionFormFields({
  form,
  onFieldChange,
  error,
  categories,
  accounts,
  preserveAccountIds = [],
  hideAmounts = false,
}: TransactionFormFieldsProps) {
  const entryKind = normalizeEntryKind(form.entryKind);
  const isReconciliation = entryKind === 'reconciliation_adjustment';
  const isRefund = form.type === 'expense' && entryKind === 'refund';
  const isStandardTransfer =
    form.type === 'transaction' && entryKind === 'standard';
  const feeEnabled = isStandardTransfer && form.feeEnabled === 'true';

  // Compute category options filtered by current type
  const categoryOptions = categories
    .filter((c) => c.type === form.type)
    .map((c) => ({ value: c.name, label: c.name }));

  const accountOptions = getAccountPickerAccounts(
    accounts,
    preserveAccountIds
  ).map((a) => ({
    value: a.id,
    label: getAccountPickerLabel(a),
  }));

  const feeCategoryOptions = getFeeCategoryOptions(categories, form.feeCategory).map((name) => ({
    value: name,
    label: name,
  }));
  const feeCategoryValue =
    (form.feeCategory ?? '').trim() || DEFAULT_TRANSFER_FEE_CATEGORY;

  // Conditional account field visibility
  const showFromAccount =
    !isReconciliation &&
    !isRefund &&
    (form.type === 'expense' || form.type === 'transaction');

  // Refund entries use a single destination selector ("Refund To Account").
  // Savings moves are transfers now; keep tolerant rendering for legacy
  // expense rows that already carry a toAccount value.
  const showToAccount =
    !isReconciliation &&
    (form.type === 'income' ||
      form.type === 'transaction' ||
      isRefund ||
      (form.type === 'expense' && !isRefund && form.toAccount !== ''));

  const feeAmountNum = parseFloat(form.feeAmount ?? '');
  const amountNum = parseFloat(form.amount);
  const showFeePreview =
    feeEnabled &&
    Number.isFinite(amountNum) &&
    amountNum > 0 &&
    Number.isFinite(feeAmountNum) &&
    feeAmountNum >= 0;
  const fromAccountName =
    accounts.find((a) => a.id === form.fromAccount)?.name ?? 'From Account';
  const toAccountName =
    accounts.find((a) => a.id === form.toAccount)?.name ?? 'To Account';

  return (
    <>
      {isReconciliation && (
        <div
          data-testid="reconciliation-adjustment-badge"
          className="mb-4 rounded-lg bg-semantic-warning-soft px-3.5 py-2.5 text-xs font-semibold text-semantic-warning"
        >
          Reconciliation Adjustment (excluded from monthly budgets &amp; spending)
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {/* Amount */}
        <Input
          label="Amount"
          type="number"
          step="0.01"
          min="0"
          placeholder="0.00"
          value={form.amount}
          onChange={(e) => onFieldChange('amount', e.target.value)}
          leading={<span>₱</span>}
          masked={hideAmounts}
          required
        />

        {/* Date */}
        <Input
          label="Date"
          type="date"
          value={form.date}
          onChange={(e) => onFieldChange('date', e.target.value)}
          required
        />

        {!isReconciliation && (
          <>
            {/* Type */}
            <Dropdown
              label="Type"
              options={TYPE_OPTIONS}
              value={form.type}
              onChange={(e) => onFieldChange('type', e.target.value as TransactionType)}
            />

            {/* Category */}
            <Dropdown
              label="Category"
              options={categoryOptions}
              value={form.category}
              onChange={(e) => onFieldChange('category', e.target.value)}
            />

            {/* Refund / Reimbursement toggle (expense only) */}
            {form.type === 'expense' && (
              <div className="sm:col-span-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="toggle-refund-mode"
                    aria-pressed={isRefund}
                    onClick={() =>
                      onFieldChange('entryKind', isRefund ? 'standard' : 'refund')
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]/40 ${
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
                  <p className="mt-1.5 text-xs text-[var(--ink-muted)]">
                    {REFUND_HELPER_HINT}
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {/* Refund To Account — only destination, credits the selected account */}
        {isRefund && (
          <Dropdown
            label="Refund To Account"
            options={accountOptions}
            value={form.toAccount}
            onChange={(e) => onFieldChange('toAccount', e.target.value)}
            placeholder="Select refund destination account"
          />
        )}

        {/* From Account — shown for standard expense and transaction */}
        {showFromAccount && (
          <Dropdown
            label="From Account"
            options={accountOptions}
            value={form.fromAccount}
            onChange={(e) => onFieldChange('fromAccount', e.target.value)}
            placeholder={
              form.type === 'expense' ? 'Select source account' : 'Select account'
            }
          />
        )}

        {/* To Account — shown for income, transaction, or legacy expense with destination */}
        {showToAccount && !isRefund && (
          <Dropdown
            label="To Account"
            options={accountOptions}
            value={form.toAccount}
            onChange={(e) => onFieldChange('toAccount', e.target.value)}
            placeholder={
              form.type === 'income'
                ? 'Select destination account'
                : 'Select account'
            }
          />
        )}

        {/* + Fee chip on standard transfers */}
        {isStandardTransfer && (
          <div className="sm:col-span-2 space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/50 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="toggle-transfer-fee"
                aria-pressed={feeEnabled}
                onClick={() =>
                  onFieldChange('feeEnabled', feeEnabled ? 'false' : 'true')
                }
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]/40 ${
                  feeEnabled
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] ring-1 ring-inset ring-[var(--accent-ring)]/30'
                    : 'bg-[var(--surface-card)] text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)] hover:text-[var(--ink-primary)]'
                }`}
              >
                + Fee
              </button>
              <span className="text-xs text-[var(--ink-muted)]">
                Add a transfer fee &middot; Recorded together with this transfer
              </span>
            </div>

            {feeEnabled && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Input
                      id="transaction-form-fee-amount"
                      label="Fee Amount (₱)"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="15"
                      value={form.feeAmount ?? ''}
                      onChange={(e) => onFieldChange('feeAmount', e.target.value)}
                      leading={<span>₱</span>}
                      masked={hideAmounts}
                      data-testid="input-transfer-fee"
                    />
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onFieldChange('feeAmount', '15')}
                        className="rounded-full bg-[var(--surface-card)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)] hover:text-[var(--ink-primary)]"
                      >
                        ₱15 <span className="text-xs text-[var(--ink-muted)]">InstaPay</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onFieldChange('feeAmount', '25')}
                        className="rounded-full bg-[var(--surface-card)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--border-hairline)] hover:text-[var(--ink-primary)]"
                      >
                        ₱25
                      </button>
                    </div>
                  </div>

                  <Dropdown
                    id="transaction-form-fee-category"
                    label="Fee Category"
                    options={feeCategoryOptions}
                    value={feeCategoryValue}
                    onChange={(e) => onFieldChange('feeCategory', e.target.value)}
                    data-testid="select-fee-category"
                  />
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
                      hideAmounts,
                    })}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Description */}
        <Input
          label="Description (optional)"
          type="text"
          placeholder="Add a note..."
          value={form.description}
          onChange={(e) => onFieldChange('description', e.target.value)}
        />
      </div>

      {/* Error message */}
      {error && (
        <div
          role="alert"
          className="mt-3 rounded-lg bg-semantic-danger-soft p-3 text-sm text-semantic-danger"
        >
          {error}
        </div>
      )}
    </>
  );
}
