// ============================================================
// DueSuggestionsCard — Conditional Overview Due & Payday card
//
// Derives due/payday suggestions read-only from local IDB stores.
// Nothing is posted automatically: every item requires explicit
// Review & Log, Mark as logged, or reversible Skip.
// ============================================================

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useTransactionContext } from '@/context/TransactionContext';
import { useQuickAdd } from '@/context/QuickAddContext';
import { useTemplates } from '@/hooks/useTemplates';
import { usePayoutPlans } from '@/hooks/usePayoutPlans';
import { useInstallmentBills } from '@/hooks/useInstallmentBills';
import {
  useOccurrenceResolutions,
  OCCURRENCE_RESOLUTIONS_CHANGED_EVENT,
} from '@/hooks/useOccurrenceResolutions';
import {
  deriveDueSuggestions,
  type DerivedDueSuggestion,
} from '@/lib/due-suggestions';
import { DuplicateOccurrenceError } from '@/lib/idb';
import { formatSignedPhp } from '@/lib/money';
import { getToday } from '@/lib/utils';
import type { DueSourceKind } from '@/types';

const ACTION_BUTTON =
  'inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-xs font-semibold text-[var(--ink-secondary)] transition-colors enabled:hover:bg-[var(--surface-subtle)] enabled:hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9';
const PRIMARY_BUTTON =
  'inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-3 py-2 text-xs font-semibold text-white transition-colors enabled:hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:min-h-9';

function formatDueShortDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function sourceLabel(kind: DueSourceKind): string {
  if (kind === 'payout_payday') return 'Payday';
  if (kind === 'liability_bill') return 'Bill';
  return 'Template';
}

function urgencyLabel(item: DerivedDueSuggestion): string {
  if (item.urgency === 'overdue') {
    return `Overdue · ${formatDueShortDate(item.dueDate)}`;
  }
  if (item.urgency === 'today') return 'Due today';
  return `Due ${formatDueShortDate(item.dueDate)}`;
}

function urgencyClass(item: DerivedDueSuggestion): string {
  if (item.urgency === 'overdue') {
    return 'bg-semantic-danger-soft text-semantic-danger';
  }
  if (item.urgency === 'today') {
    return 'bg-semantic-warning-soft text-semantic-warning';
  }
  return 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)]';
}

function referenceWarningLabel(
  warning: DerivedDueSuggestion['referenceWarning'],
): string | null {
  if (warning === 'account_archived') return 'Account archived';
  if (warning === 'account_missing') return 'Account missing';
  if (warning === 'category_missing') return 'Category missing';
  return null;
}

function compactUrgencyLabel(item: DerivedDueSuggestion): string {
  if (item.resolution !== null) {
    return item.resolution.status === 'logged' ? 'Logged' : 'Skipped';
  }
  if (item.urgency === 'overdue') return 'Overdue';
  if (item.urgency === 'today') return 'Due today';
  return `Due ${formatDueShortDate(item.dueDate)}`;
}

