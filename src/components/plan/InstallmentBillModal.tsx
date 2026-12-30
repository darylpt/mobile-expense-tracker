// ============================================================
// InstallmentBillModal — Create / edit an installment bill
//
// Accessible dialog (role="dialog", aria-modal, Escape closes) for a
// Credit Card / BNPL / Loan installment bill. Validates through
// validateInstallmentBill() from @/lib/payout-plan before saving.
// ============================================================

'use client';

import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ACCOUNT_TYPE_LABELS,
  getAccountPickerLabel,
  isArchivedAccount,
  isLiabilityAccount,
} from '@/lib/account-types';
import { formatSignedPhp } from '@/lib/money';
import { validateInstallmentBill } from '@/lib/payout-plan';
import { getToday } from '@/lib/utils';
import type { Account, InstallmentBill } from '@/types';
import { useDialogBehavior } from '@/hooks/useDialogBehavior';
import { MaskedInput } from '@/components/common/MaskedInput';

export interface InstallmentBillModalProps {
  open: boolean;
  /** Existing bill for edit mode, or null for create mode. */
  bill: InstallmentBill | null;
  accounts: Account[];
  hideAmounts?: boolean;
  onClose: () => void;
  onSave: (
    bill: Omit<InstallmentBill, 'id' | 'createdAt' | 'updatedAt'>,
  ) => Promise<unknown>;
}

function getAccountTypeLabel(account: Account): string {
  if (account.accountType && ACCOUNT_TYPE_LABELS[account.accountType]) {
    return ACCOUNT_TYPE_LABELS[account.accountType];
  }
  if (account.accountClass === 'liability') return 'Liability';
  return 'Other';
}

function getAutoBillingDay(account: Account | undefined): number | null {
  if (!account) return null;
  const candidate = account.statementDay ?? account.paymentDueDay ?? null;
  if (
    typeof candidate === 'number' &&
    Number.isInteger(candidate) &&
    candidate >= 1 &&
    candidate <= 28
  ) {
    return candidate;
  }
  return null;
}

const inputClass =
  'min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm lg:min-h-9 text-[var(--ink-primary)] outline-none transition-colors placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-ring)]';

const labelClass = 'text-xs font-semibold uppercase tracking-wide ink-secondary';

