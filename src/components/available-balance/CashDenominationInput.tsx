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
import { getAllCashDenominations, addCashDenomination, deleteCashDenominationsByDate } from '@/lib/idb';
import { getAuthGeneration } from '@/lib/auth-scope';
import { formatSignedPhp } from '@/lib/money';
import { Button } from '@/components/common/Button';

/** Standard Philippine peso denominations */
const DENOMINATIONS = [1000, 500, 200, 100, 50, 20, 10, 5, 1];

export interface CashDenominationInputProps {
  /** ISO date for the snapshot (the Date Check value) */
  date: string;
  /** Optional account ID (supports both legacy 'cash' and UUID-migrated Cash accounts) */
  accountId?: string;
  /** Optional privacy flag to mask displayed total */
  hideAmounts?: boolean;
  /** Called whenever the computed total changes (source='load' on initial IDB hydration, 'edit' on user input) */
  onTotalChange?: (total: number, meta?: { source: 'load' | 'edit' }) => void;
}

export function CashDenominationInput({
  date,
  hideAmounts = false,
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

  const scopeKey = `${date}\u0000${authState}\u0000${userId}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [countsState, setCountsState] = useState<{
    key: string;
    counts: Record<number, number>;
  }>(() => ({ key: scopeKey, counts: {} }));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  let activeCounts = countsState.counts;
  if (countsState.key !== scopeKey) {
    activeCounts = {};
    setCountsState({ key: scopeKey, counts: {} });
  }
  const counts = canReadLocalData ? activeCounts : {};

  // Ref keeps the callback fresh without triggering effect re-runs
  const onTotalChangeRef = useRef(onTotalChange);
  useEffect(() => {
    onTotalChangeRef.current = onTotalChange;
  }, [onTotalChange]);

  // Load existing denominations for this date only when auth scope is verified
  useEffect(() => {
    if (!canReadLocalData) return;
    const activeKey = scopeKey;
    const generation = authGeneration;
    let cancelled = false;
    getAllCashDenominations()
      .then((records) => {
        if (cancelled || getAuthGeneration() !== generation) return;
        const filtered = records.filter((r) => r.date === date);
        const loaded: Record<number, number> = {};
        // Later saves overwrite earlier ones (most recent snapshot wins)
        for (const r of filtered) {
          loaded[r.denomination] = r.count;
        }
        setCountsState((prev) =>
          prev.key === activeKey ? { key: activeKey, counts: { ...loaded } } : prev
        );
        if (filtered.length > 0) {
          const loadedTotal = DENOMINATIONS.reduce(
            (sum, d) => sum + d * (loaded[d] ?? 0),
            0
          );
          onTotalChangeRef.current?.(loadedTotal, { source: 'load' });
        }
      })
      .catch(() => {
        // Ignore IDB read errors; user can still enter counts manually
      });
    return () => {
      cancelled = true;
    };
  }, [date, canReadLocalData, authGeneration, scopeKey]);

  const total = DENOMINATIONS.reduce((sum, d) => sum + d * (counts[d] ?? 0), 0);

  const handleCountChange = useCallback(
    (denomination: number, value: string) => {
      const count = Math.max(0, parseInt(value, 10) || 0);
      setCountsState((prev) => {
        const base = prev.key === scopeKey ? prev.counts : {};
        const next = { ...base, [denomination]: count };
        const nextTotal = DENOMINATIONS.reduce(
          (sum, d) => sum + d * (next[d] ?? 0),
          0
        );
        onTotalChangeRef.current?.(nextTotal, { source: 'edit' });
        return { key: scopeKey, counts: next };
      });
      setSaved(false);
    },
    [scopeKey]
  );

  const handleSave = async () => {
    if (!canReadLocalData || getAuthGeneration() !== authGeneration) return;
    const generation = authGeneration;
    setSaving(true);
    try {
      // Clear existing records for this date before save to prevent duplicates
      await deleteCashDenominationsByDate(date);
      for (const [denomination, count] of Object.entries(counts)) {
        if (getAuthGeneration() !== generation) return;
        if (count > 0) {
          await addCashDenomination({
            date,
            denomination: Number(denomination),
            count,
          });
        }
      }
      if (getAuthGeneration() === generation) {
        setSaved(true);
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
                value={counts[denom] ?? 0}
                onChange={(e) => handleCountChange(denom, e.target.value)}
                className="min-h-11 w-24 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1.5 text-right text-sm tabular-money text-[var(--ink-primary)] transition-colors focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] sm:min-h-9"
              />
            </div>
          );
        })}
      </div>

      {/* Running total */}
      <div className="flex items-center justify-between rounded-lg bg-[var(--surface-subtle)] px-3 py-2">
        <span className="text-sm font-medium text-[var(--ink-secondary)]">Total</span>
        <span className="text-base font-bold tabular-money text-[var(--ink-primary)]">
          {formatSignedPhp(total, { hideAmounts })}
        </span>
      </div>

      {/* Save button */}
      <Button
        variant="secondary"
        size="sm"
        onClick={handleSave}
        isLoading={saving}
        className="min-h-11 w-full sm:min-h-9"
      >
        {saved ? 'Saved!' : 'Save Snapshot'}
      </Button>
    </div>
  );
}
