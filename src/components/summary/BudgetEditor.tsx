// ============================================================
// BudgetEditor — Shared budget target editor (Overview + /plan)
//
// One editor for both routes with explicit `This month` (override)
// vs `Monthly default` (global) scopes, separate drafts per scope,
// source badges, draft-only Copy last month, validation, draft
// totals/changes, focus management and a mobile sticky footer.
// Parent owns persistence and scope/generation fencing.
// ============================================================

'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  getPreviousMonthEffectiveTargets,
  parseBudgetTargetInput,
  resolveBudgetTargetsForMonth,
  type BudgetProgressRow,
  type BudgetTargetSource,
} from '@/lib/budgets';
import { formatSignedPhp, fromCentavos, toCentavos } from '@/lib/money';
import { formatMonthYear, getPreviousMonthYear } from '@/lib/utils';
import { Button } from '@/components/common/Button';
import { Input } from '@/components/common/Input';
import type { BudgetTarget, Category } from '@/types';

export type BudgetEditorScope = 'month' | 'default';

export interface BudgetSaveChange {
  category: string;
  amount: number;
}

export interface BudgetSaveOutcome {
  ok: boolean;
  message?: string;
}

export interface BudgetEditorProps {
  rows: BudgetProgressRow[];
  categories: Category[];
  budgetTargets: BudgetTarget[];
  monthStr: string;
  monthLabel: string;
  hideAmounts?: boolean;
  /** Category input to focus on open (Set budget); otherwise the heading focuses. */
  initialFocusCategory?: string | null;
  /** Opt-in wide /plan presentation: two columns for category rows at lg+. */
  wideLayout?: boolean;
  onCancel: () => void;
  onSave: (
    scope: BudgetEditorScope,
    changes: BudgetSaveChange[]
  ) => Promise<BudgetSaveOutcome>;
}

const SOURCE_LABELS: Record<BudgetTargetSource, string> = {
  default: 'Default',
  override: 'Override',
  'not-set': 'Not set',
};

function draftValueForAmount(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  return String(fromCentavos(toCentavos(amount)));
}

function buildDrafts(
  rows: BudgetProgressRow[],
  resolutions: Map<string, { effectiveAmount: number; defaultAmount: number | null }>,
  scope: BudgetEditorScope
): Record<string, string> {
  const drafts: Record<string, string> = {};
  for (const row of rows) {
    const resolution = resolutions.get(row.category);
    const amount =
      scope === 'month'
        ? resolution?.effectiveAmount ?? 0
        : resolution?.defaultAmount ?? 0;
    drafts[row.category] = draftValueForAmount(amount);
  }
  return drafts;
}