export function InstallmentBillModal({
  open,
  bill,
  accounts,
  hideAmounts = false,
  onClose,
  onSave,
}: InstallmentBillModalProps): React.JSX.Element | null {
  const activeAccounts = useMemo(
    () => accounts.filter((account) => !isArchivedAccount(account)),
    [accounts],
  );
  const activeLiabilityAccounts = useMemo(
    () => activeAccounts.filter((account) => isLiabilityAccount(account)),
    [activeAccounts],
  );
  const availableLiabilityAccounts = useMemo(() => {
    if (!bill) return activeLiabilityAccounts;
    const billAccount = accounts.find((account) => account.id === bill.accountId);
    if (!billAccount) return activeLiabilityAccounts;
    if (activeLiabilityAccounts.some((account) => account.id === billAccount.id)) {
      return activeLiabilityAccounts;
    }
    return [...activeLiabilityAccounts, billAccount];
  }, [accounts, activeLiabilityAccounts, bill]);
  const hasLiabilityAccounts = availableLiabilityAccounts.length > 0;
  const selectableAccounts = hasLiabilityAccounts
    ? availableLiabilityAccounts
    : activeAccounts;

  const initialAccountId = useMemo(() => {
    if (bill) return bill.accountId;
    return selectableAccounts[0]?.id ?? '';
  }, [bill, selectableAccounts]);

  const initialAccount = useMemo(
    () => selectableAccounts.find((account) => account.id === initialAccountId),
    [selectableAccounts, initialAccountId],
  );

  const [accountId, setAccountId] = useState<string>(initialAccountId);
  const [billingDay, setBillingDay] = useState<string>(() => {
    if (bill) return String(bill.billingDay);
    const autoDay = getAutoBillingDay(initialAccount);
    return autoDay !== null ? String(autoDay) : '';
  });
  const [purchaseDate, setPurchaseDate] = useState<string>(
    bill?.purchaseDate ?? getToday(),
  );
  const [product, setProduct] = useState<string>(bill?.product ?? '');
  const [monthlyBill, setMonthlyBill] = useState<string>(
    bill ? String(bill.monthlyBill) : '',
  );
  const [totalAmount, setTotalAmount] = useState<string>(
    bill?.totalAmount !== undefined && bill?.totalAmount !== null
      ? String(bill.totalAmount)
      : '',
  );
  const [paidTerms, setPaidTerms] = useState<string>(
    bill ? String(bill.paidTerms) : '0',
  );
  const [totalTerms, setTotalTerms] = useState<string>(
    bill?.totalTerms !== undefined && bill?.totalTerms !== null
      ? String(bill.totalTerms)
      : '',
  );
  const [sharedSplitRatio, setSharedSplitRatio] = useState<string>(
    bill ? String(bill.sharedSplitRatio) : '1',
  );
  const [active, setActive] = useState<boolean>(bill?.active ?? true);
  const [notes, setNotes] = useState<string>(bill?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const accountSelectRef = useRef<HTMLSelectElement>(null);

  useDialogBehavior(dialogRef, {
    isOpen: open,
    onClose,
    canClose: !isSubmitting,
    initialFocusRef: accountSelectRef,
  });

  if (!open) return null;

  const selectedAccount = selectableAccounts.find(
    (account) => account.id === accountId,
  );

  const numericRatio =
    sharedSplitRatio.trim() === '' ? NaN : Number(sharedSplitRatio);
  const isPresetFull = numericRatio === 1;
  const isPresetHalf = numericRatio === 0.5;

  const parsedTotalAmountPreview =
    totalAmount.trim() === '' ? null : Number(totalAmount);
  const parsedTotalTermsPreview =
    totalTerms.trim() === '' ? null : Number(totalTerms);
  const canPreviewMonthly =
    parsedTotalAmountPreview !== null &&
    parsedTotalTermsPreview !== null &&
    Number.isFinite(parsedTotalAmountPreview) &&
    parsedTotalAmountPreview >= 0 &&
    Number.isInteger(parsedTotalTermsPreview) &&
    parsedTotalTermsPreview >= 1;
  const previewMonthly = canPreviewMonthly
    ? parsedTotalAmountPreview / parsedTotalTermsPreview
    : null;

  const handleAccountChange = (nextAccountId: string) => {
    setAccountId(nextAccountId);
    // Auto-populate billingDay from the selected account only when creating.
    if (!bill) {
      const nextAccount = selectableAccounts.find(
        (account) => account.id === nextAccountId,
      );
      const autoDay = getAutoBillingDay(nextAccount);
      if (autoDay !== null) setBillingDay(String(autoDay));
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    setError(null);

    const parsedBillingDay =
      billingDay.trim() === '' ? NaN : Number(billingDay);
    const parsedMonthlyBill =
      monthlyBill.trim() === '' ? NaN : Number(monthlyBill);
    const parsedTotalAmount =
      totalAmount.trim() === '' ? null : Number(totalAmount);
    const parsedPaidTerms = paidTerms.trim() === '' ? 0 : Number(paidTerms);
    const parsedTotalTerms =
      totalTerms.trim() === '' ? null : Number(totalTerms);
    const parsedRatio =
      sharedSplitRatio.trim() === '' ? NaN : Number(sharedSplitRatio);

    const payload: Omit<InstallmentBill, 'id' | 'createdAt' | 'updatedAt'> = {
      accountId,
      billingDay: parsedBillingDay,
      purchaseDate,
      product: product.trim(),
      totalAmount: parsedTotalAmount,
      paidTerms: parsedPaidTerms,
      totalTerms: parsedTotalTerms,
      monthlyBill: parsedMonthlyBill,
      sharedSplitRatio: parsedRatio,
      active,
      notes: notes.trim() === '' ? null : notes.trim(),
    };

    const validationError = validateInstallmentBill(payload);
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsSubmitting(true);
    try {
      await onSave(payload);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to save installment bill.',
      );
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="installment-bill-modal-title"
        tabIndex={-1}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--surface-card)] shadow-xl outline-none sm:rounded-2xl"
      >
        <form onSubmit={handleSubmit} noValidate className="space-y-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2
                id="installment-bill-modal-title"
                className="text-base font-semibold ink-primary"
              >
                {bill ? 'Edit Installment Bill' : 'Add Installment Bill'}
              </h2>
              <p className="mt-0.5 text-xs ink-muted">
                Link a credit card, BNPL, or loan bill to a liability account.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!isSubmitting) onClose();
              }}
              disabled={isSubmitting}
              aria-label="Close"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="h-5 w-5"
              >
                <path
                  fillRule="evenodd"
                  d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                  clipRule="evenodd"
                />
              </svg>
            </button>
          </div>

          {/* Liability Account */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="installment-bill-account" className={labelClass}>
                Liability Account
              </label>
              {selectedAccount && (
                <span
                  data-testid="selected-account-type-pill"
                  className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent-text)]"
                >
                  {getAccountTypeLabel(selectedAccount)}
                </span>
              )}
            </div>
            <select
              ref={accountSelectRef}
              id="installment-bill-account"
              value={accountId}
              onChange={(event) => handleAccountChange(event.target.value)}
              className={inputClass}
            >
              {selectableAccounts.length === 0 && (
                <option value="">No accounts available</option>
              )}
              {selectableAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {getAccountPickerLabel(account)} — {getAccountTypeLabel(account)}
                </option>
              ))}
            </select>
            {!hasLiabilityAccounts && (
              <p
                data-testid="modal-no-liability-note"
                className="rounded-lg bg-[var(--semantic-warning-soft)] px-3 py-2 text-xs text-semantic-warning"
              >
                No liability accounts yet — showing all accounts as a fallback.{' '}
                <Link
                  href="/settings"
                  className="rounded font-semibold underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                >
                  Add a Credit Card, BNPL, or Loan in Settings
                </Link>
                .
              </p>
            )}
          </div>

          {/* Billing Day + Purchase Date */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="installment-bill-billing-day" className={labelClass}>
                Billing Day
              </label>
              <input
                id="installment-bill-billing-day"
                type="number"
                min={1}
                max={28}
                step={1}
                inputMode="numeric"
                placeholder="Day 1–28"
                value={billingDay}
                onChange={(event) => setBillingDay(event.target.value)}
                className={`${inputClass} tabular-money`}
              />
              <p className="text-xs ink-muted">
                Day of month 1–28 (e.g. 5 for &ldquo;Every 5th&rdquo;).
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="installment-bill-purchase-date" className={labelClass}>
                Purchase Date
              </label>
              <input
                id="installment-bill-purchase-date"
                type="date"
                value={purchaseDate}
                onChange={(event) => setPurchaseDate(event.target.value)}
                className={`${inputClass} tabular-money`}
              />
            </div>
          </div>

          {/* Product */}
          <div className="space-y-1.5">
            <label htmlFor="installment-bill-product" className={labelClass}>
              Product / Description
            </label>
            <input
              id="installment-bill-product"
              type="text"
              placeholder="e.g. Phone 0% Installment, SPayLater Groceries"
              value={product}
              onChange={(event) => setProduct(event.target.value)}
              className={inputClass}
            />
          </div>

          {/* Monthly bill + Total amount */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="installment-bill-monthly" className={labelClass}>
                Monthly Bill (₱)
              </label>
              <MaskedInput
                masked={hideAmounts}
                id="installment-bill-monthly"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                placeholder="0.00"
                value={monthlyBill}
                onChange={(event) => setMonthlyBill(event.target.value)}
                className={`${inputClass} tabular-money`}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="installment-bill-total-amount" className={labelClass}>
                Total Amount (₱)
              </label>
              <MaskedInput
                masked={hideAmounts}
                id="installment-bill-total-amount"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                placeholder="Optional"
                value={totalAmount}
                onChange={(event) => setTotalAmount(event.target.value)}
                className={`${inputClass} tabular-money`}
              />
            </div>
          </div>

          {previewMonthly !== null && (
            <div
              data-testid="installment-monthly-preview"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-subtle)] px-3 py-2 text-xs ink-secondary"
            >
              <span>
                Total preview:{' '}
                <span className="tabular-money ink-primary">
                  {formatSignedPhp(parsedTotalAmountPreview ?? 0, { hideAmounts })}
                </span>{' '}
                ÷ {parsedTotalTermsPreview} terms ≈{' '}
                <span className="tabular-money font-semibold text-[var(--ink-primary)]">
                  {formatSignedPhp(previewMonthly, { hideAmounts })}
                </span>
                /month
              </span>
              <button
                type="button"
                onClick={() =>
                  setMonthlyBill(
                    String(Math.round(previewMonthly * 100) / 100),
                  )
                }
                className="inline-flex min-h-11 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1 text-xs font-semibold ink-secondary hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
              >
                Use monthly amount
              </button>
            </div>
          )}

          {/* Paid terms + Total terms */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="installment-bill-paid-terms" className={labelClass}>
                Paid Terms
              </label>
              <input
                id="installment-bill-paid-terms"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={paidTerms}
                onChange={(event) => setPaidTerms(event.target.value)}
                className={`${inputClass} tabular-money`}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="installment-bill-total-terms" className={labelClass}>
                Total Terms
              </label>
              <input
                id="installment-bill-total-terms"
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                placeholder="Blank for recurring"
                value={totalTerms}
                onChange={(event) => setTotalTerms(event.target.value)}
                className={`${inputClass} tabular-money`}
              />
            </div>
          </div>

          {/* Household share ratio */}
          <fieldset className="space-y-2">
            <legend className={labelClass}>Household Share Ratio</legend>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={isPresetFull}
                onClick={() => setSharedSplitRatio('1')}
                className={`inline-flex min-h-11 items-center justify-center rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 ${
                  isPresetFull
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--surface-card)] ink-secondary hover:text-[var(--ink-primary)]'
                }`}
              >
                100% (Full)
              </button>
              <button
                type="button"
                aria-pressed={isPresetHalf}
                onClick={() => setSharedSplitRatio('0.5')}
                className={`inline-flex min-h-11 items-center justify-center rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 ${
                  isPresetHalf
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--surface-card)] ink-secondary hover:text-[var(--ink-primary)]'
                }`}
              >
                50% (Half)
              </button>
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="installment-bill-custom-ratio"
                  className="text-xs ink-muted"
                >
                  Custom ratio
                </label>
                <input
                  id="installment-bill-custom-ratio"
                  type="number"
                  min={0.01}
                  max={1}
                  step={0.01}
                  value={sharedSplitRatio}
                  onChange={(event) =>
                    setSharedSplitRatio(event.target.value)
                  }
                  className="tabular-money min-h-11 w-20 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1.5 text-xs text-[var(--ink-primary)] outline-none focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-ring)] lg:min-h-9"
                />
              </div>
            </div>
            <p className="text-xs ink-muted">
              1.0 = full household share, 0.5 = 50/50 split (0.01–1.0).
            </p>
          </fieldset>

          {/* Notes */}
          <div className="space-y-1.5">
            <label htmlFor="installment-bill-notes" className={labelClass}>
              Notes
            </label>
            <textarea
              id="installment-bill-notes"
              rows={2}
              placeholder="Optional notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              className={inputClass}
            />
          </div>

          {/* Active */}
          <label
            className={`flex min-h-11 items-center gap-2 text-sm text-[var(--ink-secondary)] transition-colors ${
              isSubmitting
                ? 'cursor-not-allowed opacity-60'
                : 'cursor-pointer hover:text-[var(--ink-primary)]'
            }`}
          >
            <input
              id="installment-bill-active"
              type="checkbox"
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
              disabled={isSubmitting}
              className="h-5 w-5 rounded border-[var(--border-hairline)] accent-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-50"
            />
            Active
          </label>

          {error && (
            <div
              role="alert"
              data-testid="installment-bill-modal-error"
              className="rounded-lg bg-[var(--semantic-danger-soft)] px-3 py-2 text-xs font-medium text-semantic-danger"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm font-medium ink-secondary hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:opacity-50 lg:min-h-9"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-9"
            >
              {isSubmitting
                ? 'Saving…'
                : bill
                  ? 'Save Changes'
                  : 'Add Bill'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
