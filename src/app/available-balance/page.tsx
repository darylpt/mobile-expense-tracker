// ============================================================
// Available Balance (Cash Reconciliation) screen
//
// Mirrors the "Available Balance" sheet tab — shows expected vs
// current balance per account as of today.
//
// Reconciliation compares against saved snapshots; posting an
// adjustment is always an explicit Confirm step per account.
// ============================================================

'use client';

import React, { useState, useMemo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import {
  deleteCashDenominationsByDate,
  getCashDenominationsForAccountDate,
  getBalanceSnapshots,
  upsertBalanceSnapshot,
} from '@/lib/idb';
import Link from 'next/link';
import { useTransactionContext } from '@/context/TransactionContext';
import { useAuth } from '@/context/AuthContext';
import { getAuthGeneration } from '@/lib/auth-scope';
import {
  calculateExpectedBalances,
  calculateReconciliationDiff,
  isCashAccount,
  type ExpectedBalanceRow,
} from '@/lib/reconciliation';
import { buildReconciliationAdjustmentDraft } from '@/lib/transaction-semantics';
import { formatSignedPhp, toCentavos } from '@/lib/money';
import { getToday } from '@/lib/utils';
import { isLiabilityAccount } from '@/lib/account-types';
import { toDisplayLiabilityBalance } from '@/lib/passbook';
import { Header } from '@/components/layout/Header';
import { CashDenominationInput } from '@/components/available-balance/CashDenominationInput';
import { useMaskUntilFocus } from '@/hooks/useMaskUntilFocus';

type BalanceSnapshotMap = Awaited<ReturnType<typeof getBalanceSnapshots>>;

/** Identity of one scope instance. Shape is irrelevant; only identity is. */
interface BalanceScopeToken {
  readonly kind: 'available-balance-scope';
}

interface BalanceScopeBucket {
  /** Auth descriptor this bucket belongs to. */
  readonly key: string;
  /** Unique per scope instance; never reused across transitions. */
  readonly token: BalanceScopeToken;
  readonly balances: BalanceSnapshotMap;
  readonly phase: 'locked' | 'loading' | 'ready';
}

/**
 * True only while work captured under `token`/`generation` is still live.
 * Async read, migration, and persistence continuations share this fence.
 */
function isScopeCurrent(
  token: BalanceScopeToken,
  generation: number,
  liveToken: BalanceScopeToken,
): boolean {
  return getAuthGeneration() === generation && liveToken === token;
}

/** Canonical signed liability snapshots store owed as negative; UI shows owed positive. */
function toDisplayOwedValue(signedValue: number): number {
  return signedValue === 0 ? 0 : -signedValue;
}

/** Map the positive-owed input value back to the canonical signed snapshot value. */
function toCanonicalSignedValue(displayValue: number): number {
  return displayValue === 0 ? 0 : -displayValue;
}

function isRowLiability(row: ExpectedBalanceRow): boolean {
  return isLiabilityAccount({ accountType: row.accountType });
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

export default function AvailableBalancePage() {
  const {
    transactions,
    accounts,
    isLoading,
    isScopeVerified,
    hideAmounts = false,
    addTransaction,
    refreshTransactions,
  } = useTransactionContext();
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const [asOfDate, setAsOfDate] = useState<string>(() => getToday());

  const userId = user?.id ?? '';
  // IndexedDB is readable only once the provider verified local ownership.
  // Disabled (no Supabase) mode is local-only, so verification alone owns it.
  const canReadLocalData =
    isScopeVerified &&
    (authState === 'disabled' ||
      (authState === 'authenticated' && userId !== ''));

  // Identity + ownership descriptor for this render. Generation advances on
  // every identity transition; the marker distinguishes verification flips.
  const scopeKey = `${authState}\u0000${userId}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  // Persisted to IndexedDB so values sync across devices via Supabase.
  // Balances live in a bucket bound to one verified auth scope.
  const [bucketState, setBucketState] = useState<BalanceScopeBucket>(() => ({
    key: scopeKey,
    token: { kind: 'available-balance-scope' },
    balances: {},
    phase: canReadLocalData ? 'loading' : 'locked',
  }));

  // Descriptor change: reset during render and return the safe empty/locked
  // bucket for this very render. No previous-scope balance, timestamp or
  // sub-split is ever observable, even before the passive load effect runs.
  // A fresh token means old continuations cannot regain authority if the
  // descriptor later becomes equal again (A verified -> locked -> A verified).
  let bucket = bucketState;
  if (bucketState.key !== scopeKey) {
    bucket = {
      key: scopeKey,
      token: { kind: 'available-balance-scope' },
      balances: {},
      phase: canReadLocalData ? 'loading' : 'locked',
    };
    setBucketState(bucket);
  }
  const scopeToken = bucket.token;
  const currentBalances = bucket.balances;
  const phase = bucket.phase;

  // Raw per-account input drafts while editing (scope-fenced, reset on scope
  // transitions). Keeping the raw string lets intermediate values such as
  // "-", "0.", and "" stay visible without coercing them to 0.
  const [draftState, setDraftState] = useState<{
    key: string;
    inputs: Record<string, string>;
  }>(() => ({ key: scopeKey, inputs: {} }));
  let draftInputs = draftState.inputs;
  if (draftState.key !== scopeKey) {
    const nextDrafts = { key: scopeKey, inputs: {} };
    setDraftState(nextDrafts);
    draftInputs = nextDrafts.inputs;
  }

  // Account ids that have persisted snapshots in this scope (loaded from IDB
  // or written by a session upsert). Clearing a persisted row keeps its saved
  // value (shows an empty draft); clearing a never-persisted draft returns it
  // to the pristine unentered state without writing 0.
  const [hydratedIdsState, setHydratedIdsState] = useState<{
    token: BalanceScopeToken;
    ids: Set<string>;
  }>(() => ({ token: scopeToken, ids: new Set() }));
  if (hydratedIdsState.token !== scopeToken) {
    setHydratedIdsState({ token: scopeToken, ids: new Set() });
  }
  const hydratedAccountIds = useMemo(
    () =>
      hydratedIdsState.token === scopeToken
        ? hydratedIdsState.ids
        : new Set<string>(),
    [hydratedIdsState, scopeToken],
  );

  // Scope-fenced save indicator state, reset on scope transitions.
  const [saveState, setSaveState] = useState<{
    key: string;
    token: BalanceScopeToken;
    status: 'idle' | 'saving' | 'saved' | 'failed';
    seq: number;
  }>({
    key: scopeKey,
    token: scopeToken,
    status: 'idle',
    seq: 0,
  });
  let save = saveState;
  if (saveState.key !== scopeKey || saveState.token !== scopeToken) {
    save = {
      key: scopeKey,
      token: scopeToken,
      status: 'idle',
      seq: 0,
    };
    setSaveState(save);
  }

  // Latest committed scope token, readable from async continuations.
  const scopeTokenRef = useRef(scopeToken);
  // Monotonic user-edit sequence already handled per scope instance.
  const lastHandledEditSeqRef = useRef(0);
  const handledEditTokenRef = useRef(scopeToken);
  useLayoutEffect(() => {
    scopeTokenRef.current = scopeToken;
    if (handledEditTokenRef.current !== scopeToken) {
      handledEditTokenRef.current = scopeToken;
      lastHandledEditSeqRef.current = 0;
    }
  }, [scopeToken]);

  // Per-account explicit post-adjustment UI state, reset on scope transitions.
  const [adjustConfirmAccountId, setAdjustConfirmAccountId] = useState<string | null>(null);
  const [postingAccountId, setPostingAccountId] = useState<string | null>(null);
  const [adjustMessage, setAdjustMessage] = useState<{
    accountId: string;
    kind: 'posted' | 'error';
    text: string;
  } | null>(null);
  const postingRef = useRef<Set<string>>(new Set());
  const [prevAdjustScopeKey, setPrevAdjustScopeKey] = useState(scopeKey);
  if (prevAdjustScopeKey !== scopeKey) {
    setPrevAdjustScopeKey(scopeKey);
    setAdjustConfirmAccountId(null);
    setPostingAccountId(null);
    setAdjustMessage(null);
  }

  // A balance update applies only while its bucket is still the live one.
  const updateBucketBalances = useCallback(
    (
      token: BalanceScopeToken,
      updater: (balances: BalanceSnapshotMap) => BalanceSnapshotMap,
    ) => {
      setBucketState((previous) =>
        previous.token === token
          ? { ...previous, balances: updater(previous.balances) }
          : previous,
      );
    },
    [],
  );

  // One-time migration from localStorage + load from IDB for exactly this
  // scope. A result captured for one scope instance may never publish
  // balances or loading for another, nor remove the legacy key.
  useEffect(() => {
    if (!canReadLocalData) return;

    const token = scopeToken;
    const generation = authGeneration;
    let cancelled = false;
    const isCurrent = () =>
      !cancelled &&
      canReadLocalData &&
      isScopeCurrent(token, generation, scopeTokenRef.current);

    (async () => {
      // First, migrate any old localStorage data into IDB
      try {
        if (!isCurrent()) return;
        const saved = localStorage.getItem('current_balances');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (typeof parsed === 'object' && parsed !== null) {
            for (const [accountId, entry] of Object.entries(parsed) as [string, { value: number; updatedAt: number; useSubSplit?: boolean; subSplits?: { id: string; label: string; amount: number }[] }][]) {
              if (!isCurrent()) return;
              if (entry && typeof entry.value === 'number') {
                await upsertBalanceSnapshot(accountId, {
                  value: entry.value,
                  useSubSplit: entry.useSubSplit,
                  subSplits: entry.subSplits,
                });
                if (!isCurrent()) return;
              }
            }
          }
          // Clear localStorage after successful migration
          if (!isCurrent()) return;
          localStorage.removeItem('current_balances');
        }
      } catch {
        // migration failed, will try again next mount
      }

      // A caught migration failure must not bypass the fence before the read.
      if (!isCurrent()) return;

      // Load from IDB
      try {
        const loaded = await getBalanceSnapshots();
        if (!isCurrent()) return;
        setHydratedIdsState((previous) =>
          previous.token === token
            ? { token, ids: new Set(Object.keys(loaded)) }
            : previous,
        );
        setBucketState((previous) =>
          previous.token === token
            ? { ...previous, balances: loaded, phase: 'ready' }
            : previous,
        );
      } catch {
        if (!isCurrent()) return;
        setBucketState((previous) =>
          previous.token === token ? { ...previous, phase: 'ready' } : previous,
        );
      }
    })();

    return () => { cancelled = true; };
  }, [scopeToken, canReadLocalData, authGeneration]);

  // Sync pulls/restores may update snapshots without a local edit; reload the
  // mounted verified scope on completion without crossing identity boundaries.
  useEffect(() => {
    if (typeof window === 'undefined' || !canReadLocalData) return;
    const token = scopeToken;
    const generation = authGeneration;
    const isCurrent = () =>
      canReadLocalData &&
      isScopeCurrent(token, generation, scopeTokenRef.current);
    const handleSyncComplete = () => {
      if (!isCurrent()) return;
      getBalanceSnapshots()
        .then((loaded) => {
          if (!isCurrent()) return;
          setHydratedIdsState((previous) =>
            previous.token === token
              ? { token, ids: new Set(Object.keys(loaded)) }
              : previous,
          );
          setBucketState((previous) =>
            previous.token === token
              ? { ...previous, balances: loaded, phase: 'ready' }
              : previous,
          );
        })
        .catch(() => {});
    };
    window.addEventListener('sync-complete', handleSyncComplete);
    return () => window.removeEventListener('sync-complete', handleSyncComplete);
  }, [canReadLocalData, scopeToken, authGeneration]);

  // Persist to IDB on every change (for sync across devices). Only a ready,
  // still-authorized bucket may write, and each entry is fenced individually.
  useEffect(() => {
    if (phase !== 'ready' || !canReadLocalData) return; // don't write during initial load
    const token = scopeToken;
    const generation = authGeneration;
    const isCurrent = () =>
      canReadLocalData &&
      isScopeCurrent(token, generation, scopeTokenRef.current);

    if (!isCurrent()) return;
    const entries = Object.entries(currentBalances);
    if (entries.length === 0) return;
    const editSeq = save.seq;
    const hasPendingEdit = editSeq > lastHandledEditSeqRef.current;

    // ponytail: upsert all — the overhead is tiny for < 10 accounts
    const writes: Promise<void>[] = [];
    const writtenAccountIds: string[] = [];
    for (const [accountId, entry] of entries) {
      if (!isCurrent()) break;
      writes.push(
        upsertBalanceSnapshot(accountId, {
          value: entry.value,
          useSubSplit: entry.useSubSplit,
          subSplits: entry.subSplits,
        }),
      ); // fire-and-forget, best-effort persistence
      writtenAccountIds.push(accountId);
    }
    if (writtenAccountIds.length > 0) {
      setHydratedIdsState((previous) => {
        if (previous.token !== token) return previous;
        let changed = false;
        const next = new Set(previous.ids);
        for (const accountId of writtenAccountIds) {
          if (!next.has(accountId)) {
            next.add(accountId);
            changed = true;
          }
        }
        return changed ? { token, ids: next } : previous;
      });
    }

    const settled: Promise<unknown> =
      writes.length === 1 ? writes[0] : Promise.all(writes);

    if (!hasPendingEdit) {
      // Observe write failures without surfacing hydration/passive persistence.
      void settled.catch(() => {});
      return;
    }
    lastHandledEditSeqRef.current = editSeq;

    void settled.then(
      () => {
        if (!isCurrent()) return;
        setSaveState((previous) =>
          previous.token === token && previous.seq === editSeq
            ? { ...previous, status: 'saved' }
            : previous,
        );
      },
      () => {
        if (!isCurrent()) return;
        setSaveState((previous) =>
          previous.token === token && previous.seq === editSeq
            ? { ...previous, status: 'failed' }
            : previous,
        );
      },
    );
  }, [
    phase,
    currentBalances,
    scopeToken,
    canReadLocalData,
    authGeneration,
    save.seq,
  ]);

  // Cash defaults to plain-total entry. Each cash account has its own scoped
  // denomination mode (opt-in or auto-opened when a breakdown snapshot already
  // exists for that account+date); archived cash accounts stay scoped too.
  const cashAccountIds = useMemo(
    () =>
      accounts
        .filter((account) =>
          isCashAccount({
            id: account.id,
            name: account.name,
            accountType: account.accountType,
          }),
        )
        .map((account) => account.id)
        .sort(),
    [accounts],
  );
  const cashAccountIdSet = useMemo(() => new Set(cashAccountIds), [cashAccountIds]);
  const cashModeKey = `${scopeKey}\u0000${asOfDate}`;
  const [cashSnapshotsState, setCashSnapshotsState] = useState<{
    key: string;
    byAccount: Record<string, { has: boolean; total: number | null }>;
  }>(() => ({ key: cashModeKey, byAccount: {} }));
  const [cashModeChoice, setCashModeChoice] = useState<{
    key: string;
    byAccount: Record<string, boolean | null>;
  }>(() => ({ key: cashModeKey, byAccount: {} }));
  // Reset render-time state when account/date/scope changes, including
  // verification flips that return to the same descriptor later.
  let activeCashSnapshots = cashSnapshotsState;
  if (activeCashSnapshots.key !== cashModeKey) {
    activeCashSnapshots = { key: cashModeKey, byAccount: {} };
    setCashSnapshotsState(activeCashSnapshots);
  }
  let activeCashChoice = cashModeChoice;
  if (activeCashChoice.key !== cashModeKey) {
    activeCashChoice = { key: cashModeKey, byAccount: {} };
    setCashModeChoice(activeCashChoice);
  }
  const cashSnapshots = activeCashSnapshots.byAccount;
  const cashChoices = activeCashChoice.byAccount;

  const cashSnapshotFor = useCallback(
    (accountId: string) => cashSnapshots[accountId] ?? { has: false, total: null },
    [cashSnapshots],
  );
  const conflictingCashSnapshotFor = useCallback(
    (accountId: string) => {
      const snapshot = cashSnapshotFor(accountId);
      const saved = currentBalances[accountId];
      return (
        snapshot.has &&
        saved !== undefined &&
        snapshot.total !== null &&
        toCentavos(saved.value) !== toCentavos(snapshot.total)
      );
    },
    [cashSnapshotFor, currentBalances],
  );
  const showCashDenominationsFor = useCallback(
    (accountId: string) => {
      const choice = cashChoices[accountId];
      if (choice !== undefined && choice !== null) return choice;
      const snapshot = cashSnapshotFor(accountId);
      return (
        snapshot.has &&
        !conflictingCashSnapshotFor(accountId) &&
        phase === 'ready'
      );
    },
    [cashChoices, cashSnapshotFor, conflictingCashSnapshotFor, phase],
  );
  const toggleCashDenominations = (accountId: string) => {
    const next = !showCashDenominationsFor(accountId);
    setCashModeChoice((previous) => ({
      key: cashModeKey,
      byAccount: {
        ...(previous.key === cashModeKey ? previous.byAccount : {}),
        [accountId]: next,
      },
    }));
  };

  useEffect(() => {
    if (!canReadLocalData) return;
    const key = cashModeKey;
    const generation = authGeneration;
    let cancelled = false;
    if (typeof getCashDenominationsForAccountDate !== 'function') return;
    const ids = cashAccountIds;
    Promise.all(
      ids.map((accountId) =>
        Promise.resolve(getCashDenominationsForAccountDate(accountId, asOfDate))
          .then((records) => {
            const byDenomination = new Map<number, number>();
            if (Array.isArray(records)) {
              for (const record of records) {
                if (record.date === asOfDate && record.accountId === accountId) {
                  byDenomination.set(record.denomination, record.count);
                }
              }
            }
            let total = 0;
            for (const [denomination, count] of byDenomination) {
              total += denomination * count;
            }
            return [
              accountId,
              {
                has: byDenomination.size > 0,
                total: byDenomination.size > 0 ? total : null,
              },
            ] as const;
          })
          .catch(
            () =>
              [accountId, { has: false, total: null }] as const,
          ),
      ),
    )
      .then((entries) => {
        if (cancelled || getAuthGeneration() !== generation) return;
        const byAccount: Record<string, { has: boolean; total: number | null }> = {};
        for (const [accountId, snapshot] of entries) {
          byAccount[accountId] = snapshot;
        }
        setCashSnapshotsState({ key, byAccount });
      })
      .catch(() => {
        if (cancelled || getAuthGeneration() !== generation) return;
        setCashSnapshotsState({ key, byAccount: {} });
      });
    return () => {
      cancelled = true;
    };
  }, [canReadLocalData, authGeneration, cashModeKey, asOfDate, cashAccountIds]);

  // Expected balances are derived from context rows only while the local cache
  // is authorized; retained rows during a locked transition are not ownership
  // proof and must not be turned into financial output.
  const expectedRows = useMemo<ExpectedBalanceRow[]>(
    () =>
      canReadLocalData
        ? calculateExpectedBalances(transactions, accounts, asOfDate)
        : [],
    [canReadLocalData, transactions, accounts, asOfDate]
  );

  // Shared generation rejects identity-stale callbacks before React rerenders;
  // the bucket token also rejects callbacks captured before verification flips.
  const clearAdjustConfirmation = useCallback((accountId: string) => {
    setAdjustConfirmAccountId((prev) => (prev === accountId ? null : prev));
  }, []);

  const clearDraftInput = useCallback(
    (accountId: string) => {
      setDraftState((previous) => {
        if (previous.key !== scopeKey || !(accountId in previous.inputs)) {
          return previous;
        }
        const rest = { ...previous.inputs };
        delete rest[accountId];
        return { key: previous.key, inputs: rest };
      });
    },
    [scopeKey],
  );

  const beginUserEdit = useCallback(() => {
    setSaveState((previous) =>
      previous.token === scopeToken
        ? {
            ...previous,
            status: 'saving',
            seq: previous.seq + 1,
          }
        : previous,
    );
  }, [scopeToken]);

  const handleCurrentChange = useCallback((accountId: string, value: string, liability = false) => {
    if (!canReadLocalData || getAuthGeneration() !== authGeneration) {
      return;
    }
    clearAdjustConfirmation(accountId);
    setDraftState((previous) =>
      previous.key === scopeKey
        ? {
            key: previous.key,
            inputs: { ...previous.inputs, [accountId]: value },
          }
        : previous,
    );

    const trimmed = value.trim();
    const parsed = Number(trimmed);
    const isValid =
      trimmed !== '' &&
      trimmed !== '-' &&
      trimmed !== '.' &&
      trimmed !== '-.' &&
      Number.isFinite(parsed);

    if (!isValid) {
      const wasSaved = hydratedAccountIds.has(accountId);
      if (!wasSaved) {
        updateBucketBalances(scopeToken, (balances) => {
          if (!(accountId in balances)) return balances;
          const rest = { ...balances };
          delete rest[accountId];
          return rest;
        });
        setSaveState((previous) =>
          previous.token === scopeToken && previous.status === 'saving'
            ? { ...previous, status: 'idle' }
            : previous,
        );
      }
      return;
    }

    beginUserEdit();
    const displayValue = parsed === 0 ? 0 : parsed;
    const storedValue = liability
      ? toCanonicalSignedValue(displayValue)
      : displayValue;
    updateBucketBalances(scopeToken, (balances) => ({
      ...balances,
      [accountId]: { value: storedValue, updatedAt: Date.now() },
    }));
    // A plain total supersedes only that account's older cash breakdown for
    // the date so a later reload/toggle cannot resurrect stale counts.
    if (cashAccountIdSet.has(accountId)) {
      setCashSnapshotsState((previous) => ({
        key: cashModeKey,
        byAccount: {
          ...(previous.key === cashModeKey ? previous.byAccount : {}),
          [accountId]: { has: false, total: null },
        },
      }));
      if (typeof deleteCashDenominationsByDate === 'function') {
        void Promise.resolve(
          deleteCashDenominationsByDate(asOfDate, accountId),
        ).catch(() => {});
      }
    }
  }, [
    canReadLocalData,
    scopeKey,
    scopeToken,
    authGeneration,
    hydratedAccountIds,
    updateBucketBalances,
    clearAdjustConfirmation,
    beginUserEdit,
    cashAccountIdSet,
    cashModeKey,
    asOfDate,
  ]);

  const handleCashTotalChange = useCallback(
    (accountId: string, total: number, meta?: { source: 'load' | 'edit' }) => {
      if (!canReadLocalData || getAuthGeneration() !== authGeneration) {
        return;
      }
      const isHydration = meta?.source === 'load';
      if (isHydration) {
        // Never overwrite a saved plain balance from breakdown hydration.
        updateBucketBalances(scopeToken, (balances) => {
          if (accountId in balances) return balances;
          return {
            ...balances,
            [accountId]: { value: total === 0 ? 0 : total, updatedAt: Date.now() },
          };
        });
        return;
      }
      clearAdjustConfirmation(accountId);
      clearDraftInput(accountId);
      beginUserEdit();
      updateBucketBalances(scopeToken, (balances) => ({
        ...balances,
        [accountId]: { value: total === 0 ? 0 : total, updatedAt: Date.now() },
      }));
      setCashSnapshotsState((previous) => ({
        key: cashModeKey,
        byAccount: {
          ...(previous.key === cashModeKey ? previous.byAccount : {}),
          [accountId]: {
            has: total !== 0,
            total: total !== 0 ? total : null,
          },
        },
      }));
    },
    [canReadLocalData, scopeToken, authGeneration, updateBucketBalances, clearAdjustConfirmation, clearDraftInput, beginUserEdit, cashModeKey]
  );

  // ponytail: sub-split handlers — stable via useCallback, functional updater avoids closure deps
  const handleSubSplitToggle = useCallback((accountId: string) => {
    if (!canReadLocalData || getAuthGeneration() !== authGeneration) {
      return;
    }
    clearAdjustConfirmation(accountId);
    clearDraftInput(accountId);
    beginUserEdit();
    updateBucketBalances(scopeToken, (balances) => {
      const entry = balances[accountId];
      if (entry?.useSubSplit) {
        // Toggle OFF: keep last computed value, strip sub-split data
        const rest = { ...entry };
        delete rest.useSubSplit;
        delete rest.subSplits;
        return { ...balances, [accountId]: rest };
      }
      // Toggle ON: initialize with 3 empty rows, value will be recomputed
      return {
        ...balances,
        [accountId]: {
          ...(entry ?? { value: 0, updatedAt: Date.now() }),
          value: 0,
          updatedAt: Date.now(),
          useSubSplit: true,
          subSplits: [
            { id: crypto.randomUUID(), label: '', amount: 0 },
            { id: crypto.randomUUID(), label: '', amount: 0 },
            { id: crypto.randomUUID(), label: '', amount: 0 },
          ],
        },
      };
    });
  }, [canReadLocalData, scopeToken, authGeneration, updateBucketBalances, clearAdjustConfirmation, clearDraftInput, beginUserEdit]);

  const handleSubSplitChange = useCallback(
    (
      accountId: string,
      subId: string,
      field: 'label' | 'amount',
      value: string,
      liability = false
    ) => {
      if (!canReadLocalData || getAuthGeneration() !== authGeneration) {
        return;
      }
      clearAdjustConfirmation(accountId);
      clearDraftInput(accountId);
      beginUserEdit();
      updateBucketBalances(scopeToken, (balances) => {
        const entry = balances[accountId];
        if (!entry?.useSubSplit || !entry.subSplits) return balances;
        const newSubSplits = entry.subSplits.map((s) =>
          s.id === subId
            ? { ...s, [field]: field === 'amount' ? parseFloat(value) || 0 : value }
            : s
        );
        const sum = newSubSplits.reduce((a, s) => a + s.amount, 0);
        const nextValue = liability ? toCanonicalSignedValue(sum) : sum === 0 ? 0 : sum;
        return {
          ...balances,
          [accountId]: { ...entry, subSplits: newSubSplits, value: nextValue, updatedAt: Date.now() },
        };
      });
    },
    [canReadLocalData, scopeToken, authGeneration, updateBucketBalances, clearAdjustConfirmation, clearDraftInput, beginUserEdit]
  );

  const handleAddSubSplit = useCallback((accountId: string) => {
    if (!canReadLocalData || getAuthGeneration() !== authGeneration) {
      return;
    }
    clearAdjustConfirmation(accountId);
    clearDraftInput(accountId);
    beginUserEdit();
    updateBucketBalances(scopeToken, (balances) => {
      const entry = balances[accountId];
      if (!entry?.useSubSplit) return balances;
      return {
        ...balances,
        [accountId]: {
          ...entry,
          subSplits: [...(entry.subSplits ?? []), { id: crypto.randomUUID(), label: '', amount: 0 }],
          updatedAt: Date.now(),
        },
      };
    });
  }, [canReadLocalData, scopeToken, authGeneration, updateBucketBalances, clearAdjustConfirmation, clearDraftInput, beginUserEdit]);

  const handleRemoveSubSplit = useCallback(
    (accountId: string, subId: string, liability = false) => {
      if (!canReadLocalData || getAuthGeneration() !== authGeneration) {
        return;
      }
      clearAdjustConfirmation(accountId);
      clearDraftInput(accountId);
      beginUserEdit();
      updateBucketBalances(scopeToken, (balances) => {
        const entry = balances[accountId];
        if (!entry?.useSubSplit || !entry.subSplits) return balances;
        const newSubSplits = entry.subSplits.filter((s) => s.id !== subId);
        const sum = newSubSplits.reduce((a, s) => a + s.amount, 0);
        const nextValue = liability ? toCanonicalSignedValue(sum) : sum === 0 ? 0 : sum;
        return {
          ...balances,
          [accountId]: { ...entry, subSplits: newSubSplits, value: nextValue, updatedAt: Date.now() },
        };
      });
    },
    [canReadLocalData, scopeToken, authGeneration, updateBucketBalances, clearAdjustConfirmation, clearDraftInput, beginUserEdit]
  );

  const handleRequestAdjustment = useCallback((accountId: string) => {
    if (!canReadLocalData || !isScopeVerified || getAuthGeneration() !== authGeneration) {
      return;
    }
    setAdjustMessage(null);
    setAdjustConfirmAccountId(accountId);
  }, [canReadLocalData, isScopeVerified, authGeneration]);

  const handleCancelAdjustment = useCallback(() => {
    setAdjustConfirmAccountId(null);
  }, []);

  const handleConfirmAdjustment = useCallback(async (accountId: string, difference: number) => {
    if (!canReadLocalData || !isScopeVerified || getAuthGeneration() !== authGeneration) {
      return;
    }
    if (toCentavos(difference) === 0) return;
    const postingKey = `${scopeKey}\u0000${accountId}`;
    if (postingRef.current.has(postingKey)) return;

    const token = scopeToken;
    const generation = authGeneration;
    const isCurrent = () =>
      canReadLocalData && isScopeCurrent(token, generation, scopeTokenRef.current);

    postingRef.current.add(postingKey);
    setPostingAccountId(accountId);
    setAdjustConfirmAccountId(null);
    setAdjustMessage(null);

    try {
      if (typeof addTransaction !== 'function') {
        throw new Error('Transaction service unavailable');
      }
      const draft = buildReconciliationAdjustmentDraft(accountId, difference, asOfDate);
      await addTransaction(draft);
      await refreshTransactions?.();
      if (!isCurrent()) return;
      setAdjustMessage({
        accountId,
        kind: 'posted',
        text: 'Reconciliation adjustment posted. Expected balance now matches actual.',
      });
    } catch (err) {
      if (!isCurrent()) return;
      setAdjustMessage({
        accountId,
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to post reconciliation adjustment',
      });
    } finally {
      postingRef.current.delete(postingKey);
      setPostingAccountId((prev) => (prev === accountId ? null : prev));
    }
  }, [
    canReadLocalData,
    isScopeVerified,
    authGeneration,
    scopeKey,
    scopeToken,
    asOfDate,
    addTransaction,
    refreshTransactions,
  ]);

  // While local access is unauthorized, reuse the existing non-financial
  // loading branch: header only, no account rows, amounts or child editors.
  if (isLoading || !canReadLocalData) {
    return (
      <div className="flex flex-1 flex-col surface-canvas">
        <Header title="Available Balance" />
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 focus:outline-none sm:px-6 sm:pt-8"
        >
          <LoadingSkeleton />
        </main>
      </div>
    );
  }

  if (accounts.length === 0) {
    return (
      <div className="flex flex-1 flex-col surface-canvas">
        <Header title="Available Balance" />
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center px-4 pt-16 text-center focus:outline-none sm:px-6 sm:pt-16"
        >
          <p className="text-base font-medium text-[var(--ink-primary)]">
            No data yet
          </p>
          <p className="mt-2 max-w-md text-sm text-[var(--ink-secondary)]">
            Add at least one account in Settings to reconcile your balances. To import a Google
            Sheets export, open Settings and choose Data Tools (Import / Export Data on mobile),
            then Import from Google Sheets.
          </p>
          <Link
            href="/settings"
            className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-[var(--accent-primary)] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-canvas)]"
          >
            Open Settings
          </Link>
        </main>
      </div>
    );
  }

  const todayIso = getToday();
  const saveLabel =
    save.status === 'saving'
      ? 'Saving…'
      : save.status === 'saved'
        ? 'Saved'
        : save.status === 'failed'
          ? 'Save failed'
          : '';
  const saveColorClass =
    save.status === 'failed'
      ? 'text-semantic-danger'
      : save.status === 'saved'
        ? 'text-semantic-positive'
        : 'text-[var(--ink-secondary)]';

  return (
    <div className="flex flex-1 flex-col surface-canvas">
      <Header title="Available Balance" />

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 focus:outline-none sm:px-6 sm:pt-8"
      >
        {/* Top bar: breadcrumb + as-of date picker */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--ink-secondary)]">
            <Link
              href="/accounts"
              className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
            >
              <span aria-hidden="true">←</span>
              <span>Accounts</span>
            </Link>
            <span className="text-[var(--ink-muted)]">/</span>
            <span className="text-[var(--ink-primary)]">Reconcile</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              role="status"
              aria-live="polite"
              data-testid="save-status"
              className={`text-xs font-medium ${saveColorClass}`}
            >
              {saveLabel}
            </span>
            <label
              htmlFor="reconcile-as-of-date"
              className="text-xs font-medium text-[var(--ink-secondary)]"
            >
              As of
            </label>
            <input
              id="reconcile-as-of-date"
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value || getToday())}
              aria-label="As of date"
              className="min-h-11 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 py-1.5 text-xs tabular-money text-[var(--ink-primary)] focus-visible:border-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
            />
            {asOfDate !== todayIso && (
              <button
                type="button"
                onClick={() => setAsOfDate(todayIso)}
                className="inline-flex min-h-11 items-center rounded-md px-2 text-xs font-medium text-[var(--accent-text)] hover:bg-[var(--accent-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                Today
              </button>
            )}
          </div>
        </div>

        {/* Reconciliation table — desktop. Keyed by scope so no child editor
            instance (denomination input) survives an identity transition. */}
        <div key={`desktop-${scopeKey}`} className="hidden lg:block">
          <div className="passbook-card shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Available balance reconciliation</caption>
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-xs uppercase text-[var(--ink-muted)]">
                    <th scope="col" className="py-3 pl-4 pr-4 font-medium sm:pl-6">Account</th>
                    <th scope="col" className="py-3 px-2 text-right font-medium">Expected</th>
                    <th scope="col" className="py-3 px-2 text-right font-medium">Current</th>
                    <th scope="col" className="py-3 pr-4 pl-2 text-right font-medium sm:pr-6">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {expectedRows.map((row) => {
                    const entry = currentBalances[row.accountId];
                    const hasEnteredCurrent = entry !== undefined;
                    const current = entry?.value ?? 0;
                    const { difference, status } = calculateReconciliationDiff(
                      current,
                      row.expected
                    );
                    const updatedAt = entry?.updatedAt;
                    const isLiability = isRowLiability(row);
                    const rawDraft = draftInputs[row.accountId];
                    const displayInput =
                      rawDraft !== undefined
                        ? rawDraft
                        : entry !== undefined
                          ? String(
                              isLiability
                                ? toDisplayOwedValue(entry.value)
                                : entry.value
                            )
                          : null;
                    const isCash = isCashAccount({
                      id: row.accountId,
                      name: row.accountName,
                      accountType: row.accountType,
                    });
                    const diffColorClass = !hasEnteredCurrent
                      ? 'text-[var(--ink-muted)]'
                      : status === 'surplus'
                        ? 'text-semantic-positive'
                        : status === 'shortage'
                          ? 'text-semantic-danger'
                          : 'text-[var(--ink-muted)]';

                    const showDenominations =
                      isCash && showCashDenominationsFor(row.accountId);
                    const cashFallbackTotal =
                      entry !== undefined ? entry.value : undefined;

                    return (
                      <React.Fragment key={row.accountId}>
                        <tr
                          className={`${
                            showDenominations ? '' : 'border-b '
                          }border-[var(--border-hairline)] text-[var(--ink-primary)] last:border-0`}
                        >
                          <td className="py-3 pl-4 pr-4 font-medium sm:pl-6">
                            <Link
                              href={`/accounts/detail/?id=${encodeURIComponent(row.accountId)}`}
                              className="inline-flex min-h-11 items-center rounded hover:text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                            >
                              {row.accountName}
                            </Link>
                          </td>
                          <td className="py-3 px-2 text-right tabular-money">
                            {isLiability ? (
                              <div className="flex flex-col items-end gap-0.5">
                                <span className="text-xs text-[var(--ink-muted)]">Amount Owed</span>
                                <LiabilityBalanceValue
                                  signedBalance={row.expected}
                                  hideAmounts={hideAmounts}
                                />
                              </div>
                            ) : (
                              formatSignedPhp(row.expected, { hideAmounts })
                            )}
                          </td>
                          <td className="py-3 px-2 text-right">
                            {showDenominations ? (
                              <div className="flex flex-col items-end gap-1">
                                {entry !== undefined ? (
                                  isLiability ? (
                                    <LiabilityBalanceValue
                                      signedBalance={entry.value}
                                      hideAmounts={hideAmounts}
                                    />
                                  ) : (
                                    <span className="tabular-money font-medium text-[var(--ink-primary)]">
                                      {formatSignedPhp(entry.value, { hideAmounts })}
                                    </span>
                                  )
                                ) : (
                                  <span className="text-xs text-[var(--ink-muted)]">
                                    Not entered
                                  </span>
                                )}
                                <button
                                  type="button"
                                  data-testid={`cash-mode-toggle-${row.accountId}`}
                                  onClick={() => toggleCashDenominations(row.accountId)}
                                  className="inline-flex min-h-11 items-center rounded-md px-1 text-xs font-medium text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                                >
                                  Enter total instead
                                </button>
                              </div>
                            ) : (() => {
                              const rowEntry = currentBalances[row.accountId];
                              const rowIsSubSplit = rowEntry?.useSubSplit;
                              return (
                                <div className="flex flex-col items-end gap-0.5">
                                  <div className="flex items-center gap-2">
                                    {rowIsSubSplit ? (
                                      isLiability ? (
                                        <LiabilityBalanceValue
                                          signedBalance={rowEntry!.value}
                                          hideAmounts={hideAmounts}
                                        />
                                      ) : (
                                        <span className="tabular-money font-medium text-[var(--ink-primary)]">
                                          {formatSignedPhp(rowEntry!.value, { hideAmounts })}
                                        </span>
                                      )
                                    ) : (
                                      <CurrencyInput
                                        value={displayInput}
                                        placeholder={isLiability ? 'Enter owed' : 'Enter balance'}
                                        onChange={(v) =>
                                          handleCurrentChange(row.accountId, v, isLiability)
                                        }
                                        ariaLabel={
                                          isLiability
                                            ? `Current owed for ${row.accountName}`
                                            : `Current balance for ${row.accountName}`
                                        }
                                        allowNegative={isLiability}
                                        hideAmounts={hideAmounts}
                                      />
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleSubSplitToggle(row.accountId)}
                                      className={`flex h-11 w-11 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                                        rowIsSubSplit
                                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                                          : 'text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-secondary)]'
                                      }`}
                                      aria-label={rowIsSubSplit ? 'Disable sub-split' : 'Enable sub-split'}
                                    >
                                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-5 w-5">
                                        <path d="M3.196 12.87l-.825.483a.75.75 0 000 1.294l7.25 4.25a.75.75 0 00.758 0l7.25-4.25a.75.75 0 000-1.294l-.825-.484-5.666 3.322a2.25 2.25 0 01-2.276 0L3.196 12.87z" />
                                        <path d="M3.196 8.87l-.825.483a.75.75 0 000 1.294l7.25 4.25a.75.75 0 00.758 0l7.25-4.25a.75.75 0 000-1.294l-.825-.484-5.666 3.322a2.25 2.25 0 01-2.276 0L3.196 8.87z" />
                                        <path d="M10.38 1.103a.75.75 0 00-.76 0l-7.25 4.25a.75.75 0 000 1.294l7.25 4.25a.75.75 0 00.76 0l7.25-4.25a.75.75 0 000-1.294l-7.25-4.25z" />
                                      </svg>
                                    </button>
                                  </div>
                                  {isLiability && !rowIsSubSplit && (
                                    <span className="text-xs text-[var(--ink-muted)]">
                                      Enter owed as positive; overpaid credit as negative.
                                    </span>
                                  )}
                                  {rowIsSubSplit && (
                                    <SubSplitEditor
                                      subSplits={rowEntry!.subSplits!}
                                      hideAmounts={hideAmounts}
                                      onSubSplitChange={(subId, field, val) =>
                                        handleSubSplitChange(row.accountId, subId, field, val, isLiability)
                                      }
                                      onAddSubSplit={() => handleAddSubSplit(row.accountId)}
                                      onRemoveSubSplit={(subId) =>
                                        handleRemoveSubSplit(row.accountId, subId, isLiability)
                                      }
                                    />
                                  )}
                                  {isCash && (
                                    <button
                                      type="button"
                                      data-testid={`cash-mode-toggle-${row.accountId}`}
                                      onClick={() => toggleCashDenominations(row.accountId)}
                                      className="inline-flex min-h-11 items-center rounded-md px-1 text-xs font-medium text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                                    >
                                      Use denominations
                                    </button>
                                  )}
                                  {updatedAt && (
                                    <span className="text-xs text-[var(--ink-muted)]">
                                      Updated: {new Date(updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                          <td
                            className={`py-3 pr-4 pl-2 text-right tabular-money font-medium sm:pr-6 ${diffColorClass}`}
                          >
                            <div className="flex flex-col items-end gap-1">
                              {hasEnteredCurrent ? (
                                <span>{formatSignedPhp(difference, { showPlus: true, hideAmounts })}</span>
                              ) : (
                                <span className="text-[var(--ink-muted)]">—</span>
                              )}
                              {isScopeVerified &&
                                ((hasEnteredCurrent && toCentavos(difference) !== 0) ||
                                  adjustMessage?.accountId === row.accountId) && (
                                  <PostAdjustmentControl
                                    difference={difference}
                                    isConfirming={adjustConfirmAccountId === row.accountId}
                                    isPosting={postingAccountId === row.accountId}
                                    message={
                                      adjustMessage?.accountId === row.accountId
                                        ? adjustMessage
                                        : null
                                    }
                                    onRequest={() => handleRequestAdjustment(row.accountId)}
                                    onConfirm={() =>
                                      handleConfirmAdjustment(row.accountId, difference)
                                    }
                                    onCancel={handleCancelAdjustment}
                                  />
                                )}
                            </div>
                          </td>
                        </tr>
                        {showDenominations && (
                          <tr
                            data-testid={`cash-denomination-region-${row.accountId}`}
                            className="border-b border-[var(--border-hairline)] last:border-0"
                          >
                            <td colSpan={4} className="px-4 pb-4 sm:px-6">
                              <div className="w-full space-y-2">
                                <CashDenominationInput
                                  date={asOfDate}
                                  accountId={row.accountId}
                                  hideAmounts={hideAmounts}
                                  fallbackTotal={cashFallbackTotal}
                                  onTotalChange={(total, meta) =>
                                    handleCashTotalChange(row.accountId, total, meta)
                                  }
                                />
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {expectedRows.length === 0 && (
              <p className="py-8 text-center text-sm text-[var(--ink-muted)]">
                No accounts configured.
              </p>
            )}
          </div>
        </div>

        {/* Reconciliation cards — mobile. Keyed by scope for the same reason. */}
        <div key={`mobile-${scopeKey}`} className="space-y-3 lg:hidden">
          {expectedRows.map((row) => {
            const entry = currentBalances[row.accountId];
            const hasEnteredCurrent = entry !== undefined;
            const current = entry?.value ?? 0;
            const { difference, status } = calculateReconciliationDiff(
              current,
              row.expected
            );
            const updatedAt = entry?.updatedAt;
            const isLiability = isRowLiability(row);
            const rawDraft = draftInputs[row.accountId];
            const displayInput =
              rawDraft !== undefined
                ? rawDraft
                : entry !== undefined
                  ? String(
                      isLiability
                        ? toDisplayOwedValue(entry.value)
                        : entry.value
                    )
                  : null;
            const isCash = isCashAccount({
              id: row.accountId,
              name: row.accountName,
              accountType: row.accountType,
            });
            const diffColorClass = !hasEnteredCurrent
              ? 'text-[var(--ink-muted)]'
              : status === 'surplus'
                ? 'text-semantic-positive'
                : status === 'shortage'
                  ? 'text-semantic-danger'
                  : 'text-[var(--ink-muted)]';

            const showDenominations =
              isCash && showCashDenominationsFor(row.accountId);
            const cashFallbackTotal =
              entry !== undefined ? entry.value : undefined;

            return (
              <React.Fragment key={row.accountId}>
                <div className="passbook-card p-4 shadow-xs">
                  {/* Account name */}
                  <div className="text-sm font-semibold text-[var(--ink-primary)]">
                    <Link
                      href={`/accounts/detail/?id=${encodeURIComponent(row.accountId)}`}
                      className="inline-flex min-h-11 items-center rounded hover:text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                    >
                      {row.accountName}
                    </Link>
                  </div>

                  <div className="mt-3 space-y-1.5">
                    {/* Expected */}
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-[var(--ink-secondary)]">
                        {isLiability ? 'Expected Owed' : 'Expected'}
                      </span>
                      <span className="tabular-money text-[var(--ink-primary)]">
                        {isLiability ? (
                          <LiabilityBalanceValue
                            signedBalance={row.expected}
                            hideAmounts={hideAmounts}
                          />
                        ) : (
                          formatSignedPhp(row.expected, { hideAmounts })
                        )}
                      </span>
                    </div>

                    {/* Current */}
                    {showDenominations ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="shrink-0 text-[var(--ink-secondary)]">
                          Current
                        </span>
                        <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
                          {entry !== undefined ? (
                            <span className="tabular-money font-medium text-[var(--ink-primary)]">
                              {formatSignedPhp(entry.value, { hideAmounts })}
                            </span>
                          ) : (
                            <span className="text-xs text-[var(--ink-muted)]">
                              Not entered
                            </span>
                          )}
                          <button
                            type="button"
                            data-testid={`cash-mode-toggle-${row.accountId}`}
                            onClick={() => toggleCashDenominations(row.accountId)}
                            className="inline-flex min-h-11 items-center whitespace-nowrap rounded-md px-1 text-xs font-medium text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                          >
                            Enter total instead
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-sm">
                          <span className="shrink-0 text-[var(--ink-secondary)]">
                            {isLiability ? 'Current Owed' : 'Current'}
                          </span>
                          <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
                            {(() => {
                              const mEntry = currentBalances[row.accountId];
                              const mIsSubSplit = mEntry?.useSubSplit;
                              return mIsSubSplit ? (
                                isLiability ? (
                                  <LiabilityBalanceValue
                                    signedBalance={mEntry!.value}
                                    hideAmounts={hideAmounts}
                                  />
                                ) : (
                                  <span className="tabular-money font-medium text-[var(--ink-primary)]">
                                    {formatSignedPhp(mEntry!.value, { hideAmounts })}
                                  </span>
                                )
                              ) : (
                                <CurrencyInput
                                  value={displayInput}
                                  placeholder={isLiability ? 'Enter owed' : 'Enter balance'}
                                  onChange={(v) =>
                                    handleCurrentChange(row.accountId, v, isLiability)
                                  }
                                  ariaLabel={
                                    isLiability
                                      ? `Current owed for ${row.accountName}`
                                      : `Current balance for ${row.accountName}`
                                  }
                                  allowNegative={isLiability}
                                  hideAmounts={hideAmounts}
                                />
                              );
                            })()}
                            <button
                              type="button"
                              onClick={() => handleSubSplitToggle(row.accountId)}
                              className={`flex h-11 w-11 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                                currentBalances[row.accountId]?.useSubSplit
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                                  : 'text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-secondary)]'
                              }`}
                              aria-label={
                                currentBalances[row.accountId]?.useSubSplit ? 'Disable sub-split' : 'Enable sub-split'
                              }
                            >
                              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-5 w-5">
                                <path d="M3.196 12.87l-.825.483a.75.75 0 000 1.294l7.25 4.25a.75.75 0 00.758 0l7.25-4.25a.75.75 0 000-1.294l-.825-.484-5.666 3.322a2.25 2.25 0 01-2.276 0L3.196 12.87z" />
                                <path d="M3.196 8.87l-.825.483a.75.75 0 000 1.294l7.25 4.25a.75.75 0 00.758 0l7.25-4.25a.75.75 0 000-1.294l-.825-.484-5.666 3.322a2.25 2.25 0 01-2.276 0L3.196 8.87z" />
                                <path d="M10.38 1.103a.75.75 0 00-.76 0l-7.25 4.25a.75.75 0 000 1.294l7.25 4.25a.75.75 0 00.76 0l7.25-4.25a.75.75 0 000-1.294l-7.25-4.25z" />
                              </svg>
                            </button>
                            {isCash && (
                              <button
                                type="button"
                                data-testid={`cash-mode-toggle-${row.accountId}`}
                                onClick={() => toggleCashDenominations(row.accountId)}
                                className="inline-flex min-h-11 items-center whitespace-nowrap rounded-md px-1 text-xs font-medium text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                              >
                                Use denominations
                              </button>
                            )}
                          </div>
                        </div>
                        {isLiability && !currentBalances[row.accountId]?.useSubSplit && (
                          <div className="text-right text-xs text-[var(--ink-muted)]">
                            Enter owed as positive; overpaid credit as negative.
                          </div>
                        )}
                        {currentBalances[row.accountId]?.useSubSplit && (
                          <div className="mt-1.5">
                            <SubSplitEditor
                              subSplits={currentBalances[row.accountId]!.subSplits!}
                              hideAmounts={hideAmounts}
                              onSubSplitChange={(subId, field, val) =>
                                handleSubSplitChange(row.accountId, subId, field, val, isLiability)
                              }
                              onAddSubSplit={() => handleAddSubSplit(row.accountId)}
                              onRemoveSubSplit={(subId) =>
                                handleRemoveSubSplit(row.accountId, subId, isLiability)
                              }
                            />
                          </div>
                        )}
                        {updatedAt && (
                          <div className="text-right text-xs text-[var(--ink-muted)]">
                            Updated: {new Date(updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                          </div>
                        )}
                      </>
                    )}

                    {/* Divider */}
                    <div className="border-t border-[var(--border-hairline)]" />

                    {/* Difference */}
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-[var(--ink-secondary)]">Difference</span>
                      {hasEnteredCurrent ? (
                        <span className={`tabular-money font-medium ${diffColorClass}`}>
                          {formatSignedPhp(difference, { showPlus: true, hideAmounts })}
                        </span>
                      ) : (
                        <span className="text-[var(--ink-muted)]">—</span>
                      )}
                    </div>

                    {isScopeVerified &&
                      ((hasEnteredCurrent && toCentavos(difference) !== 0) ||
                        adjustMessage?.accountId === row.accountId) && (
                        <PostAdjustmentControl
                          difference={difference}
                          isConfirming={adjustConfirmAccountId === row.accountId}
                          isPosting={postingAccountId === row.accountId}
                          message={
                            adjustMessage?.accountId === row.accountId
                              ? adjustMessage
                              : null
                          }
                          onRequest={() => handleRequestAdjustment(row.accountId)}
                          onConfirm={() =>
                            handleConfirmAdjustment(row.accountId, difference)
                          }
                          onCancel={handleCancelAdjustment}
                        />
                      )}
                  </div>
                </div>
                {showDenominations && (
                  <div
                    data-testid={`cash-denomination-region-${row.accountId}`}
                    className="passbook-card w-full p-4 shadow-xs"
                  >
                    <div className="mb-2 text-xs font-medium text-[var(--ink-secondary)]">
                      Cash Denomination Breakdown
                    </div>
                    <CashDenominationInput
                      date={asOfDate}
                      accountId={row.accountId}
                      hideAmounts={hideAmounts}
                      fallbackTotal={cashFallbackTotal}
                      onTotalChange={(total, meta) =>
                        handleCashTotalChange(row.accountId, total, meta)
                      }
                    />
                  </div>
                )}
              </React.Fragment>
            );
          })}

          {expectedRows.length === 0 && (
            <p className="py-8 text-center text-sm text-[var(--ink-muted)]">
              No accounts configured.
            </p>
          )}
        </div>

        {/* Footer note */}
        <p className="mt-4 text-center text-xs text-[var(--ink-muted)]">
          Enter your actual balances to compare. Post Adjustment posts a balance adjustment for the difference, excluded from monthly income, spending, and budgets.
        </p>
      </main>
    </div>
  );
}

// ============================================================
// PostAdjustmentControl — compact explicit Confirm/Cancel action
// ============================================================

function PostAdjustmentControl({
  difference,
  isConfirming,
  isPosting,
  message,
  onRequest,
  onConfirm,
  onCancel,
}: {
  difference: number;
  isConfirming: boolean;
  isPosting: boolean;
  message: { kind: 'posted' | 'error'; text: string } | null;
  onRequest: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const canPost = toCentavos(difference) !== 0;
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const postButtonRef = useRef<HTMLButtonElement>(null);
  const previousControlStateRef = useRef({ isConfirming, isPosting });

  useEffect(() => {
    const previous = previousControlStateRef.current;
    previousControlStateRef.current = { isConfirming, isPosting };
    if (isConfirming) {
      cancelButtonRef.current?.focus();
      return;
    }
    if ((previous.isConfirming || previous.isPosting) && !isPosting) {
      postButtonRef.current?.focus();
    }
  }, [isConfirming, isPosting]);

  return (
    <div className="flex flex-col items-end gap-1">
      {canPost && (
        isPosting ? (
          <span className="text-xs font-medium text-[var(--ink-muted)]">
            Posting…
          </span>
        ) : isConfirming ? (
          <div className="flex items-center justify-end gap-2">
            <button
              ref={cancelButtonRef}
              type="button"
              data-testid="btn-cancel-adjustment"
              onClick={onCancel}
              className="inline-flex min-h-11 items-center justify-center rounded-md px-2.5 py-1 text-xs font-medium text-[var(--ink-secondary)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="btn-confirm-adjustment"
              onClick={onConfirm}
              className="inline-flex min-h-11 items-center justify-center rounded-md bg-[var(--accent-primary)] px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
            >
              Confirm
            </button>
          </div>
        ) : (
          <button
            ref={postButtonRef}
            type="button"
            data-testid="btn-post-adjustment"
            onClick={onRequest}
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-[var(--accent-primary)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
          >
            Post Adjustment
          </button>
        )
      )}
      {message && (
        <span
          role="status"
          className={`max-w-[200px] text-right text-xs font-medium ${
            message.kind === 'posted' ? 'text-semantic-positive' : 'text-semantic-danger'
          }`}
        >
          {message.text}
        </span>
      )}
    </div>
  );
}

// ============================================================
// CurrencyInput — number input with ₱ prefix (matches Add Transaction modal)
// ============================================================

function CurrencyInput({
  value,
  onChange,
  ariaLabel,
  placeholder = '0.00',
  allowNegative = false,
  hideAmounts = false,
}: {
  value: string | null;
  onChange: (v: string) => void;
  ariaLabel: string;
  placeholder?: string;
  allowNegative?: boolean;
  hideAmounts?: boolean;
}) {
  const mask = useMaskUntilFocus(hideAmounts);
  return (
    <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] transition-colors focus-within:border-[var(--accent-primary)] focus-within:ring-2 focus-within:ring-[var(--accent-ring)]">
      {!mask.masked && (
        <span className="pl-3 text-sm text-[var(--ink-muted)]">₱</span>
      )}
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder={mask.masked ? '****' : placeholder}
        value={mask.masked ? '' : value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        onFocus={mask.handleFocus}
        onBlur={mask.handleBlur}
        aria-label={ariaLabel}
        data-allow-negative={allowNegative ? 'true' : undefined}
        className="min-h-11 w-28 bg-transparent px-2 py-1.5 text-right text-sm text-[var(--ink-primary)] outline-none placeholder:text-[var(--ink-muted)] sm:w-32 lg:min-h-9"
      />
    </div>
  );
}

// ============================================================
// Loading skeleton
// ============================================================

function LoadingSkeleton() {
  return (
    <div className="space-y-4">
      <div className="h-8 w-48 animate-pulse rounded bg-[var(--surface-subtle)]" />
      <div className="passbook-card p-4 shadow-sm sm:p-6">
        <div className="h-8 w-full animate-pulse rounded bg-[var(--surface-subtle)]" />
        {[1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="mt-3 h-6 w-full animate-pulse rounded bg-[var(--surface-subtle)]"
          />
        ))}
      </div>
    </div>
  );
}

// ============================================================
// SubSplitEditor — inline editor for sub-split rows
// ============================================================

function SubSplitEditor({
  subSplits,
  hideAmounts = false,
  onSubSplitChange,
  onAddSubSplit,
  onRemoveSubSplit,
}: {
  subSplits: { id: string; label: string; amount: number }[];
  hideAmounts?: boolean;
  onSubSplitChange: (subId: string, field: 'label' | 'amount', value: string) => void;
  onAddSubSplit: () => void;
  onRemoveSubSplit: (subId: string) => void;
}) {
  return (
    <div className="mt-2 space-y-1.5">
      {subSplits.map((ss) => (
        <SubSplitRow
          key={ss.id}
          subSplit={ss}
          hideAmounts={hideAmounts}
          onSubSplitChange={onSubSplitChange}
          onRemoveSubSplit={onRemoveSubSplit}
        />
      ))}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onAddSubSplit}
          className="inline-flex min-h-11 items-center rounded-md px-1 text-xs font-medium text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
        >
          + Add sub-split
        </button>
      </div>
    </div>
  );
}

function SubSplitRow({
  subSplit,
  hideAmounts,
  onSubSplitChange,
  onRemoveSubSplit,
}: {
  subSplit: { id: string; label: string; amount: number };
  hideAmounts: boolean;
  onSubSplitChange: (subId: string, field: 'label' | 'amount', value: string) => void;
  onRemoveSubSplit: (subId: string) => void;
}) {
  const amountMask = useMaskUntilFocus(hideAmounts);
  const ss = subSplit;
  return (
    <div className="flex items-center justify-end gap-2">
      <input
        type="text"
        placeholder="Label"
        aria-label="Sub-split label"
        value={ss.label}
        onChange={(e) => onSubSplitChange(ss.id, 'label', e.target.value)}
        className="min-h-11 w-20 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1 text-xs text-[var(--ink-primary)] outline-none transition-colors focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-ring)] lg:min-h-9"
      />
      <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] transition-colors focus-within:border-[var(--accent-primary)] focus-within:ring-2 focus-within:ring-[var(--accent-ring)]">
        {!amountMask.masked && (
          <span className="pl-2 text-xs text-[var(--ink-muted)]">₱</span>
        )}
        <input
          type="number"
          step="any"
          min="0"
          placeholder={amountMask.masked ? '****' : '0.00'}
          aria-label="Sub-split amount"
          value={amountMask.masked ? '' : ss.amount || ''}
          onChange={(e) => onSubSplitChange(ss.id, 'amount', e.target.value)}
          onFocus={amountMask.handleFocus}
          onBlur={amountMask.handleBlur}
          className="min-h-11 w-16 bg-transparent px-1.5 py-1 text-right text-xs text-[var(--ink-primary)] outline-none lg:min-h-9"
        />
      </div>
      <button
        type="button"
        onClick={() => onRemoveSubSplit(ss.id)}
        className="flex h-11 w-11 items-center justify-center rounded text-[var(--ink-muted)] transition-colors hover:bg-[var(--semantic-danger-soft)] hover:text-[var(--semantic-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:h-9 lg:w-9"
        aria-label="Remove sub-split"
      >
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-3.5 w-3.5">
          <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
        </svg>
      </button>
    </div>
  );
}