export function BudgetEditor({
  rows,
  categories,
  budgetTargets,
  monthStr,
  monthLabel,
  hideAmounts = false,
  initialFocusCategory = null,
  wideLayout = false,
  onCancel,
  onSave,
}: BudgetEditorProps): React.JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const resolutions = useMemo(
    () => resolveBudgetTargetsForMonth(categories, budgetTargets, monthStr),
    [categories, budgetTargets, monthStr]
  );

  const previousMonthLabel = useMemo(() => {
    const match = /^(\d{4})-(\d{2})$/.exec(monthStr);
    if (!match) return 'last month';
    const monthIndex = Number(match[2]) - 1;
    if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11) {
      return 'last month';
    }
    return formatMonthYear(
      getPreviousMonthYear({ year: Number(match[1]), month: monthIndex })
    );
  }, [monthStr]);

  const [scope, setScope] = useState<BudgetEditorScope>('month');
  const [monthDrafts, setMonthDrafts] = useState<Record<string, string>>(() =>
    buildDrafts(rows, resolutions, 'month')
  );
  const [defaultDrafts, setDefaultDrafts] = useState<Record<string, string>>(() =>
    buildDrafts(rows, resolutions, 'default')
  );
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const dirtyRef = useRef<Record<BudgetEditorScope, Set<string>>>({
    month: new Set(),
    default: new Set(),
  });

  // Keep pristine drafts in sync when targets load late or a sync-complete
  // refresh changes persisted values while the editor is open. User-edited
  // (dirty) rows are preserved; untouched rows pick up the loaded current
  // values instead of silently comparing blank drafts against real targets.
  useEffect(() => {
    const syncScope = (
      targetScope: BudgetEditorScope,
      previous: Record<string, string>
    ): Record<string, string> => {
      let changed = false;
      const next = { ...previous };
      const dirty = dirtyRef.current[targetScope];
      const present = new Set<string>();
      for (const row of rows) {
        present.add(row.category);
        if (dirty.has(row.category)) continue;
        const resolution = resolutions.get(row.category);
        const amount =
          targetScope === 'month'
            ? resolution?.effectiveAmount ?? 0
            : resolution?.defaultAmount ?? 0;
        const desired = draftValueForAmount(amount);
        if ((next[row.category] ?? '') !== desired) {
          next[row.category] = desired;
          changed = true;
        }
      }
      for (const key of Object.keys(next)) {
        if (!present.has(key)) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : previous;
    };
    // Synchronize pristine drafts with loaded/synced props (dirty rows stay edited).
    setMonthDrafts((prev) => syncScope('month', prev));
    setDefaultDrafts((prev) => syncScope('default', prev));
  }, [rows, resolutions]);

  // Focus heading on normal open, or the target category input from Set budget.
  useEffect(() => {
    if (initialFocusCategory) {
      const input = inputRefs.current[initialFocusCategory];
      if (input) {
        input.focus();
        return;
      }
    }
    headingRef.current?.focus();
  }, [initialFocusCategory]);

  const drafts = scope === 'month' ? monthDrafts : defaultDrafts;

  const currentScopeValues = useMemo(() => {
    const values = new Map<string, number>();
    for (const row of rows) {
      const resolution = resolutions.get(row.category);
      values.set(
        row.category,
        scope === 'month'
          ? resolution?.effectiveAmount ?? 0
          : resolution?.defaultAmount ?? 0
      );
    }
    return values;
  }, [rows, resolutions, scope]);

  const draftSummary = useMemo(() => {
    let draftCentavos = 0;
    let currentCentavos = 0;
    let changeCount = 0;
    for (const row of rows) {
      const parsed = parseBudgetTargetInput(drafts[row.category] ?? '');
      const current = currentScopeValues.get(row.category) ?? 0;
      currentCentavos += toCentavos(current);
      if (parsed.valid) {
        draftCentavos += toCentavos(parsed.amount);
        if (toCentavos(parsed.amount) !== toCentavos(current)) changeCount += 1;
      }
    }
    let invalidCount = 0;
    for (const row of rows) {
      const parsed = parseBudgetTargetInput(drafts[row.category] ?? '');
      if (!parsed.valid) invalidCount += 1;
    }
    return {
      draftTotal: fromCentavos(draftCentavos),
      delta: fromCentavos(draftCentavos - currentCentavos),
      changeCount,
      invalidCount,
    };
  }, [rows, drafts, currentScopeValues]);

  const handleScopeChange = (nextScope: BudgetEditorScope) => {
    if (isSaving || nextScope === scope) return;
    setScope(nextScope);
    setRowErrors({});
    setSaveError(null);
  };

  const handleCopyLastMonth = () => {
    if (isSaving || scope !== 'month') return;
    const previousTargets = getPreviousMonthEffectiveTargets(
      categories,
      budgetTargets,
      monthStr
    );
    const nextDrafts: Record<string, string> = {};
    for (const row of rows) {
      nextDrafts[row.category] = draftValueForAmount(
        previousTargets.get(row.category) ?? 0
      );
    }
    setMonthDrafts(nextDrafts);
    dirtyRef.current.month = new Set(rows.map((row) => row.category));
    setRowErrors({});
    setSaveError(null);
  };

  const handleDraftChange = (category: string, value: string) => {
    setSaveError(null);
    setRowErrors((prev) => {
      if (!(category in prev)) return prev;
      const next = { ...prev };
      delete next[category];
      return next;
    });
    const resolution = resolutions.get(category);
    const currentAmount =
      scope === 'month'
        ? resolution?.effectiveAmount ?? 0
        : resolution?.defaultAmount ?? 0;
    const parsed = parseBudgetTargetInput(value);
    const dirty = dirtyRef.current[scope];
    if (parsed.valid && toCentavos(parsed.amount) === toCentavos(currentAmount)) {
      dirty.delete(category);
    } else {
      dirty.add(category);
    }
    if (scope === 'month') {
      setMonthDrafts((prev) => ({ ...prev, [category]: value }));
    } else {
      setDefaultDrafts((prev) => ({ ...prev, [category]: value }));
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSaving) return;
    setSaveError(null);

    const errors: Record<string, string> = {};
    const changes: BudgetSaveChange[] = [];
    for (const row of rows) {
      const parsed = parseBudgetTargetInput(drafts[row.category] ?? '');
      if (!parsed.valid) {
        errors[row.category] = `Invalid budget amount for ${row.category}. Enter 0 or a positive number.`;
        continue;
      }
      const current = currentScopeValues.get(row.category) ?? 0;
      if (toCentavos(parsed.amount) !== toCentavos(current)) {
        changes.push({ category: row.category, amount: parsed.amount });
      }
    }

    if (Object.keys(errors).length > 0) {
      setRowErrors(errors);
      const firstInvalid = rows.find((row) => errors[row.category]);
      if (firstInvalid) inputRefs.current[firstInvalid.category]?.focus();
      return;
    }

    setRowErrors({});
    setIsSaving(true);
    try {
      const outcome = await onSave(scope, changes);
      if (!outcome.ok) {
        setSaveError(
          outcome.message ?? 'Failed to save budget targets. Please try again.'
        );
      }
    } catch {
      setSaveError('Failed to save budget targets. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const scopeButtonClass = (active: boolean): string =>
    `min-h-11 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:text-[var(--ink-disabled)] lg:min-h-9 ${
      active
        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
        : 'ink-secondary hover:text-[var(--ink-primary)]'
    }`;

  const singleRowClass =
    'flex flex-col gap-2 border-b border-[var(--border-hairline)] py-3 first:pt-0 last:border-b-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between';
  const wideRowClass =
    'flex flex-col gap-2 rounded-lg border border-[var(--border-hairline)] p-3 sm:flex-row sm:items-center sm:justify-between';

  return (
    <section
      data-testid="budget-editor"
      aria-label="Budget Targets editor"
      className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
    >
      <form onSubmit={handleSubmit} noValidate>
        <div className="mb-4 flex flex-col gap-3">
          <div>
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="text-base font-semibold ink-primary focus:outline-none"
            >
              Budget Targets
            </h2>
            <p className="mt-0.5 text-xs ink-muted">
              Monthly targets for {monthLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Budget target scope"
              className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-1"
            >
              <button
                type="button"
                aria-pressed={scope === 'month'}
                onClick={() => handleScopeChange('month')}
                disabled={isSaving}
                className={scopeButtonClass(scope === 'month')}
              >
                This month
              </button>
              <button
                type="button"
                aria-pressed={scope === 'default'}
                onClick={() => handleScopeChange('default')}
                disabled={isSaving}
                className={scopeButtonClass(scope === 'default')}
              >
                Monthly default
              </button>
            </div>
            {scope === 'month' && (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleCopyLastMonth}
                disabled={isSaving}
                aria-describedby="copy-last-month-help"
              >
                Copy last month
              </Button>
            )}
          </div>

          <p className="text-xs ink-muted">
            {scope === 'month'
              ? `Saves an override for ${monthLabel}. Monthly defaults apply to months without an override.`
              : `Monthly defaults apply to months without an override. A month value saves an override for ${monthLabel}.`}
          </p>
          {scope === 'month' && (
            <p id="copy-last-month-help" className="text-xs ink-muted">
              Copy last month fills the form with {previousMonthLabel} targets only —
              nothing is saved until you choose Save Budgets.
            </p>
          )}
        </div>

        {rows.length === 0 ? (
          <p className="py-4 text-center text-sm ink-muted">
            No expense categories to budget.
          </p>
        ) : (
          <div
            className={
              wideLayout ? 'grid grid-cols-1 gap-4 lg:grid-cols-2' : undefined
            }
          >
            {rows.map((row, index) => {
              const resolution = resolutions.get(row.category);
              const source: BudgetTargetSource =
                scope === 'month'
                  ? resolution?.source ?? 'not-set'
                  : resolution && resolution.defaultAmount !== null
                    ? 'default'
                    : 'not-set';
              const slug = row.category.replace(/[^a-zA-Z0-9_-]+/g, '-') || 'category';
              const inputId = `budget-target-${index}-${slug}`;
              return (
                <div
                  key={row.category}
                  data-testid={`budget-editor-row-${row.category}`}
                  className={wideLayout ? wideRowClass : singleRowClass}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        htmlFor={inputId}
                        className="min-w-0 break-words text-sm font-medium ink-primary"
                      >
                        {row.category}
                      </label>
                      <span
                        data-testid={`budget-source-${row.category}`}
                        className="surface-subtle ink-secondary shrink-0 rounded-full px-2 py-0.5 text-xs font-medium"
                      >
                        {SOURCE_LABELS[source]}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs ink-muted">
                      Spent this month:{' '}
                      <span className="tabular-money">
                        {formatSignedPhp(row.spent, { hideAmounts })}
                      </span>
                    </p>
                  </div>
                  <div className="w-full sm:w-44">
                    <Input
                      ref={(el) => {
                        inputRefs.current[row.category] = el;
                      }}
                      id={inputId}
                      type="number"
                      step="0.01"
                      min={0}
                      inputMode="decimal"
                      placeholder="0.00"
                      aria-label={`${row.category} budget target`}
                      leading={<span>₱</span>}
                      className="tabular-money"
                      value={drafts[row.category] ?? ''}
                      onChange={(event) =>
                        handleDraftChange(row.category, event.target.value)
                      }
                      error={rowErrors[row.category]}
                      disabled={isSaving}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {saveError && (
          <p
            role="alert"
            data-testid="budget-editor-save-error"
            className="mt-4 rounded-lg border border-[var(--semantic-danger)]/30 bg-semantic-danger-soft px-3 py-2 text-sm text-semantic-danger"
          >
            {saveError}
          </p>
        )}

        <div
          data-testid="budget-editor-footer"
          className="border-hairline sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 -mx-4 mt-4 border-t bg-[var(--surface-card)] px-4 pt-3 pb-1 md:bottom-0 sm:-mx-6 sm:px-6"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 text-xs ink-secondary">
              <p>
                Draft total:{' '}
                <span
                  data-testid="budget-editor-draft-total"
                  className="tabular-money font-semibold ink-primary"
                >
                  {draftSummary.invalidCount > 0
                    ? '—'
                    : formatSignedPhp(draftSummary.draftTotal, { hideAmounts })}
                </span>
              </p>
              {draftSummary.invalidCount > 0 ? (
                <p
                  data-testid="budget-editor-change-summary"
                  role="status"
                  className="text-semantic-danger"
                >
                  Fix {draftSummary.invalidCount} invalid{' '}
                  {draftSummary.invalidCount === 1 ? 'amount' : 'amounts'} before saving
                </p>
              ) : (
                <p data-testid="budget-editor-change-summary" className="tabular-money">
                  {draftSummary.changeCount}{' '}
                  {draftSummary.changeCount === 1 ? 'change' : 'changes'} ·{' '}
                  <span data-testid="budget-editor-delta">
                    {formatSignedPhp(draftSummary.delta, {
                      showPlus: draftSummary.delta > 0,
                      hideAmounts,
                    })}
                  </span>{' '}
                  vs current
                </p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={onCancel}
                disabled={isSaving}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                isLoading={isSaving}
                disabled={isSaving}
                aria-busy={isSaving}
              >
                Save Budgets
              </Button>
            </div>
          </div>
        </div>
      </form>
    </section>
  );
}
