// ============================================================
// Header — Unified top navigation/app bar ("Precision Passbook")
//
// Desktop (md+): Brand/title + 4 core destinations (Overview,
// Accounts, Ledger, Plan) + [+ Add] button + sync/privacy/Settings
// controls in a unified max-w-6xl container.
// Mobile (<md): Clean title + Sync now + Hide amounts + Settings
// gear + sign-out (primary navigation + [+] live in BottomNav).
// All internal navigation uses Next.js <Link> to preserve client
// TransactionContext state across routes.
// ============================================================

'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useQuickAdd } from '@/context/QuickAddContext';
import { getSyncQueueCount } from '@/lib/idb';
import { backgroundSync, getSyncFailureSummary } from '@/lib/sync';
import { APP_VERSION } from '@/lib/version';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';

export const TAB_PREFS_EVENT = 'tab-prefs-changed';

export interface HeaderProps {
  /** Optional title override. Defaults to "Expense Tracker" */
  title?: string;
  /** Whether to show desktop navigation links. Default true. */
  showTabs?: boolean;
}

const ZERO_FAILURE_SUMMARY = { paused: 0, blocked: 0, manual: 0, ownership: 0, upgrade: 0 };

interface DesktopNavItem {
  href: string;
  label: string;
  matchPrefixes?: string[];
}

const DESKTOP_NAV_ITEMS: DesktopNavItem[] = [
  { href: '/', label: 'Overview' },
  { href: '/accounts', label: 'Accounts', matchPrefixes: ['/available-balance', '/stocks'] },
  { href: '/transactions', label: 'Ledger' },
  { href: '/plan', label: 'Plan', matchPrefixes: ['/payout'] },
];

// ── Inline SVG icon components ────────────────────────────

function PlusIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
    </svg>
  );
}

function CogIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function ArrowRightOnRectangleIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9" />
    </svg>
  );
}

function RefreshIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182" />
    </svg>
  );
}

function EyeIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function EyeSlashIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
    </svg>
  );
}

