'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/common/Button';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import {
  getRecoverableSyncDeletions,
  resyncAll,
  restoreDeletedSnapshotAsNewCopy,
  dismissSyncDeletionSnapshot,
  type SyncDeletionSnapshot,
} from '@/lib/idb';
import {
  backgroundSync,
  confirmBlockedDelete,
  discardManualBlockedUploads,
  discardManualEntry,
  fetchCloudComparisonRow,
  getSyncIssueItems,
  getSyncStatusOverview,
  keepLocalRevisionEntry,
  restoreBlockedDelete,
  retryPausedEntries,
  retrySyncEntry,
  useCloudCopyForEntry as applyCloudCopyForEntry,
  type CloudComparisonResult,
  type SyncIssueItem,
  type SyncStatusOverview,
} from '@/lib/sync';
import {
  deletionReasonCopy,
  deriveSyncUiState,
  describeSecondaryCounts,
  describeSyncRecord,
  describeSyncState,
  extractComparableFields,
  formatRelativeSyncTime,
  operationLabel,
  plainLanguageReason,
  type SyncUiState,
} from '@/lib/sync-presentation';

const SCOPE_LOCKED_MESSAGE = 'Local data is locked to another account.';

const ZERO_OVERVIEW: SyncStatusOverview = {
  paused: 0,
  blocked: 0,
  manual: 0,
  ownership: 0,
  upgrade: 0,
  pending: 0,
  recoverableDeletionsCount: 0,
  datasetMarkerStatus: null,
  datasetMarkerError: null,
  lastSyncTime: null,
};

type ConfirmState =
  | { kind: 'keep-one'; item: SyncIssueItem }
  | { kind: 'keep-all'; items: SyncIssueItem[] }
  | { kind: 'cloud-one'; item: SyncIssueItem }
  | { kind: 'discard-manual-one'; item: SyncIssueItem }
  | { kind: 'discard-manual-all'; items: SyncIssueItem[] }
  | { kind: 'delete-cloud'; item: SyncIssueItem }
  | { kind: 'dismiss-snapshot'; snapshot: SyncDeletionSnapshot }
  | { kind: 'resync' };

function verifiedScopeMarker(
  authState: string,
  userId: string | null | undefined,
  authGeneration: number,
  isScopeVerified: boolean | undefined,
): string | null {
  if (!isScopeVerified) return null;
  return `${authState}\u0000${userId ?? ''}\u0000${authGeneration}`;
}

function StatusIcon({ state, className }: { state: SyncUiState; className?: string }) {
  const common = {
    'aria-hidden': true,
    focusable: false,
    xmlns: 'http://www.w3.org/2000/svg',
    fill: 'none',
    viewBox: '0 0 24 24',
    strokeWidth: 1.75,
    stroke: 'currentColor',
    className,
  } as const;
  if (state === 'synced') {
    return (
      <svg {...common}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
      </svg>
    );
  }
  if (state === 'syncing') {
    return (
      <svg {...common} className={`${className ?? ''} motion-safe:animate-spin`}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182" />
      </svg>
    );
  }
  if (state === 'ownership-locked') {
    return (
      <svg {...common}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
      </svg>
    );
  }
  if (state === 'local-only' || state === 'offline') {
    return (
      <svg {...common}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15a4.5 4.5 0 004.5 4.5H18a3.75 3.75 0 001.332-7.257 3 3 0 00-3.758-3.848 5.25 5.25 0 00-10.233 2.33A4.502 4.502 0 002.25 15z" />
        {state === 'offline' ? (
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 4l16 16" />
        ) : null}
      </svg>
    );
  }
  if (state === 'paused' || state === 'pending') {
    return (
      <svg {...common}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 5.25v13.5m-7.5-13.5v13.5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
    </svg>
  );
}

function toneClasses(tone: 'neutral' | 'positive' | 'accent' | 'warning' | 'danger'): string {
  if (tone === 'positive') {
    return 'bg-[var(--semantic-positive-soft)] text-[var(--semantic-positive)]';
  }
  if (tone === 'accent') return 'bg-[var(--accent-soft)] text-[var(--accent-text)]';
  if (tone === 'warning') {
    return 'bg-[var(--semantic-warning-soft)] text-[var(--semantic-warning)]';
  }
  if (tone === 'danger') {
    return 'bg-[var(--semantic-danger-soft)] text-[var(--semantic-danger)]';
  }
  return 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)]';
}


