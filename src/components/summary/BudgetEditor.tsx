// ============================================================
// BudgetEditor — Shared budget target editor (Overview + /plan)
//
// One editor for both routes with explicit `This month` (override)
// vs `Monthly default` (global) scopes, separate drafts per scope,
// source badges, draft-only Copy last month, validation, draft
// totals/changes, focus management and a mobile sticky footer.
// Saves all dirty scopes in deterministic order (month, then
// default) through one parent call; parent owns persistence and
// scope/generation fencing.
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

export interface BudgetScopeSave {
  scope: BudgetEditorScope;
  changes: BudgetSaveChange[];
}

export interface BudgetPersistedChange {
  scope: BudgetEditorScope;
  category: string;
  amount: number;
}

export interface BudgetSaveOutcome {
  ok: boolean;
  message?: string;
  /** Changes persisted before a partial failure/scope change, for retry safety. */
  persistedChanges?: BudgetPersistedChange[];
}

export interface BudgetEditorProps {
  rows: BudgetProgressRow[];
  categories: Category[];
  budgetTargets: BudgetTarget[];
  monthStr: string;
  monthLabel: string;
  hideAmounts?: boolean;
  /** Previous calendar month's per-category spending (draft-only bootstrap). */
  previousMonthSpending?: ReadonlyMap<string, number>;
  /** Category input to focus on open (Set budget); otherwise the heading focuses. */
  initialFocusCategory?: string | null;
  /** Opt-in wide /plan presentation: two columns for category rows at lg+. */
  wideLayout?: boolean;
  onCancel: () => void;
  onSave: (saves: BudgetScopeSave[]) => Promise<BudgetSaveOutcome>;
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

function baselineKey(scope: BudgetEditorScope, category: string): string {
  return `${scope}\u0000${category}`;
}

function errorKey(scope: BudgetEditorScope, category: string): string {
  return `${scope}\u0000${category}`;
}

function focusAndReveal(
  element: HTMLElement | null,
  block: ScrollLogicalPosition = 'nearest'
): void {
  if (!element) return;
  element.focus({ preventScroll: true });
  if (typeof element.scrollIntoView === 'function') {
    // Instant scroll (bypasses CSS smooth scrolling); scroll-margin keeps the
    // element clear of the sticky header and footer. Reduced-motion safe.
    const root = document.documentElement;
    const previousBehavior = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    element.scrollIntoView({ block, inline: 'nearest' });
    root.style.scrollBehavior = previousBehavior;
  }
}

export function BudgetEditor({
  rows,
  categories,
  budgetTargets,
  monthStr,
  monthLabel,
  hideAmounts = false,
  previousMonthSpending,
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
  const [maskResetKey, setMaskResetKey] = useState(0);
  const [baselineOverrides, setBaselineOverrides] = useState<Record<string, number>>({});
  const pendingFocusRef = useRef<string | null>(null);
  const dirtyRef = useRef<Record<BudgetEditorScope, Set<string>>>({
    month: new Set(),
    default: new Set(),
  });

  const effectiveAmount = (
    category: string,
    targetScope: BudgetEditorScope,
    overrides: Record<string, number> = baselineOverrides
  ): number => {
    const key = baselineKey(targetScope, category);
    if (key in overrides) return overrides[key];
    const resolution = resolutions.get(category);
    return targetScope === 'month'
      ? resolution?.effectiveAmount ?? 0
      : resolution?.defaultAmount ?? 0;
  };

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
        if (baselineKey(targetScope, row.category) in baselineOverrides) continue;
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
  }, [rows, resolutions, baselineOverrides]);

