// ============================================================
// useOccurrenceResolutions - Hook for due/payday occurrence state
//
// Scope-fenced like useAccounts/useTemplates. Mutations atomically wrap
// the IDB operations and broadcast a fenced cross-consumer event so
// Overview, Quick Add and /plan update without reloading.
// ============================================================

'use client';

import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import type { OccurrenceResolution, Transaction } from '@/types';
import {
  getAllOccurrenceResolutions,
  addConfirmedDueTransaction as addConfirmedDueTransactionInDB,
  skipOccurrence as skipOccurrenceInDB,
  markOccurrenceAlreadyLogged as markOccurrenceAlreadyLoggedInDB,
  restoreOccurrence as restoreOccurrenceInDB,
  DuplicateOccurrenceError,
  type OccurrenceResolutionTarget,
} from '@/lib/idb';
import { getAuthGeneration } from '@/lib/auth-scope';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';

/** Identity of one scope instance. Shape is irrelevant; only identity is. */
interface OccurrencesScopeToken {
  readonly kind: 'occurrences-scope';
}

/** Local notification so every mounted consumer stays in sync. */
export const OCCURRENCE_RESOLUTIONS_CHANGED_EVENT =
  'expense-tracker-occurrences-changed';

interface OccurrencesChangedDetail {
  readonly sourceToken?: OccurrencesScopeToken;
  readonly resolutions?: OccurrenceResolution[];
  readonly announcement?: string;
}

type AnnouncementArg = string | undefined | { announcement?: string };

function readAnnouncement(arg?: AnnouncementArg): string | undefined {
  if (typeof arg === 'string') return arg;
  if (arg && typeof arg === 'object') return arg.announcement;
  return undefined;
}

function notifyOccurrenceResolutionsChanged(
  sourceToken: OccurrencesScopeToken,
  resolutions: OccurrenceResolution[],
  announcement?: string,
): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<OccurrencesChangedDetail>(
      OCCURRENCE_RESOLUTIONS_CHANGED_EVENT,
      {
        detail: {
          sourceToken,
          resolutions,
          ...(announcement ? { announcement } : {}),
        },
      },
    ),
  );
}

interface OccurrencesBucket {
  readonly key: string;
  readonly token: OccurrencesScopeToken;
  readonly resolutions: OccurrenceResolution[];
  readonly isLoading: boolean;
  readonly error: string | null;
}

function isScopeCurrent(
  token: OccurrencesScopeToken,
  generation: number,
  liveToken: OccurrencesScopeToken,
): boolean {
  return getAuthGeneration() === generation && liveToken === token;
}

function isDuplicateOccurrenceError(err: unknown): boolean {
  return (
    err instanceof DuplicateOccurrenceError ||
    (typeof err === 'object' &&
      err !== null &&
      'name' in err &&
      (err as { name?: unknown }).name === 'DuplicateOccurrenceError')
  );
}