export function CloudSyncSection() {
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const { isScopeVerified, hideAmounts = false } = useTransactionContext();
  const userId = user?.id ?? null;
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const pendingScopeRef = useRef<string | null>(null);
  const requestedCloudIdsRef = useRef<Set<string>>(new Set());

  const [overviewState, setOverviewState] = useState<{
    userId: string;
    overview: SyncStatusOverview;
  } | null>(null);
  const [issueState, setIssueState] = useState<{
    userId: string;
    items: SyncIssueItem[];
  } | null>(null);
  const [deletionState, setDeletionState] = useState<{
    userId: string;
    deletions: SyncDeletionSnapshot[];
  } | null>(null);
  const [loadingState, setLoadingState] = useState<{ userId: string; loading: boolean } | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [announcement, setAnnouncement] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [showAllIssues, setShowAllIssues] = useState(false);
  const [removedExpanded, setRemovedExpanded] = useState(false);
  const [cloudRows, setCloudRows] = useState<Record<string, CloudComparisonResult | 'loading'>>({});
  const [actionBusy, setActionBusy] = useState(false);
  const pendingFocusHeadingRef = useRef(false);

  const currentScopeMarker = useCallback(
    () => verifiedScopeMarker(authState, userId, authGeneration, isScopeVerified),
    [authGeneration, authState, isScopeVerified, userId],
  );

  const captureScopeForDialog = (): boolean => {
    const current = currentScopeMarker();
    if (!current) {
      setErrorMessage(SCOPE_LOCKED_MESSAGE);
      return false;
    }
    pendingScopeRef.current = current;
    return true;
  };

  const consumeConfirmedScope = (): boolean => {
    const current = currentScopeMarker();
    const pending = pendingScopeRef.current;
    pendingScopeRef.current = null;
    if (current && pending && current === pending) return true;
    setErrorMessage(SCOPE_LOCKED_MESSAGE);
    return false;
  };

  const requireVerifiedScope = useCallback((): boolean => {
    if (currentScopeMarker()) return true;
    setErrorMessage(SCOPE_LOCKED_MESSAGE);
    return false;
  }, [currentScopeMarker]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const [uiUserId, setUiUserId] = useState(userId);
  if (uiUserId !== userId) {
    setUiUserId(userId);
    setShowAllIssues(false);
    setRemovedExpanded(false);
    setCloudRows({});
    setAnnouncement('');
    setErrorMessage(null);
  }

  const dispatchSyncEvents = useCallback(
    (activeUserId: string) => {
      if (typeof window === 'undefined') return;
      window.dispatchEvent(new CustomEvent('sync-status-changed'));
      window.dispatchEvent(new CustomEvent('sync-complete', { detail: { userId: activeUserId } }));
    },
    [],
  );

  const loadData = useCallback(async (): Promise<{
    overview: SyncStatusOverview;
    items: SyncIssueItem[];
    deletions: SyncDeletionSnapshot[];
  } | null> => {
    if (authState !== 'authenticated' || !userId) return null;
    const reqId = ++requestIdRef.current;
    setLoadingState((previous) =>
      previous?.userId === userId ? previous : { userId, loading: true },
    );
    try {
      const [overview, items, deletions] = await Promise.all([
        getSyncStatusOverview(userId),
        getSyncIssueItems(userId),
        getRecoverableSyncDeletions(userId),
      ]);
      if (!mountedRef.current || requestIdRef.current !== reqId) return null;
      setOverviewState({ userId, overview });
      setIssueState({ userId, items });
      setDeletionState({ userId, deletions });
      setLoadingState({ userId, loading: false });
      return { overview, items, deletions };
    } catch {
      if (!mountedRef.current || requestIdRef.current !== reqId) return null;
      setLoadingState({ userId, loading: false });
      setErrorMessage("Couldn't reach the cloud. Check your connection and try again.");
      return null;
    }
  }, [authState, userId]);

  useEffect(() => {
    if (authState !== 'authenticated' || !userId) return;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void loadData();
    });
    const refresh = () => {
      void loadData();
    };
    window.addEventListener('sync-status-changed', refresh);
    window.addEventListener('sync-complete', refresh);
    const interval = window.setInterval(refresh, 30_000);
    return () => {
      cancelled = true;
      window.removeEventListener('sync-status-changed', refresh);
      window.removeEventListener('sync-complete', refresh);
      window.clearInterval(interval);
    };
  }, [authState, userId, loadData]);

  const activeOverview =
    userId && overviewState?.userId === userId ? overviewState.overview : ZERO_OVERVIEW;
  const activeItems = useMemo(
    () => (userId && issueState?.userId === userId ? issueState.items : []),
    [issueState, userId],
  );
  const activeDeletions =
    userId && deletionState?.userId === userId ? deletionState.deletions : [];
  const isLoading =
    authState === 'authenticated' &&
    (loadingState?.userId !== userId || loadingState?.loading === true) &&
    overviewState?.userId !== userId;

  const uiState = deriveSyncUiState({
    authState,
    isScopeVerified: !!isScopeVerified,
    overview: activeOverview,
    isOnline,
    isSyncing,
  });
  const presentation = describeSyncState(uiState, activeOverview);
  const secondaryCounts = describeSecondaryCounts(activeOverview);
  const isReadOnlyLocked =
    uiState === 'ownership-locked' || uiState === 'local-only';

  // Clear comparison-fetch bookkeeping when the verified user changes.
  useEffect(() => {
    requestedCloudIdsRef.current.clear();
  }, [userId]);

  // Fetch cloud rows for conflict cards when online. Unsettled ids are
  // released on cleanup so a trigger that cancels an in-flight request always
  // refetches instead of leaving the card stuck on "Loading cloud copy…".
  useEffect(() => {
    if (!isOnline || !userId || isReadOnlyLocked) return;
    const requested = requestedCloudIdsRef.current;
    const targets = activeItems.filter(
      (item) =>
        (item.bucket === 'revision' || item.bucket === 'manual') &&
        !requested.has(item.entry.id),
    );
    if (targets.length === 0) return;
    let cancelled = false;
    const unsettled = new Set<string>();
    for (const item of targets) {
      requested.add(item.entry.id);
      unsettled.add(item.entry.id);
      setCloudRows((previous) => ({
        ...previous,
        [item.entry.id]: 'loading',
      }));
      fetchCloudComparisonRow(item.entry.storeName, item.entry.recordId, userId).then(
        (result) => {
          unsettled.delete(item.entry.id);
          if (cancelled || !mountedRef.current) {
            requested.delete(item.entry.id);
            return;
          }
          setCloudRows((previous) => ({
            ...previous,
            [item.entry.id]: result,
          }));
        },
        () => {
          unsettled.delete(item.entry.id);
          if (cancelled || !mountedRef.current) {
            requested.delete(item.entry.id);
            return;
          }
          setCloudRows((previous) => ({
            ...previous,
            [item.entry.id]: { status: 'error' },
          }));
        },
      );
    }
    return () => {
      cancelled = true;
      for (const id of unsettled) requested.delete(id);
    };
  }, [activeItems, isOnline, isReadOnlyLocked, userId]);

  const refreshCloudRow = useCallback(
    async (item: SyncIssueItem) => {
      if (!userId) return;
      if (!isOnline) {
        setCloudRows((previous) => ({
          ...previous,
          [item.entry.id]: { status: 'offline' },
        }));
        return;
      }
      setCloudRows((previous) => ({ ...previous, [item.entry.id]: 'loading' }));
      try {
        const result = await fetchCloudComparisonRow(
          item.entry.storeName,
          item.entry.recordId,
          userId,
        );
        if (!mountedRef.current) return;
        setCloudRows((previous) => ({ ...previous, [item.entry.id]: result }));
      } catch {
        if (!mountedRef.current) return;
        setCloudRows((previous) => ({
          ...previous,
          [item.entry.id]: { status: 'error' },
        }));
      }
    },
    [isOnline, userId],
  );

  const finishAction = useCallback(
    async (message: string, options?: { focusHeading?: boolean }) => {
      if (!mountedRef.current) return;
      setAnnouncement(message);
      setErrorMessage(null);
      if (options?.focusHeading) pendingFocusHeadingRef.current = true;
      const result = await loadData();
      if (pendingFocusHeadingRef.current) {
        pendingFocusHeadingRef.current = false;
        if (result && result.items.length === 0) {
          window.setTimeout(() => headingRef.current?.focus(), 0);
        }
      }
    },
    [loadData],
  );

  const runSync = useCallback(async () => {
    if (!requireVerifiedScope()) return;
    if (!isOnline) {
      setAnnouncement('Offline — sync skipped');
      return;
    }
    setIsSyncing(true);
    setAnnouncement('');
    setErrorMessage(null);
    try {
      await backgroundSync();
      if (!mountedRef.current) return;
      const result = await loadData();
      if (!result) return;
      if (
        result.overview.upgrade > 0 ||
        result.overview.datasetMarkerStatus === 'conflict' ||
        result.overview.datasetMarkerStatus === 'failed'
      ) {
        setAnnouncement('');
      } else if (
        result.items.length === 0 &&
        result.overview.pending === 0
      ) {
        setAnnouncement('Synced all changes.');
      } else if (result.items.length > 0) {
        setAnnouncement(
          `${result.items.length} sync issue${result.items.length === 1 ? '' : 's'} need${result.items.length === 1 ? 's' : ''} attention`,
        );
      } else {
        setAnnouncement(`${result.overview.pending} change${result.overview.pending === 1 ? '' : 's'} waiting to sync.`);
      }
    } catch {
      if (!mountedRef.current) return;
      setErrorMessage('Couldn’t reach the cloud. Check your connection and try again.');
    } finally {
      if (mountedRef.current) setIsSyncing(false);
    }
  }, [isOnline, loadData, requireVerifiedScope]);

  const retryPaused = useCallback(async () => {
    if (!userId || !requireVerifiedScope()) return;
    setIsSyncing(true);
    setErrorMessage(null);
    try {
      const resumed = await retryPausedEntries(userId);
      if (resumed === 0) {
        await finishAction('No paused changes to retry.');
        return;
      }
      await backgroundSync();
      await finishAction(`Retried ${resumed} paused change${resumed === 1 ? '' : 's'}.`);
    } catch {
      if (mountedRef.current) {
        setErrorMessage('Couldn’t reach the cloud. Check your connection and try again.');
      }
    } finally {
      if (mountedRef.current) setIsSyncing(false);
    }
  }, [finishAction, requireVerifiedScope, userId]);

  const retryItem = useCallback(
    async (item: SyncIssueItem) => {
      if (!userId || !isOnline || !requireVerifiedScope()) {
        if (!isOnline) setAnnouncement('Offline — sync skipped');
        return;
      }
      setIsSyncing(true);
      try {
        const ok = await retrySyncEntry(item.entry.id, userId);
        if (ok) await backgroundSync();
        await finishAction(ok ? 'Trying that change again…' : 'That change is no longer available.');
      } catch {
        if (mountedRef.current) {
          setErrorMessage('Couldn’t reach the cloud. Check your connection and try again.');
        }
      } finally {
        if (mountedRef.current) setIsSyncing(false);
      }
    },
    [finishAction, isOnline, requireVerifiedScope, userId],
  );

  const doKeepOne = useCallback(
    async (entryId: string) => {
      if (!userId) return;
      setActionBusy(true);
      try {
        const outcome = await keepLocalRevisionEntry(entryId, userId);
        if (outcome === 'requeued' && isOnline) {
          await backgroundSync();
        }
        await finishAction(
          outcome === 'requeued'
            ? 'Kept this device’s edit and synced it.'
            : outcome === 'satisfied'
              ? 'The cloud already matches this deletion.'
              : outcome === 'manual'
                ? 'This item needs a manual decision.'
                : 'Couldn’t update this item. Try again when online.',
          { focusHeading: true },
        );
      } catch {
        if (mountedRef.current) {
          setErrorMessage('Couldn’t reach the cloud. Check your connection and try again.');
        }
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [finishAction, isOnline, userId],
  );

  const doKeepAll = useCallback(
    async (items: SyncIssueItem[]) => {
      if (!userId) return;
      setActionBusy(true);
      try {
        let requeued = 0;
        for (const item of items) {
          const outcome = await keepLocalRevisionEntry(item.entry.id, userId);
          if (outcome === 'requeued' || outcome === 'satisfied') requeued += 1;
        }
        if (requeued > 0 && isOnline) await backgroundSync();
        await finishAction(
          requeued > 0
            ? `Kept ${requeued} local change${requeued === 1 ? '' : 's'}.`
            : 'No blocked changes could be resolved automatically.',
          { focusHeading: true },
        );
      } catch {
        if (mountedRef.current) {
          setErrorMessage('Couldn’t reach the cloud. Check your connection and try again.');
        }
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [finishAction, isOnline, userId],
  );

  const doUseCloudCopy = useCallback(
    async (item: SyncIssueItem) => {
      if (!userId) return;
      setActionBusy(true);
      try {
        const outcome = await applyCloudCopyForEntry(item.entry.id, userId);
        if (outcome === 'unavailable' && item.bucket === 'manual') {
          const discarded = await discardManualEntry(item.entry.id, userId);
          await finishAction(
            discarded ? 'Discarded 1 local change.' : 'That change is no longer available.',
            { focusHeading: true },
          );
          return;
        }
        await finishAction(
          outcome === 'applied'
            ? 'Restored the cloud copy.'
            : outcome === 'deleted'
              ? 'This item was deleted on another device.'
              : outcome === 'restored-local'
                ? 'Restored the cloud copy.'
                : 'Connect to load the latest cloud version.',
          { focusHeading: true },
        );
      } catch {
        if (mountedRef.current) {
          setErrorMessage('Couldn’t reach the cloud. Check your connection and try again.');
        }
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [finishAction, userId],
  );

  const doDiscardManualAll = useCallback(
    async (items: SyncIssueItem[]) => {
      if (!userId) return;
      setActionBusy(true);
      try {
        const discarded = await discardManualBlockedUploads(userId);
        await finishAction(
          discarded > 0
            ? `Discarded ${discarded} local change${discarded === 1 ? '' : 's'}.`
            : `No local changes were discarded (${items.length} reviewed).`,
          { focusHeading: true },
        );
      } catch {
        if (mountedRef.current) {
          setErrorMessage('Couldn’t discard local changes. Try again.');
        }
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [finishAction, userId],
  );

  const doDiscardManualOne = useCallback(
    async (item: SyncIssueItem) => {
      if (!userId) return;
      setActionBusy(true);
      try {
        const discarded = await discardManualEntry(item.entry.id, userId);
        await finishAction(
          discarded
            ? 'Discarded 1 local change.'
            : 'That change is no longer available.',
          { focusHeading: true },
        );
      } catch {
        if (mountedRef.current) {
          setErrorMessage('Couldn’t discard this local change. Try again.');
        }
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [finishAction, userId],
  );

  const doRestoreBlockedDelete = useCallback(
    async (entryId: string) => {
      if (!userId || !requireVerifiedScope()) return;
      setActionBusy(true);
      try {
        const outcome = await restoreBlockedDelete(entryId, userId);
        if (outcome !== 'unavailable') dispatchSyncEvents(userId);
        await finishAction(
          outcome === 'restored-cloud'
            ? 'Restored the latest cloud copy.'
            : outcome === 'restored-local'
              ? 'Restored this item on this device.'
              : outcome === 'restored-new-copy'
                ? 'Restored this item as a new copy.'
                : 'Couldn’t restore this item.',
          { focusHeading: true },
        );
      } catch {
        if (mountedRef.current) {
          setErrorMessage('Couldn’t restore this item. Check your connection and try again.');
        }
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [dispatchSyncEvents, finishAction, requireVerifiedScope, userId],
  );

  const doConfirmBlockedDelete = useCallback(
    async (entryId: string) => {
      if (!userId) return;
      setActionBusy(true);
      try {
        const outcome = await confirmBlockedDelete(entryId, userId);
        if (outcome === 'requeued' && isOnline) await backgroundSync();
        await finishAction(
          outcome === 'requeued'
            ? 'Deleting from the cloud…'
            : outcome === 'satisfied'
              ? 'Already deleted from the cloud.'
              : 'Couldn’t delete from the cloud. Check your connection and try again.',
          { focusHeading: true },
        );
      } catch {
        if (mountedRef.current) {
          setErrorMessage('Couldn’t reach the cloud. Check your connection and try again.');
        }
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [finishAction, isOnline, userId],
  );

  const doRestoreSnapshot = useCallback(
    async (snapshot: SyncDeletionSnapshot) => {
      if (!userId || !requireVerifiedScope()) return;
      setActionBusy(true);
      try {
        const result = await restoreDeletedSnapshotAsNewCopy(snapshot.id, userId);
        dispatchSyncEvents(userId);
        await finishAction(
          `Restored ${describeSyncRecord(result.storeName, snapshot.payload as Record<string, unknown>, hideAmounts)}.`,
        );
      } catch (error) {
        if (!mountedRef.current) return;
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'Couldn’t restore this item.',
        );
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [dispatchSyncEvents, finishAction, hideAmounts, requireVerifiedScope, userId],
  );

  const doDismissSnapshot = useCallback(
    async (snapshot: SyncDeletionSnapshot) => {
      if (!userId) return;
      setActionBusy(true);
      try {
        const ok = await dismissSyncDeletionSnapshot(snapshot.id, userId);
        if (ok) dispatchSyncEvents(userId);
        await finishAction(ok ? 'Dismissed archived item.' : 'Archived item was already removed.');
      } catch {
        if (mountedRef.current) setErrorMessage('Couldn’t dismiss this archived item.');
      } finally {
        if (mountedRef.current) setActionBusy(false);
      }
    },
    [dispatchSyncEvents, finishAction, userId],
  );

  const doResync = useCallback(async () => {
    if (!userId) return;
    setActionBusy(true);
    try {
      const result = await resyncAll();
      if (isOnline) await backgroundSync();
      await finishAction(
        result.enqueued > 0
          ? `Checked all local records and queued ${result.enqueued} to upload.`
          : 'All local records were already queued or synced.',
      );
    } catch {
      if (mountedRef.current) {
        setErrorMessage('Re-sync failed — check your connection.');
      }
    } finally {
      if (mountedRef.current) setActionBusy(false);
    }
  }, [finishAction, isOnline, userId]);

  const openConfirm = (next: ConfirmState) => {
    if (authState !== 'authenticated') {
      setErrorMessage('Cloud sync is not available in local-only mode.');
      return;
    }
    if (!captureScopeForDialog()) return;
    setConfirmState(next);
  };

  const closeConfirm = () => {
    if (actionBusy) return;
    pendingScopeRef.current = null;
    setConfirmState(null);
  };

  const executeConfirm = async () => {
    if (!confirmState || actionBusy) return;
    if (!consumeConfirmedScope()) {
      pendingScopeRef.current = null;
      setConfirmState(null);
      return;
    }
    const current = confirmState;
    setActionBusy(true);
    try {
      switch (current.kind) {
        case 'keep-one':
          await doKeepOne(current.item.entry.id);
          break;
        case 'keep-all':
          await doKeepAll(current.items);
          break;
        case 'cloud-one':
          await doUseCloudCopy(current.item);
          break;
        case 'discard-manual-one':
          await doDiscardManualOne(current.item);
          break;
        case 'discard-manual-all':
          await doDiscardManualAll(current.items);
          break;
        case 'delete-cloud':
          await doConfirmBlockedDelete(current.item.entry.id);
          break;
        case 'dismiss-snapshot':
          await doDismissSnapshot(current.snapshot);
          break;
        case 'resync':
          await doResync();
          break;
      }
    } finally {
      if (mountedRef.current) {
        setActionBusy(false);
        setConfirmState(null);
      }
    }
  };

  const revisionItems = useMemo(
    () => activeItems.filter((item) => item.bucket === 'revision'),
    [activeItems],
  );
  const manualItems = useMemo(
    () => activeItems.filter((item) => item.bucket === 'manual'),
    [activeItems],
  );
  const pausedItems = useMemo(
    () => activeItems.filter((item) => item.bucket === 'paused'),
    [activeItems],
  );

  if (authState === 'disabled') {
    return (
      <section
        id="cloud-sync"
        aria-labelledby="cloud-sync-heading"
        className="scroll-mt-24 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6"
      >
        <div className="flex items-start gap-3">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-[var(--ink-secondary)]">
            <StatusIcon state="local-only" className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2
              id="cloud-sync-heading"
              ref={headingRef}
              tabIndex={-1}
              className="text-sm font-semibold text-[var(--ink-primary)] focus:outline-none"
            >
              Cloud Sync
            </h2>
            <p
              className="mt-1 text-sm font-medium text-[var(--ink-primary)]"
              data-testid="cloud-sync-state"
              data-state="local-only"
            >
              Local-only mode — saved on this device.
            </p>
            <p className="mt-1 text-sm text-[var(--ink-secondary)]">
              Cloud sync is not configured. Your data stays in this browser.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (authState !== 'authenticated') return null;

  const visibleIssues = showAllIssues ? activeItems : activeItems.slice(0, 5);
  const hasMoreIssues = activeItems.length > 5;
  const stateToneClass = toneClasses(presentation.tone);
  const lastSyncText = activeOverview.lastSyncTime
    ? `Last synced ${formatRelativeSyncTime(activeOverview.lastSyncTime)}`
    : 'Not synced yet';

  const renderComparison = (item: SyncIssueItem) => {
    const sourceRecord = item.localRecord ?? item.localSnapshot ?? (item.entry.payload as Record<string, unknown> | null);
    const localFields = extractComparableFields(
      item.entry.storeName,
      sourceRecord && typeof sourceRecord === 'object' && !Array.isArray(sourceRecord)
        ? sourceRecord
        : null,
      hideAmounts,
    );
    const cloudResult = isOnline
      ? cloudRows[item.entry.id]
      : ({ status: 'offline' } as CloudComparisonResult);
    return (
      <div className="mt-3 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="min-w-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
            On this device
          </p>
          {item.entry.operation === 'delete' ? (
            <p className="mt-1 text-xs font-medium text-[var(--semantic-danger)]">
              Marked for deletion
            </p>
          ) : null}
          {localFields.length === 0 ? (
            <p className="mt-1 text-sm text-[var(--ink-secondary)]">No local details available.</p>
          ) : (
            <dl className="mt-1 space-y-1 text-sm">
              {localFields.map((field) => (
                <div key={field.label} className="flex min-w-0 flex-wrap justify-between gap-x-2">
                  <dt className="text-[var(--ink-secondary)]">{field.label}</dt>
                  <dd
                    className={`min-w-0 break-words text-right font-medium text-[var(--ink-primary)] ${
                      field.money ? 'tabular-money whitespace-nowrap' : ''
                    }`}
                  >
                    {field.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div className="min-w-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
            In the cloud
          </p>
          {cloudResult === undefined || cloudResult === 'loading' ? (
            <p className="mt-1 text-sm text-[var(--ink-secondary)] motion-safe:animate-pulse">
              Loading cloud copy…
            </p>
          ) : cloudResult.status === 'found' ? (
            <>
              <dl className="mt-1 space-y-1 text-sm">
                {extractComparableFields(
                  item.entry.storeName,
                  cloudResult.record,
                  hideAmounts,
                ).map((field) => (
                  <div key={field.label} className="flex min-w-0 flex-wrap justify-between gap-x-2">
                    <dt className="text-[var(--ink-secondary)]">{field.label}</dt>
                    <dd
                      className={`min-w-0 break-words text-right font-medium text-[var(--ink-primary)] ${
                        field.money ? 'tabular-money whitespace-nowrap' : ''
                      }`}
                    >
                      {field.value}
                    </dd>
                  </div>
                ))}
              </dl>
              {cloudResult.updatedAt ? (
                <p className="mt-2 text-xs text-[var(--ink-muted)]">
                  Updated {formatRelativeSyncTime(cloudResult.updatedAt)}
                </p>
              ) : null}
            </>
          ) : cloudResult.status === 'deleted' ? (
            <p className="mt-1 inline-flex rounded-full bg-[var(--semantic-danger-soft)] px-2 py-1 text-xs font-medium text-[var(--semantic-danger)]">
              Deleted on another device
            </p>
          ) : cloudResult.status === 'missing' ? (
            <p className="mt-1 text-sm text-[var(--ink-secondary)]">
              Not found in the cloud.
            </p>
          ) : cloudResult.status === 'offline' ? (
            <p className="mt-1 text-sm text-[var(--ink-secondary)]">
              Connect to load the latest cloud version.
            </p>
          ) : (
            <p className="mt-1 text-sm text-[var(--semantic-danger)]" role="alert">
              Couldn&apos;t reach the cloud. Check your connection and try again.
            </p>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-2 w-full sm:w-auto"
            disabled={!isOnline || cloudResult === 'loading' || actionBusy}
            onClick={() => void refreshCloudRow(item)}
          >
            Check cloud copy
          </Button>
        </div>
      </div>
    );
  };

  const renderIssueCard = (item: SyncIssueItem) => {
    const recordSource =
      item.localRecord ??
      item.localSnapshot ??
      (item.entry.payload && typeof item.entry.payload === 'object' && !Array.isArray(item.entry.payload)
        ? (item.entry.payload as Record<string, unknown>)
        : null);
    const title = describeSyncRecord(item.entry.storeName, recordSource, hideAmounts);
    const isDelete = item.entry.operation === 'delete';
    const cloudResult = cloudRows[item.entry.id];
    return (
      <li
        key={item.entry.id}
        data-testid={`sync-issue-${item.entry.id}`}
        className="min-w-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3.5"
      >
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="break-words text-sm font-semibold text-[var(--ink-primary)]">
              {title}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {!isDelete ? (
                <span className="inline-flex rounded-full bg-[var(--surface-card)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                  {operationLabel(item.entry.operation)}
                </span>
              ) : null}
              {isDelete ? (
                <span className="inline-flex rounded-full border border-[var(--semantic-danger)] bg-[var(--surface-card)] px-2 py-0.5 text-xs font-semibold text-[var(--semantic-danger)]">
                  Deleted on this device
                </span>
              ) : null}
              {item.bucket === 'upgrade' ? (
                <span className="inline-flex rounded-full border border-[var(--semantic-danger)] bg-[var(--surface-card)] px-2 py-0.5 text-xs font-semibold text-[var(--semantic-danger)]">
                  App update required
                </span>
              ) : null}
            </div>
          </div>
        </div>
        <p className="mt-2 break-words text-sm text-[var(--ink-secondary)]">
          {plainLanguageReason(item)}
        </p>

        {item.bucket === 'revision' || item.bucket === 'manual' ? renderComparison(item) : null}

        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {item.bucket === 'paused' ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="w-full sm:w-auto"
              disabled={actionBusy || isSyncing || !isOnline}
              onClick={() => void retryItem(item)}
            >
              Try again
            </Button>
          ) : null}

          {item.bucket === 'upgrade' ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="w-full sm:w-auto"
              disabled={actionBusy || isSyncing || !isOnline}
              onClick={() => void retryItem(item)}
            >
              Try again
            </Button>
          ) : null}

          {item.bucket === 'revision' && isDelete ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="w-full sm:w-auto"
                disabled={actionBusy || isSyncing}
                onClick={() => void doRestoreBlockedDelete(item.entry.id)}
              >
                Restore item
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                className="w-full sm:w-auto"
                disabled={actionBusy || isSyncing}
                onClick={() => openConfirm({ kind: 'delete-cloud', item })}
              >
                Delete from cloud
              </Button>
            </>
          ) : null}

          {item.bucket === 'revision' && !isDelete ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="w-full sm:w-auto"
                disabled={actionBusy || isSyncing}
                onClick={() => openConfirm({ kind: 'keep-one', item })}
              >
                Keep this device&apos;s edit
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="w-full sm:w-auto"
                disabled={actionBusy || isSyncing}
                onClick={() => openConfirm({ kind: 'cloud-one', item })}
              >
                Use cloud copy
              </Button>
            </>
          ) : null}

          {item.bucket === 'manual' ? (
            <>
              {isDelete ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="w-full sm:w-auto"
                  disabled={actionBusy || isSyncing}
                  onClick={() => void doRestoreBlockedDelete(item.entry.id)}
                >
                  Restore item
                </Button>
              ) : null}
              <Button
                type="button"
                variant="danger"
                size="sm"
                className="w-full sm:w-auto"
                disabled={actionBusy || isSyncing}
                onClick={() => openConfirm({ kind: 'discard-manual-one', item })}
              >
                Discard local change
              </Button>
              <Link
                href="/settings?section=data"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium text-[var(--accent-text)] underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] sm:w-auto lg:min-h-8"
              >
                Export backup (JSON)
              </Link>
            </>
          ) : null}
        </div>

        <details className="mt-2 text-xs text-[var(--ink-muted)]">
          <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 font-medium text-[var(--ink-secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-8">
            Technical details
          </summary>
          <dl className="mt-1 space-y-1 break-all">
            <div><dt className="inline font-semibold">Record: </dt><dd className="inline">{item.entry.recordId}</dd></div>
            <div><dt className="inline font-semibold">Operation: </dt><dd className="inline">{item.entry.operation}</dd></div>
            {item.entry.lastError ? (
              <div><dt className="inline font-semibold">Last error: </dt><dd className="inline">{item.entry.lastError}</dd></div>
            ) : null}
          </dl>
        </details>
        {item.bucket === 'revision' && isDelete ? (
          <span className="sr-only">{cloudResult ? '' : 'Cloud copy not loaded'}</span>
        ) : null}
      </li>
    );
  };

  return (
    <>
      <section
        id="cloud-sync"
        aria-labelledby="cloud-sync-heading"
        className="scroll-mt-24 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${stateToneClass}`}
              >
                <StatusIcon state={uiState} className="h-4 w-4" />
              </span>
              <h2
                id="cloud-sync-heading"
                ref={headingRef}
                tabIndex={-1}
                className="text-sm font-semibold text-[var(--ink-primary)] focus:outline-none"
              >
                Cloud Sync
              </h2>
            </div>
            {isLoading ? (
              <div className="mt-3 space-y-2" aria-label="Loading sync status">
                <div className="h-4 w-40 max-w-full rounded bg-[var(--surface-subtle)] motion-safe:animate-pulse" />
                <div className="h-3 w-64 max-w-full rounded bg-[var(--surface-subtle)] motion-safe:animate-pulse" />
              </div>
            ) : (
              <>
                <p
                  className={`mt-3 inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-semibold ${stateToneClass}`}
                  data-testid="cloud-sync-state"
                  data-state={uiState}
                >
                  <StatusIcon state={uiState} className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{presentation.title}</span>
                </p>
                <p className="mt-2 break-words text-sm text-[var(--ink-secondary)]">
                  {presentation.description}
                </p>
                {secondaryCounts.length > 0 && !isReadOnlyLocked ? (
                  <p className="mt-1 break-words text-xs text-[var(--ink-muted)]">
                    {secondaryCounts.join(' · ')}
                  </p>
                ) : null}
                {uiState === 'synced' ? (
                  <p className="mt-1 text-xs text-[var(--ink-muted)]">{lastSyncText}</p>
                ) : uiState === 'offline' || uiState === 'pending' ? (
                  <p className="mt-1 text-xs text-[var(--ink-muted)]">{lastSyncText}</p>
                ) : null}
                {uiState === 'dataset-conflict' ? (
                  <p className="mt-3">
                    <Link
                      href="/settings?section=data#cloud-replacement"
                      className="inline-flex min-h-11 items-center rounded-md text-sm font-semibold text-[var(--accent-text)] underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-8"
                    >
                      Review import conflict
                    </Link>
                  </p>
                ) : null}
              </>
            )}
          </div>

          {!isLoading && !isReadOnlyLocked ? (
            <div className="flex flex-wrap items-center gap-2">
              {uiState === 'upgrade-required' ? (
                <>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => window.location.reload()}
                  >
                    Refresh app
                  </Button>
                  <Link
                    href="/settings?section=data"
                    className="inline-flex min-h-11 items-center justify-center rounded-md bg-[var(--surface-subtle)] px-3 py-1.5 text-sm font-medium text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-8"
                  >
                    Export backup
                  </Link>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    variant={
                      uiState === 'pending' || uiState === 'paused'
                        ? 'primary'
                        : 'secondary'
                    }
                    size="sm"
                    onClick={() => void runSync()}
                    disabled={isSyncing || !isOnline || actionBusy}
                    aria-busy={isSyncing || undefined}
                  >
                    {isSyncing ? 'Syncing…' : 'Sync now'}
                  </Button>
                  {activeOverview.paused > 0 ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void retryPaused()}
                      disabled={isSyncing || !isOnline || actionBusy}
                    >
                      Try again
                    </Button>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </div>

        {!isLoading && uiState === 'ownership-locked' ? (
          <div
            className="mt-4 rounded-lg border border-[var(--semantic-warning)] bg-[var(--semantic-warning-soft)] p-3 text-sm text-[var(--semantic-warning)]"
          >
            <p className="font-medium">Read-only</p>
            <p className="mt-1">
              Sign in with the account that owns this device’s data to sync it. Nothing has been deleted.
            </p>
          </div>
        ) : null}

        {errorMessage ? (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-[var(--semantic-danger)] bg-[var(--semantic-danger-soft)] p-3 text-sm text-[var(--semantic-danger)]"
          >
            {errorMessage}
          </div>
        ) : null}

        {!isLoading && !isReadOnlyLocked && activeItems.length > 0 ? (
          <div className="mt-5 border-t border-[var(--border-hairline)] pt-4">
            <h3 className="text-sm font-semibold text-[var(--ink-primary)]">
              Needs your decision
            </h3>
            <ul className="mt-3 space-y-3">
              {visibleIssues.map(renderIssueCard)}
            </ul>
            {hasMoreIssues ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-3 w-full sm:w-auto"
                onClick={() => setShowAllIssues((value) => !value)}
              >
                {showAllIssues ? 'Show fewer' : `Show all ${activeItems.length} items`}
              </Button>
            ) : null}

            {revisionItems.length > 1 || manualItems.length > 1 || pausedItems.length > 1 ? (
              <div className="mt-4 flex flex-col gap-2 border-t border-[var(--border-hairline)] pt-3 sm:flex-row sm:flex-wrap">
                {revisionItems.length > 1 ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="w-full sm:w-auto"
                    disabled={actionBusy || isSyncing}
                    onClick={() => openConfirm({ kind: 'keep-all', items: revisionItems })}
                  >
                    Keep all mine ({revisionItems.length})
                  </Button>
                ) : null}
                {manualItems.length > 1 ? (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    className="w-full sm:w-auto"
                    disabled={actionBusy || isSyncing}
                    onClick={() =>
                      openConfirm({ kind: 'discard-manual-all', items: manualItems })
                    }
                  >
                    Discard all {manualItems.length} manual changes
                  </Button>
                ) : null}
                {pausedItems.length > 1 ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="w-full sm:w-auto"
                    disabled={actionBusy || isSyncing || !isOnline}
                    onClick={() => void retryPaused()}
                  >
                    Try all {pausedItems.length} paused again
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {!isLoading && !isReadOnlyLocked && activeDeletions.length > 0 ? (
          <div className="mt-5 border-t border-[var(--border-hairline)] pt-4">
            <button
              type="button"
              aria-expanded={removedExpanded}
              onClick={() => setRemovedExpanded((value) => !value)}
              className="inline-flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-1 text-left text-sm font-semibold text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-8"
            >
              <span>Recently removed by sync ({activeDeletions.length})</span>
              <svg
                aria-hidden="true"
                focusable="false"
                className={`h-4 w-4 transition-transform ${removedExpanded ? 'rotate-180' : ''}`}
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
              </svg>
            </button>
            {removedExpanded ? (
              <ul className="mt-2 space-y-3">
                {activeDeletions.map((snapshot) => {
                  const snapshotRecord =
                    snapshot.payload &&
                    typeof snapshot.payload === 'object' &&
                    !Array.isArray(snapshot.payload)
                      ? (snapshot.payload as Record<string, unknown>)
                      : null;
                  return (
                    <li
                      key={snapshot.id}
                      data-testid={`sync-removed-${snapshot.id}`}
                      className="min-w-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3.5"
                    >
                      <p className="break-words text-sm font-semibold text-[var(--ink-primary)]">
                        {describeSyncRecord(snapshot.storeName, snapshotRecord, hideAmounts)}
                      </p>
                      <p className="mt-1 text-sm text-[var(--ink-secondary)]">
                        {deletionReasonCopy(snapshot.reason)}
                      </p>
                      <p className="mt-1 text-xs text-[var(--ink-muted)]">
                        {formatRelativeSyncTime(snapshot.deletedAt)}
                      </p>
                      {snapshotRecord ? (
                        <dl className="mt-2 grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
                          {extractComparableFields(
                            snapshot.storeName,
                            snapshotRecord,
                            hideAmounts,
                          ).map((field) => (
                            <div
                              key={field.label}
                              className="flex min-w-0 flex-wrap justify-between gap-x-2"
                            >
                              <dt className="text-[var(--ink-secondary)]">{field.label}</dt>
                              <dd
                                className={`min-w-0 break-words text-right font-medium text-[var(--ink-primary)] ${
                                  field.money ? 'tabular-money whitespace-nowrap' : ''
                                }`}
                              >
                                {field.value}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      ) : null}
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="w-full sm:w-auto"
                          disabled={actionBusy || isSyncing}
                          onClick={() => void doRestoreSnapshot(snapshot)}
                        >
                          Restore as new copy
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full sm:w-auto"
                          disabled={actionBusy || isSyncing}
                          onClick={() => openConfirm({ kind: 'dismiss-snapshot', snapshot })}
                        >
                          Dismiss archive entry
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        ) : null}

        {!isLoading && !isReadOnlyLocked ? (
          <details className="mt-5 border-t border-[var(--border-hairline)] pt-4">
            <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-semibold text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-8">
              Advanced
            </summary>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-[var(--ink-secondary)]">
                Check all local records and upload any that aren&apos;t synced yet. Existing paused or conflicted changes stay untouched.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="w-full shrink-0 sm:w-auto"
                disabled={actionBusy || isSyncing}
                onClick={() => openConfirm({ kind: 'resync' })}
              >
                Re-sync all
              </Button>
            </div>
          </details>
        ) : null}

        <p
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className={
            announcement
              ? 'mt-3 break-words text-sm text-[var(--ink-secondary)]'
              : 'sr-only'
          }
        >
          {announcement}
        </p>
      </section>

      <ConfirmDialog
        open={confirmState !== null}
        title={
          confirmState?.kind === 'keep-one' || confirmState?.kind === 'keep-all'
            ? 'Overwrite Cloud Copy?'
            : confirmState?.kind === 'delete-cloud'
              ? 'Delete From Cloud?'
              : confirmState?.kind === 'dismiss-snapshot'
                ? 'Dismiss Archived Item?'
                : confirmState?.kind === 'resync'
                  ? 'Re-sync All Data'
                  : 'Discard Local Change?'
        }
        description={(() => {
          if (!confirmState) return '';
          switch (confirmState.kind) {
            case 'keep-one':
              return 'Replace the cloud copy with this device’s version?';
            case 'keep-all':
              return `Replace the cloud copy with ${confirmState.items.length} local change${confirmState.items.length === 1 ? '' : 's'} from this device?`;
            case 'cloud-one':
              return 'Discard this local change and use the copy in the cloud? Export a JSON backup in Data Tools first if you want a copy.';
            case 'discard-manual-one':
              return 'This removes your unsynced edit on this device and keeps the cloud copy. Export a JSON backup in Data Tools first if you want a copy.';
            case 'discard-manual-all':
              return `Discard ${confirmState.items.length} local change${confirmState.items.length === 1 ? '' : 's'} that ${confirmState.items.length === 1 ? 'needs' : 'need'} review? This removes your unsynced edit${confirmState.items.length === 1 ? '' : 's'} on this device and keeps the cloud copy. Export a JSON backup in Data Tools first if you want a copy.`;
            case 'delete-cloud':
              return 'Permanently delete this item from the cloud, even though another device changed it?';
            case 'dismiss-snapshot':
              return 'Remove this archived copy? This won’t delete it from the cloud.';
            case 'resync':
              return 'Check all local records and upload any that aren’t synced yet. Existing paused or conflicted changes stay untouched.';
          }
        })()}
        extraContent={
          confirmState?.kind === 'delete-cloud' || confirmState?.kind === 'keep-one'
            ? <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3 text-sm text-[var(--ink-secondary)]">
                {describeSyncRecord(
                  confirmState.item.entry.storeName,
                  confirmState.item.localRecord ??
                    confirmState.item.localSnapshot ??
                    (confirmState.item.entry.payload as Record<string, unknown> | null),
                  hideAmounts,
                )}
              </div>
            : undefined
        }
        confirmLabel={
          confirmState?.kind === 'keep-one' || confirmState?.kind === 'keep-all'
            ? 'Overwrite Cloud Copy'
            : confirmState?.kind === 'delete-cloud'
              ? 'Delete From Cloud'
              : confirmState?.kind === 'dismiss-snapshot'
                ? 'Dismiss'
                : confirmState?.kind === 'resync'
                  ? 'Re-sync All Data'
                  : 'Discard Local Change'
        }
        variant={
          confirmState?.kind === 'resync'
            ? 'primary'
            : 'danger'
        }
        isLoading={actionBusy}
        onConfirm={executeConfirm}
        onCancel={closeConfirm}
      />
    </>
  );
}
