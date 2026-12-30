// ============================================================
// CashDenominationInput - Enter cash counts per denomination
//
// Standard PHP denominations: ₱1000, ₱500, ₱200, ₱100, ₱50,
// ₱20, ₱10, ₱5, ₱1.
//
// Loads existing snapshot from IndexedDB for the given date,
// reports total via onTotalChange, and can save a new snapshot.
// ============================================================

'use client';

import React, { useState, useEffect, useCallback, useRef, useId } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import {
  getCashDenominationsForAccountDate,
  addCashDenomination,
  deleteCashDenominationsByDate,
} from '@/lib/idb';
import { getAuthGeneration } from '@/lib/auth-scope';
import { formatSignedPhp, toCentavos } from '@/lib/money';
import { Button } from '@/components/common/Button';

/** Standard Philippine peso denominations */
const DENOMINATIONS = [1000, 500, 200, 100, 50, 20, 10, 5, 1];

export interface CashDenominationInputProps {
  /** ISO date for the snapshot (the Date Check value) */
  date: string;
  /** Required account scope for this breakdown (legacy null rows never match). */
  accountId: string;
  /** Optional privacy flag to mask displayed total */
  hideAmounts?: boolean;
  /** Saved plain total carried into view until counts are entered/saved. */
  fallbackTotal?: number;
  /** Called on initial IdB hydration ('load') and explicit breakdown save ('edit'). */
  onTotalChange?: (total: number, meta?: { source: 'load' | 'edit' }) => void;
}