function isNavItemActive(pathname: string, item: DesktopNavItem): boolean {
  const normalized = pathname === '/' ? '/' : pathname.replace(/\/+$/, '');
  const target = item.href.replace(/\/+$/, '') || '/';

  if (target === '/') {
    return normalized === '/';
  }

  if (normalized === target || normalized.startsWith(`${target}/`)) {
    return true;
  }

  return (item.matchPrefixes ?? []).some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

export function Header({ title = 'Expense Tracker', showTabs = true }: HeaderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { state, user, signOut } = useAuth();
  const { hideAmounts, toggleHideAmounts } = useTransactionContext();
  const { openQuickAdd } = useQuickAdd();

  const [pendingSignOutCount, setPendingSignOutCount] = useState<number | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isOnline, setIsOnline] = useState(() => {
    if (typeof navigator === 'undefined') return true;
    return navigator.onLine;
  });
  const [syncAnnouncement, setSyncAnnouncement] = useState('');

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

  const completeSignOut = useCallback(async () => {
    setIsSigningOut(true);
    try {
      await signOut();
      router.push('/login');
      setPendingSignOutCount(null);
    } finally {
      setIsSigningOut(false);
    }
  }, [router, signOut]);

  const handleSignOut = async () => {
    if (isSigningOut) return;
    // Try to push pending changes before signing out
    try { await backgroundSync(); } catch { /* offline or error — check queue below */ }
    const pending = await getSyncQueueCount();
    if (pending > 0) {
      setPendingSignOutCount(pending);
      return;
    }
    await completeSignOut();
  };

  const handleCancelSignOut = () => {
    if (!isSigningOut) setPendingSignOutCount(null);
  };

  // ── Sync status ──────────────────────────────────────────
  const [lastSync, setLastSync] = useState<number | null>(() => {
    try {
      const ts = localStorage.getItem('last_sync_time');
      return ts ? parseInt(ts, 10) : null;
    } catch {
      return null;
    }
  });
  const userId = user?.id ?? null;
  const mountedRef = useRef(true);
  const failureRequestIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [isSyncing, setIsSyncing] = useState(false);
  const [scopedFailureSummary, setScopedFailureSummary] = useState<{
    userId: string;
    summary: typeof ZERO_FAILURE_SUMMARY;
  } | null>(null);

  const failureSummary =
    userId && scopedFailureSummary?.userId === userId
      ? scopedFailureSummary.summary
      : ZERO_FAILURE_SUMMARY;

  const refreshFailures = useCallback(() => {
    if (!userId) return;
    const reqId = ++failureRequestIdRef.current;
    getSyncFailureSummary(userId).then(
      (summary) => {
        if (mountedRef.current && failureRequestIdRef.current === reqId) {
          setScopedFailureSummary({ userId, summary });
        }
      },
      () => {
        if (mountedRef.current && failureRequestIdRef.current === reqId) {
          setScopedFailureSummary({ userId, summary: ZERO_FAILURE_SUMMARY });
        }
      },
    );
  }, [userId]);

  const failedSyncCount =
    failureSummary.paused +
    failureSummary.blocked +
    failureSummary.manual +
    failureSummary.ownership +
    failureSummary.upgrade;

  const syncTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  useEffect(() => {
    syncTimer.current = setInterval(() => {
      try {
        const ts = localStorage.getItem('last_sync_time');
        if (ts) setLastSync(parseInt(ts, 10));
      } catch { /* ignore storage errors */ }
      refreshFailures();
    }, 30000);

    const handler = (e: StorageEvent) => {
      if (e.key === 'last_sync_time' && e.newValue) {
        setLastSync(parseInt(e.newValue, 10));
      }
    };

    window.addEventListener('storage', handler);
    window.addEventListener('sync-status-changed', refreshFailures);
    window.addEventListener('sync-complete', refreshFailures);
    refreshFailures();

    return () => {
      clearInterval(syncTimer.current);
      window.removeEventListener('storage', handler);
      window.removeEventListener('sync-status-changed', refreshFailures);
      window.removeEventListener('sync-complete', refreshFailures);
    };
  }, [refreshFailures]);

  const handleSync = useCallback(async () => {
    if (!navigator.onLine) {
      setSyncAnnouncement('Offline — sync skipped');
      return;
    }
    setIsSyncing(true);
    try {
      await backgroundSync();
    } catch { /* handled in sync.ts */ }
    try {
      const ts = localStorage.getItem('last_sync_time');
      if (ts) setLastSync(parseInt(ts, 10));
    } catch { /* ignore storage errors */ }
    try {
      if (userId) {
        const summary = await getSyncFailureSummary(userId);
        const issues =
          summary.paused +
          summary.blocked +
          summary.manual +
          summary.ownership +
          summary.upgrade;
        setSyncAnnouncement(
          issues > 0
            ? `${issues} sync issue${issues === 1 ? '' : 's'} need${issues === 1 ? 's' : ''} attention`
            : 'Sync complete',
        );
      } else {
        setSyncAnnouncement('Sync complete');
      }
    } catch {
      setSyncAnnouncement('Sync complete');
    }
    setIsSyncing(false);
    refreshFailures();
  }, [refreshFailures, userId]);

  const normalizedPath = pathname === '/' ? '/' : pathname.replace(/\/+$/, '');
  const isSettingsActive =
    normalizedPath === '/settings' || normalizedPath.startsWith('/settings/');

  return (
    <>
      <header className="sticky top-0 z-20 border-b border-[var(--border-hairline)] bg-[var(--surface-card)]/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:gap-3 sm:px-6">
          {/* Left: Brand/Title + Desktop Navigation */}
          <div className="flex min-w-0 items-center gap-3 lg:gap-4">
            <h1 className="inline-flex min-w-[72px] items-center gap-2 text-base font-bold tracking-tight text-[var(--ink-primary)] sm:text-lg">
              <span className="min-w-0 truncate leading-snug">{title}</span>
              <span className="hidden shrink-0 items-center rounded-md bg-[var(--accent-soft)] px-1.5 py-1 font-mono text-xs font-medium leading-none text-[var(--accent-text)] lg:inline-flex">
                v{APP_VERSION}
              </span>
            </h1>

            {showTabs && (
              <>
                <span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-[var(--border-hairline)] md:block" />
                <nav aria-label="Main navigation" className="hidden shrink-0 items-center gap-2 md:flex lg:gap-1">
                  {DESKTOP_NAV_ITEMS.map((item) => {
                    const active = isNavItemActive(pathname, item);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        aria-current={active ? 'page' : undefined}
                        className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-2.5 py-2 text-sm font-medium leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 lg:px-3 ${
                          active
                            ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                            : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {item.label}
                      </Link>
                    );
                  })}
                </nav>
              </>
            )}
          </div>

          {/* Right: Quick Add (desktop), Sync controls, Privacy toggle, Settings gear, Sign out */}
          <div className="flex shrink-0 items-center gap-2 lg:gap-1">
            {/* Desktop + Add trigger */}
            <button
              type="button"
              onClick={() => openQuickAdd()}
              className="hidden min-h-11 items-center gap-1 rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] active:opacity-90 md:inline-flex lg:min-h-9"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              <span>Add</span>
            </button>

            {/* Sync relative timestamp (large desktop) */}
            {state === 'authenticated' && (
              <span className="hidden pl-1 text-xs text-[var(--ink-secondary)] lg:inline-flex">
                {lastSync ? timeAgo(lastSync) : 'never'}
              </span>
            )}

            {/* Sync issue pill — navigates to the Cloud Sync resolution home */}
            {failedSyncCount > 0 ? (
              <Link
                href="/settings?section=preferences#cloud-sync"
                aria-label={`${failedSyncCount} sync issue${failedSyncCount === 1 ? '' : 's'} need${failedSyncCount === 1 ? 's' : ''} attention — open Cloud Sync`}
                className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full bg-[var(--semantic-warning-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--semantic-warning)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 lg:min-w-9"
              >
                <svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className="h-3.5 w-3.5 shrink-0">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                </svg>
                <span>{failedSyncCount}</span>
                <span className="hidden lg:inline">sync issue{failedSyncCount === 1 ? '' : 's'}</span>
              </Link>
            ) : state === 'authenticated' && !isOnline ? (
              <span
                aria-label="Offline"
                className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-secondary)] lg:min-h-9 lg:min-w-9"
              >
                <svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className="h-3.5 w-3.5 shrink-0">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15a4.5 4.5 0 004.5 4.5H18a3.75 3.75 0 001.332-7.257 3 3 0 00-3.758-3.848 5.25 5.25 0 00-10.233 2.33A4.502 4.502 0 002.25 15z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 4l16 16" />
                </svg>
                <span className="hidden lg:inline">Offline</span>
              </span>
            ) : null}

            {/* Sync now button */}
            {state === 'authenticated' && (
              <button
                type="button"
                onClick={handleSync}
                disabled={isSyncing}
                aria-busy={isSyncing || undefined}
                className="hidden h-11 w-11 items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] sm:inline-flex lg:h-9 lg:w-9"
                aria-label="Sync now"
                title={lastSync ? `Last synced ${timeAgo(lastSync)}` : 'Sync now'}
              >
                <RefreshIcon className={`h-4 w-4 sm:h-[18px] sm:w-[18px] ${isSyncing ? 'motion-safe:animate-spin' : ''}`} />
              </button>
            )}

            {/* Hide amounts toggle */}
            <button
              type="button"
              onClick={toggleHideAmounts}
              aria-label="Toggle hide amounts"
              aria-pressed={hideAmounts}
              className={`inline-flex h-11 w-11 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:h-9 lg:w-9 ${
                hideAmounts
                  ? 'bg-[var(--surface-subtle)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]'
              }`}
              title={hideAmounts ? 'Show amounts' : 'Hide amounts'}
            >
              {hideAmounts ? (
                <EyeSlashIcon className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
              ) : (
                <EyeIcon className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
              )}
            </button>

            {/* Settings gear icon */}
            <Link
              href="/settings"
              aria-label="Settings"
              aria-current={isSettingsActive ? 'page' : undefined}
              className={`inline-flex h-11 w-11 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:h-9 lg:w-9 ${
                isSettingsActive
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]'
              }`}
              title="Settings"
            >
              <CogIcon className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
            </Link>

            {/* Authenticated user email & Sign out */}
            {state === 'authenticated' && (
              <>
                {user?.email && (
                  <span
                    className="hidden max-w-[140px] truncate pl-1 text-xs text-[var(--ink-secondary)] xl:inline"
                    title={user.email}
                  >
                    {user.email}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={isSigningOut}
                  aria-label="Sign out"
                  title="Sign out"
                  className="inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-lg text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] lg:h-9 lg:min-w-9 lg:px-2.5"
                >
                  <ArrowRightOnRectangleIcon className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
                  <span className="hidden lg:inline">Sign out</span>
                </button>
              </>
            )}
          </div>
        </div>
        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {syncAnnouncement}
        </span>
      </header>

      <ConfirmDialog
        open={pendingSignOutCount !== null}
        title="Sign out with unsaved changes?"
        description={
          pendingSignOutCount !== null
            ? `You have ${pendingSignOutCount} change${pendingSignOutCount === 1 ? '' : 's'} not synced yet. They will stay saved on this device and sync when you sign back in with this account, but won't appear on other devices yet.`
            : ''
        }
        confirmLabel="Sign Out Anyway"
        variant="danger"
        isLoading={isSigningOut}
        onConfirm={completeSignOut}
        onCancel={handleCancelSignOut}
      />
    </>
  );
}

// ============================================================
// Helpers
// ============================================================

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}
