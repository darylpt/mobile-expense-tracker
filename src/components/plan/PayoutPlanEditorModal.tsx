// ============================================================
// PayoutPlanEditorModal — Create / edit a rolling PayoutPlan
//
// Accessible dialog (role="dialog", aria-modal, Escape to close)
// with dynamic income sources, account-grouped bill allocations
// (fixed amount or linked CC/BNPL installment ÷4), auto-split
// savings targets and validation via validatePayoutPlan().
// ============================================================

'use client';

import React, { useMemo, useRef, useState } from 'react';
import type { Account, PayoutAllocationItem, PayoutPlan } from '@/types';
import {
  getAccountPickerLabel,
  isArchivedAccount,
  isLiabilityAccount,
} from '@/lib/account-types';
import { validatePayoutPlan } from '@/lib/payout-plan';
import type { InstallmentBillsSummary } from '@/lib/payout-plan';
import { getToday } from '@/lib/utils';
import { useDialogBehavior } from '@/hooks/useDialogBehavior';
import { MaskedInput } from '@/components/common/MaskedInput';

export interface PayoutPlanEditorModalProps {
  isOpen: boolean;
  plan?: PayoutPlan | null;
  accounts: Account[];
  installmentSummary?: InstallmentBillsSummary;
  readOnly?: boolean;
  hideAmounts?: boolean;
  onClose: () => void;
  onSubmit: (
    draft: Omit<PayoutPlan, 'id' | 'createdAt' | 'updatedAt'>,
  ) => Promise<unknown> | void;
}

interface IncomeDraft {
  id: string;
  label: string;
  amount: string;
}

interface AllocationDraft {
  id: string;
  label: string;
  accountId: string;
  amount: string;
  linkedInstallmentAccountId: string;
  fractionLabel: string;
  dueDay: string;
  includeInTransferChecklist: boolean;
  checked: boolean;
}

interface SavingsDraft {
  id: string;
  accountId: string;
  label: string;
  pct: string;
  checked: boolean;
}

interface EditorState {
  payoutDate: string;
  label: string;
  transferAccountId: string;
  notes: string;
  income: IncomeDraft[];
  allocations: AllocationDraft[];
  savings: SavingsDraft[];
}

