// ============================================================
// useTemplates - Hook for managing Quick Add transaction templates
//
// Mirrors useAccounts' auth-scope isolation: state is bound to the
// scope it was produced for, the bucket resets during render on scope
// changes, and every async continuation/callback is fenced by the
// committed scope token plus auth generation.
// ============================================================

'use client';

import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import type { TransactionTemplate } from '@/types';
import {
  getAllTransactionTemplates,
  addTransactionTemplate as addTransactionTemplateToDB,
  updateTransactionTemplate as updateTransactionTemplateInDB,
  deleteTransactionTemplate as deleteTransactionTemplateFromDB,
  moveTransactionTemplateTo as moveTransactionTemplateToInDB,
} from '@/lib/idb';
import { getAuthGeneration } from '@/lib/auth-scope';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';

/** Identity of one scope instance. Shape is irrelevant; only identity is. */
interface TemplatesScopeToken {
  readonly kind: 'templates-scope';
}

/** Local notification so every mounted useTemplates instance stays in sync. */
export const TEMPLATES_CHANGED_EVENT = 'expense-tracker-templates-changed';

interface TemplatesChangedDetail {
  readonly sourceToken?: TemplatesScopeToken;
  readonly templates?: TransactionTemplate[];
}

function notifyTemplatesChanged(
  sourceToken: TemplatesScopeToken,
  templates: TransactionTemplate[],
): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<TemplatesChangedDetail>(TEMPLATES_CHANGED_EVENT, {
      detail: { sourceToken, templates },
    }),
  );
}

interface TemplatesBucket {
  readonly key: string;
  readonly token: TemplatesScopeToken;
  readonly templates: TransactionTemplate[];
  readonly isLoading: boolean;
  readonly error: string | null;
}

function isScopeCurrent(
  token: TemplatesScopeToken,
  generation: number,
  liveToken: TemplatesScopeToken,
): boolean {
  return getAuthGeneration() === generation && liveToken === token;
}

export type NewTransactionTemplateInput = Parameters<
  typeof addTransactionTemplateToDB
>[0];

export function useTemplates() {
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

  const [bucketState, setBucketState] = useState<TemplatesBucket>(() => ({
    key: scopeKey,
    token: { kind: 'templates-scope' },
    templates: [],
    isLoading: canReadLocalData,
    error: null,
  }));

  let bucket = bucketState;
  if (bucketState.key !== scopeKey) {
    bucket = {
      key: scopeKey,
      token: { kind: 'templates-scope' },
      templates: [],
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
      token: TemplatesScopeToken,
      patch: Partial<
        Pick<TemplatesBucket, 'templates' | 'isLoading' | 'error'>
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

    getAllTransactionTemplates()
      .then((data) => {
        if (!isCurrent()) return;
        updateBucket(token, { templates: data, isLoading: false, error: null });
      })
      .catch((err) => {
        if (!isCurrent()) return;
        const message =
          err instanceof Error ? err.message : 'Failed to load templates';
        updateBucket(token, { error: message, isLoading: false });
        console.error('[useTemplates] Error loading templates:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [scopeToken, canReadLocalData, authGeneration, updateBucket]);

  const loadTemplates = useCallback(async (): Promise<
    TransactionTemplate[] | null
  > => {
    const isCurrent = () =>
      isScopeCurrent(scopeToken, authGeneration, scopeTokenRef.current);
    if (!canReadLocalData || !isCurrent()) return null;
    try {
      updateBucket(scopeToken, { error: null });
      const data = await getAllTransactionTemplates();
      if (!isCurrent()) return null;
      updateBucket(scopeToken, { templates: data, isLoading: false, error: null });
      return data;
    } catch (err) {
      if (!isCurrent()) return null;
      const message =
        err instanceof Error ? err.message : 'Failed to load templates';
      updateBucket(scopeToken, { error: message });
      console.error('[useTemplates] Error loading templates:', err);
      return null;
    }
  }, [scopeToken, canReadLocalData, authGeneration, updateBucket]);

  const refresh = useCallback(async (): Promise<void> => {
    await loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleTemplatesChanged = (event: Event) => {
      const detail = (event as CustomEvent<TemplatesChangedDetail>).detail;
      if (!detail || detail.sourceToken === scopeToken) return;
      if (!canReadLocalData) return;
      if (!isScopeCurrent(scopeToken, authGeneration, scopeTokenRef.current)) {
        return;
      }
      if (Array.isArray(detail.templates)) {
        updateBucket(scopeToken, {
          templates: detail.templates,
          isLoading: false,
          error: null,
        });
      } else {
        void refresh();
      }
    };
    window.addEventListener(TEMPLATES_CHANGED_EVENT, handleTemplatesChanged);
    return () =>
      window.removeEventListener(TEMPLATES_CHANGED_EVENT, handleTemplatesChanged);
  }, [scopeToken, canReadLocalData, authGeneration, refresh, updateBucket]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSyncComplete = () => {
      void refresh();
    };
    window.addEventListener('sync-complete', handleSyncComplete);
    return () => window.removeEventListener('sync-complete', handleSyncComplete);
  }, [refresh]);

  const addTemplate = useCallback(
    async (input: NewTransactionTemplateInput): Promise<TransactionTemplate> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const created = await addTransactionTemplateToDB(input);
        if (!isCurrent()) return created;
        const nextTemplates = await loadTemplates();
        if (!isCurrent()) return created;
        if (nextTemplates) notifyTemplatesChanged(scopeToken, nextTemplates);
        return created;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to add template';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, loadTemplates, updateBucket],
  );

  const updateTemplate = useCallback(
    async (
      id: string,
      updates: Partial<Omit<TransactionTemplate, 'id' | 'createdAt'>>,
    ): Promise<TransactionTemplate> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        const updated = await updateTransactionTemplateInDB(id, updates);
        if (!isCurrent()) return updated;
        const nextTemplates = await loadTemplates();
        if (!isCurrent()) return updated;
        if (nextTemplates) notifyTemplatesChanged(scopeToken, nextTemplates);
        return updated;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to update template';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, loadTemplates, updateBucket],
  );

  const deleteTemplate = useCallback(
    async (id: string): Promise<void> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        await deleteTransactionTemplateFromDB(id);
        if (!isCurrent()) return;
        const nextTemplates = await loadTemplates();
        if (!isCurrent()) return;
        if (nextTemplates) notifyTemplatesChanged(scopeToken, nextTemplates);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to delete template';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, loadTemplates, updateBucket],
  );

  const moveTemplateTo = useCallback(
    async (id: string, targetIndex: number): Promise<void> => {
      const generation = authGeneration;
      const isCurrent = () =>
        isScopeCurrent(scopeToken, generation, scopeTokenRef.current);
      try {
        if (!canReadLocalData || !isCurrent()) {
          throw new Error('Local data is locked to another account');
        }
        await moveTransactionTemplateToInDB(id, targetIndex);
        if (!isCurrent()) return;
        const nextTemplates = await loadTemplates();
        if (!isCurrent()) return;
        if (nextTemplates) notifyTemplatesChanged(scopeToken, nextTemplates);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to reorder templates';
        if (isCurrent()) updateBucket(scopeToken, { error: message });
        throw new Error(message);
      }
    },
    [scopeToken, canReadLocalData, authGeneration, loadTemplates, updateBucket],
  );

  return {
    templates: bucket.templates,
    isLoading: bucket.isLoading,
    error: bucket.error,
    refreshTemplates: refresh,
    addTemplate,
    updateTemplate,
    deleteTemplate,
    moveTemplateTo,
  };
}
