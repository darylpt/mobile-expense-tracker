// ============================================================
// useInstallmentBills - Hook for credit-card / BNPL installment bills
// Fetches from IndexedDB, computes per-account summaries, and provides
// CRUD plus paid-term advancement.
//
// State is bound to the auth scope it was produced for. The bucket resets
// during render on any scope change, and every async continuation/read/write
// stays fenced to the captured scope token and auth generation.
// ============================================================

'use client';

import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react';
import type { InstallmentBill } from '@/types';
import {
  getAllInstallmentBills,
  addInstallmentBill as addInstallmentBillToDB,
  updateInstallmentBill as updateInstallmentBillToDB,
  deleteInstallmentBill as deleteInstallmentBillFromDB,
} from '@/lib/idb';
import {
  advanceInstallmentPaidTerm,
  summarizeInstallmentBills,
} from '@/lib/payout-plan';
import { getAuthGeneration } from '@/lib/auth-scope';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';

/** Identity of one scope instance. Shape is irrelevant; only identity is. */
interface InstallmentBillsScopeToken {
  readonly kind: 'installment-bills-scope';
}

interface InstallmentBillsBucket {
  /** Auth descriptor this bucket belongs to. */
  readonly key: string;
  /** Unique per scope instance; never reused across transitions. */
  readonly token: InstallmentBillsScopeToken;
  readonly installmentBills: InstallmentBill[];
  readonly isLoading: boolean;
  readonly error: string | null;
}

/**
 * True only while work captured under `token`/`generation` is still the live
 * scope. Every async continuation and read path shares this fence.
 */
function isScopeCurrent(
  token: InstallmentBillsScopeToken,
  generation: number,
  liveToken: InstallmentBillsScopeToken,
): boolean {
  return getAuthGeneration() === generation && liveToken === token;
}

export function useInstallmentBills() {
  const { isScopeVerified } = useTransactionContext();
  const { state: authState, user, authGeneration = 0 } = useAuth();

  const userId = user?.id ?? '';
  // IndexedDB is readable only once the provider verified local ownership.
  // Disabled (no Supabase) mode is local-only, so verification alone owns it.
  const canReadLocalData =
    isScopeVerified &&
    (authState === 'disabled' ||
      (authState === 'authenticated' && userId !== ''));

  // Identity + ownership key for this render.
  const scopeKey = `${authState}\u0000${userId}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [bucketState, setBucketState] = useState<InstallmentBillsBucket>(() => ({
    key: scopeKey,
    token: { kind: 'installment-bills-scope' },
    installmentBills: [],
    isLoading: canReadLocalData,
    error: null,
  }));

  // Scope-key change: reset during render and return the safe empty/locked
  // bucket for this very render.
  let bucket = bucketState;
  if (bucketState.key !== scopeKey) {
    bucket = {
      key: scopeKey,
      token: { kind: 'installment-bills-scope' },
      installmentBills: [],
      isLoading: canReadLocalData,
      error: null,
    };
    setBucketState(bucket);
  }
  const scopeToken = bucket.token;

  const scopeTokenRef = useRef(scopeToken);
  useLayoutEffect(() => {
    scopeTokenRef.current = scopeToken;
  }, [scopeToken]);

  const updateBucket = useCallback(
    (
      token: InstallmentBillsScopeToken,
      patch: Partial<
        Pick<InstallmentBillsBucket, 'installmentBills' | 'isLoading' | 'error'>
      >,
    ) => {
      setBucketState((previous) =>
        previous.token === token ? { ...previous, ...patch } : previous,
      );
    },
    [],
  );

  useEffect(() => {
    if (!canReadLocalData) return;

    const token = scopeToken;
    const generation = authGeneration;
    let cancelled = false;
    const isCurrent = () =>
      !cancelled &&
      isScopeCurrent(token, generation, scopeTokenRef.current);

    getAllInstallmentBills()
      .then((data) => {
        if (!isCurrent()) return;
        updateBucket(token, {
          installmentBills: data,
          isLoading: false,
          error: null,
        });
      })
      .catch((err) => {
        if (!isCurrent()) return;
        const message =
          err instanceof Error ? err.message : 'Failed to load installment bills';
        updateBucket(token, { error: message, isLoading: false });
        console.error('[useInstallmentBills] Error loading installment bills:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [scopeToken, canReadLocalData, authGeneration, updateBucket]);

  const refresh = useCallback(async () => {
    const isCurrent = () =>
      isScopeCurrent(scopeToken, authGeneration, scopeTokenRef.current);

    if (!canReadLocalData || !isCurrent()) return;

    try {
      updateBucket(scopeToken, { error: null });
      const data = await getAllInstallmentBills();
      if (!isCurrent()) return;
      updateBucket(scopeToken, {
        installmentBills: data,
        isLoading: false,
        error: null,
      });
    } catch (err) {
      if (!isCurrent()) return;
      const message =
        err instanceof Error ? err.message : 'Failed to load installment bills';
      updateBucket(scopeToken, { isLoading: false, error: message });
      console.error('[useInstallmentBills] Error loading installment bills:', err);
    }
  }, [scopeToken, canReadLocalData, authGeneration, updateBucket]);

  // Remote sync pull completed: refresh the current scope's local view.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSyncComplete = () => {
      void refresh();
    };
    window.addEventListener('sync-complete', handleSyncComplete);
    return () => window.removeEventListener('sync-complete', handleSyncComplete);
  }, [refresh]);

  const summary = useMemo(
    () => summarizeInstallmentBills(bucket.installmentBills),
    [bucket.installmentBills],
  );

  const addInstallmentBill = useCallback(
    async (
      bill: Omit<InstallmentBill, 'id' | 'createdAt' | 'updatedAt'>,
    ): Promise<InstallmentBill> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const created = await addInstallmentBillToDB(bill);
        if (!isCurrent()) return created;
        await refresh();
        return created;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to add installment bill';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, refresh, updateBucket],
  );

  const updateInstallmentBill = useCallback(
    async (
      id: string,
      updates: Partial<Omit<InstallmentBill, 'id' | 'createdAt'>>,
    ): Promise<InstallmentBill> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const updated = await updateInstallmentBillToDB(id, updates);
        if (!isCurrent()) return updated;
        await refresh();
        return updated;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to update installment bill';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, refresh, updateBucket],
  );

  const deleteInstallmentBill = useCallback(
    async (id: string): Promise<void> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        await deleteInstallmentBillFromDB(id);
        if (!isCurrent()) return;
        await refresh();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to delete installment bill';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, refresh, updateBucket],
  );

  const markTermPaid = useCallback(
    async (id: string): Promise<InstallmentBill> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const bill = bucket.installmentBills.find((item) => item.id === id);
        if (!bill) throw new Error('Installment bill not found');
        const advanced = advanceInstallmentPaidTerm(bill);
        const updated = await updateInstallmentBillToDB(id, {
          paidTerms: advanced.paidTerms,
          active: advanced.active,
        });
        if (!isCurrent()) return updated;
        await refresh();
        return updated;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to mark installment term paid';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [
      scopeToken,
      bucket.installmentBills,
      canReadLocalData,
      authGeneration,
      refresh,
      updateBucket,
    ],
  );

  return {
    installmentBills: bucket.installmentBills,
    summary,
    isLoading: bucket.isLoading,
    error: bucket.error,
    addInstallmentBill,
    updateInstallmentBill,
    deleteInstallmentBill,
    markTermPaid,
    refreshInstallmentBills: refresh,
  };
}