  // Drop persisted-retry baselines once props reflect the saved amounts (or the
  // row disappears); until then they prevent double-writing a partially saved row.
  /* eslint-disable react-hooks/set-state-in-effect -- reconcile retry baselines when synced props catch up */
  useEffect(() => {
    setBaselineOverrides((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      const next = { ...prev };
      let changed = false;
      const present = new Set(rows.map((row) => row.category));
      for (const key of keys) {
        const separator = key.indexOf('\u0000');
        const targetScope = key.slice(0, separator) as BudgetEditorScope;
        const category = key.slice(separator + 1);
        if (!present.has(category)) {
          delete next[key];
          changed = true;
          continue;
        }
        const resolution = resolutions.get(category);
        const propAmount =
          targetScope === 'month'
            ? resolution?.effectiveAmount ?? 0
            : resolution?.defaultAmount ?? 0;
        if (toCentavos(propAmount) === toCentavos(prev[key])) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [rows, resolutions]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Focus heading on normal open, or the target category input from Set budget.
  useEffect(() => {
    if (initialFocusCategory) {
      const input = inputRefs.current[initialFocusCategory];
      if (input) {
        focusAndReveal(input);
        return;
      }
    }
    focusAndReveal(headingRef.current, 'start');
  }, [initialFocusCategory]);

  // Move focus to the first invalid input (switching scope if needed).
  useEffect(() => {
    const category = pendingFocusRef.current;
    if (!category) return;
    pendingFocusRef.current = null;
    focusAndReveal(inputRefs.current[category]);
  }, [scope, rowErrors]);

  const drafts = scope === 'month' ? monthDrafts : defaultDrafts;

  const currentScopeValues = useMemo(() => {
    const values = new Map<string, number>();
    for (const row of rows) {
      const resolution = resolutions.get(row.category);
      const key = baselineKey(scope, row.category);
      if (key in baselineOverrides) {
        values.set(row.category, baselineOverrides[key]);
      } else {
        values.set(
          row.category,
          scope === 'month'
            ? resolution?.effectiveAmount ?? 0
            : resolution?.defaultAmount ?? 0
        );
      }
    }
    return values;
  }, [rows, resolutions, scope, baselineOverrides]);

  const draftSummary = useMemo(() => {
    let draftCentavos = 0;
    let currentCentavos = 0;
    let changeCount = 0;
    let invalidCount = 0;
    for (const row of rows) {
      const parsed = parseBudgetTargetInput(drafts[row.category] ?? '');
      const current = currentScopeValues.get(row.category) ?? 0;
      currentCentavos += toCentavos(current);
      if (parsed.valid) {
        draftCentavos += toCentavos(parsed.amount);
        if (toCentavos(parsed.amount) !== toCentavos(current)) changeCount += 1;
      } else {
        invalidCount += 1;
      }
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
    const nextDirty = new Set<string>();
    for (const row of rows) {
      const copiedAmount = previousTargets.get(row.category) ?? 0;
      const draft = draftValueForAmount(copiedAmount);
      nextDrafts[row.category] = draft;
      const parsedDraft = parseBudgetTargetInput(draft);
      const draftAmount = parsedDraft.valid ? parsedDraft.amount : 0;
      const current = effectiveAmount(row.category, 'month');
      if (toCentavos(draftAmount) !== toCentavos(current)) {
        nextDirty.add(row.category);
      }
    }
    setMonthDrafts(nextDrafts);
    dirtyRef.current.month = nextDirty;
    setRowErrors({});
    setSaveError(null);
  };

  const handleUseLastMonthSpending = () => {
    if (isSaving || scope !== 'month') return;
    const nextDrafts: Record<string, string> = {};
    const nextDirty = new Set<string>();
    for (const row of rows) {
      const spentAmount = previousMonthSpending?.get(row.category) ?? 0;
      const draft = draftValueForAmount(spentAmount);
      nextDrafts[row.category] = draft;
      const parsedDraft = parseBudgetTargetInput(draft);
      const draftAmount = parsedDraft.valid ? parsedDraft.amount : 0;
      const current = effectiveAmount(row.category, 'month');
      if (toCentavos(draftAmount) !== toCentavos(current)) {
        nextDirty.add(row.category);
      }
    }
    setMonthDrafts(nextDrafts);
    dirtyRef.current.month = nextDirty;
    setRowErrors({});
    setSaveError(null);
  };

  const handleDraftChange = (category: string, value: string) => {
    setSaveError(null);
    const activeErrorKey = errorKey(scope, category);
    setRowErrors((prev) => {
      if (!(activeErrorKey in prev)) return prev;
      const next = { ...prev };
      delete next[activeErrorKey];
      return next;
    });
    const currentAmount = effectiveAmount(category, scope);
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

  const collectScopeChanges = (
    targetScope: BudgetEditorScope,
    scopeDrafts: Record<string, string>,
    errors: Record<string, string>
  ): BudgetSaveChange[] => {
    const changes: BudgetSaveChange[] = [];
    for (const row of rows) {
      const parsed = parseBudgetTargetInput(scopeDrafts[row.category] ?? '');
      if (!parsed.valid) {
        errors[errorKey(targetScope, row.category)] =
          `Invalid budget amount for ${row.category}. Enter 0 or a positive number.`;
        continue;
      }
      const current = effectiveAmount(row.category, targetScope);
      if (toCentavos(parsed.amount) !== toCentavos(current)) {
        changes.push({ category: row.category, amount: parsed.amount });
      }
    }
    return changes;
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSaving) return;
    // Saving dismisses any active reveal so hidden-mode inputs mask again on
    // validation errors / partial-failure retries.
    setMaskResetKey((key) => key + 1);
    setSaveError(null);

    const errors: Record<string, string> = {};
    const monthChanges = collectScopeChanges('month', monthDrafts, errors);
    const defaultChanges = collectScopeChanges('default', defaultDrafts, errors);

    if (Object.keys(errors).length > 0) {
      setRowErrors(errors);
      const firstInvalid =
        rows.find((row) => errors[errorKey('month', row.category)]) ??
        rows.find((row) => errors[errorKey('default', row.category)]);
      if (firstInvalid) {
        const firstScope: BudgetEditorScope = errors[errorKey('month', firstInvalid.category)]
          ? 'month'
          : 'default';
        pendingFocusRef.current = firstInvalid.category;
        if (firstScope !== scope) setScope(firstScope);
        else focusAndReveal(inputRefs.current[firstInvalid.category]);
      }
      return;
    }

    const saves: BudgetScopeSave[] = [];
    if (monthChanges.length > 0) {
      saves.push({ scope: 'month', changes: monthChanges });
    }
    if (defaultChanges.length > 0) {
      saves.push({ scope: 'default', changes: defaultChanges });
    }

    setRowErrors({});
    setIsSaving(true);
    try {
      const outcome = await onSave(saves);
      if (!outcome.ok) {
        if (outcome.persistedChanges && outcome.persistedChanges.length > 0) {
          setBaselineOverrides((prev) => {
            const next = { ...prev };
            for (const persisted of outcome.persistedChanges ?? []) {
              next[baselineKey(persisted.scope, persisted.category)] = persisted.amount;
            }
            return next;
          });
          for (const persisted of outcome.persistedChanges) {
            const dirty = dirtyRef.current[persisted.scope];
            dirty.delete(persisted.category);
          }
        }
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
    'flex scroll-mb-[calc(54px+env(safe-area-inset-bottom)+8rem)] flex-col gap-2 border-b border-[var(--border-hairline)] py-3 first:pt-0 last:border-b-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between';
  const wideRowClass =
    'flex scroll-mb-[calc(54px+env(safe-area-inset-bottom)+8rem)] flex-col gap-2 rounded-lg border border-[var(--border-hairline)] p-3 sm:flex-row sm:items-center sm:justify-between';

  return (
    <section
      data-testid="budget-editor"
      aria-label="Budget Targets editor"
      className="surface-card border-hairline scroll-mt-20 rounded-xl border p-4 shadow-xs sm:p-6"
    >
      <form onSubmit={handleSubmit} noValidate>
        <div className="mb-4 flex flex-col gap-2">
          <div>
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="scroll-mt-20 scroll-mb-[calc(54px+env(safe-area-inset-bottom)+8rem)] rounded-sm text-base font-semibold ink-primary focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:ring-offset-2 focus:ring-offset-[var(--surface-card)] focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)]"
            >
              Budget Targets
            </h2>
            <p className="mt-0.5 text-xs ink-muted">
              Monthly targets for {monthLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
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
              <div
                data-testid="budget-bootstrap-actions"
                className="flex min-w-0 max-w-full items-center gap-1.5 overflow-x-auto overscroll-x-contain pb-0.5 lg:flex-wrap lg:overflow-visible lg:pb-0"
              >
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleCopyLastMonth}
                  disabled={isSaving}
                  aria-describedby="copy-last-month-help"
                  className="min-h-11 shrink-0 px-2 text-xs lg:min-h-8"
                >
                  Copy last month
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleUseLastMonthSpending}
                  disabled={isSaving}
                  aria-describedby="copy-last-month-help"
                  data-testid="budget-use-last-spending"
                  className="min-h-11 shrink-0 px-2 text-xs lg:min-h-8"
                >
                  Use last month&apos;s spending
                </Button>
              </div>
            )}
          </div>

          {scope === 'default' && (
            <p className="text-xs ink-muted">
              Monthly defaults apply to months without an override. A month value saves an
              override for {monthLabel}.
            </p>
          )}
          {scope === 'month' && (
            <p id="copy-last-month-help" className="text-xs ink-muted">
              Copy last month fills the form with {previousMonthLabel} targets; Use
              last month&apos;s spending uses {previousMonthLabel} spending. Save Budgets
              to apply.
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
                    <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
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
                      masked={hideAmounts}
                      maskResetKey={maskResetKey}
                      className="tabular-money scroll-mb-[calc(54px+env(safe-area-inset-bottom)+8rem)]"
                      value={drafts[row.category] ?? ''}
                      onChange={(event) =>
                        handleDraftChange(row.category, event.target.value)
                      }
                      error={rowErrors[errorKey(scope, row.category)]}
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
          className="border-hairline sticky bottom-[calc(54px+env(safe-area-inset-bottom)+0.5rem)] z-10 -mx-4 mt-4 border-t bg-[var(--surface-card)] px-4 pt-2 pb-1.5 md:bottom-0 sm:-mx-6 sm:px-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 sm:flex-nowrap">
            <div className="min-w-0 text-xs ink-secondary">
              {draftSummary.invalidCount > 0 ? (
                <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>
                    Draft total:{' '}
                    <span
                      data-testid="budget-editor-draft-total"
                      className="tabular-money font-semibold ink-primary"
                    >
                      —
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span
                    data-testid="budget-editor-change-summary"
                    role="status"
                    className="text-semantic-danger"
                  >
                    Fix {draftSummary.invalidCount} invalid{' '}
                    {draftSummary.invalidCount === 1 ? 'amount' : 'amounts'} before saving
                  </span>
                </p>
              ) : (
                <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>
                    Draft total:{' '}
                    <span
                      data-testid="budget-editor-draft-total"
                      className="tabular-money font-semibold ink-primary"
                    >
                      {formatSignedPhp(draftSummary.draftTotal, { hideAmounts })}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span data-testid="budget-editor-change-summary" className="tabular-money">
                    {draftSummary.changeCount}{' '}
                    {draftSummary.changeCount === 1 ? 'change' : 'changes'} ·{' '}
                    <span data-testid="budget-editor-delta">
                      {formatSignedPhp(draftSummary.delta, {
                        showPlus: draftSummary.delta > 0,
                        hideAmounts,
                      })}
                    </span>{' '}
                    vs current
                  </span>
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2">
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