export function useOccurrenceResolutions() {
  const { isScopeVerified } = useTransactionContext();
  const { state: authState, user, authGeneration = 0 } = useAuth();

  const userId = user?.id ?? '';
  const canReadLocalData =
    isScopeVerified &&
    (authState === 'disabled' ||
      (authState === 'authenticated' && userId !== ''));

  const scopeKey = `${authState}\u0000${userId}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [bucketState, setBucketState] = useState<OccurrencesBucket>(() => ({
    key: scopeKey,
    token: { kind: 'occurrences-scope' },
    resolutions: [],
    isLoading: canReadLocalData,
    error: null,
  }));

  let bucket = bucketState;
  if (bucketState.key !== scopeKey) {
    bucket = {
      key: scopeKey,
      token: { kind: 'occurrences-scope' },
      resolutions: [],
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
      token: OccurrencesScopeToken,
      patch: Partial<
        Pick<OccurrencesBucket, 'resolutions' | 'isLoading' | 'error'>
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
      !cancelled && isScopeCurrent(token, generation, scopeTokenRef.current);

    getAllOccurrenceResolutions()
      .then((data) => {
        if (!isCurrent()) return;
        updateBucket(token, { resolutions: data, isLoading: false, error: null });
      })
      .catch((err) => {
        if (!isCurrent()) return;
        const message =
          err instanceof Error ? err.message : 'Failed to load due item status';
        updateBucket(token, { error: message, isLoading: false });
        console.error('[useOccurrenceResolutions] Error loading resolutions:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [scopeToken, canReadLocalData, authGeneration, updateBucket]);

  const loadResolutions = useCallback(async (): Promise<
    OccurrenceResolution[] | null
  > => {
    const isCurrent = () =>
      isScopeCurrent(scopeToken, authGeneration, scopeTokenRef.current);
    if (!canReadLocalData || !isCurrent()) return null;
    try {
      updateBucket(scopeToken, { error: null });
      const data = await getAllOccurrenceResolutions();
      if (!isCurrent()) return null;
      updateBucket(scopeToken, { resolutions: data, isLoading: false, error: null });
      return data;
    } catch (err) {
      if (!isCurrent()) return null;
      const message =
        err instanceof Error ? err.message : 'Failed to load due item status';
      updateBucket(scopeToken, { error: message });
      console.error('[useOccurrenceResolutions] Error loading resolutions:', err);
      return null;
    }
  }, [scopeToken, canReadLocalData, authGeneration, updateBucket]);

  const refresh = useCallback(async (): Promise<void> => {
    await loadResolutions();
  }, [loadResolutions]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleChanged = (event: Event) => {
      const detail = (event as CustomEvent<OccurrencesChangedDetail>).detail;
      if (!detail || detail.sourceToken === scopeToken) return;
      if (!canReadLocalData) return;
      if (!isScopeCurrent(scopeToken, authGeneration, scopeTokenRef.current)) {
        return;
      }
      if (Array.isArray(detail.resolutions)) {
        updateBucket(scopeToken, {
          resolutions: detail.resolutions,
          isLoading: false,
          error: null,
        });
      } else {
        void refresh();
      }
    };
    window.addEventListener(
      OCCURRENCE_RESOLUTIONS_CHANGED_EVENT,
      handleChanged,
    );
    return () =>
      window.removeEventListener(
        OCCURRENCE_RESOLUTIONS_CHANGED_EVENT,
        handleChanged,
      );
  }, [scopeToken, canReadLocalData, authGeneration, refresh, updateBucket]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSyncComplete = () => {
      void refresh();
    };
    window.addEventListener('sync-complete', handleSyncComplete);
    return () => window.removeEventListener('sync-complete', handleSyncComplete);
  }, [refresh]);

  const addConfirmedDueTransaction = useCallback(
    async (
      txInput: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>,
      resolutionInput: OccurrenceResolutionTarget,
      announcement?: AnnouncementArg,
    ): Promise<{ transactionId: string; resolution: OccurrenceResolution }> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const result = await addConfirmedDueTransactionInDB(
          txInput,
          resolutionInput,
        );
        if (!isCurrent()) return result;
        const nextResolutions = await loadResolutions();
        if (!isCurrent()) return result;
        if (nextResolutions) {
          notifyOccurrenceResolutionsChanged(
            scopeToken,
            nextResolutions,
            readAnnouncement(announcement),
          );
        }
        return result;
      } catch (err) {
        if (isDuplicateOccurrenceError(err)) throw err;
        const message =
          err instanceof Error ? err.message : 'Failed to log due item';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, loadResolutions, updateBucket],
  );

  const skipOccurrence = useCallback(
    async (
      input: OccurrenceResolutionTarget,
      announcement?: AnnouncementArg,
    ): Promise<OccurrenceResolution> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const resolution = await skipOccurrenceInDB(input);
        if (!isCurrent()) return resolution;
        const nextResolutions = await loadResolutions();
        if (!isCurrent()) return resolution;
        if (nextResolutions) {
          notifyOccurrenceResolutionsChanged(
            scopeToken,
            nextResolutions,
            readAnnouncement(announcement),
          );
        }
        return resolution;
      } catch (err) {
        if (isDuplicateOccurrenceError(err)) throw err;
        const message =
          err instanceof Error ? err.message : 'Failed to skip due item';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, loadResolutions, updateBucket],
  );

  const markOccurrenceAlreadyLogged = useCallback(
    async (
      input: OccurrenceResolutionTarget & { transactionId: string },
      announcement?: AnnouncementArg,
    ): Promise<OccurrenceResolution> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const resolution = await markOccurrenceAlreadyLoggedInDB(input);
        if (!isCurrent()) return resolution;
        const nextResolutions = await loadResolutions();
        if (!isCurrent()) return resolution;
        if (nextResolutions) {
          notifyOccurrenceResolutionsChanged(
            scopeToken,
            nextResolutions,
            readAnnouncement(announcement),
          );
        }
        return resolution;
      } catch (err) {
        if (isDuplicateOccurrenceError(err)) throw err;
        const message =
          err instanceof Error ? err.message : 'Failed to mark due item logged';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, loadResolutions, updateBucket],
  );

  const restoreOccurrence = useCallback(
    async (
      occurrenceKey: string,
      announcement?: AnnouncementArg,
    ): Promise<number> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const restored = await restoreOccurrenceInDB(occurrenceKey);
        if (!isCurrent()) return restored;
        if (restored > 0) {
          const nextResolutions = await loadResolutions();
          if (!isCurrent()) return restored;
          if (nextResolutions) {
            notifyOccurrenceResolutionsChanged(
              scopeToken,
              nextResolutions,
              readAnnouncement(announcement),
            );
          }
        }
        return restored;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to restore due item';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, loadResolutions, updateBucket],
  );

  return {
    resolutions: bucket.resolutions,
    isLoading: bucket.isLoading,
    error: bucket.error,
    refreshOccurrenceResolutions: refresh,
    addConfirmedDueTransaction,
    skipOccurrence,
    markOccurrenceAlreadyLogged,
    restoreOccurrence,
  };
}