function createRowId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `row-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function buildInitialState(plan?: PayoutPlan | null): EditorState {
  if (!plan) {
    return {
      payoutDate: getToday(),
      label: '',
      transferAccountId: '',
      notes: '',
      income: [{ id: createRowId(), label: '', amount: '' }],
      allocations: [
        {
          id: createRowId(),
          label: '',
          accountId: '',
          amount: '',
          linkedInstallmentAccountId: '',
          fractionLabel: '',
          dueDay: '',
          includeInTransferChecklist: false,
          checked: false,
        },
      ],
      savings: [],
    };
  }

  return {
    payoutDate: plan.payoutDate,
    label: plan.label ?? '',
    transferAccountId: plan.transferChecklistAccountId ?? '',
    notes: plan.notes ?? '',
    income: (plan.incomeSources ?? []).map((source) => ({
      id: source.id,
      label: source.label ?? '',
      amount: source.amount ? String(source.amount) : '',
    })),
    allocations: (plan.allocations ?? []).map((item) => ({
      id: item.id,
      label: item.label ?? '',
      accountId: item.accountId ?? '',
      amount: item.linkedInstallmentAccountId
        ? ''
        : item.amount
          ? String(item.amount)
          : '',
      linkedInstallmentAccountId: item.linkedInstallmentAccountId ?? '',
      fractionLabel: item.fractionLabel ?? '',
      dueDay:
        item.dueDay !== undefined && item.dueDay !== null
          ? String(item.dueDay)
          : '',
      includeInTransferChecklist: item.includeInTransferChecklist === true,
      checked: item.checked === true,
    })),
    savings: (plan.savingsSplits ?? []).map((split) => ({
      id: split.id,
      accountId: split.accountId ?? '',
      label: split.label ?? '',
      pct: split.pct !== undefined && split.pct !== null ? String(split.pct) : '',
      checked: split.checked === true,
    })),
  };
}

const FIELD_CLASS =
  'min-h-11 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1.5 text-sm lg:min-h-9 text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-50';

const SECTION_LABEL_CLASS =
  'text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]';

const ADD_BUTTON_CLASS =
  'inline-flex min-h-11 items-center justify-center gap-1 rounded-md border border-dashed border-[var(--border-hairline)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-9';

const REMOVE_BUTTON_CLASS =
  'inline-flex min-h-11 shrink-0 items-center justify-center rounded-md px-2 py-1.5 text-xs font-semibold text-[var(--ink-muted)] transition-colors hover:bg-[var(--semantic-danger-soft)] hover:text-[var(--semantic-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-9';

export function PayoutPlanEditorModal({
  isOpen,
  plan,
  accounts,
  installmentSummary,
  readOnly = false,
  hideAmounts = false,
  onClose,
  onSubmit,
}: PayoutPlanEditorModalProps): React.JSX.Element | null {
  const [initial] = useState<EditorState>(() => buildInitialState(plan));
  const [payoutDate, setPayoutDate] = useState(initial.payoutDate);
  const [label, setLabel] = useState(initial.label);
  const [transferAccountId, setTransferAccountId] = useState(initial.transferAccountId);
  const [notes, setNotes] = useState(initial.notes);
  const [income, setIncome] = useState<IncomeDraft[]>(initial.income);
  const [allocations, setAllocations] = useState<AllocationDraft[]>(
    initial.allocations,
  );
  const [savings, setSavings] = useState<SavingsDraft[]>(initial.savings);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);

  // Re-sync when the modal is reopened or the edited plan identity changes
  // (render-time reset, mirroring the scope-key pattern used across hooks).
  const formKey = `${isOpen ? 'open' : 'closed'}:${plan?.id ?? 'new'}`;
  const [loadedFormKey, setLoadedFormKey] = useState(formKey);
  if (loadedFormKey !== formKey) {
    setLoadedFormKey(formKey);
    const next = buildInitialState(plan);
    setPayoutDate(next.payoutDate);
    setLabel(next.label);
    setTransferAccountId(next.transferAccountId);
    setNotes(next.notes);
    setIncome(next.income);
    setAllocations(next.allocations);
    setSavings(next.savings);
    setErrors([]);
    setSaving(false);
  }

  useDialogBehavior(dialogRef, {
    isOpen,
    onClose,
    canClose: !saving,
    initialFocusRef: dateInputRef,
  });

  const assetAccounts = useMemo(() => {
    return accounts
      .filter(
        (account) => !isLiabilityAccount(account) && !isArchivedAccount(account)
      )
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }, [accounts]);

  const liabilityAccounts = useMemo(() => {
    const activeIds = new Set<string>();
    for (const group of installmentSummary?.byAccount ?? []) {
      if (group.activeBills.length > 0) activeIds.add(group.accountId);
    }
    return accounts
      .filter(
        (account) => isLiabilityAccount(account) && !isArchivedAccount(account)
      )
      .sort((a, b) => {
        const activeDiff =
          Number(activeIds.has(b.id)) - Number(activeIds.has(a.id));
        if (activeDiff !== 0) return activeDiff;
        return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      });
  }, [accounts, installmentSummary]);

  const savingsFirstAccounts = useMemo(() => {
    const rank = (account: Account) =>
      account.accountType === 'savings' || account.accountType === 'investment'
        ? 0
        : 1;
    return accounts
      .filter((account) => !isArchivedAccount(account))
      .sort((a, b) => {
        const diff = rank(a) - rank(b);
        if (diff !== 0) return diff;
        return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      });
  }, [accounts]);

  const preserveSelectedAccount = (
    list: Account[],
    selectedId: string,
  ): Account[] => {
    if (!selectedId || list.some((account) => account.id === selectedId)) {
      return list;
    }
    const selected = accounts.find((account) => account.id === selectedId);
    return selected ? [...list, selected] : list;
  };

  const transferAccountOptions = preserveSelectedAccount(
    assetAccounts,
    transferAccountId,
  );

  const savingsPctTotal = useMemo(() => {
    let total = 0;
    for (const row of savings) {
      const parsed = Number(row.pct);
      if (row.pct.trim() !== '' && Number.isFinite(parsed)) total += parsed;
    }
    return total;
  }, [savings]);

  if (!isOpen) return null;

  const updateIncome = (id: string, patch: Partial<IncomeDraft>) => {
    setIncome((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const updateAllocation = (id: string, patch: Partial<AllocationDraft>) => {
    setAllocations((prev) =>
      prev.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  };

  const updateSavings = (id: string, patch: Partial<SavingsDraft>) => {
    setSavings((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const addIncomeRow = () => {
    setIncome((prev) => [...prev, { id: createRowId(), label: '', amount: '' }]);
  };

  const addAllocationRow = () => {
    setAllocations((prev) => [
      ...prev,
      {
        id: createRowId(),
        label: '',
        accountId: '',
        amount: '',
        linkedInstallmentAccountId: '',
        fractionLabel: '',
        dueDay: '',
        includeInTransferChecklist: false,
        checked: false,
      },
    ]);
  };

  const addSavingsRow = () => {
    setSavings((prev) => [
      ...prev,
      { id: createRowId(), accountId: '', label: '', pct: '', checked: false },
    ]);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || readOnly) return;

    const nextErrors: string[] = [];

    const dateEmpty = payoutDate.trim() === '';
    if (dateEmpty) nextErrors.push('Payout date is required.');

    const parseAmount = (raw: string, fieldLabel: string): number => {
      const trimmed = raw.trim();
      if (trimmed === '') return 0;
      const value = Number(trimmed);
      if (!Number.isFinite(value) || value < 0) {
        nextErrors.push(`${fieldLabel} must be a non-negative number.`);
        return 0;
      }
      return value;
    };

    const parsedIncome = income
      .filter((row) => row.label.trim() !== '' || row.amount.trim() !== '')
      .map((row) => ({
        id: row.id,
        label: row.label.trim(),
        amount: parseAmount(row.amount, 'Income source amount'),
      }));

    const parsedAllocations: PayoutAllocationItem[] = allocations
      .filter(
        (row) =>
          row.label.trim() !== '' ||
          row.amount.trim() !== '' ||
          row.accountId !== '' ||
          row.linkedInstallmentAccountId !== '' ||
          row.fractionLabel.trim() !== '' ||
          row.dueDay.trim() !== '' ||
          row.includeInTransferChecklist,
      )
      .map((row) => {
        const isLinked = row.linkedInstallmentAccountId !== '';
        const amount = isLinked
          ? 0
          : parseAmount(row.amount, 'Allocation amount');
        let dueDay: number | null = null;
        if (row.dueDay.trim() !== '') {
          const parsedDue = Number(row.dueDay);
          if (!Number.isInteger(parsedDue) || parsedDue < 1 || parsedDue > 28) {
            nextErrors.push('Due day must be an integer between 1 and 28.');
          } else {
            dueDay = parsedDue;
          }
        }
        return {
          id: row.id,
          label: row.label.trim(),
          accountId: row.accountId || null,
          amount,
          fractionLabel: row.fractionLabel.trim() || null,
          dueDay,
          checked: row.checked,
          includeInTransferChecklist: row.includeInTransferChecklist,
          linkedInstallmentAccountId: isLinked
            ? row.linkedInstallmentAccountId
            : null,
        };
      });

    const parsedSavings = savings
      .filter(
        (row) =>
          row.accountId !== '' ||
          row.label.trim() !== '' ||
          row.pct.trim() !== '',
      )
      .map((row) => {
        let pct = 0;
        if (row.pct.trim() !== '') {
          const value = Number(row.pct);
          if (!Number.isFinite(value) || value < 0 || value > 100) {
            nextErrors.push(
              'Savings split percentages must be finite numbers between 0 and 100.',
            );
          } else {
            pct = value;
          }
        }
        return {
          id: row.id,
          accountId: row.accountId || null,
          label: row.label.trim() || null,
          pct,
          checked: row.checked,
        };
      });

    const draft: Omit<PayoutPlan, 'id' | 'createdAt' | 'updatedAt'> = {
      payoutDate: payoutDate.trim(),
      label: label.trim() || null,
      incomeSources: parsedIncome,
      allocations: parsedAllocations,
      savingsSplits: parsedSavings,
      transferChecklistAccountId: transferAccountId || null,
      notes: notes.trim() || null,
    };

    const validationError = validatePayoutPlan(draft);
    if (
      validationError &&
      !(dateEmpty && validationError.startsWith('Payout date'))
    ) {
      nextErrors.push(validationError);
    }

    if (nextErrors.length > 0) {
      setErrors(Array.from(new Set(nextErrors)));
      return;
    }

    setErrors([]);
    setSaving(true);
    try {
      await onSubmit(draft);
      setSaving(false);
      onClose();
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to save payout plan. Please try again.';
      setErrors([message]);
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/40 p-3 sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="payout-editor-title"
        data-testid="payout-editor-modal"
        tabIndex={-1}
        className="passbook-card flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden shadow-xl outline-none"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-4 sm:px-6">
          <div>
            <h2
              id="payout-editor-title"
              className="text-base font-semibold text-[var(--ink-primary)]"
            >
              {plan ? 'Edit Payout Plan' : 'New Payout Plan'}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
              Map paycheck sources, account-grouped bills and savings splits for this payout cycle.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close payout editor"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-50"
            disabled={saving}
            onClick={onClose}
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

        <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div
            data-testid="payout-editor-scroll-body"
            className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6"
          >
            {readOnly && (
              <p className="rounded-lg bg-[var(--semantic-warning-soft)] px-3 py-2 text-xs font-medium text-[var(--semantic-warning)]">
                Read-only: local data is locked to another account.
              </p>
            )}

          {/* ── Cycle metadata ── */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="payout-plan-date"
                className="text-sm font-medium text-[var(--ink-primary)]"
              >
                Payout Date
              </label>
              <input
                ref={dateInputRef}
                id="payout-plan-date"
                data-testid="payout-date-input"
                type="date"
                aria-label="Payout date"
                value={payoutDate}
                onChange={(event) => setPayoutDate(event.target.value)}
                disabled={readOnly || saving}
                className={`${FIELD_CLASS} tabular-money`}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="payout-plan-label"
                className="text-sm font-medium text-[var(--ink-primary)]"
              >
                Label <span className="text-xs text-[var(--ink-muted)]">(optional)</span>
              </label>
              <input
                id="payout-plan-label"
                data-testid="payout-label-input"
                type="text"
                aria-label="Payout label"
                placeholder="e.g. Dec 15 Payout"
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                disabled={readOnly || saving}
                className={FIELD_CLASS}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="payout-plan-transfer-account"
                className="text-sm font-medium text-[var(--ink-primary)]"
              >
                Transfer Checklist Target Account{' '}
                <span className="text-xs text-[var(--ink-muted)]">(optional)</span>
              </label>
              <select
                id="payout-plan-transfer-account"
                data-testid="payout-transfer-account-select"
                aria-label="Transfer checklist target account"
                value={transferAccountId}
                onChange={(event) => setTransferAccountId(event.target.value)}
                disabled={readOnly || saving}
                className={FIELD_CLASS}
              >
                <option value="">None</option>
                {transferAccountOptions.map((account) => (
                  <option key={account.id} value={account.id}>
                    {getAccountPickerLabel(account)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label
                htmlFor="payout-plan-notes"
                className="text-sm font-medium text-[var(--ink-primary)]"
              >
                Notes <span className="text-xs text-[var(--ink-muted)]">(optional)</span>
              </label>
              <textarea
                id="payout-plan-notes"
                data-testid="payout-notes-input"
                aria-label="Notes"
                rows={2}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                disabled={readOnly || saving}
                className={FIELD_CLASS}
              />
            </div>
          </div>

          {/* ── Income Sources ── */}
          <section aria-label="Income Sources" className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className={SECTION_LABEL_CLASS}>Income Sources</h3>
            </div>
            {income.map((row, index) => (
              <div key={row.id} className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <input
                    type="text"
                    data-testid={`income-label-${index}`}
                    aria-label={`Income source label ${index + 1}`}
                    placeholder="Label (e.g. Salary)"
                    value={row.label}
                    onChange={(event) =>
                      updateIncome(row.id, { label: event.target.value })
                    }
                    disabled={readOnly || saving}
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="w-32 sm:w-40">
                  <MaskedInput
                    masked={hideAmounts}
                    type="number"
                    step="any"
                    data-testid={`income-amount-${index}`}
                    aria-label={`Income source amount ${index + 1}`}
                    placeholder="0.00"
                    value={row.amount}
                    onChange={(event) =>
                      updateIncome(row.id, { amount: event.target.value })
                    }
                    disabled={readOnly || saving}
                    className={`${FIELD_CLASS} tabular-money text-right`}
                  />
                </div>
                <button
                  type="button"
                  data-testid={`btn-remove-income-${index}`}
                  aria-label={`Remove income source ${index + 1}`}
                  className={REMOVE_BUTTON_CLASS}
                  disabled={readOnly || saving}
                  onClick={() =>
                    setIncome((prev) => prev.filter((item) => item.id !== row.id))
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              data-testid="btn-add-income"
              className={ADD_BUTTON_CLASS}
              disabled={readOnly || saving}
              onClick={addIncomeRow}
            >
              + Add Income Source
            </button>
          </section>

          {/* ── Bill Allocations ── */}
          <section aria-label="Bill Allocations" className="space-y-3">
            <h3 className={SECTION_LABEL_CLASS}>Bill Allocations</h3>
            {allocations.map((row, index) => {
              const isLinked = row.linkedInstallmentAccountId !== '';
              const selectedAllocationAccount = row.accountId
                ? accounts.find((account) => account.id === row.accountId)
                : undefined;
              const allocationAssetOptions =
                selectedAllocationAccount &&
                !isLiabilityAccount(selectedAllocationAccount)
                  ? preserveSelectedAccount(assetAccounts, row.accountId)
                  : assetAccounts;
              const allocationLiabilityOptions =
                selectedAllocationAccount &&
                isLiabilityAccount(selectedAllocationAccount)
                  ? preserveSelectedAccount(liabilityAccounts, row.accountId)
                  : liabilityAccounts;
              return (
                <div
                  key={row.id}
                  data-testid={`allocation-row-${index}`}
                  className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-2.5"
                >
                  <div className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <input
                        type="text"
                        data-testid={`allocation-label-${index}`}
                        aria-label={`Allocation label ${index + 1}`}
                        placeholder="Bill label (e.g. Rent)"
                        value={row.label}
                        onChange={(event) =>
                          updateAllocation(row.id, { label: event.target.value })
                        }
                        disabled={readOnly || saving}
                        className={FIELD_CLASS}
                      />
                    </div>
                    <button
                      type="button"
                      data-testid={`btn-remove-allocation-${index}`}
                      aria-label={`Remove allocation ${index + 1}`}
                      className={REMOVE_BUTTON_CLASS}
                      disabled={readOnly || saving}
                      onClick={() =>
                        setAllocations((prev) =>
                          prev.filter((item) => item.id !== row.id),
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    <select
                      data-testid={`allocation-account-${index}`}
                      aria-label={`Allocation account ${index + 1}`}
                      value={row.accountId}
                      onChange={(event) =>
                        updateAllocation(row.id, { accountId: event.target.value })
                      }
                      disabled={readOnly || saving}
                      className={FIELD_CLASS}
                    >
                      <option value="">Unassigned</option>
                      {row.accountId &&
                        !accounts.some((account) => account.id === row.accountId) && (
                          <option value={row.accountId}>
                            Unknown account ({row.accountId})
                          </option>
                        )}
                      <optgroup label="Assets">
                        {allocationAssetOptions.map((account) => (
                          <option key={account.id} value={account.id}>
                            {getAccountPickerLabel(account)}
                          </option>
                        ))}
                      </optgroup>
                      {allocationLiabilityOptions.length > 0 && (
                        <optgroup label="Credit Cards / Liabilities">
                          {allocationLiabilityOptions.map((account) => (
                            <option key={account.id} value={account.id}>
                              {getAccountPickerLabel(account)}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>

                    <MaskedInput
                      masked={hideAmounts}
                      type="number"
                      step="any"
                      data-testid={`allocation-amount-${index}`}
                      aria-label={`Allocation amount ${index + 1}`}
                      placeholder={isLinked ? 'Auto (÷4)' : '0.00'}
                      value={row.amount}
                      onChange={(event) =>
                        updateAllocation(row.id, { amount: event.target.value })
                      }
                      disabled={readOnly || saving || isLinked}
                      className={`${FIELD_CLASS} tabular-money text-right`}
                    />

                    <select
                      data-testid={`allocation-link-${index}`}
                      aria-label={`Link to liability installments (÷4) ${index + 1}`}
                      value={row.linkedInstallmentAccountId}
                      onChange={(event) =>
                        updateAllocation(row.id, {
                          linkedInstallmentAccountId: event.target.value,
                        })
                      }
                      disabled={readOnly || saving}
                      className={FIELD_CLASS}
                    >
                      <option value="">Fixed amount</option>
                      {preserveSelectedAccount(
                        liabilityAccounts,
                        row.linkedInstallmentAccountId
                      ).map((account) => (
                        <option key={account.id} value={account.id}>
                          {getAccountPickerLabel(account)} (÷4)
                        </option>
                      ))}
                    </select>

                    <input
                      type="text"
                      data-testid={`allocation-fraction-${index}`}
                      aria-label={`Fraction label ${index + 1}`}
                      placeholder="Fraction e.g. 1/4"
                      value={row.fractionLabel}
                      onChange={(event) =>
                        updateAllocation(row.id, {
                          fractionLabel: event.target.value,
                        })
                      }
                      disabled={readOnly || saving}
                      className={`${FIELD_CLASS} tabular-money`}
                    />
                  </div>

                  <div className="flex flex-wrap items-end gap-3">
                    <div className="w-32 sm:w-36">
                      <input
                        type="number"
                        min={1}
                        max={28}
                        step={1}
                        data-testid={`allocation-due-${index}`}
                        aria-label={`Due day ${index + 1}`}
                        placeholder="Day 1–28"
                        value={row.dueDay}
                        onChange={(event) =>
                          updateAllocation(row.id, { dueDay: event.target.value })
                        }
                        disabled={readOnly || saving}
                        className={`${FIELD_CLASS} tabular-money`}
                      />
                    </div>
                    <label
                      className={`inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)] transition-colors ${
                        readOnly || saving
                          ? 'cursor-not-allowed opacity-50'
                          : 'cursor-pointer hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        data-testid={`allocation-transfer-${index}`}
                        aria-label={`Include in transfer checklist ${index + 1}`}
                        checked={row.includeInTransferChecklist}
                        onChange={(event) =>
                          updateAllocation(row.id, {
                            includeInTransferChecklist: event.target.checked,
                          })
                        }
                        disabled={readOnly || saving}
                        className="h-5 w-5 rounded border-[var(--border-hairline)] accent-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-50"
                      />
                      Transfer Checklist
                    </label>
                  </div>
                </div>
              );
            })}
            <button
              type="button"
              data-testid="btn-add-allocation"
              className={ADD_BUTTON_CLASS}
              disabled={readOnly || saving}
              onClick={addAllocationRow}
            >
              + Add Bill Allocation
            </button>
          </section>

          {/* ── Savings Splits ── */}
          <section aria-label="Savings Splits" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className={SECTION_LABEL_CLASS}>Auto-Split Savings (&gt;0%)</h3>
              <span
                data-testid="savings-pct-total"
                className={`tabular-money text-xs font-semibold ${
                  savingsPctTotal > 100
                    ? 'text-semantic-warning'
                    : 'text-[var(--ink-secondary)]'
                }`}
              >
                Total: {savingsPctTotal}%
              </span>
            </div>
            {savings.map((row, index) => (
              <div key={row.id} className="flex flex-wrap items-end gap-2">
                <div className="min-w-[10rem] flex-1">
                  <select
                    data-testid={`savings-account-${index}`}
                    aria-label={`Savings account ${index + 1}`}
                    value={row.accountId}
                    onChange={(event) =>
                      updateSavings(row.id, { accountId: event.target.value })
                    }
                    disabled={readOnly || saving}
                    className={FIELD_CLASS}
                  >
                    <option value="">Unassigned (use fallback label)</option>
                    {preserveSelectedAccount(
                      savingsFirstAccounts,
                      row.accountId
                    ).map((account) => (
                      <option key={account.id} value={account.id}>
                        {getAccountPickerLabel(account)}
                        {account.accountType === 'savings' ||
                        account.accountType === 'investment'
                          ? ' • Savings'
                          : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-[8rem] flex-1">
                  <input
                    type="text"
                    data-testid={`savings-label-${index}`}
                    aria-label={`Savings label ${index + 1}`}
                    placeholder="Fallback label"
                    value={row.label}
                    onChange={(event) =>
                      updateSavings(row.id, { label: event.target.value })
                    }
                    disabled={readOnly || saving}
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="w-24">
                  <input
                    type="number"
                    step="any"
                    min={0}
                    max={100}
                    data-testid={`savings-pct-${index}`}
                    aria-label={`Savings percentage ${index + 1}`}
                    placeholder="%"
                    value={row.pct}
                    onChange={(event) =>
                      updateSavings(row.id, { pct: event.target.value })
                    }
                    disabled={readOnly || saving}
                    className={`${FIELD_CLASS} tabular-money text-right`}
                  />
                </div>
                <button
                  type="button"
                  data-testid={`btn-remove-savings-${index}`}
                  aria-label={`Remove savings split ${index + 1}`}
                  className={REMOVE_BUTTON_CLASS}
                  disabled={readOnly || saving}
                  onClick={() =>
                    setSavings((prev) => prev.filter((item) => item.id !== row.id))
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              data-testid="btn-add-savings"
              className={ADD_BUTTON_CLASS}
              disabled={readOnly || saving}
              onClick={addSavingsRow}
            >
              + Add Savings Split
            </button>
          </section>

          </div>

          {/* ── Footer actions ── */}
          <div
            data-testid="payout-editor-footer"
            className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6"
          >
            {errors.length > 0 && (
              <div
                role="alert"
                data-testid="payout-editor-errors"
                className="mb-3 rounded-lg border border-[var(--semantic-danger)]/30 bg-[var(--semantic-danger-soft)] px-3 py-2 text-xs text-[var(--semantic-danger)]"
              >
                {errors.map((message, index) => (
                  <p key={`${message}-${index}`}>{message}</p>
                ))}
              </div>
            )}
            <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              data-testid="btn-cancel-payout"
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-sm font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-9"
              disabled={saving}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="btn-save-payout"
              className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-9"
              disabled={readOnly || saving}
            >
              {saving
                ? 'Saving…'
                : plan
                  ? 'Save Changes'
                  : 'Create Payout Plan'}
            </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