export function CashDenominationInput({
  date,
  accountId,
  hideAmounts = false,
  fallbackTotal,
  onTotalChange,
}: CashDenominationInputProps) {
  const instanceId = useId();
  const { isScopeVerified } = useTransactionContext();
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const userId = user?.id ?? '';
  const canReadLocalData =
    isScopeVerified &&
    (authState === 'disabled' ||
      (authState === 'authenticated' && userId !== ''));

  const scopeKey = `${accountId}\u0000${date}\u0000${authState}\u0000${userId}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [countsState, setCountsState] = useState<{
    key: string;
    counts: Record<number, number>;
  }>(() => ({ key: scopeKey, counts: {} }));
  const [saving, setSaving] = useState(false);
  const [savedState, setSavedState] = useState<{ key: string; value: boolean }>(
    () => ({ key: scopeKey, value: false }),
  );
  const [entryState, setEntryState] = useState<{
    key: string;
    edited: boolean;
    loadedSnapshot: boolean;
    loadedTotal: number | null;
  }>(() => ({ key: scopeKey, edited: false, loadedSnapshot: false, loadedTotal: null }));

  let activeCounts = countsState.counts;
  if (countsState.key !== scopeKey) {
    activeCounts = {};
    setCountsState({ key: scopeKey, counts: {} });
  }
  let activeSaved = savedState.value;
  if (savedState.key !== scopeKey) {
    activeSaved = false;
    setSavedState({ key: scopeKey, value: false });
  }
  let activeEntry = entryState;
  if (entryState.key !== scopeKey) {
    activeEntry = { key: scopeKey, edited: false, loadedSnapshot: false, loadedTotal: null };
    setEntryState(activeEntry);
  }
  const counts = canReadLocalData ? activeCounts : {};

  // Refs keep async continuations fresh without triggering effect re-runs.
  const onTotalChangeRef = useRef(onTotalChange);
  useEffect(() => {
    onTotalChangeRef.current = onTotalChange;
  }, [onTotalChange]);
  const fallbackTotalRef = useRef(fallbackTotal);
  useEffect(() => {
    fallbackTotalRef.current = fallbackTotal;
  }, [fallbackTotal]);

  // Load existing denominations for this account+date only when auth scope is verified
  useEffect(() => {
    if (!canReadLocalData) return;
    const activeKey = scopeKey;
    const generation = authGeneration;
    let cancelled = false;
    getCashDenominationsForAccountDate(accountId, date)
      .then((records) => {
        if (cancelled || getAuthGeneration() !== generation) return;
        const filtered = records.filter(
          (r) => r.date === date && r.accountId === accountId,
        );
        const loaded: Record<number, number> = {};
        // Later saves overwrite earlier ones (most recent snapshot wins)
        for (const r of filtered) {
          loaded[r.denomination] = r.count;
        }
        const loadedTotal = DENOMINATIONS.reduce(
          (sum, d) => sum + d * (loaded[d] ?? 0),
          0
        );
        const fallback = fallbackTotalRef.current;
        const hasFallback =
          typeof fallback === 'number' && Number.isFinite(fallback);
        // A saved plain total is authoritative over an older/stale breakdown.
        // Never hydrate contradictory counts or report them as the live total.
        const staleBreakdown =
          filtered.length > 0 &&
          hasFallback &&
          toCentavos(loadedTotal) !== toCentavos(fallback as number);
        setCountsState((prev) =>
          prev.key === activeKey
            ? { key: activeKey, counts: staleBreakdown ? {} : { ...loaded } }
            : prev
        );
        setEntryState((prev) =>
          prev.key === activeKey
            ? {
                ...prev,
                loadedSnapshot: filtered.length > 0 && !staleBreakdown,
                loadedTotal: filtered.length > 0 && !staleBreakdown ? loadedTotal : null,
              }
            : prev
        );
        if (filtered.length > 0 && !staleBreakdown) {
          onTotalChangeRef.current?.(loadedTotal, { source: 'load' });
        }
      })
      .catch(() => {
        // Ignore IDB read errors; user can still enter counts manually
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, date, canReadLocalData, authGeneration, scopeKey]);

  const hasFallback =
    typeof fallbackTotal === 'number' && Number.isFinite(fallbackTotal);
  // If a plain total arrives after an old breakdown loaded, still prefer the
  // carried plain total until the user explicitly edits/saves counts.
  const conflictingBreakdown =
    !activeEntry.edited &&
    activeEntry.loadedSnapshot &&
    hasFallback &&
    toCentavos(activeEntry.loadedTotal ?? 0) !== toCentavos(fallbackTotal as number);
  const displayCounts = conflictingBreakdown ? {} : counts;
  const computedTotal = DENOMINATIONS.reduce(
    (sum, d) => sum + d * (displayCounts[d] ?? 0),
    0
  );
  const usingFallback =
    !activeEntry.edited &&
    (!activeEntry.loadedSnapshot || conflictingBreakdown) &&
    hasFallback;
  const total = usingFallback ? (fallbackTotal as number) : computedTotal;
  const canSave =
    activeEntry.edited || (activeEntry.loadedSnapshot && !conflictingBreakdown);

  const handleCountChange = useCallback(
    (denomination: number, value: string) => {
      const count = Math.max(0, parseInt(value, 10) || 0);
      setCountsState((prev) => {
        const base =
          prev.key === scopeKey
            ? conflictingBreakdown
              ? {}
              : prev.counts
            : {};
        const next = { ...base, [denomination]: count };
        return { key: scopeKey, counts: next };
      });
      setEntryState((prev) =>
        prev.key === scopeKey ? { ...prev, edited: true } : prev
      );
      setSavedState((prev) =>
        prev.key === scopeKey ? { ...prev, value: false } : prev,
      );
    },
    [scopeKey, conflictingBreakdown]
  );

  const handleSave = async () => {
    if (!canSave || !canReadLocalData || getAuthGeneration() !== authGeneration) return;
    const generation = authGeneration;
    setSaving(true);
    try {
      // Clear only this account+date's prior records before save to prevent
      // duplicates without touching other accounts or legacy unresolved rows.
      await deleteCashDenominationsByDate(date, accountId);
      for (const [denomination, count] of Object.entries(counts)) {
        if (getAuthGeneration() !== generation) return;
        if (count > 0) {
          await addCashDenomination({
            accountId,
            date,
            denomination: Number(denomination),
            count,
          });
        }
      }
      if (getAuthGeneration() === generation) {
        setSavedState((prev) =>
          prev.key === scopeKey ? { ...prev, value: true } : prev,
        );
        setEntryState((prev) =>
          prev.key === scopeKey
            ? { ...prev, loadedSnapshot: true, loadedTotal: computedTotal }
            : prev
        );
        onTotalChangeRef.current?.(computedTotal, { source: 'edit' });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        {DENOMINATIONS.map((denom) => {
          const inputId = `${instanceId}-denom-${denom}`;
          return (
            <div key={denom} className="flex items-center justify-between gap-3">
              <label
                htmlFor={inputId}
                className="w-20 text-sm font-medium tabular-money text-[var(--ink-secondary)]"
              >
                ₱{denom.toLocaleString()}
              </label>
              <input
                id={inputId}
                type="number"
                min={0}
                step={1}
                value={displayCounts[denom] ?? 0}
                onChange={(e) => handleCountChange(denom, e.target.value)}
                className="min-h-11 w-24 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1.5 text-right text-sm tabular-money text-[var(--ink-primary)] transition-colors focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] lg:min-h-9"
              />
            </div>
          );
        })}
      </div>

      {usingFallback && (
        <p
          data-testid="cash-denomination-fallback-note"
          className="text-xs text-[var(--ink-muted)]"
        >
          Showing your saved total until you enter a breakdown.
        </p>
      )}

      {/* Running total */}
      <div className="flex items-center justify-between rounded-lg bg-[var(--surface-subtle)] px-3 py-2">
        <span className="text-sm font-medium text-[var(--ink-secondary)]">Total</span>
        <span className="text-base font-bold tabular-money text-[var(--ink-primary)]">
          {formatSignedPhp(total, { hideAmounts })}
        </span>
      </div>

      {/* Explicit breakdown save: persists counts and the reconciled total together */}
      <Button
        variant="secondary"
        size="sm"
        onClick={handleSave}
        disabled={!canSave}
        isLoading={saving}
        className="min-h-11 w-full lg:min-h-9"
      >
        {activeSaved ? 'Saved!' : 'Save Breakdown'}
      </Button>
    </div>
  );
}
