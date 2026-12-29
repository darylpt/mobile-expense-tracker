'use client';

import React from 'react';
import Link from 'next/link';
import { useTransactionContext } from '@/context/TransactionContext';
import { useAuth } from '@/context/AuthContext';
import { getSyncStatusOverview } from '@/lib/sync';

/**
 * Dismissible error banner that reads from TransactionContext, plus high-
 * severity global sync alerts (dataset replacement conflict / app update
 * required) when authenticated. Renders nothing otherwise — zero layout impact.
 */
export function GlobalErrorBanner() {
  const ctx = useTransactionContext();
  const { state: authState, user } = useAuth();
  // Use error message as key to auto-reset dismissed state on error change
  const [dismissed, setDismissed] = React.useState<string | null>(null);
  const [syncAlert, setSyncAlert] = React.useState<{
    userId: string;
    key: string;
    message: string;
    href: string;
    linkLabel: string;
  } | null>(null);

  const userId = user?.id ?? null;

  React.useEffect(() => {
    if (authState !== 'authenticated' || !userId) {
      return;
    }
    let cancelled = false;
    const refresh = () => {
      getSyncStatusOverview(userId).then(
        (overview) => {
          if (cancelled) return;
          if (overview.upgrade > 0) {
            setSyncAlert({
              userId,
              key: `${userId}:upgrade:${overview.upgrade}`,
              message:
                'Sync paused — refresh or update the app before syncing again. Your changes are safe on this device.',
              href: '/settings?section=preferences#cloud-sync',
              linkLabel: 'Open Cloud Sync',
            });
          } else if (
            overview.datasetMarkerStatus === 'conflict' ||
            overview.datasetMarkerStatus === 'failed'
          ) {
            setSyncAlert({
              userId,
              key: `${userId}:dataset:${overview.datasetMarkerStatus}`,
              message:
                overview.datasetMarkerStatus === 'failed'
                  ? 'Your last full import couldn’t finish replacing cloud data.'
                  : 'Another device replaced your cloud data with a newer import.',
              href: '/settings?section=data#cloud-replacement',
              linkLabel: 'Review import conflict',
            });
          } else {
            setSyncAlert(null);
          }
        },
        () => {
          if (!cancelled) setSyncAlert(null);
        },
      );
    };
    refresh();
    window.addEventListener('sync-status-changed', refresh);
    window.addEventListener('sync-complete', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('sync-status-changed', refresh);
      window.removeEventListener('sync-complete', refresh);
    };
  }, [authState, userId]);

  if (ctx.error && dismissed !== ctx.error) {
    return (
      <div className="mx-auto mb-4 w-full max-w-6xl px-4 pt-3 sm:px-6">
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-[var(--semantic-danger)] bg-[var(--semantic-danger-soft)] px-4 py-3 text-sm text-[var(--semantic-danger)]"
        >
          <svg aria-hidden="true" focusable="false" className="mt-0.5 h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
          </svg>
          <span className="min-w-0 flex-1 break-words">{ctx.error}</span>
          <button
            type="button"
            onClick={() => setDismissed(ctx.error)}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--semantic-danger)] hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:h-9 lg:w-9"
            aria-label="Dismiss error"
          >
            <svg aria-hidden="true" focusable="false" className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    );
  }

  if (
    authState !== 'authenticated' ||
    !syncAlert ||
    syncAlert.userId !== userId ||
    dismissed === syncAlert.key
  ) {
    return null;
  }

  const toneClass =
    'border-[var(--semantic-danger)] bg-[var(--semantic-danger-soft)] text-[var(--semantic-danger)]';

  return (
    <div className="mx-auto mb-4 w-full max-w-6xl px-4 pt-3 sm:px-6">
      <div
        role="alert"
        className={`flex items-start gap-3 rounded-lg border px-4 py-3 text-sm ${toneClass}`}
      >
        <svg aria-hidden="true" focusable="false" className="mt-0.5 h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
        </svg>
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
          <span className="min-w-0 break-words">{syncAlert.message}</span>
          <Link
            href={syncAlert.href}
            className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
          >
            {syncAlert.linkLabel}
          </Link>
        </div>
        <button
          type="button"
          onClick={() => setDismissed(syncAlert.key)}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:h-9 lg:w-9"
          aria-label="Dismiss sync alert"
        >
          <svg aria-hidden="true" focusable="false" className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
}
