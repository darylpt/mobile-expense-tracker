// ============================================================
// usePayoutPlans - Hook for rolling payout plans
// Fetches from IndexedDB and provides CRUD + cycle cloning.
//
// State is bound to the auth scope it was produced for: auth state,
// user id, auth generation, and transaction-context verification. When
// that key changes, the bucket is reset during render so the first
// render of the new scope can never expose the previous owner's data.
// Async work captures the key and generation it started under and may
// not publish rows, errors, or start further reads once they no longer
// match.
// ============================================================

'use client';

import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import type { PayoutPlan } from '@/types';
import {
  getAllPayoutPlans,
  addPayoutPlan as addPayoutPlanToDB,
  updatePayoutPlan as updatePayoutPlanToDB,
  deletePayoutPlan as deletePayoutPlanFromDB,
} from '@/lib/idb';
import { cloneNextPayoutPlan } from '@/lib/payout-plan';
import { getAuthGeneration } from '@/lib/auth-scope';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';

/** Identity of one scope instance. Shape is irrelevant; only identity is. */
interface PayoutPlansScopeToken {
  readonly kind: 'payout-plans-scope';
}

interface PayoutPlansBucket {
  /** Auth descriptor this bucket belongs to. */
  readonly key: string;
  /** Unique per scope instance; never reused across transitions. */
  readonly token: PayoutPlansScopeToken;
  readonly payoutPlans: PayoutPlan[];
  readonly isLoading: boolean;
  readonly error: string | null;
}

/**
 * True only while work captured under `token`/`generation` is still the live
 * scope. Every async continuation and read path shares this fence.
 */
function isScopeCurrent(
  token: PayoutPlansScopeToken,
  generation: number,
  liveToken: PayoutPlansScopeToken,
): boolean {
  return getAuthGeneration() === generation && liveToken === token;
}

export function usePayoutPlans() {
  const { isScopeVerified } = useTransactionContext();
  const { state: authState, user, authGeneration = 0 } = useAuth();

  const userId = user?.id ?? '';
  // IndexedDB is readable only once the provider verified local ownership.
  // Disabled (no Supabase) mode is local-only, so verification alone owns it.
  const canReadLocalData =
    isScopeVerified &&
    (authState === 'disabled' ||
      (authState === 'authenticated' && userId !== ''));

  // Identity + ownership key for this render. Generation advances on every
  // identity transition; the marker distinguishes verification flips.
  const scopeKey = `${authState}\u0000${userId}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [bucketState, setBucketState] = useState<PayoutPlansBucket>(() => ({
    key: scopeKey,
    token: { kind: 'payout-plans-scope' },
    payoutPlans: [],
    isLoading: canReadLocalData,
    error: null,
  }));

  // Scope-key change: reset during render and return the safe empty/locked
  // bucket for this very render. A fresh token prevents stale work regaining
  // authority if verification later restores the same descriptor.
  let bucket = bucketState;
  if (bucketState.key !== scopeKey) {
    bucket = {
      key: scopeKey,
      token: { kind: 'payout-plans-scope' },
      payoutPlans: [],
      isLoading: canReadLocalData,
      error: null,
    };
    setBucketState(bucket);
  }
  const scopeToken = bucket.token;

  // Latest committed scope token, readable from async continuations. Declared
  // before the loading effect so it is always current when that effect starts.
  const scopeTokenRef = useRef(scopeToken);
  useLayoutEffect(() => {
    scopeTokenRef.current = scopeToken;
  }, [scopeToken]);

  // A publication is applied only while its bucket is still the live one.
  const updateBucket = useCallback(
    (
      token: PayoutPlansScopeToken,
      patch: Partial<
        Pick<PayoutPlansBucket, 'payoutPlans' | 'isLoading' | 'error'>
      >,
    ) => {
      setBucketState((previous) =>
        previous.token === token ? { ...previous, ...patch } : previous,
      );
    },
    [],
  );

  // Initial load for exactly this scope instance. A result captured for one
  // scope may never publish rows, errors, or loading into another.
  useEffect(() => {
    if (!canReadLocalData) return;

    const token = scopeToken;
    const generation = authGeneration;
    let cancelled = false;
    const isCurrent = () =>
      !cancelled &&
      isScopeCurrent(token, generation, scopeTokenRef.current);

    getAllPayoutPlans()
      .then((data) => {
        if (!isCurrent()) return;
        updateBucket(token, { payoutPlans: data, isLoading: false, error: null });
      })
      .catch((err) => {
        if (!isCurrent()) return;
        const message =
          err instanceof Error ? err.message : 'Failed to load payout plans';
        updateBucket(token, { error: message, isLoading: false });
        console.error('[usePayoutPlans] Error loading payout plans:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [scopeToken, canReadLocalData, authGeneration, updateBucket]);

  const refresh = useCallback(async () => {
    const isCurrent = () =>
      isScopeCurrent(scopeToken, authGeneration, scopeTokenRef.current);

    // A saved callback from an older scope is inert: it must not read or
    // publish into the current scope.
    if (!canReadLocalData || !isCurrent()) return;

    try {
      updateBucket(scopeToken, { error: null });
      const data = await getAllPayoutPlans();
      if (!isCurrent()) return;
      updateBucket(scopeToken, { payoutPlans: data, isLoading: false, error: null });
    } catch (err) {
      if (!isCurrent()) return;
      const message =
        err instanceof Error ? err.message : 'Failed to load payout plans';
      updateBucket(scopeToken, { isLoading: false, error: message });
      console.error('[usePayoutPlans] Error loading payout plans:', err);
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

  const addPayoutPlan = useCallback(
    async (
      plan: Omit<PayoutPlan, 'id' | 'createdAt' | 'updatedAt'>,
    ): Promise<PayoutPlan> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const created = await addPayoutPlanToDB(plan);
        if (!isCurrent()) return created;
        await refresh();
        return created;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to add payout plan';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, refresh, updateBucket],
  );

  const updatePayoutPlan = useCallback(
    async (
      id: string,
      updates: Partial<Omit<PayoutPlan, 'id' | 'createdAt'>>,
    ): Promise<PayoutPlan> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const updated = await updatePayoutPlanToDB(id, updates);
        if (!isCurrent()) return updated;
        await refresh();
        return updated;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to update payout plan';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, refresh, updateBucket],
  );

  const deletePayoutPlan = useCallback(
    async (id: string): Promise<void> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        await deletePayoutPlanFromDB(id);
        if (!isCurrent()) return;
        await refresh();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to delete payout plan';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, refresh, updateBucket],
  );

  const clonePayoutPlan = useCallback(
    async (
      planOrId: PayoutPlan | string,
      daysOffset = 7,
    ): Promise<PayoutPlan> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const source =
          typeof planOrId === 'string'
            ? bucket.payoutPlans.find((plan) => plan.id === planOrId)
            : planOrId;
        if (!source) {
          throw new Error('Payout plan not found');
        }
        const next = cloneNextPayoutPlan(source, daysOffset);
        const created = await addPayoutPlanToDB(next);
        if (!isCurrent()) return created;
        await refresh();
        return created;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to clone payout plan';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [
      scopeToken,
      bucket.payoutPlans,
      canReadLocalData,
      authGeneration,
      refresh,
      updateBucket,
    ],
  );

  return {
    payoutPlans: bucket.payoutPlans,
    isLoading: bucket.isLoading,
    error: bucket.error,
    addPayoutPlan,
    updatePayoutPlan,
    deletePayoutPlan,
    clonePayoutPlan,
    refreshPayoutPlans: refresh,
  };
}
