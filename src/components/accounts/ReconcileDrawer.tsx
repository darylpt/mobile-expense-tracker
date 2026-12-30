'use client';

// ============================================================
// ReconcileDrawer — Single-account inline reconciliation panel
//
// Displays expected balance as of a chosen date, lets the user
// enter their actual current balance (or Cash denominations
// when isCashAccount(account) is true), persists to IndexedDB
// balanceSnapshots, and shows signed Difference (surplus/shortage).
//
// Snapshots never auto-post adjustments; an explicit "Post
// Adjustment" action (with inline Confirm/Cancel) posts one
// reconciliation_adjustment row to converge expected to actual.
// ============================================================

import React, { useState, useMemo, useEffect, useCallback, useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import type { Account } from '@/types';
import { useTransactionContext } from '@/context/TransactionContext';
import { useAuth } from '@/context/AuthContext';
import { getAuthGeneration } from '@/lib/auth-scope';
import {
  deleteCashDenominationsByDate,
  getAllCashDenominations,
  getBalanceSnapshots,
  upsertBalanceSnapshot,
} from '@/lib/idb';
import {
  calculateExpectedBalances,
  calculateReconciliationDiff,
  isCashAccount,
} from '@/lib/reconciliation';
import { buildReconciliationAdjustmentDraft } from '@/lib/transaction-semantics';
import { formatSignedPhp, toCentavos } from '@/lib/money';
import { getToday } from '@/lib/utils';
import { toDisplayLiabilityBalance } from '@/lib/passbook';
import { isArchivedAccount, isLiabilityAccount } from '@/lib/account-types';
import { CashDenominationInput } from '@/components/available-balance/CashDenominationInput';
import { useMaskUntilFocus } from '@/hooks/useMaskUntilFocus';

export interface ReconcileDrawerProps {
  /** Account being reconciled */
  account: Account;
  /** Optional initial as-of ISO date (defaults to today) */
  initialDate?: string;
  /** Optional callback to close the drawer/panel */
  onClose?: () => void;
  /** Optional callback notified when a snapshot is persisted */
  onSaved?: (value: number) => void;
  /** Optional ref for the dialog heading (mobile sheet initial focus). */
  headingRef?: React.RefObject<HTMLHeadingElement | null>;
}

interface SnapshotScopeToken {
  readonly kind: 'reconcile-drawer-scope';
}

interface SnapshotBucket {
  readonly key: string;
  readonly token: SnapshotScopeToken;
  readonly value: number;
  readonly inputText: string;
  readonly updatedAt: number | null;
  readonly useSubSplit?: boolean;
  readonly subSplits?: { id: string; label: string; amount: number }[];
  readonly loaded: boolean;
  /** True once a snapshot is hydrated or the user enters a valid number. */
  readonly hasSnapshot: boolean;
  /** True when a persisted snapshot (or loaded cash denominations) existed at load. */
  readonly hydratedSnapshot: boolean;
  /** Which authority last populated the bucket (saved snapshot beats breakdown load). */
  readonly origin: 'none' | 'snapshot' | 'cash-load' | 'user';
}

function isScopeCurrent(
  token: SnapshotScopeToken,
  generation: number,
  liveToken: SnapshotScopeToken
): boolean {
  return getAuthGeneration() === generation && liveToken === token;
}

/** Map canonical signed snapshot value to the owed-positive display value. */
function toDisplaySnapshotValue(signedValue: number, liability: boolean): number {
  if (signedValue === 0) return 0;
  return liability ? -signedValue : signedValue;
}

/** Map owed-positive display input back to the canonical signed snapshot value. */
function toCanonicalSnapshotValue(displayValue: number, liability: boolean): number {
  if (displayValue === 0) return 0;
  return liability ? -displayValue : displayValue;
}

/** Neutral liability Amount Owed / Credit value (never crimson negative). */
function LiabilityBalanceValue({
  signedBalance,
  hideAmounts,
}: {
  signedBalance: number;
  hideAmounts: boolean;
}) {
  const display = toDisplayLiabilityBalance(signedBalance);
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      <span className="tabular-money">
        {formatSignedPhp(display.amountOwed, { hideAmounts })}
      </span>
      {display.isOverpayment && (
        <span className="rounded-full bg-semantic-positive-soft px-1.5 py-0.5 text-xs font-semibold text-semantic-positive">
          Credit {formatSignedPhp(display.overpaymentAmount, { hideAmounts })}
        </span>
      )}
    </span>
  );
}