export function DueSuggestionsCard(): React.JSX.Element | null {
  const {
    transactions,
    accounts,
    categories,
    hideAmounts,
    isScopeVerified,
  } = useTransactionContext();
  const { openQuickAdd } = useQuickAdd();
  const { templates } = useTemplates();
  const { payoutPlans } = usePayoutPlans();
  const { installmentBills } = useInstallmentBills();
  const {
    resolutions,
    skipOccurrence,
    markOccurrenceAlreadyLogged,
    restoreOccurrence,
  } = useOccurrenceResolutions();

  const [showAllActive, setShowAllActive] = useState(false);
  const [handledOpen, setHandledOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [skippedToast, setSkippedToast] = useState<DerivedDueSuggestion | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busyRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const restoreFocusKeyRef = useRef<string | null>(null);

  const { active, handled } = useMemo(
    () =>
      deriveDueSuggestions({
        today: getToday(),
        templates,
        payoutPlans,
        installmentBills,
        accounts,
        categories,
        transactions,
        resolutions,
      }),
    [templates, payoutPlans, installmentBills, accounts, categories, transactions, resolutions],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ announcement?: string }>).detail;
      if (detail && typeof detail.announcement === 'string' && detail.announcement) {
        setAnnouncement(detail.announcement);
      }
    };
    window.addEventListener(OCCURRENCE_RESOLUTIONS_CHANGED_EVENT, handleChanged);
    return () =>
      window.removeEventListener(OCCURRENCE_RESOLUTIONS_CHANGED_EVENT, handleChanged);
  }, []);

  useEffect(() => {
    if (restoreFocusRef.current && active.length === 0) {
      restoreFocusRef.current = false;
      if (skippedToast) {
        undoRef.current?.focus();
      } else {
        headingRef.current?.focus();
      }
    }
  }, [active.length, skippedToast]);

  useEffect(() => {
    const key = restoreFocusKeyRef.current;
    if (!key) return;
    restoreFocusKeyRef.current = null;
    const target = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid^="btn-review-due-"]'),
    ).find((element) => element.dataset.testid === `btn-review-due-${key}`);
    if (target) {
      target.focus();
    } else {
      headingRef.current?.focus();
    }
  }, [active, handled, skippedToast]);

  const handleReview = useCallback(
    (item: DerivedDueSuggestion) => {
      if (!isScopeVerified) return;
      openQuickAdd({ ...item.prefill, date: getToday() });
    },
    [isScopeVerified, openQuickAdd],
  );

  const handleSkip = useCallback(
    async (item: DerivedDueSuggestion) => {
      if (!isScopeVerified || busyRef.current) return;
      busyRef.current = true;
      setBusyKey(item.occurrenceKey);
      setActionError(null);
      try {
        const message = `Skipped “${item.title}” for ${formatDueShortDate(item.dueDate)}.`;
        await skipOccurrence(
          {
            occurrenceKey: item.occurrenceKey,
            sourceKind: item.sourceKind,
            sourceId: item.sourceId,
            dueDate: item.dueDate,
          },
          message,
        );
        setAnnouncement(message);
        setSkippedToast(item);
        if (active.length === 1) restoreFocusRef.current = true;
      } catch (err) {
        setActionError(
          err instanceof DuplicateOccurrenceError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Failed to skip due item.',
        );
      } finally {
        busyRef.current = false;
        setBusyKey(null);
      }
    },
    [active.length, isScopeVerified, skipOccurrence],
  );

  const handleRestore = useCallback(
    async (item: DerivedDueSuggestion) => {
      if (!isScopeVerified || busyRef.current) return;
      busyRef.current = true;
      setBusyKey(item.occurrenceKey);
      setActionError(null);
      try {
        const message = `Restored “${item.title}” for ${formatDueShortDate(item.dueDate)}.`;
        await restoreOccurrence(item.occurrenceKey, message);
        setAnnouncement(message);
        setSkippedToast((prev) =>
          prev && prev.occurrenceKey === item.occurrenceKey ? null : prev,
        );
        restoreFocusKeyRef.current = item.occurrenceKey;
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : 'Failed to restore due item.',
        );
      } finally {
        busyRef.current = false;
        setBusyKey(null);
      }
    },
    [isScopeVerified, restoreOccurrence],
  );

  const handleMarkMatched = useCallback(
    async (item: DerivedDueSuggestion) => {
      if (!isScopeVerified || !item.possibleMatch || busyRef.current) return;
      busyRef.current = true;
      setBusyKey(item.occurrenceKey);
      setActionError(null);
      try {
        const message = `Marked “${item.title}” as logged.`;
        await markOccurrenceAlreadyLogged(
          {
            occurrenceKey: item.occurrenceKey,
            sourceKind: item.sourceKind,
            sourceId: item.sourceId,
            dueDate: item.dueDate,
            transactionId: item.possibleMatch.transactionId,
          },
          message,
        );
        setAnnouncement(message);
      } catch (err) {
        setActionError(
          err instanceof DuplicateOccurrenceError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Failed to mark due item as logged.',
        );
      } finally {
        busyRef.current = false;
        setBusyKey(null);
      }
    },
    [isScopeVerified, markOccurrenceAlreadyLogged],
  );

  if (active.length === 0 && handled.length === 0) {
    return null;
  }

  const readOnly = !isScopeVerified;
  const visibleActive = showAllActive ? active : active.slice(0, 3);
  const caughtUp = active.length === 0 && handled.length > 0;
  const headingText = caughtUp
    ? `All due items handled (${handled.length})`
    : 'Due & Payday';

  return (
    <section
      aria-labelledby="due-suggestions-heading"
      data-testid="due-suggestions-card"
      className="passbook-card p-4 shadow-xs sm:p-6"
    >
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      {skippedToast && (
        <div
          data-testid="due-undo-toast"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3 py-2 text-xs text-[var(--ink-secondary)]"
        >
          <span className="min-w-0 break-words">
            Skipped “{skippedToast.title}” for{' '}
            {formatDueShortDate(skippedToast.dueDate)}.
          </span>
          <button
            ref={undoRef}
            type="button"
            data-testid="btn-undo-skip"
            disabled={readOnly || busyKey === skippedToast.occurrenceKey}
            onClick={() => {
              void handleRestore(skippedToast);
            }}
            className={ACTION_BUTTON}
          >
            Undo
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              ref={headingRef}
              id="due-suggestions-heading"
              data-testid="due-suggestions-heading"
              tabIndex={-1}
              className="break-words text-base font-semibold text-[var(--ink-primary)] focus:outline-none"
            >
              {headingText}
            </h2>
            {active.length > 0 && (
              <span
                data-testid="due-active-count"
                className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent-text)]"
              >
                {active.length}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-[var(--ink-secondary)]">
            Nothing is posted automatically — review and confirm each item.
          </p>
        </div>
      </div>

      {readOnly && (
        <p
          data-testid="due-readonly-banner"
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

      {active.length > 0 && (
        <ul className="mt-4 space-y-3">
          {visibleActive.map((item) => {
            const warningLabel = referenceWarningLabel(item.referenceWarning);
            const busy = busyKey === item.occurrenceKey;
            const amountText =
              item.expectedAmount === null
                ? 'Variable'
                : formatSignedPhp(item.expectedAmount, { hideAmounts });
            return (
              <li
                key={item.occurrenceKey}
                data-testid={`due-suggestion-row-${item.occurrenceKey}`}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ink-secondary)]">
                        {sourceLabel(item.sourceKind)}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${urgencyClass(item)}`}
                      >
                        {urgencyLabel(item)}
                      </span>
                      {warningLabel && (
                        <span className="rounded-full bg-[var(--semantic-warning-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--semantic-warning)]">
                          {warningLabel}
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1.5 break-words text-sm font-semibold text-[var(--ink-primary)]">
                      {item.title}
                    </h3>
                    <p className="mt-0.5 break-words text-xs text-[var(--ink-secondary)]">
                      {item.subtitle}
                    </p>
                  </div>
                  <span className="tabular-money shrink-0 whitespace-nowrap text-right text-sm font-semibold text-[var(--ink-primary)]">
                    {amountText}
                  </span>
                </div>

                {item.possibleMatch !== null && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-subtle)] px-2.5 py-2">
                    <span className="min-w-0 break-words text-xs text-[var(--ink-secondary)]">
                      Similar entry found on{' '}
                      {formatDueShortDate(item.possibleMatch.date)}
                    </span>
                    <button
                      type="button"
                      data-testid={`btn-mark-matched-${item.occurrenceKey}`}
                      disabled={readOnly || busy}
                      onClick={() => {
                        void handleMarkMatched(item);
                      }}
                      className={ACTION_BUTTON}
                    >
                      Mark as logged
                    </button>
                  </div>
                )}

                {warningLabel && (
                  <p className="mt-1.5 text-xs text-[var(--semantic-warning)]">
                    Select an active account when logging.
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid={`btn-review-due-${item.occurrenceKey}`}
                    disabled={readOnly || busy}
                    onClick={() => handleReview(item)}
                    className={PRIMARY_BUTTON}
                  >
                    Review &amp; Log
                  </button>
                  <button
                    type="button"
                    data-testid={`btn-skip-due-${item.occurrenceKey}`}
                    aria-label={`Skip ${item.title} for ${item.dueDate}`}
                    disabled={readOnly || busy}
                    onClick={() => {
                      void handleSkip(item);
                    }}
                    className={ACTION_BUTTON}
                  >
                    Skip
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {active.length > 3 && (
        <button
          type="button"
          data-testid="due-show-all-toggle"
          aria-expanded={showAllActive}
          onClick={() => setShowAllActive((prev) => !prev)}
          className={`${ACTION_BUTTON} mt-3`}
        >
          {showAllActive
            ? 'Show fewer'
            : `Show all ${active.length} due items`}
        </button>
      )}

      {handled.length > 0 && (
        <div className="mt-4 border-t border-[var(--border-hairline)] pt-3">
          <button
            type="button"
            data-testid="due-handled-toggle"
            aria-expanded={handledOpen}
            aria-controls={handledOpen ? 'due-handled-list' : undefined}
            onClick={() => setHandledOpen((prev) => !prev)}
            className={ACTION_BUTTON}
          >
            Completed &amp; Skipped ({handled.length})
          </button>
          {handledOpen && (
            <ul id="due-handled-list" className="mt-3 space-y-2">
              {handled.map((item) => {
                const resolution = item.resolution;
                const isLogged = resolution?.status === 'logged';
                const busy = busyKey === item.occurrenceKey;
                const canRestore = !isLogged || !item.linkedTransactionExists;
                const amountText =
                  item.expectedAmount === null
                    ? 'Variable'
                    : formatSignedPhp(item.expectedAmount, { hideAmounts });
                return (
                  <li
                    key={item.occurrenceKey}
                    data-testid={`due-handled-row-${item.occurrenceKey}`}
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3 text-[var(--ink-secondary)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              isLogged
                                ? 'bg-semantic-positive-soft text-semantic-positive'
                                : 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)]'
                            }`}
                          >
                            {isLogged ? 'Logged' : 'Skipped'}
                          </span>
                          <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                            {sourceLabel(item.sourceKind)}
                          </span>
                          {resolution && (
                            <span className="text-xs text-[var(--ink-muted)]">
                              Resolved {formatDueShortDate(item.dueDate)}
                            </span>
                          )}
                          {isLogged && !item.linkedTransactionExists && (
                            <span className="rounded-full bg-[var(--semantic-warning-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--semantic-warning)]">
                              Transaction removed
                            </span>
                          )}
                        </div>
                        <h3 className="mt-1.5 break-words text-sm font-semibold text-[var(--ink-secondary)]">
                          {item.title}
                        </h3>
                        <p className="mt-0.5 break-words text-xs text-[var(--ink-muted)]">
                          {item.subtitle}
                        </p>
                      </div>
                      <span className="tabular-money shrink-0 whitespace-nowrap text-right text-sm font-medium text-[var(--ink-secondary)]">
                        {amountText}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {isLogged && (
                        <Link
                          href="/transactions"
                          className={ACTION_BUTTON}
                        >
                          View in Ledger
                        </Link>
                      )}
                      {canRestore && (
                        <button
                          type="button"
                          data-testid={`btn-restore-due-${item.occurrenceKey}`}
                          disabled={readOnly || busy}
                          onClick={() => {
                            void handleRestore(item);
                          }}
                          className={ACTION_BUTTON}
                        >
                          Restore
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

export { compactUrgencyLabel, formatDueShortDate };