export function ReconcileDrawer({
  account,
  initialDate,
  onClose,
  onSaved,
  headingRef,
}: ReconcileDrawerProps) {
  const { transactions, accounts, isScopeVerified, hideAmounts, addTransaction, refreshTransactions } =
    useTransactionContext();
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const currentAmountMask = useMaskUntilFocus(hideAmounts);

  const userId = user?.id ?? '';
  const canReadLocalData =
    isScopeVerified &&
    (authState === 'disabled' ||
      (authState === 'authenticated' && userId !== ''));

  const scopeKey = `${account.id}\u0000${authState}\u0000${userId}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [asOfDate, setAsOfDate] = useState<string>(() => initialDate || getToday());
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');

  const [bucketState, setBucketState] = useState<SnapshotBucket>(() => ({
    key: scopeKey,
    token: { kind: 'reconcile-drawer-scope' },
    value: 0,
    inputText: '',
    updatedAt: null,
    loaded: false,
    hasSnapshot: false,
    hydratedSnapshot: false,
    origin: 'none',
  }));

  let bucket = bucketState;
  if (bucketState.key !== scopeKey) {
    bucket = {
      key: scopeKey,
      token: { kind: 'reconcile-drawer-scope' },
      value: 0,
      inputText: '',
      updatedAt: null,
      loaded: false,
      hasSnapshot: false,
      hydratedSnapshot: false,
      origin: 'none',
    };
    setBucketState(bucket);
  }

  const scopeToken = bucket.token;
  const scopeTokenRef = useRef(scopeToken);
  useLayoutEffect(() => {
    scopeTokenRef.current = scopeToken;
  }, [scopeToken]);

  // Explicit post-adjustment flow state, reset on auth/scope transitions.
  const [adjustState, setAdjustState] = useState<{
    key: string;
    step: 'idle' | 'confirm' | 'posting';
    status: 'idle' | 'posted' | 'error';
    message: string | null;
  }>({ key: scopeKey, step: 'idle', status: 'idle', message: null });
  let adjust = adjustState;
  if (adjustState.key !== scopeKey) {
    adjust = { key: scopeKey, step: 'idle', status: 'idle', message: null };
    setAdjustState(adjust);
  }
  const adjustInFlightRef = useRef(false);
  const postAdjustButtonRef = useRef<HTMLButtonElement>(null);
  const cancelAdjustButtonRef = useRef<HTMLButtonElement>(null);
  const previousAdjustRef = useRef({ key: scopeKey, step: adjust.step });

  useEffect(() => {
    const previous = previousAdjustRef.current;
    previousAdjustRef.current = { key: scopeKey, step: adjust.step };
    if (previous.key !== scopeKey) return;
    if (adjust.step === 'confirm') {
      cancelAdjustButtonRef.current?.focus();
    } else if (previous.step === 'confirm' && adjust.step === 'idle') {
      postAdjustButtonRef.current?.focus();
    }
  }, [adjust.step, scopeKey]);

  const cashAccount = isCashAccount(account);
  const isLiability = isLiabilityAccount(account);
  const activeCashAccounts = (accounts ?? []).filter(
    (candidate) => !isArchivedAccount(candidate) && isCashAccount(candidate),
  );
  // Parked schema limitation: cashDenominations is not scoped per account, so
  // denomination mode is only offered when exactly one active cash account exists.
  const canUseDenominations =
    cashAccount && !isArchivedAccount(account) && activeCashAccounts.length === 1;
  const cashModeKey = `${scopeKey}\u0000${asOfDate}`;
  const [cashSnapshotState, setCashSnapshotState] = useState<{
    key: string;
    has: boolean;
    total: number | null;
  }>(() => ({ key: cashModeKey, has: false, total: null }));
  const [cashModeChoice, setCashModeChoice] = useState<{
    key: string;
    value: boolean | null;
  }>(() => ({ key: cashModeKey, value: null }));
  let activeCashChoice = cashModeChoice;
  if (cashModeChoice.key !== cashModeKey) {
    activeCashChoice = { key: cashModeKey, value: null };
    setCashModeChoice(activeCashChoice);
  }
  const hasCashSnapshotForDate =
    cashSnapshotState.key === cashModeKey && cashSnapshotState.has;
  const savedPlainValue =
    bucket.hasSnapshot &&
    (bucket.origin === 'snapshot' || bucket.origin === 'user')
      ? bucket.value
      : null;
  const conflictingCashSnapshot =
    hasCashSnapshotForDate &&
    savedPlainValue !== null &&
    cashSnapshotState.total !== null &&
    toCentavos(savedPlainValue) !== toCentavos(cashSnapshotState.total);
  const canAutoOpenCashDenominations =
    hasCashSnapshotForDate && !conflictingCashSnapshot && bucket.loaded;
  const showDenominations =
    canUseDenominations &&
    (activeCashChoice.value !== null
      ? activeCashChoice.value
      : canAutoOpenCashDenominations);

  useEffect(() => {
    if (!canReadLocalData) return;
    const key = cashModeKey;
    const generation = authGeneration;
    let cancelled = false;
    if (typeof getAllCashDenominations !== 'function') return;
    Promise.resolve(getAllCashDenominations())
      .then((records) => {
        if (cancelled || getAuthGeneration() !== generation) return;
        const byDenomination = new Map<number, number>();
        if (Array.isArray(records)) {
          for (const record of records) {
            if (record.date === asOfDate) {
              byDenomination.set(record.denomination, record.count);
            }
          }
        }
        let total = 0;
        for (const [denomination, count] of byDenomination) {
          total += denomination * count;
        }
        setCashSnapshotState({
          key,
          has: byDenomination.size > 0,
          total: byDenomination.size > 0 ? total : null,
        });
      })
      .catch(() => {
        if (cancelled || getAuthGeneration() !== generation) return;
        setCashSnapshotState({ key, has: false, total: null });
      });
    return () => {
      cancelled = true;
    };
  }, [canReadLocalData, authGeneration, cashModeKey, asOfDate]);

  // Load existing balance snapshot for this account within verified scope
  useEffect(() => {
    if (!canReadLocalData) return;

    const token = scopeToken;
    const generation = authGeneration;
    let cancelled = false;
    const isCurrent = () =>
      !cancelled &&
      canReadLocalData &&
      isScopeCurrent(token, generation, scopeTokenRef.current);

    getBalanceSnapshots()
      .then((snapshots) => {
        if (!isCurrent()) return;
        const snap = snapshots[account.id];
        if (!snap) {
          setBucketState((prev) => {
            if (prev.token !== token) return prev;
            if (
              prev.origin === 'user' ||
              prev.origin === 'cash-load' ||
              prev.hasSnapshot ||
              prev.inputText !== ''
            ) {
              // Cash-denomination hydration or an early user edit already
              // populated this scope; never clobber it with an empty snapshot.
              return { ...prev, loaded: true };
            }
            return {
              ...prev,
              value: 0,
              inputText: '',
              updatedAt: null,
              useSubSplit: undefined,
              subSplits: undefined,
              loaded: true,
              hasSnapshot: false,
              hydratedSnapshot: false,
              origin: 'none',
            };
          });
          return;
        }
        const storedValue = snap.value;
        const displayValue = toDisplaySnapshotValue(storedValue, isLiability);
        setBucketState((prev) => {
          if (prev.token !== token) return prev;
          if (prev.origin === 'user' || prev.origin === 'snapshot') {
            // Preserve an already-applied saved snapshot or early user edit.
            return { ...prev, loaded: true };
          }
          return {
            ...prev,
            value: storedValue,
            inputText: String(displayValue),
            updatedAt: snap.updatedAt ?? null,
            useSubSplit: snap.useSubSplit,
            subSplits: snap.subSplits,
            loaded: true,
            hasSnapshot: true,
            hydratedSnapshot: true,
            origin: 'snapshot',
          };
        });
      })
      .catch(() => {
        if (!isCurrent()) return;
        setBucketState((prev) =>
          prev.token === token ? { ...prev, loaded: true } : prev
        );
      });

    return () => {
      cancelled = true;
    };
  }, [account.id, canReadLocalData, scopeToken, authGeneration, isLiability]);

  const persistValue = useCallback(
    (nextValue: number, nextInputText: string) => {
      if (!canReadLocalData || getAuthGeneration() !== authGeneration) return;
      const token = scopeToken;
      const generation = authGeneration;
      const now = Date.now();

      setBucketState((prev) =>
        prev.token === token
          ? {
              ...prev,
              value: nextValue,
              inputText: nextInputText,
              updatedAt: now,
              loaded: true,
              hasSnapshot: true,
              hydratedSnapshot: true,
              origin: 'user',
            }
          : prev
      );

      setSaveStatus('saving');
      setAdjustState((prev) =>
        prev.key === scopeKey
          ? { ...prev, step: 'idle', status: 'idle', message: null }
          : prev
      );
      upsertBalanceSnapshot(account.id, {
        value: nextValue,
        useSubSplit: bucket.useSubSplit,
        subSplits: bucket.subSplits,
      })
        .then(() => {
          if (isScopeCurrent(token, generation, scopeTokenRef.current)) {
            setSaveStatus('saved');
            onSaved?.(nextValue);
          }
        })
        .catch(() => {
          if (isScopeCurrent(token, generation, scopeTokenRef.current)) {
            setSaveStatus('idle');
          }
        });
    },
    [account.id, canReadLocalData, authGeneration, scopeToken, scopeKey, onSaved, bucket.useSubSplit, bucket.subSplits]
  );

  const handleManualInputChange = useCallback(
    (raw: string) => {
      if (!canReadLocalData || getAuthGeneration() !== authGeneration) {
        return;
      }
      setAdjustState((prev) =>
        prev.key === scopeKey
          ? { ...prev, step: 'idle', status: 'idle', message: null }
          : prev
      );
      const trimmed = raw.trim();
      const parsed = Number(trimmed);
      const isValid =
        trimmed !== '' &&
        trimmed !== '-' &&
        trimmed !== '.' &&
        trimmed !== '-.' &&
        Number.isFinite(parsed);
      if (!isValid) {
        setBucketState((prev) => {
          if (prev.token !== scopeToken) return prev;
          if (!prev.hydratedSnapshot) {
            return {
              ...prev,
              inputText: raw,
              value: 0,
              hasSnapshot: false,
            };
          }
          return { ...prev, inputText: raw };
        });
        return;
      }
      const displayValue = parsed === 0 ? 0 : parsed;
      const nextValue = toCanonicalSnapshotValue(displayValue, isLiability);
      persistValue(nextValue, raw);
      if (canUseDenominations) {
        setCashSnapshotState((previous) =>
          previous.key === cashModeKey
            ? { key: previous.key, has: false, total: null }
            : previous,
        );
        if (typeof deleteCashDenominationsByDate === 'function') {
          void Promise.resolve(deleteCashDenominationsByDate(asOfDate)).catch(
            () => {},
          );
        }
      }
    },
    [
      canReadLocalData,
      authGeneration,
      persistValue,
      isLiability,
      scopeKey,
      scopeToken,
      canUseDenominations,
      cashModeKey,
      asOfDate,
      setAdjustState,
      setCashSnapshotState,
    ]
  );

  const handleCashTotalChange = useCallback(
    (total: number, meta?: { source: 'load' | 'edit' }) => {
      if (meta?.source === 'load') {
        // Hydrate displayed value only when no saved snapshot/entry exists;
        // never trigger an IDB write or overwrite a saved plain total.
        const storedTotal = toCanonicalSnapshotValue(total, isLiability);
        setBucketState((prev) =>
          prev.token === scopeToken &&
          (prev.origin === 'none' || prev.origin === 'cash-load')
            ? {
                ...prev,
                value: storedTotal,
                inputText: String(total),
                hasSnapshot: true,
                hydratedSnapshot: true,
                loaded: true,
                origin: 'cash-load',
              }
            : prev
        );
        return;
      }
      const storedTotal = toCanonicalSnapshotValue(total, isLiability);
      persistValue(storedTotal, String(total));
    },
    [persistValue, scopeToken, isLiability]
  );

  const expectedBalance = useMemo(() => {
    if (!canReadLocalData) return 0;
    const rows = calculateExpectedBalances(transactions, accounts, asOfDate);
    const match = rows.find((r) => r.accountId === account.id);
    return match ? match.expected : account.startingBalance;
  }, [canReadLocalData, transactions, accounts, asOfDate, account.id, account.startingBalance]);

  const { difference, status } = useMemo(
    () => calculateReconciliationDiff(bucket.value, expectedBalance),
    [bucket.value, expectedBalance]
  );

  const hasAdjustment =
    canReadLocalData &&
    isScopeVerified &&
    bucket.loaded &&
    bucket.hasSnapshot &&
    toCentavos(difference) !== 0;

  const handleConfirmAdjustment = useCallback(async () => {
    if (!canReadLocalData || !isScopeVerified) return;
    if (getAuthGeneration() !== authGeneration) return;
    if (adjustInFlightRef.current) return;
    if (!bucket.hasSnapshot) return;
    if (toCentavos(difference) === 0) return;

    const token = scopeToken;
    const generation = authGeneration;
    adjustInFlightRef.current = true;
    setAdjustState((prev) =>
      prev.key === scopeKey
        ? { ...prev, step: 'posting', status: 'idle', message: null }
        : prev
    );

    try {
      if (typeof addTransaction !== 'function') {
        throw new Error('Transaction service unavailable');
      }
      const draft = buildReconciliationAdjustmentDraft(
        account.id,
        difference,
        asOfDate
      );
      await addTransaction(draft);
      await refreshTransactions?.();
      if (!isScopeCurrent(token, generation, scopeTokenRef.current)) return;
      setAdjustState({
        key: scopeKey,
        step: 'idle',
        status: 'posted',
        message: 'Reconciliation adjustment posted. Expected balance now matches actual.',
      });
    } catch (err) {
      if (!isScopeCurrent(token, generation, scopeTokenRef.current)) return;
      const message =
        err instanceof Error ? err.message : 'Failed to post reconciliation adjustment';
      setAdjustState({
        key: scopeKey,
        step: 'idle',
        status: 'error',
        message,
      });
    } finally {
      adjustInFlightRef.current = false;
    }
  }, [
    canReadLocalData,
    isScopeVerified,
    authGeneration,
    difference,
    bucket.hasSnapshot,
    scopeToken,
    scopeKey,
    addTransaction,
    refreshTransactions,
    account.id,
    asOfDate,
  ]);

  const hasEnteredCurrent = bucket.hasSnapshot;

  const diffColorClass = !hasEnteredCurrent
    ? 'text-[var(--ink-muted)]'
    : status === 'surplus'
      ? 'text-semantic-positive'
      : status === 'shortage'
        ? 'text-semantic-danger'
        : 'text-[var(--ink-secondary)]';

  const statusBadgeClass = !hasEnteredCurrent
    ? 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)]'
    : status === 'surplus'
      ? 'bg-[var(--semantic-positive-soft)] text-semantic-positive'
      : status === 'shortage'
        ? 'bg-[var(--semantic-danger-soft)] text-semantic-danger'
        : 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)]';

  const statusLabel = !hasEnteredCurrent
    ? '—'
    : status === 'surplus'
      ? 'Surplus'
      : status === 'shortage'
        ? 'Shortage'
        : 'Balanced';

  if (!canReadLocalData) {
    return (
      <div className="passbook-card p-4 text-sm text-[var(--ink-muted)]">
        Verifying account scope…
      </div>
    );
  }

  return (
    <section
      aria-label={`Reconcile ${account.name}`}
      className="passbook-card animate-fade-in p-4 sm:p-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <h2
              ref={headingRef}
              tabIndex={headingRef ? -1 : undefined}
              className="scroll-mt-4 rounded-sm text-sm font-semibold text-[var(--ink-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
            >
              Reconcile {account.name}
            </h2>
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${statusBadgeClass}`}
            >
              {statusLabel}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            {isLiability
              ? 'Compare your recorded ledger amount owed against your actual owed balance.'
              : 'Compare your recorded ledger balance against your actual balance.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-[var(--ink-secondary)]">
            <span>As of</span>
            <input
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value || getToday())}
              aria-label={`Reconciliation date for ${account.name}`}
              className="min-h-11 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1 text-xs tabular-money text-[var(--ink-primary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] lg:min-h-9"
            />
          </label>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close reconcile panel"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                aria-hidden="true"
                className="h-4 w-4"
              >
                <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Metrics Summary */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(160px,1fr))]">
        <div className="min-w-0 rounded-lg bg-[var(--surface-subtle)]/70 p-3">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
            {isLiability ? 'Expected Owed' : 'Expected Balance'}
          </p>
          {isLiability ? (
            <p className="mt-1 text-base font-bold tabular-money text-[var(--ink-primary)]">
              <LiabilityBalanceValue
                signedBalance={expectedBalance}
                hideAmounts={hideAmounts}
              />
            </p>
          ) : (
            <p
              className={`mt-1 text-base font-bold tabular-money ${
                expectedBalance < 0
                  ? 'text-semantic-danger'
                  : 'text-[var(--ink-primary)]'
              }`}
            >
              {formatSignedPhp(expectedBalance, { hideAmounts })}
            </p>
          )}
        </div>

        <div className="min-w-0 rounded-lg bg-[var(--surface-subtle)]/70 p-3">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
            {isLiability ? 'Current Owed' : 'Actual / Current'}
          </p>
          {!hasEnteredCurrent ? (
            <p
              data-testid="reconcile-current-value"
              className="mt-1 text-base font-bold tabular-money text-[var(--ink-muted)]"
            >
              —
            </p>
          ) : isLiability ? (
            <p
              data-testid="reconcile-current-value"
              className="mt-1 text-base font-bold tabular-money text-[var(--ink-primary)]"
            >
              <LiabilityBalanceValue
                signedBalance={bucket.value}
                hideAmounts={hideAmounts}
              />
            </p>
          ) : (
            <p
              data-testid="reconcile-current-value"
              className="mt-1 text-base font-bold tabular-money text-[var(--ink-primary)]"
            >
              {formatSignedPhp(bucket.value, { hideAmounts })}
            </p>
          )}
        </div>

        <div className="min-w-0 rounded-lg bg-[var(--surface-subtle)]/70 p-3">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
            Difference
          </p>
          <p
            data-testid="reconcile-difference-value"
            className={`mt-1 whitespace-nowrap text-base font-bold tabular-money ${diffColorClass}`}
          >
            {hasEnteredCurrent
              ? formatSignedPhp(difference, { showPlus: true, hideAmounts })
              : '—'}
          </p>
        </div>
      </div>

      {/* Explicit Post Adjustment panel (opt-in, never auto-posts) */}
      {hasAdjustment && (
        <div className="mt-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/50 p-3">
          <p className="text-xs text-[var(--ink-secondary)]">
            Posts a reconciliation adjustment to match your actual balance. Excluded from monthly income, spending, and budgets.
          </p>
          <div className="mt-2.5">
            {adjust.step === 'confirm' ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[var(--ink-secondary)]">
                  Post{' '}
                  <span className="font-semibold tabular-money text-[var(--ink-primary)]">
                    {formatSignedPhp(difference, { showPlus: true, hideAmounts })}
                  </span>{' '}
                  adjustment to {account.name}?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    ref={cancelAdjustButtonRef}
                    type="button"
                    data-testid="btn-cancel-adjustment"
                    onClick={() =>
                      setAdjustState((prev) =>
                        prev.key === scopeKey
                          ? { ...prev, step: 'idle', status: 'idle', message: null }
                          : prev
                      )
                    }
                    className="inline-flex min-h-11 items-center justify-center rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--ink-secondary)] transition hover:bg-[var(--surface-card)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="btn-confirm-adjustment"
                    onClick={handleConfirmAdjustment}
                    className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                  >
                    Confirm
                  </button>
                </div>
              </div>
            ) : adjust.step === 'posting' ? (
              <p className="text-xs font-medium text-[var(--ink-secondary)]">
                Posting reconciliation adjustment…
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[var(--ink-muted)]">
                  Difference:{' '}
                  <span className={`font-semibold tabular-money ${diffColorClass}`}>
                    {formatSignedPhp(difference, { showPlus: true, hideAmounts })}
                  </span>
                </span>
                <button
                  ref={postAdjustButtonRef}
                  type="button"
                  data-testid="btn-post-adjustment"
                  onClick={() =>
                    setAdjustState((prev) =>
                      prev.key === scopeKey
                        ? { ...prev, step: 'confirm', status: 'idle', message: null }
                        : prev
                    )
                  }
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                >
                  Post Adjustment
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {adjust.status === 'posted' && adjust.message && (
        <p
          role="status"
          data-testid="adjustment-status"
          className="mt-3 rounded-lg bg-semantic-positive-soft px-3 py-2 text-xs font-medium text-semantic-positive"
        >
          {adjust.message}
        </p>
      )}

      {adjust.status === 'error' && adjust.message && (
        <p
          role="alert"
          className="mt-3 rounded-lg bg-semantic-danger-soft px-3 py-2 text-xs text-semantic-danger"
        >
          {adjust.message}
        </p>
      )}

      {/* Input Area */}
      <div className="mt-4 space-y-3">
        {canUseDenominations && showDenominations ? (
          <div
            data-testid="reconcile-cash-denomination-region"
            className="w-full space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--ink-secondary)]">
                Cash Denomination Breakdown
              </span>
              <button
                type="button"
                onClick={() => setCashModeChoice({ key: cashModeKey, value: false })}
                className="inline-flex min-h-11 items-center rounded-md px-1 text-xs font-medium text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                Enter total instead
              </button>
            </div>
            <CashDenominationInput
              key={scopeKey}
              date={asOfDate}
              accountId={account.id}
              hideAmounts={hideAmounts}
              fallbackTotal={bucket.hasSnapshot ? bucket.value : undefined}
              onTotalChange={handleCashTotalChange}
            />
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor={`reconcile-input-${account.id}`}
                className="text-xs font-medium text-[var(--ink-secondary)]"
              >
                {isLiability ? 'Current Owed' : 'Current Balance'}
              </label>
              {canUseDenominations && (
                <button
                  type="button"
                  onClick={() => setCashModeChoice({ key: cashModeKey, value: true })}
                  className="inline-flex min-h-11 items-center rounded-md px-1 text-xs font-medium text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                >
                  Use cash denominations
                </button>
              )}
            </div>
            <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] transition-colors focus-within:border-[var(--accent-primary)] focus-within:ring-2 focus-within:ring-[var(--accent-ring)]">
              {!currentAmountMask.masked && (
                <span className="pl-3 text-sm text-[var(--ink-muted)]">₱</span>
              )}
              <input
                id={`reconcile-input-${account.id}`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder={
                  currentAmountMask.masked
                    ? '****'
                    : isLiability
                      ? 'Enter owed'
                      : 'Enter balance'
                }
                value={currentAmountMask.masked ? '' : bucket.inputText}
                onChange={(e) => handleManualInputChange(e.target.value)}
                onFocus={currentAmountMask.handleFocus}
                onBlur={currentAmountMask.handleBlur}
                aria-label={
                  isLiability
                    ? `Current owed for ${account.name}`
                    : `Current balance for ${account.name}`
                }
                className="min-h-11 w-full bg-transparent px-3 py-2 text-right text-sm tabular-money text-[var(--ink-primary)] outline-none placeholder:text-[var(--ink-muted)] lg:min-h-9"
              />
            </div>
            {isLiability && (
              <p className="text-xs text-[var(--ink-muted)]">
                Enter the amount owed as a positive number. If the account is overpaid,
                enter a negative number for the credit.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Footer metadata & link */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3 text-xs text-[var(--ink-muted)]">
        <div className="flex items-center gap-2">
          <span>
            {saveStatus === 'saving'
              ? 'Saving…'
              : saveStatus === 'saved'
                ? 'Saved to balance snapshot'
                : bucket.updatedAt
                  ? `Updated ${new Date(bucket.updatedAt).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                    })}`
                  : 'Snapshots are saved separately from posted adjustments.'}
          </span>
        </div>
        <Link
          href="/available-balance"
          className="inline-flex min-h-11 items-center rounded-md font-medium text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
        >
          Full reconciliation table →
        </Link>
      </div>
    </section>
  );
}
