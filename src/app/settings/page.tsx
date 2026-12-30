// ============================================================
// Settings page — responsive layout
//
// Desktop (≥768px): sidebar sub-navigation + content panel
// Mobile (<768px): hub-and-spoke directory with drill-down sub-pages
// ============================================================

'use client';

import React, { Suspense, useState, useRef, useEffect, useCallback } from 'react';
import { Header } from '@/components/layout/Header';
import { Button } from '@/components/common/Button';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Input } from '@/components/common/Input';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useAccounts } from '@/hooks/useAccounts';
import { useCategories } from '@/hooks/useCategories';
import { useStocks } from '@/hooks/useStocks';
import { useTemplates } from '@/hooks/useTemplates';
import { TemplatesSection } from '@/components/settings/TemplatesSection';
import { usePassbookMode } from '@/hooks/usePassbookMode';
import { useThemePreference, type ThemePreference } from '@/lib/theme';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  getAllTransactions,
  countTransactionsForCategory,
  exportAllData,
  importAllData,
  transactionsToCsv,
  importFromCsv,
  getAutoBackup,
  getDatasetReplacementMarker,
  getOrphanAccountGroups,
  relinkOrphanedAccountRefs,
} from '@/lib/idb';
import { formatImportError } from '@/lib/utils';
import { formatSignedPhp } from '@/lib/money';
import {
  ACCOUNT_TYPE_LABELS,
  ASSET_ACCOUNT_TYPES,
  LIABILITY_ACCOUNT_TYPES,
  getAccountClassForType,
  getDefaultIncludeInSpendable,
  normalizeAccountMetadata,
  isLiabilityAccount,
} from '@/lib/account-types';
import { toDisplayLiabilityBalance } from '@/lib/passbook';
import type { Account, AccountType, Category, Transaction, TransactionType } from '@/types';
import { parseCsv, type ParsedCsv } from '@/lib/csv-import';
import {
  backgroundSync,
  resolveReplacementConflict,
} from '@/lib/sync';
import { CloudSyncSection } from '@/components/settings/CloudSyncSection';
import {
  LOCAL_DATASET_OWNER,
  type DatasetReplacementMarker,
} from '@/lib/dataset-replacement';
import { accountLabel, type MissingAccountGroup } from '@/lib/orphans';
import { CsvImportPreview } from '@/components/forms/CsvImportPreview';
import { ManageTickers } from '@/components/stocks/ManageTickers';

const SCOPE_LOCKED_MESSAGE = 'Local data is locked to another account.';

/**
 * Stable identity descriptor for the verified cache owner. Destructive
 * confirmation dialogs capture this when opened and re-check it when
 * confirmed, because a dialog leaves the event loop free for an auth/scope
 * transition between opening and confirmation.
 */
function verifiedScopeMarker(
  authState: string,
  userId: string | null | undefined,
  authGeneration: number,
  isScopeVerified: boolean | undefined,
): string | null {
  if (!isScopeVerified) return null;
  return `${authState}\u0000${userId ?? ''}\u0000${authGeneration}`;
}

function CreditCardIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className} aria-hidden="true" focusable="false">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z" />
    </svg>
  );
}

function TagIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className} aria-hidden="true" focusable="false">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.568 3H5.25A2.25 2.25 0 003 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581a2.25 2.25 0 003.182 0l5.318-5.318a2.25 2.25 0 000-3.182l-9.581-9.581A2.25 2.25 0 009.568 3z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 6h.008v.008H6V6z" />
    </svg>
  );
}

function TemplateIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className} aria-hidden="true" focusable="false">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h9" />
    </svg>
  );
}

function TrendingUpIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className} aria-hidden="true" focusable="false">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18L9 11.25l4.306 4.307a11.95 11.95 0 015.814-5.519l2.74-1.22m0 0l-5.94-2.28m5.94 2.28l-2.28 5.941" />
    </svg>
  );
}

function CloudIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className} aria-hidden="true" focusable="false">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15a4.5 4.5 0 004.5 4.5H18a3.75 3.75 0 001.332-7.257 3 3 0 00-3.758-3.848 5.25 5.25 0 00-10.233 2.33A4.502 4.502 0 002.25 15z" />
    </svg>
  );
}

function CircleStackIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className} aria-hidden="true" focusable="false">
      <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125" />
    </svg>
  );
}

function LockClosedIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className} aria-hidden="true" focusable="false">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
    </svg>
  );
}

// ── Main page ────────────────────────────────────────────────

const SETTINGS_SECTIONS = [
  'accounts',
  'categories',
  'templates',
  'stocks',
  'preferences',
  'data',
  'applock',
] as const;
type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

function parseSettingsSection(value: string | null): SettingsSection | null {
  return value !== null && (SETTINGS_SECTIONS as readonly string[]).includes(value)
    ? (value as SettingsSection)
    : null;
}

export default function SettingsPage() {
  return (
    <div className="flex flex-1 flex-col bg-[var(--surface-canvas)]">
      <Header title="Settings" />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 focus:outline-none sm:px-6"
      >
        <Suspense fallback={<LoadingSkeleton />}>
          <SettingsContent />
        </Suspense>
      </main>
    </div>
  );
}

function SettingsContent() {
  const {
    accounts,
    isLoading: accountsLoading,
    addAccount,
    updateAccount,
    deleteAccount,
    moveAccountTo,
    refreshAccounts,
  } = useAccounts();

  const {
    categories,
    isLoading: categoriesLoading,
    addCategory,
    updateCategory,
    deleteCategory,
    moveCategoryTo,
    refreshCategories,
  } = useCategories();

  const {
    stocks,
    isLoading: stocksLoading,
    addStock: addStockFn,
    updateStock: updateStockFn,
    deleteStock: deleteStockFn,
    moveStockTo,
  } = useStocks();

  const {
    templates,
    isLoading: templatesLoading,
    refreshTemplates,
    addTemplate,
    updateTemplate,
    deleteTemplate,
    moveTemplateTo,
  } = useTemplates();

  const {
    refreshTransactions,
    transactions = [],
    hideAmounts = false,
  } = useTransactionContext();
  const { state: authState } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlSection = parseSettingsSection(searchParams.get('section'));

  const refreshAfterReplacement = useCallback(async () => {
    await Promise.all([
      refreshAccounts(),
      refreshCategories(),
      refreshTemplates(),
      refreshTransactions(),
    ]);
  }, [refreshAccounts, refreshCategories, refreshTemplates, refreshTransactions]);

  const refreshAfterCategoryRename = useCallback(async () => {
    await Promise.all([
      refreshCategories(),
      refreshTemplates(),
      refreshTransactions(),
    ]);
  }, [refreshCategories, refreshTemplates, refreshTransactions]);

  // Server and first client render must agree, so external URL state is
  // reconciled after hydration.
  const [selectedSection, setSelectedSection] = useState<SettingsSection | null>(urlSection);
  const [hashTarget, setHashTarget] = useState<
    'orphan-review' | 'cloud-sync' | 'cloud-replacement' | null
  >(null);
  const [pendingHashScroll, setPendingHashScroll] = useState(false);
  const isLoading = accountsLoading || categoriesLoading || stocksLoading || templatesLoading;

  /* eslint-disable react-hooks/set-state-in-effect -- the fragment and URL are external state read after hydration */
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (
      hash === 'orphan-review' ||
      hash === 'cloud-sync' ||
      hash === 'cloud-replacement'
    ) {
      setHashTarget(hash);
      setPendingHashScroll(true);
    }
  }, []);

  useEffect(() => {
    setSelectedSection(urlSection);
    const hash =
      typeof window !== 'undefined' ? window.location.hash.slice(1) : '';
    const recognized =
      hash === 'orphan-review' ||
      hash === 'cloud-sync' ||
      hash === 'cloud-replacement'
        ? hash
        : null;
    setHashTarget(recognized);
    if (recognized) {
      // Client-side section/anchor transitions must arm the scroll again; the
      // target may not be mounted yet (e.g. ImportSection marker loads async).
      setPendingHashScroll(true);
    } else {
      setPendingHashScroll(false);
    }
  }, [urlSection]);

  useEffect(() => {
    if (
      !pendingHashScroll ||
      !hashTarget ||
      isLoading ||
      authState === 'loading'
    ) {
      return;
    }
    let cancelled = false;
    let observer: MutationObserver | null = null;
    let settleTimer: number | null = null;
    let retry1: number | null = null;
    let retry2: number | null = null;
    let hardTimer: number | null = null;

    const scrollToTarget = (): boolean => {
      if (cancelled) return false;
      const target = document.getElementById(hashTarget);
      if (!target) return false;
      // Sticky Header is h-14 (56px); reserve scroll-mt-24 (96px) clearance.
      // Temporarily opt out of CSS smooth scrolling so deep links land
      // immediately in every engine (including reduced-motion contexts).
      const root = document.documentElement;
      const previous = root.style.scrollBehavior;
      root.style.scrollBehavior = 'auto';
      const y = Math.max(
        0,
        target.getBoundingClientRect().top + window.scrollY - 96,
      );
      window.scrollTo(0, y);
      root.style.scrollBehavior = previous;
      return true;
    };

    const attempt = () => {
      if (cancelled) return;
      if (scrollToTarget()) {
        if (settleTimer !== null) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => {
          if (!cancelled) setPendingHashScroll(false);
        }, 250);
      }
    };

    attempt();
    retry1 = window.setTimeout(attempt, 80);
    retry2 = window.setTimeout(attempt, 250);
    observer = new MutationObserver(attempt);
    observer.observe(document.body, { childList: true, subtree: true });
    hardTimer = window.setTimeout(() => {
      if (!cancelled) setPendingHashScroll(false);
    }, 3000);

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      if (retry1 !== null) window.clearTimeout(retry1);
      if (retry2 !== null) window.clearTimeout(retry2);
      if (hardTimer !== null) window.clearTimeout(hardTimer);
    };
  }, [pendingHashScroll, isLoading, hashTarget, authState]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const resolvedSection: SettingsSection | null =
    hashTarget === 'cloud-sync'
      ? 'preferences'
      : hashTarget === 'orphan-review' || hashTarget === 'cloud-replacement'
        ? 'data'
        : selectedSection;
  const desktopActive: SettingsSection = resolvedSection ?? 'accounts';

  const clearHashTarget = () => {
    setHashTarget(null);
    setPendingHashScroll(false);
  };

  const selectDesktopSection = (section: SettingsSection) => {
    setSelectedSection(section);
    clearHashTarget();
    router.replace(`/settings?section=${section}`, { scroll: false });
  };

  const openMobileSection = (section: SettingsSection) => {
    setSelectedSection(section);
    clearHashTarget();
    router.push(`/settings?section=${section}`);
  };

  const backToSettingsHub = () => {
    setSelectedSection(null);
    clearHashTarget();
    router.push('/settings');
  };

  const renderSection = (section: SettingsSection) => {
    switch (section) {
      case 'accounts':
        return (
          <AccountsSection
            accounts={accounts}
            hideAmounts={hideAmounts}
            onAdd={addAccount}
            onUpdate={updateAccount}
            onDelete={deleteAccount}
            onMoveTo={moveAccountTo}
          />
        );
      case 'categories':
        return (
          <CategoriesSection
            categories={categories}
            transactions={transactions}
            onAdd={addCategory}
            onUpdate={updateCategory}
            onDelete={deleteCategory}
            onMoveTo={moveCategoryTo}
            onRefreshAfterRename={refreshAfterCategoryRename}
          />
        );
      case 'templates':
        return (
          <TemplatesSection
            accounts={accounts}
            categories={categories}
            templates={templates}
            isLoading={templatesLoading}
            onAdd={addTemplate}
            onUpdate={updateTemplate}
            onDelete={deleteTemplate}
            onMoveTo={moveTemplateTo}
          />
        );
      case 'stocks':
        return (
          <ManageTickers
            stocks={stocks}
            hideAmounts={hideAmounts}
            onAdd={addStockFn}
            onUpdate={updateStockFn}
            onDelete={deleteStockFn}
            onMoveTo={moveStockTo}
          />
        );
      case 'preferences':
        return (
          <div className="space-y-6">
            <AppearanceSection />
            <PassbookPreferencesSection />
            <CloudSyncSection />
          </div>
        );
      case 'data':
        return (
          <div className="space-y-6">
            <BackupSection />
            <ImportSection onImported={refreshAfterReplacement} />
            <OrphanReviewSection
              accounts={accounts}
              hideAmounts={hideAmounts}
              onRelinked={refreshAfterReplacement}
            />
          </div>
        );
      case 'applock':
        return <AppLockSection />;
    }
  };

  return (
    <div className="md:flex md:gap-6">
      {/* Desktop sidebar — always rendered regardless of section or fragment */}
      <aside className="hidden w-56 shrink-0 md:block">
        <nav className="space-y-1" aria-label="Settings sections">
          <SidebarTab active={desktopActive === 'accounts'} onClick={() => selectDesktopSection('accounts')} icon={CreditCardIcon}>
            Accounts
          </SidebarTab>
          <SidebarTab active={desktopActive === 'categories'} onClick={() => selectDesktopSection('categories')} icon={TagIcon}>
            Categories
          </SidebarTab>
          <SidebarTab active={desktopActive === 'templates'} onClick={() => selectDesktopSection('templates')} icon={TemplateIcon}>
            Templates
          </SidebarTab>
          <SidebarTab active={desktopActive === 'stocks'} onClick={() => selectDesktopSection('stocks')} icon={TrendingUpIcon}>
            Stocks
          </SidebarTab>
          <SidebarTab active={desktopActive === 'preferences'} onClick={() => selectDesktopSection('preferences')} icon={CloudIcon}>
            Preferences &amp; Sync
          </SidebarTab>
          <SidebarTab active={desktopActive === 'data'} onClick={() => selectDesktopSection('data')} icon={CircleStackIcon}>
            Data Tools
          </SidebarTab>
          <SidebarTab active={desktopActive === 'applock'} onClick={() => selectDesktopSection('applock')} icon={LockClosedIcon}>
            App Lock
          </SidebarTab>
        </nav>
      </aside>

      <div className="min-w-0 flex-1">
        {isLoading ? (
          <LoadingSkeleton />
        ) : resolvedSection ? (
          <>
            <button
              type="button"
              onClick={backToSettingsHub}
              className="mb-3 inline-flex min-h-11 items-center gap-1 rounded-md px-1.5 py-2 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] md:hidden"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
              </svg>
              Back to Settings
            </button>
            {renderSection(resolvedSection)}
          </>
        ) : (
          <>
            {/* Desktop default section when no ?section= is present */}
            <div className="hidden md:block">{renderSection('accounts')}</div>

            {/* Mobile hub-and-spoke directory */}
            <div className="space-y-6 md:hidden">
              <div>
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  App Management
                </h2>
                <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)]">
                  <HubLink onClick={() => openMobileSection('accounts')} icon={CreditCardIcon}>Accounts &amp; Balances</HubLink>
                  <HubLink onClick={() => openMobileSection('categories')} icon={TagIcon}>Categories</HubLink>
                  <HubLink onClick={() => openMobileSection('templates')} icon={TemplateIcon}>Quick Add Templates</HubLink>
                  <HubLink onClick={() => openMobileSection('stocks')} icon={TrendingUpIcon}>Stock Tickers</HubLink>
                </div>
              </div>
              <div>
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  Data Utilities
                </h2>
                <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)]">
                  <HubLink onClick={() => openMobileSection('preferences')} icon={CloudIcon}>Preferences &amp; Cloud Sync</HubLink>
                  <HubLink onClick={() => openMobileSection('data')} icon={CircleStackIcon}>Import / Export Data</HubLink>
                  <HubLink onClick={() => openMobileSection('applock')} icon={LockClosedIcon}>App Lock</HubLink>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── Layout sub-components ────────────────────────────────────

function SidebarTab({ active, onClick, icon: Icon, children }: { active: boolean; onClick: () => void; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
        active
          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
          : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)]'
      }`}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span>{children}</span>
    </button>
  );
}

function HubLink({ onClick, icon: Icon, children }: { onClick: () => void; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-11 w-full items-center justify-between px-4 py-3 text-sm font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-subtle)] active:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-ring)]"
    >
      <span className="flex items-center gap-2">
        <Icon className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
        <span>{children}</span>
      </span>
      <svg className="h-4 w-4 text-[var(--ink-muted)]" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
      </svg>
    </button>
  );
}

function ReorderButtons({
  name,
  index,
  total,
  onMove,
}: {
  name: string;
  index: number;
  total: number;
  onMove: (targetIndex: number) => void | Promise<void>;
}) {
  const baseClass =
    'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--ink-secondary)] lg:h-9 lg:w-9 transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:text-[var(--ink-disabled)] disabled:hover:bg-transparent';
  return (
    <span className="inline-flex items-center">
      <button
        type="button"
        onClick={() => {
          void onMove(index - 1);
        }}
        disabled={index <= 0}
        aria-label={`Move ${name} up`}
        className={baseClass}
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.75l7.5-7.5 7.5 7.5" />
        </svg>
      </button>
      <button
        type="button"
        onClick={() => {
          void onMove(index + 1);
        }}
        disabled={index >= total - 1}
        aria-label={`Move ${name} down`}
        className={baseClass}
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
        </svg>
      </button>
    </span>
  );
}

// ============================================================
// Accounts Section
// ============================================================

function createAccountFormValues(): Record<string, string> {
  return {
    name: '',
    startingBalance: '0',
    accountType: 'cash',
    includeInSpendable: String(getDefaultIncludeInSpendable('asset', 'cash')),
    creditLimit: '',
    statementDay: '',
    paymentDueDay: '',
    rollupGroup: '',
    archived: 'false',
  };
}

function accountToFormValues(account: Account): Record<string, string> {
  const meta = normalizeAccountMetadata(account);
  const liability = isLiabilityAccount(meta);
  const startingDisplay = liability
    ? account.startingBalance === 0
      ? 0
      : -account.startingBalance
    : account.startingBalance;
  return {
    name: account.name,
    startingBalance: String(startingDisplay),
    accountType: meta.accountType,
    includeInSpendable: String(meta.includeInSpendableTotal),
    creditLimit: meta.creditLimit !== null ? String(meta.creditLimit) : '',
    statementDay: meta.statementDay !== null ? String(meta.statementDay) : '',
    paymentDueDay: meta.paymentDueDay !== null ? String(meta.paymentDueDay) : '',
    rollupGroup: meta.rollupGroup ?? '',
    archived: String(meta.archived),
  };
}

function parseOptionalNumber(raw: string | undefined): number | null {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function buildAccountPayload(values: Record<string, string>) {
  const accountType = (values.accountType as AccountType) || 'cash';
  const accountClass = getAccountClassForType(accountType);
  const liability = accountClass === 'liability';
  const custodial = !liability && accountType === 'custodial';
  const rawStarting = parseFloat(values.startingBalance ?? '') || 0;
  const startingBalance = liability
    ? rawStarting === 0
      ? 0
      : -rawStarting
    : rawStarting;
  const includeInSpendableTotal =
    liability || custodial
      ? false
      : values.includeInSpendable === undefined
        ? getDefaultIncludeInSpendable(accountClass, accountType)
        : values.includeInSpendable === 'true';
  // Pass any numeric creditLimit through to validateAccountMetadata so <= 0
  // surfaces a clear validation error instead of being silently coerced to null.
  const creditLimit = liability ? parseOptionalNumber(values.creditLimit) : null;
  const statementDay = liability ? parseOptionalNumber(values.statementDay) : null;
  const paymentDueDay = liability ? parseOptionalNumber(values.paymentDueDay) : null;
  const rollupRaw = values.rollupGroup?.trim() ?? '';
  return {
    name: values.name?.trim() ?? '',
    startingBalance,
    accountClass,
    accountType,
    includeInSpendableTotal,
    creditLimit,
    statementDay,
    paymentDueDay,
    rollupGroup: rollupRaw.length > 0 ? rollupRaw : null,
    archived: values.archived === 'true',
  };
}

function AccountTypeSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (nextType: AccountType) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-[var(--ink-secondary)]">Account Type</span>
      <select
        aria-label="Account Type"
        value={value}
        onChange={(e) => onChange(e.target.value as AccountType)}
        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]"
      >
        <optgroup label="Assets">
          {ASSET_ACCOUNT_TYPES.map((type) => (
            <option key={type} value={type}>
              {ACCOUNT_TYPE_LABELS[type]}
            </option>
          ))}
        </optgroup>
        <optgroup label="Liabilities">
          {LIABILITY_ACCOUNT_TYPES.map((type) => (
            <option key={type} value={type}>
              {ACCOUNT_TYPE_LABELS[type]}
            </option>
          ))}
        </optgroup>
      </select>
    </div>
  );
}

function AccountFormFields({
  values,
  onPatch,
  hideAmounts = false,
}: {
  values: Record<string, string>;
  onPatch: (patch: Record<string, string>) => void;
  hideAmounts?: boolean;
}) {
  const archivedHelpId = React.useId();
  const fieldIdBase = React.useId();
  const accountType = (values.accountType as AccountType) || 'cash';
  const accountClass = getAccountClassForType(accountType);
  const liability = accountClass === 'liability';
  const custodial = !liability && accountType === 'custodial';

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Input
        id={`${fieldIdBase}-name`}
        label="Account name"
        value={values.name ?? ''}
        onChange={(e) => onPatch({ name: e.target.value })}
        placeholder="Account name"
        aria-label="Account name"
      />
      <AccountTypeSelect
        value={accountType}
        onChange={(nextType) => {
          const nextClass = getAccountClassForType(nextType);
          onPatch({
            accountType: nextType,
            includeInSpendable: String(getDefaultIncludeInSpendable(nextClass, nextType)),
          });
        }}
      />
      <Input
        id={`${fieldIdBase}-starting`}
        label={liability ? 'Starting Amount Owed (₱)' : 'Starting balance'}
        type="number"
        step="any"
        value={values.startingBalance ?? '0'}
        onChange={(e) => onPatch({ startingBalance: e.target.value })}
        placeholder={liability ? '0.00' : undefined}
        aria-label={liability ? 'Starting Amount Owed (₱)' : 'Starting balance'}
        leading={<span>₱</span>}
        masked={hideAmounts}
      />
      {!liability && !custodial && (
        <label className="flex min-h-11 items-center gap-2 self-end text-sm text-[var(--ink-secondary)] transition-colors hover:text-[var(--ink-primary)] lg:min-h-9">
          <input
            type="checkbox"
            checked={(values.includeInSpendable ?? 'true') === 'true'}
            onChange={(e) =>
              onPatch({ includeInSpendable: e.target.checked ? 'true' : 'false' })
            }
            className="h-5 w-5 rounded border-[var(--border-hairline)] text-[var(--accent-text)] focus:ring-[var(--accent-ring)]"
          />
          Include in Spendable Cash
        </label>
      )}
      {custodial && (
        <div className="self-end pb-2 text-xs text-[var(--ink-muted)]">
          <span className="font-medium text-[var(--ink-primary)]">
            Include in Spendable Cash
          </span>
          <p className="mt-0.5">
            Custodial / shared accounts are always excluded from Spendable Cash and Net Worth
          </p>
        </div>
      )}
      {liability && (
        <>
          <Input
            id={`${fieldIdBase}-credit-limit`}
            label="Credit Limit (₱)"
            type="number"
            step="any"
            min="0"
            value={values.creditLimit ?? ''}
            onChange={(e) => onPatch({ creditLimit: e.target.value })}
            placeholder="Optional"
            aria-label="Credit Limit (₱)"
            leading={<span>₱</span>}
            masked={hideAmounts}
          />
          <Input
            id={`${fieldIdBase}-statement-day`}
            label="Statement Day (1–28)"
            type="number"
            min="1"
            max="28"
            step="1"
            value={values.statementDay ?? ''}
            onChange={(e) => onPatch({ statementDay: e.target.value })}
            placeholder="1–28"
            aria-label="Statement Day (1–28)"
          />
          <Input
            id={`${fieldIdBase}-payment-due-day`}
            label="Payment Due Day (1–28)"
            type="number"
            min="1"
            max="28"
            step="1"
            value={values.paymentDueDay ?? ''}
            onChange={(e) => onPatch({ paymentDueDay: e.target.value })}
            placeholder="1–28"
            aria-label="Payment Due Day (1–28)"
          />
        </>
      )}
      <Input
        id={`${fieldIdBase}-rollup-group`}
        label="Rollup Group"
        type="text"
        value={values.rollupGroup ?? ''}
        onChange={(e) => onPatch({ rollupGroup: e.target.value })}
        placeholder="e.g. BPI 1145 total"
        aria-label="Rollup Group"
      />
      <div className="sm:col-span-2">
        <label className="flex items-start gap-2 text-sm text-[var(--ink-secondary)] transition-colors hover:text-[var(--ink-primary)]">
          <input
            type="checkbox"
            aria-label="Hide from pickers"
            aria-describedby={archivedHelpId}
            checked={(values.archived ?? 'false') === 'true'}
            onChange={(e) =>
              onPatch({ archived: e.target.checked ? 'true' : 'false' })
            }
            className="mt-0.5 rounded border-[var(--border-hairline)] text-[var(--accent-text)] focus:ring-[var(--accent-ring)]"
          />
          <span>
            <span className="font-medium text-[var(--ink-primary)]">
              Hide from pickers
            </span>
            <span id={archivedHelpId} className="mt-0.5 block text-xs text-[var(--ink-muted)]">
              Keeps this account out of new transaction, payout-plan, and
              installment pickers. History, balances, and reports stay visible.
            </span>
          </span>
        </label>
      </div>
    </div>
  );
}

interface AccountsSectionProps {
  accounts: Account[];
  hideAmounts?: boolean;
  onAdd: (account: Omit<Account, 'id' | 'createdAt' | 'updatedAt'>) => Promise<string>;
  onUpdate: (account: Partial<Account> & Pick<Account, 'id'>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onMoveTo: (id: string, targetIndex: number) => Promise<void>;
}

function AccountsSection({
  accounts,
  hideAmounts = false,
  onAdd,
  onUpdate,
  onDelete,
  onMoveTo,
}: AccountsSectionProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addMode, setAddMode] = useState(false);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [deleteWarning, setDeleteWarning] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Account | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const patchEditValues = (patch: Record<string, string>) => {
    setEditValues((prev) => ({ ...prev, ...patch }));
  };

  const startEdit = (account: Account) => {
    setEditingId(account.id);
    setEditValues(accountToFormValues(account));
    setAddMode(false);
    setDeleteWarning(null);
  };

  const startAdd = () => {
    setAddMode(true);
    setEditingId(null);
    setEditValues(createAccountFormValues());
    setDeleteWarning(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditValues({});
  };

  const cancelAdd = () => {
    setAddMode(false);
    setEditValues({});
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    const payload = buildAccountPayload(editValues);
    if (!payload.name) return;
    const duplicate = accounts.find(
      (a) => a.id !== editingId && a.name.toLowerCase() === payload.name.toLowerCase()
    );
    if (duplicate) {
      setDeleteWarning(`Account name "${payload.name}" already exists.`);
      return;
    }
    try {
      await onUpdate({ id: editingId, ...payload });
      setEditingId(null);
      setEditValues({});
      setDeleteWarning(null);
    } catch (err) {
      setDeleteWarning(err instanceof Error ? err.message : 'Failed to save account.');
    }
  };

  const handleSaveAdd = async () => {
    const payload = buildAccountPayload(editValues);
    if (!payload.name) return;
    const duplicate = accounts.find((a) => a.name.toLowerCase() === payload.name.toLowerCase());
    if (duplicate) {
      setDeleteWarning(`Account name "${payload.name}" already exists.`);
      return;
    }
    try {
      await onAdd(payload);
      setAddMode(false);
      setEditValues({});
      setDeleteWarning(null);
    } catch (err) {
      setDeleteWarning(err instanceof Error ? err.message : 'Failed to add account.');
    }
  };

  const handleDelete = async (account: Account) => {
    setDeleteWarning(null);
    const txs = await getAllTransactions();
    const used = txs.some((tx) => tx.fromAccount === account.id || tx.toAccount === account.id);
    if (used) {
      setDeleteWarning(
        `Cannot delete "${account.name}": it is used by one or more transactions. Remove or reassign those transactions first.`
      );
      return;
    }
    setPendingDelete(account);
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      await onDelete(pendingDelete.id);
      setPendingDelete(null);
    } catch {
      setDeleteWarning('Failed to delete account.');
      setPendingDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDragStart = (e: React.DragEvent, id: string) => {
    e.dataTransfer.setData('text/plain', id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, id: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverId(id);
  };

  const handleDrop = (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    setDragOverId(null);
    const draggedId = e.dataTransfer.getData('text/plain');
    if (!draggedId || draggedId === targetId) return;
    const targetIndex = accounts.findIndex((a) => a.id === targetId);
    if (targetIndex < 0) return;
    onMoveTo(draggedId, targetIndex);
  };

  return (
    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6">
      <h2 className="mb-1 text-base font-semibold text-[var(--ink-primary)]">Accounts</h2>
      <p className="mb-3 text-xs text-[var(--ink-secondary)]">↕ Drag rows to reorder</p>

      {deleteWarning && (
        <p role="status" aria-live="polite" className="mb-3 rounded-lg bg-[var(--semantic-warning-soft)] px-3 py-2 text-sm text-[var(--semantic-warning)]">
          {deleteWarning}
        </p>
      )}

      {/* ── Desktop table ── */}
      <div className="hidden lg:block overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <caption className="sr-only">Accounts</caption>
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-xs uppercase text-[var(--ink-muted)]">
              <th scope="col" className="py-2 pr-1 text-left font-medium"><span className="sr-only">Reorder</span></th>
              <th scope="col" className="py-2 pr-4 font-medium">Name</th>
              <th scope="col" className="py-2 px-2 text-right font-medium">Starting Balance</th>
              <th scope="col" className="py-2 pl-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((account, index) => {
              const meta = normalizeAccountMetadata(account);
              const liability = isLiabilityAccount(meta);
              const typeLabel = ACCOUNT_TYPE_LABELS[meta.accountType];
              const startingDisplay = liability
                ? toDisplayLiabilityBalance(account.startingBalance ?? 0)
                : null;
              const startingBalanceDisplay =
                startingDisplay !== null
                  ? startingDisplay.isOverpayment
                    ? `Credit: ${formatSignedPhp(startingDisplay.overpaymentAmount, { hideAmounts })}`
                    : `Owed: ${formatSignedPhp(startingDisplay.amountOwed, { hideAmounts })}`
                  : formatSignedPhp(account.startingBalance ?? 0, { hideAmounts });

              return editingId === account.id ? (
                <tr key={account.id} className="border-b border-[var(--border-hairline)]">
                  <td colSpan={4} className="py-3">
                    <AccountFormFields values={editValues} onPatch={patchEditValues} hideAmounts={hideAmounts} />
                    <div className="mt-3 flex justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={handleSaveEdit}>Save</Button>
                      <Button variant="ghost" size="sm" onClick={cancelEdit}>Cancel</Button>
                    </div>
                  </td>
                </tr>
              ) : (
                <tr
                  key={account.id}
                  draggable
                  onDragStart={(e) => handleDragStart(e, account.id)}
                  onDragOver={(e) => handleDragOver(e, account.id)}
                  onDragLeave={() => setDragOverId(null)}
                  onDrop={(e) => handleDrop(e, account.id)}
                  className={`border-b border-[var(--border-hairline)] text-[var(--ink-primary)] last:border-0 ${
                    dragOverId === account.id ? 'bg-[var(--accent-soft)]' : ''
                  }`}
                >
                  <td className="py-2 pr-1 text-[var(--ink-muted)]">
                    <div className="flex items-center">
                      <svg className="h-4 w-4 shrink-0" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M8 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 22a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z" />
                      </svg>
                      <ReorderButtons
                        name={account.name}
                        index={index}
                        total={accounts.length}
                        onMove={(targetIndex) => onMoveTo(account.id, targetIndex)}
                      />
                    </div>
                  </td>
                  <td className="py-2 pr-4 font-medium">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{account.name}</span>
                      <span className="rounded-full bg-[var(--surface-subtle)] px-1.5 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                        {typeLabel}
                      </span>
                      {meta.archived && (
                        <span className="rounded-full bg-[var(--surface-subtle)] px-1.5 py-0.5 text-xs font-semibold text-[var(--ink-secondary)]">
                          Archived
                        </span>
                      )}
                      {meta.rollupGroup && (
                        <span
                          title={`Rollup Group: ${meta.rollupGroup}`}
                          className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-xs font-medium text-[var(--accent-text)]"
                        >
                          {meta.rollupGroup}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2 px-2 text-right tabular-money">
                    {startingDisplay?.isOverpayment ? (
                      <span className="tabular-money inline-flex rounded-full bg-[var(--semantic-positive-soft)] px-1.5 py-0.5 text-xs font-semibold text-[var(--semantic-positive)]">
                        {startingBalanceDisplay}
                      </span>
                    ) : (
                      <span className="tabular-money">{startingBalanceDisplay}</span>
                    )}
                  </td>
                  <td className="py-2 pl-2 text-right">
                    <div className="flex justify-end gap-0.5">
                      <Button variant="ghost" size="sm" onClick={() => startEdit(account)}>Edit</Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDelete(account)}
                        className="text-[var(--semantic-danger)] enabled:hover:text-[var(--semantic-danger)]"
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {addMode && (
              <tr className="border-b border-[var(--border-hairline)]">
                <td colSpan={4} className="py-3">
                  <AccountFormFields values={editValues} onPatch={patchEditValues} hideAmounts={hideAmounts} />
                  <div className="mt-3 flex justify-end gap-1">
                    <Button variant="ghost" size="sm" onClick={handleSaveAdd}>Save</Button>
                    <Button variant="ghost" size="sm" onClick={cancelAdd}>Cancel</Button>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {accounts.length === 0 && !addMode && (
          <p className="py-4 text-center text-sm text-[var(--ink-muted)]">No accounts configured.</p>
        )}
      </div>

      {/* ── Mobile cards ── */}
      <div className="block space-y-2 lg:hidden">
        {accounts.length === 0 && !addMode && (
          <p className="py-4 text-center text-sm text-[var(--ink-muted)]">No accounts configured.</p>
        )}
        {accounts.map((account, index) => {
          const meta = normalizeAccountMetadata(account);
          const liability = isLiabilityAccount(meta);
          const typeLabel = ACCOUNT_TYPE_LABELS[meta.accountType];
          const startingDisplay = liability
            ? toDisplayLiabilityBalance(account.startingBalance ?? 0)
            : null;
          const startingBalanceDisplay =
            startingDisplay !== null
              ? startingDisplay.isOverpayment
                ? `Credit: ${formatSignedPhp(startingDisplay.overpaymentAmount, { hideAmounts })}`
                : `Owed: ${formatSignedPhp(startingDisplay.amountOwed, { hideAmounts })}`
              : formatSignedPhp(account.startingBalance ?? 0, { hideAmounts });

          return editingId === account.id ? (
            <div key={account.id} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3">
              <AccountFormFields values={editValues} onPatch={patchEditValues} hideAmounts={hideAmounts} />
              <div className="mt-2 flex justify-end gap-2">
                <Button variant="primary" size="sm" onClick={handleSaveEdit}>Save</Button>
                <Button variant="ghost" size="sm" onClick={cancelEdit}>Cancel</Button>
              </div>
            </div>
          ) : (
            <div key={account.id} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3">
              <div className="flex items-center gap-1 min-w-0">
                <svg className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M8 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 22a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z" />
                </svg>
                <ReorderButtons
                  name={account.name}
                  index={index}
                  total={accounts.length}
                  onMove={(targetIndex) => onMoveTo(account.id, targetIndex)}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="line-clamp-2 min-w-0 break-words font-medium text-[var(--ink-primary)]">{account.name}</span>
                    <span className="rounded-full bg-[var(--surface-subtle)] px-1.5 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                      {typeLabel}
                    </span>
                    {meta.archived && (
                      <span className="rounded-full bg-[var(--surface-subtle)] px-1.5 py-0.5 text-xs font-semibold text-[var(--ink-secondary)]">
                        Archived
                      </span>
                    )}
                    {meta.rollupGroup && (
                      <span
                        title={`Rollup Group: ${meta.rollupGroup}`}
                        className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-xs font-medium text-[var(--accent-text)]"
                      >
                        {meta.rollupGroup}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--ink-muted)]">
                    {startingDisplay?.isOverpayment ? (
                      <span className="tabular-money inline-flex rounded-full bg-[var(--semantic-positive-soft)] px-1.5 py-0.5 text-xs font-semibold text-[var(--semantic-positive)]">
                        {startingBalanceDisplay}
                      </span>
                    ) : (
                      <>
                        {liability ? '' : 'Starting: '}
                        <span className="tabular-money">{startingBalanceDisplay}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="mt-1 flex shrink-0 items-center justify-end gap-1">
                <button
                  type="button"
                  onClick={() => startEdit(account)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--ink-muted)] lg:h-9 lg:w-9 hover:bg-[var(--surface-subtle)] hover:text-[var(--accent-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  aria-label={`Edit ${account.name}`}
                >
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(account)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--ink-muted)] lg:h-9 lg:w-9 hover:bg-[var(--surface-subtle)] hover:text-[var(--semantic-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                  aria-label={`Delete ${account.name}`}
                >
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
                  </svg>
                </button>
              </div>
            </div>
          );
        })}
        {addMode && (
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3">
            <AccountFormFields values={editValues} onPatch={patchEditValues} hideAmounts={hideAmounts} />
            <div className="mt-2 flex justify-end gap-2">
              <Button variant="primary" size="sm" onClick={handleSaveAdd}>Save</Button>
              <Button variant="ghost" size="sm" onClick={cancelAdd}>Cancel</Button>
            </div>
          </div>
        )}
      </div>

      {!addMode && (
        <div className="mt-3">
          <Button variant="ghost" size="sm" onClick={startAdd}>
            + Add Account
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete Account"
        description={
          pendingDelete
            ? `Delete "${pendingDelete.name}"? This cannot be undone.`
            : 'Delete this account? This cannot be undone.'
        }
        confirmLabel="Delete Account"
        variant="danger"
        isLoading={isDeleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  );
}

// ============================================================
// Categories Section
// ============================================================

const CATEGORY_TYPES: { label: string; type: TransactionType }[] = [
  { label: 'Expense', type: 'expense' },
  { label: 'Income', type: 'income' },
  { label: 'Transfer', type: 'transaction' },
];

interface CategoriesSectionProps {
  categories: Category[];
  transactions: Transaction[];
  onAdd: (category: Omit<Category, 'id' | 'createdAt' | 'updatedAt'>) => Promise<string>;
  onUpdate: (category: Partial<Category> & Pick<Category, 'id'>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onMoveTo: (id: string, targetIndex: number) => Promise<void>;
  onRefreshAfterRename?: () => Promise<void>;
}

function CategoriesSection({
  categories,
  transactions,
  onAdd,
  onUpdate,
  onDelete,
  onMoveTo,
  onRefreshAfterRename,
}: CategoriesSectionProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addType, setAddType] = useState<TransactionType | null>(null);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [deleteWarning, setDeleteWarning] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Category | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const startEdit = (cat: Category) => {
    setEditingId(cat.id);
    setEditValues({ name: cat.name });
    setAddType(null);
    setDeleteWarning(null);
    setFeedback(null);
  };

  const startAdd = (type: TransactionType) => {
    setAddType(type);
    setEditingId(null);
    setEditValues({ name: '' });
    setDeleteWarning(null);
    setFeedback(null);
  };

  const cancel = () => {
    setEditingId(null);
    setAddType(null);
    setEditValues({});
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    const name = editValues.name?.trim();
    if (!name) return;
    const cat = categories.find((c) => c.id === editingId);
    if (!cat) return;
    const duplicate = categories.find(
      (c) => c.id !== editingId && c.type === cat.type && c.name.toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      setDeleteWarning(`Category name "${name}" already exists in ${cat.type}.`);
      return;
    }
    const renamed = cat.name !== name;
    try {
      const updates: Partial<Category> & Pick<Category, 'id'> = { id: editingId, name, type: cat.type };
      await onUpdate(updates);
      await onRefreshAfterRename?.();
      setEditingId(null);
      setEditValues({});
      setDeleteWarning(null);
      setFeedback(
        renamed
          ? 'Renamed category and updated linked transactions & budgets.'
          : 'Category saved.'
      );
    } catch {
      setDeleteWarning('Failed to save category.');
    }
  };

  const handleSaveAdd = async (type: TransactionType) => {
    const name = editValues.name?.trim();
    if (!name) return;
    const duplicate = categories.find(
      (c) => c.type === type && c.name.toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      setDeleteWarning(`Category name "${name}" already exists in ${type}.`);
      return;
    }
    try {
      await onAdd({ name, type });
      setAddType(null);
      setEditValues({});
      setDeleteWarning(null);
      setFeedback(null);
    } catch {
      setDeleteWarning('Failed to add category.');
    }
  };

  const handleDelete = async (cat: Category) => {
    setDeleteWarning(null);
    setFeedback(null);
    const usedCount = countTransactionsForCategory(cat, transactions);
    if (usedCount > 0) {
      setDeleteWarning(
        `Cannot delete "${cat.name}": it is used by one or more transactions. Remove or reassign those transactions first.`
      );
      return;
    }
    setPendingDelete(cat);
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      await onDelete(pendingDelete.id);
      setPendingDelete(null);
    } catch {
      setDeleteWarning('Failed to delete category.');
      setPendingDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const catsByType = (type: TransactionType) =>
    categories.filter((c) => c.type === type);

  const handleDragStart = (e: React.DragEvent, id: string) => {
    e.dataTransfer.setData('text/plain', id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, id: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverId(id);
  };

  const handleDrop = (e: React.DragEvent, targetId: string, type: TransactionType) => {
    e.preventDefault();
    setDragOverId(null);
    const draggedId = e.dataTransfer.getData('text/plain');
    if (!draggedId || draggedId === targetId) return;
    const group = catsByType(type);
    const targetIndex = group.findIndex((c) => c.id === targetId);
    if (targetIndex < 0) return;
    onMoveTo(draggedId, targetIndex);
  };

  return (
    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6">
      <h2 className="mb-1 text-base font-semibold text-[var(--ink-primary)]">
        Categories
      </h2>
      <p className="mb-3 text-xs text-[var(--ink-secondary)]">↕ Drag rows to reorder</p>

      {deleteWarning && (
        <p role="status" aria-live="polite" className="mb-3 rounded-lg bg-[var(--semantic-warning-soft)] px-3 py-2 text-sm text-[var(--semantic-warning)]">
          {deleteWarning}
        </p>
      )}
      {feedback && (
        <p
          role="status"
          aria-live="polite"
          className="mb-3 rounded-lg bg-[var(--semantic-positive-soft)] px-3 py-2 text-sm font-medium text-[var(--semantic-positive)]"
        >
          {feedback}
        </p>
      )}

      {CATEGORY_TYPES.map(({ label, type }) => {
        const filtered = catsByType(type);
        const isAdding = addType === type;
        return (
          <div key={type} className="mb-6 last:mb-0">
            <h3 className="mb-2 text-sm font-semibold text-[var(--ink-primary)]">
              {label}
            </h3>

            {/* Desktop table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <caption className="sr-only">{label} categories</caption>
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-xs uppercase text-[var(--ink-muted)]">
                    <th scope="col" className="py-2 pr-1 text-left font-medium"><span className="sr-only">Reorder</span></th>
                    <th scope="col" className="py-2 pr-4 font-medium">Name</th>
                    <th scope="col" className="py-2 pl-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((cat, index) =>
                    editingId === cat.id ? (
                      <tr key={cat.id} className="border-b border-[var(--border-hairline)]">
                        <td className="pr-1" />
                        <td className="py-2 pr-4">
                          <Input
                            id={`category-edit-${cat.id}`}
                            label="Category name"
                            value={editValues.name ?? cat.name}
                            onChange={(e) =>
                              setEditValues({ ...editValues, name: e.target.value })
                            }
                            placeholder="Category name"
                            aria-label="Category name"
                          />
                        </td>
                        <td className="py-2 pl-2 text-right">
                          <div className="flex justify-end gap-1">
                            <Button variant="ghost" size="sm" onClick={handleSaveEdit}>Save</Button>
                            <Button variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      <tr
                        key={cat.id}
                        draggable
                        onDragStart={(e) => handleDragStart(e, cat.id)}
                        onDragOver={(e) => handleDragOver(e, cat.id)}
                        onDragLeave={() => setDragOverId(null)}
                        onDrop={(e) => handleDrop(e, cat.id, type)}
                        className={`border-b border-[var(--border-hairline)] text-[var(--ink-primary)] last:border-0 ${
                          dragOverId === cat.id ? 'bg-[var(--accent-soft)]' : ''
                        }`}
                      >
                        <td className="py-2 pr-1 text-[var(--ink-muted)]">
                          <div className="flex items-center">
                            <svg className="h-4 w-4 shrink-0" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M8 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 22a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z" />
                            </svg>
                            <ReorderButtons
                              name={cat.name}
                              index={index}
                              total={filtered.length}
                              onMove={(targetIndex) => onMoveTo(cat.id, targetIndex)}
                            />
                          </div>
                        </td>
                        <td className="py-2 pr-4 font-medium">
                          {cat.name}
                          {cat.hasDestinationAccount && (
                            <span className="ml-2 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                              → To
                            </span>
                          )}
                        </td>
                        <td className="py-2 pl-2 text-right">
                          <div className="flex justify-end gap-0.5">
                            <Button variant="ghost" size="sm" onClick={() => startEdit(cat)}>Edit</Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleDelete(cat)}
                              className="text-[var(--semantic-danger)] enabled:hover:text-[var(--semantic-danger)]"
                            >
                              Delete
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  )}
                  {isAdding && (
                    <tr className="border-b border-[var(--border-hairline)]">
                      <td className="pr-1" />
                      <td className="py-2 pr-4">
                        <Input
                          id={`category-add-${type}`}
                          label="Category name"
                          value={editValues.name ?? ''}
                          onChange={(e) =>
                            setEditValues({ ...editValues, name: e.target.value })
                          }
                          placeholder="Category name"
                          aria-label="Category name"
                        />
                      </td>
                      <td className="py-2 pl-2 text-right">
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="sm" onClick={() => handleSaveAdd(type)}>Save</Button>
                          <Button variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              {filtered.length === 0 && !isAdding && (
                <p className="py-3 text-center text-sm text-[var(--ink-muted)]">
                  No {label.toLowerCase()} categories.
                </p>
              )}
            </div>

            {/* Mobile cards */}
            <div className="block space-y-2 lg:hidden">
              {filtered.length === 0 && !isAdding && (
                <p className="py-3 text-center text-sm text-[var(--ink-muted)]">
                  No {label.toLowerCase()} categories.
                </p>
              )}
              {filtered.map((cat, index) =>
                editingId === cat.id ? (
                  <div key={cat.id} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3">
                    <Input
                      id={`category-mobile-edit-${cat.id}`}
                      label="Category name"
                      value={editValues.name ?? cat.name}
                      onChange={(e) => setEditValues({ ...editValues, name: e.target.value })}
                      placeholder="Category name"
                      aria-label="Category name"
                    />
                    <div className="mt-2 flex justify-end gap-2">
                      <Button variant="primary" size="sm" onClick={handleSaveEdit}>Save</Button>
                      <Button variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
                    </div>
                  </div>
                ) : (
                  <div key={cat.id} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3">
                    <div className="flex items-center gap-1 min-w-0">
                      <svg className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M8 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 22a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z" />
                      </svg>
                      <ReorderButtons
                        name={cat.name}
                        index={index}
                        total={filtered.length}
                        onMove={(targetIndex) => onMoveTo(cat.id, targetIndex)}
                      />
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                        <span className="line-clamp-2 min-w-0 break-words font-medium text-[var(--ink-primary)]">{cat.name}</span>
                        {cat.hasDestinationAccount && (
                          <span className="ml-1 shrink-0 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-xs font-medium text-[var(--accent-text)]">
                            → To
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-1 flex shrink-0 items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => startEdit(cat)}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--ink-muted)] lg:h-9 lg:w-9 hover:bg-[var(--surface-subtle)] hover:text-[var(--accent-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                        aria-label={`Edit ${cat.name}`}
                      >
                        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(cat)}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--ink-muted)] lg:h-9 lg:w-9 hover:bg-[var(--surface-subtle)] hover:text-[var(--semantic-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                        aria-label={`Delete ${cat.name}`}
                      >
                        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
                        </svg>
                      </button>
                    </div>
                  </div>
                )
              )}
              {isAdding && (
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3">
                  <Input
                    id={`category-mobile-add-${type}`}
                    label="Category name"
                    value={editValues.name ?? ''}
                    onChange={(e) => setEditValues({ ...editValues, name: e.target.value })}
                    placeholder="Category name"
                    aria-label="Category name"
                  />
                  <div className="mt-2 flex justify-end gap-2">
                    <Button variant="primary" size="sm" onClick={() => handleSaveAdd(type)}>Save</Button>
                    <Button variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
                  </div>
                </div>
              )}
            </div>

            {!isAdding && (
              <div className="mt-2">
                <Button variant="ghost" size="sm" onClick={() => startAdd(type)}>
                  + Add {label} Category
                </Button>
              </div>
            )}
          </div>
        );
      })}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete Category"
        description={
          pendingDelete
            ? `Delete "${pendingDelete.name}"? This cannot be undone.`
            : 'Delete this category? This cannot be undone.'
        }
        confirmLabel="Delete Category"
        variant="danger"
        isLoading={isDeleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  );
}

// ============================================================
// Appearance Preferences (Light / Twilight / System)
// ============================================================

const APPEARANCE_OPTIONS: {
  value: ThemePreference;
  label: string;
  description: string;
}[] = [
  { value: 'light', label: 'Light', description: 'Whisper Lavender & white cards (default)' },
  { value: 'twilight', label: 'Twilight', description: 'Soft Deep Twilight Slate' },
  { value: 'system', label: 'System', description: 'Match device Light / Dark setting' },
];

function AppearanceSection() {
  const { preference, setPreference } = useThemePreference();
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeOption =
    APPEARANCE_OPTIONS.find((option) => option.value === preference) ?? APPEARANCE_OPTIONS[0];

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const nextIndex =
      (index + step + APPEARANCE_OPTIONS.length) % APPEARANCE_OPTIONS.length;
    const nextOption = APPEARANCE_OPTIONS[nextIndex];
    setPreference(nextOption.value);
    optionRefs.current[nextIndex]?.focus();
  };

  return (
    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6">
      <h2 className="mb-1 text-sm font-semibold text-[var(--ink-primary)]">Appearance</h2>
      <p className="mb-4 text-sm text-[var(--ink-muted)]">
        Choose how the app looks on this device.
      </p>
      <div
        role="radiogroup"
        aria-label="Appearance theme"
        className="inline-flex w-full gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-1 sm:w-auto"
      >
        {APPEARANCE_OPTIONS.map((option, index) => {
          const active = preference === option.value;
          return (
            <button
              key={option.value}
              ref={(element) => {
                optionRefs.current[index] = element;
              }}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              data-testid={`theme-option-${option.value}`}
              onClick={() => setPreference(option.value)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className={`min-h-11 flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9 sm:flex-none ${
                active
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] ring-1 ring-[var(--accent-primary)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <p
        className="mt-2 text-xs text-[var(--ink-muted)]"
        data-testid="theme-active-description"
      >
        {activeOption.description}
      </p>
    </section>
  );
}

// ============================================================
// Passbook Statement Header Preferences
// ============================================================

function PassbookPreferencesSection() {
  const [mode, setMode] = usePassbookMode();

  return (
    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6">
      <h2 className="mb-1 text-sm font-semibold text-[var(--ink-primary)]">
        Passbook Statement Headers
      </h2>
      <p className="mb-4 text-sm text-[var(--ink-muted)]">
        Choose how inflow and outflow columns are labeled in account passbook statements.
      </p>
      <fieldset>
        <legend className="sr-only">Passbook Statement Headers</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label
            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors ${
              mode === 'consumer'
                ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                : 'border-[var(--border-hairline)] bg-[var(--surface-card)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            <input
              type="radio"
              name="passbook-label-mode"
              value="consumer"
              checked={mode === 'consumer'}
              onChange={() => setMode('consumer')}
              className="mt-1 h-4 w-4 accent-[var(--accent-primary)]"
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-[var(--ink-primary)]">
                Consumer: OUT (-) / IN (+) / Balance
              </span>
              <span className="mt-0.5 block text-xs text-[var(--ink-muted)]">
                Everyday labels showing money leaving and entering each account.
              </span>
            </span>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors ${
              mode === 'accounting'
                ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                : 'border-[var(--border-hairline)] bg-[var(--surface-card)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            <input
              type="radio"
              name="passbook-label-mode"
              value="accounting"
              checked={mode === 'accounting'}
              onChange={() => setMode('accounting')}
              className="mt-1 h-4 w-4 accent-[var(--accent-primary)]"
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-[var(--ink-primary)]">
                Accounting: Debit / Credit / Balance
              </span>
              <span className="mt-0.5 block text-xs text-[var(--ink-muted)]">
                Bookkeeping headers with asset and liability direction legend.
              </span>
            </span>
          </label>
        </div>
      </fieldset>
    </section>
  );
}

// ============================================================
// Backup / Restore
// ============================================================

function BackupSection() {
  const fileRef = useRef<HTMLInputElement>(null);
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const { isScopeVerified } = useTransactionContext();
  const [msg, setMsg] = useState<string | null>(null);
  const [autoBackupTs, setAutoBackupTs] = useState<string | null>(null);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [pendingImportFile, setPendingImportFile] = useState<File | null>(null);
  const [isImportingBackup, setIsImportingBackup] = useState(false);
  const pendingScopeRef = useRef<string | null>(null);

  const currentScopeMarker = () =>
    verifiedScopeMarker(authState, user?.id, authGeneration, isScopeVerified);

  // Ownership must be proven before cached records are exported, replaced, or
  // restored: an unverified scope may be another account's retained cache.
  const requireVerifiedScope = (): boolean => {
    if (currentScopeMarker()) return true;
    setMsg(SCOPE_LOCKED_MESSAGE);
    return false;
  };

  const captureScopeForDialog = (): boolean => {
    const marker = currentScopeMarker();
    if (!marker) {
      setMsg(SCOPE_LOCKED_MESSAGE);
      return false;
    }
    pendingScopeRef.current = marker;
    return true;
  };

  const consumeConfirmedScope = (): boolean => {
    const current = currentScopeMarker();
    const pending = pendingScopeRef.current;
    pendingScopeRef.current = null;
    if (current && pending && current === pending) return true;
    setMsg(SCOPE_LOCKED_MESSAGE);
    return false;
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAutoBackupTs(getAutoBackup()?.timestamp ?? null);
  }, []);

  const handleRestoreAutoBackup = () => {
    if (!captureScopeForDialog()) return;
    setConfirmRestoreOpen(true);
  };

  const confirmRestoreAutoBackup = async () => {
    if (!consumeConfirmedScope()) {
      setConfirmRestoreOpen(false);
      return;
    }
    setIsRestoring(true);
    try {
      const ab = getAutoBackup();
      if (!ab) {
        setMsg('No auto-backup found.');
        setConfirmRestoreOpen(false);
        return;
      }
      await importAllData(ab.backup);
      setMsg('Auto-backup restored. Reload to see changes.');
      setConfirmRestoreOpen(false);
    } catch {
      setMsg('Restore failed.');
      setConfirmRestoreOpen(false);
    } finally {
      setIsRestoring(false);
    }
  };

  const handleExport = async () => {
    if (!requireVerifiedScope()) return;
    try {
      const backup = await exportAllData();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `expense-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setMsg('Export downloaded.');
    } catch {
      setMsg('Export failed.');
    }
  };

  const handleExportCsv = async () => {
    if (!requireVerifiedScope()) return;
    try {
      const txs = await getAllTransactions();
      const csv = transactionsToCsv(txs);
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `expense-tracker-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setMsg('CSV downloaded.');
    } catch {
      setMsg('CSV export failed.');
    }
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!captureScopeForDialog()) return;
    setPendingImportFile(file);
  };

  const confirmImportFile = async () => {
    if (!pendingImportFile) return;
    if (!consumeConfirmedScope()) {
      setPendingImportFile(null);
      return;
    }
    setIsImportingBackup(true);
    try {
      const text = await pendingImportFile.text();
      const backup = JSON.parse(text) as Parameters<typeof importAllData>[0];
      if (!backup.version || !backup.data) throw new Error('Invalid backup file');
      await importAllData(backup);
      setMsg('Data imported. Reload the page to see changes.');
    } catch {
      setMsg('Import failed — check file format.');
    } finally {
      setIsImportingBackup(false);
      setPendingImportFile(null);
    }
  };

  const cancelRestore = () => {
    pendingScopeRef.current = null;
    setConfirmRestoreOpen(false);
  };

  const cancelImportFile = () => {
    pendingScopeRef.current = null;
    setPendingImportFile(null);
  };

  return (
    <>
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6">
      <h2 className="mb-3 text-sm font-semibold text-[var(--ink-primary)]">
        Backup &amp; Restore
      </h2>
      <p className="mb-4 text-sm text-[var(--ink-muted)]">
        Export all data as JSON, or import from a previous backup. All data lives
        locally in your browser and syncs to the cloud when connected.
      </p>
      <p className="mb-4 text-sm text-[var(--ink-muted)]">
        Auto-backup: {autoBackupTs ? ('saved ' + timeAgo(new Date(autoBackupTs).getTime())) : 'none yet (saves daily)'}
      </p>

      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" size="sm" onClick={handleExport}>
          Export All (JSON)
        </Button>
        <Button variant="secondary" size="sm" onClick={handleExportCsv}>
          Export Transactions (CSV)
        </Button>
        <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
          Import from file…
        </Button>
        {autoBackupTs && (
          <Button variant="ghost" size="sm" onClick={handleRestoreAutoBackup}>
            Restore from auto-backup
          </Button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept=".json"
          onChange={handleImport}
          className="hidden"
        />
      </div>

      {msg && (
        <p role="status" aria-live="polite" className="mt-3 text-sm text-[var(--ink-secondary)]">
          {msg}
        </p>
      )}
      </section>

      <ConfirmDialog
        open={confirmRestoreOpen}
        title="Restore Auto-Backup"
        description="Restore auto-backup? This will replace all current data."
        confirmLabel="Restore Auto-Backup"
        variant="danger"
        isLoading={isRestoring}
        onConfirm={confirmRestoreAutoBackup}
        onCancel={cancelRestore}
      />
      <ConfirmDialog
        open={pendingImportFile !== null}
        title="Replace Data"
        description="Import will REPLACE all current data. Are you sure?"
        confirmLabel="Replace Data"
        variant="danger"
        isLoading={isImportingBackup}
        onConfirm={confirmImportFile}
        onCancel={cancelImportFile}
      />
    </>
  );
}

// ============================================================
// CSV Import Section
// ============================================================

function replacementConflictMessage(marker: DatasetReplacementMarker): string {
  return marker.remoteGeneration !== null && marker.remoteGeneration > marker.generation
    ? 'Another device replaced your cloud data with a newer import.'
    : 'A full import conflicts with newer cloud data.';
}

function replacementStatusMessage(marker: DatasetReplacementMarker | null, cloudEnabled: boolean): string {
  if (!marker) return 'Saved locally.';
  if (!cloudEnabled) return 'Saved locally. Cloud sync is not configured.';
  switch (marker.status) {
    case 'pending':
      return 'Saved locally. Cloud replacement pending — it will retry automatically.';
    case 'applied':
      return 'Saved locally and replaced in the cloud.';
    case 'failed':
      return 'Saved locally. Your last full import couldn’t finish replacing cloud data. Retry cloud replacement below.';
    case 'conflict':
      return `Saved locally. ${replacementConflictMessage(marker)}`;
  }
}

function ImportSection({ onImported }: { onImported: () => Promise<void> }) {
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const { isScopeVerified, hideAmounts = false } = useTransactionContext();
  const [csvText, setCsvText] = useState('');
  const [parsed, setParsed] = useState<ParsedCsv | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [marker, setMarker] = useState<DatasetReplacementMarker | null>(null);
  const [showMobileInput, setShowMobileInput] = useState(false);
  const [confirmCsvImportOpen, setConfirmCsvImportOpen] = useState(false);
  const [confirmForceReplaceOpen, setConfirmForceReplaceOpen] = useState(false);
  const [isReplacingCloud, setIsReplacingCloud] = useState(false);
  const pendingScopeRef = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const ownerId = user?.id ?? LOCAL_DATASET_OWNER;
  const cloudEnabled = authState !== 'disabled';

  const currentScopeMarker = () =>
    verifiedScopeMarker(authState, user?.id, authGeneration, isScopeVerified);

  const requireVerifiedScope = (): boolean => {
    if (currentScopeMarker()) return true;
    setMsg(SCOPE_LOCKED_MESSAGE);
    return false;
  };

  const captureScopeForDialog = (): boolean => {
    const current = currentScopeMarker();
    if (!current) {
      setMsg(SCOPE_LOCKED_MESSAGE);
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
    setMsg(SCOPE_LOCKED_MESSAGE);
    return false;
  };

  const refreshMarker = useCallback(async () => {
    const next = await getDatasetReplacementMarker(ownerId);
    setMarker(next);
    return next;
  }, [ownerId]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      getDatasetReplacementMarker(ownerId)
        .then((next) => {
          if (cancelled) return;
          setMarker(next);
          setMsg(next ? replacementStatusMessage(next, cloudEnabled) : null);
        })
        .catch(() => {});
    };
    window.addEventListener('sync-complete', refresh);
    refresh();
    return () => {
      cancelled = true;
      window.removeEventListener('sync-complete', refresh);
    };
  }, [ownerId, cloudEnabled]);

  const handleParse = (text: string) => {
    setMsg(null);
    setCsvText(text);
    if (!text.trim()) {
      setParsed(null);
      return;
    }
    try {
      const result = parseCsv(text);
      setParsed(result);
    } catch {
      setParsed(null);
      setMsg('Failed to parse CSV.');
    }
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      handleParse(reader.result as string);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const retryCloudReplacement = async () => {
    if (!requireVerifiedScope()) return;
    setMsg('Retrying cloud replacement…');
    try {
      await backgroundSync();
    } catch {
      // backgroundSync keeps the marker actionable
    }
    const next = await refreshMarker();
    setMsg(replacementStatusMessage(next, cloudEnabled));
    await onImported();
  };

  const handleForceCloudReplacement = () => {
    if (!captureScopeForDialog()) return;
    setConfirmForceReplaceOpen(true);
  };

  const forceCloudReplacement = async () => {
    if (!consumeConfirmedScope()) {
      setConfirmForceReplaceOpen(false);
      return;
    }
    setIsReplacingCloud(true);
    setMsg('Replacing cloud data with this snapshot…');
    try {
      try {
        await resolveReplacementConflict(ownerId);
        await backgroundSync();
      } catch {
        // marker stays in conflict/failed state for another attempt
      }
      const next = await refreshMarker();
      setMsg(replacementStatusMessage(next, cloudEnabled));
      await onImported();
    } catch {
      // marker stays actionable for another attempt
    } finally {
      setIsReplacingCloud(false);
      setConfirmForceReplaceOpen(false);
    }
  };

  const handleImport = () => {
    if (!parsed || parsed.transactions.length === 0) return;
    if (!captureScopeForDialog()) return;
    setConfirmCsvImportOpen(true);
  };

  const confirmImport = async () => {
    if (!parsed || parsed.transactions.length === 0) {
      pendingScopeRef.current = null;
      setConfirmCsvImportOpen(false);
      return;
    }
    if (!consumeConfirmedScope()) {
      setConfirmCsvImportOpen(false);
      return;
    }
    setIsImporting(true);
    setMsg(null);
    try {
      await importFromCsv(csvText, ownerId);
      setParsed(null);
      setCsvText('');

      await onImported();
      const localMarker = await refreshMarker();
      setMsg(replacementStatusMessage(localMarker, cloudEnabled));

      if (cloudEnabled && navigator.onLine) {
        try {
          await backgroundSync();
        } catch {
          // local data is committed; the marker stays queued
        }
        const syncedMarker = await refreshMarker();
        setMsg(replacementStatusMessage(syncedMarker, cloudEnabled));
        await onImported();
      }
    } catch (error) {
      setMsg(formatImportError(error));
    } finally {
      setIsImporting(false);
      setConfirmCsvImportOpen(false);
    }
  };

  const handleCancel = () => {
    setCsvText('');
    setParsed(null);
    setMsg(null);
  };

  return (
    <>
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6">
      <h2 className="mb-3 text-sm font-semibold text-[var(--ink-primary)]">
        Import from Google Sheets
      </h2>
      <p className="mb-4 text-sm text-[var(--ink-muted)]">
        Paste CSV data below or upload a <code>.csv</code> file. The CSV becomes
        the single source of truth — all current data will be replaced.
      </p>

      {/* Mobile: collapsed accordion for the textarea */}
      <div className="md:hidden">
        <button
          type="button"
          aria-expanded={showMobileInput}
          onClick={() => setShowMobileInput((v) => !v)}
          className="mb-3 flex min-h-11 w-full items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2.5 text-sm text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
        >
          <span>{showMobileInput ? '− Hide CSV input' : '+ Tap to paste raw CSV text'}</span>
          <svg className={`h-4 w-4 transition-transform ${showMobileInput ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
          </svg>
        </button>
      </div>

      <div className={`${showMobileInput ? 'block' : 'hidden'} md:block`}>
        <textarea
          value={csvText}
          onChange={(e) => handleParse(e.target.value)}
          placeholder={`Paste CSV here...
Example:
Date,Amount,Description,Type,Category,From Account,To Account
1/5/2026,₱1489.00,Monthly salary,,Paycheck,,GoTyme`}
          rows={6}
          className="mb-3 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] transition-colors focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]"
        />
      </div>

      <div className="mb-3">
        <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
          Upload CSV file…
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv"
          onChange={handleFile}
          className="hidden"
        />
      </div>

      {msg && (
        <p role="status" aria-live="polite" className="mb-3 text-sm text-[var(--ink-secondary)]">
          {msg}
        </p>
      )}

      {marker?.status === 'failed' && (
        <div
          id="cloud-replacement"
          className="mb-3 scroll-mt-24 rounded-lg border border-[var(--semantic-warning)] bg-[var(--semantic-warning-soft)] p-3 text-sm text-[var(--semantic-warning)]"
        >
          <p>
            Your last full import is saved on this device, but it couldn’t finish
            replacing cloud data. Retry cloud replacement below.
          </p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={retryCloudReplacement}>
            Retry cloud replacement
          </Button>
        </div>
      )}

      {marker?.status === 'conflict' && (
        <div
          id="cloud-replacement"
          className="mb-3 scroll-mt-24 rounded-lg border border-[var(--semantic-danger)] bg-[var(--semantic-danger-soft)] p-3 text-sm text-[var(--semantic-danger)]"
        >
          <p>
            {replacementConflictMessage(marker)} Replace the entire cloud dataset
            with this local snapshot only if it is the copy you want to keep.
          </p>
          <Button
            variant="danger"
            size="sm"
            className="mt-2"
            onClick={handleForceCloudReplacement}
          >
            Replace cloud data with this snapshot
          </Button>
        </div>
      )}

      <CsvImportPreview
        parsed={parsed}
        onImport={handleImport}
        onCancel={handleCancel}
        isImporting={isImporting}
        hideAmounts={hideAmounts}
      />
      </section>

      <ConfirmDialog
        open={confirmCsvImportOpen}
        title="Import & Replace Data"
        description="Import will REPLACE all current data. Are you sure?"
        confirmLabel="Import & Replace Data"
        variant="danger"
        isLoading={isImporting}
        onConfirm={confirmImport}
        onCancel={() => {
          pendingScopeRef.current = null;
          setConfirmCsvImportOpen(false);
        }}
      />
      <ConfirmDialog
        open={confirmForceReplaceOpen}
        title="Replace Cloud Data"
        description="Replace the entire cloud dataset with this local snapshot? Only continue if this is the copy you want to keep."
        confirmLabel="Replace Cloud Data"
        variant="danger"
        isLoading={isReplacingCloud}
        onConfirm={forceCloudReplacement}
        onCancel={() => {
          pendingScopeRef.current = null;
          setConfirmForceReplaceOpen(false);
        }}
      />
    </>
  );
}

// ============================================================
// Data Repair Section
// ============================================================

function OrphanReviewSection({
  accounts,
  hideAmounts = false,
  onRelinked,
}: {
  accounts: Account[];
  hideAmounts?: boolean;
  onRelinked: () => Promise<void>;
}) {
  const { transactions } = useTransactionContext();
  const [syncRevision, setSyncRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setSyncRevision((value) => value + 1);
    window.addEventListener('sync-complete', refresh);
    return () => window.removeEventListener('sync-complete', refresh);
  }, []);
  const [groups, setGroups] = useState<MissingAccountGroup[] | null>(null);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loadGroups = useCallback(async () => {
    setGroups(await getOrphanAccountGroups());
  }, []);

  useEffect(() => {
    let cancelled = false;
    getOrphanAccountGroups()
      .then((next) => {
        if (cancelled) return;
        setGroups(next);
      })
      .catch(() => {
        if (cancelled) return;
        setGroups([]);
        setMsg('Could not load missing account references.');
      });
    return () => {
      cancelled = true;
    };
  }, [accounts, transactions, syncRevision]);

  const handleRelink = async (sourceAccountId: string, expectedTransactionIds: string[]) => {
    const targetAccountId = targets[sourceAccountId];
    if (!targetAccountId) return;
    setBusyId(sourceAccountId);
    setMsg(null);
    try {
      const count = await relinkOrphanedAccountRefs(
        sourceAccountId,
        targetAccountId,
        expectedTransactionIds
      );
      setTargets((prev) => {
        const next = { ...prev };
        delete next[sourceAccountId];
        return next;
      });
      await loadGroups();
      await onRelinked();
      setMsg(
        count === 0
          ? 'No transactions needed re-linking.'
          : `${count} transaction${count === 1 ? '' : 's'} re-linked. Amounts, categories, dates, descriptions, and transaction IDs are unchanged.`
      );
    } catch (error) {
      await loadGroups();
      await onRelinked();
      setMsg(error instanceof Error ? error.message : 'Re-link failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      id="orphan-review"
      className="scroll-mt-24 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6"
    >
      <h2 className="mb-3 text-sm font-semibold text-[var(--ink-primary)]">
        Missing Account Review
      </h2>
      <p className="mb-4 text-sm text-[var(--ink-muted)]">
        Transactions that still reference an account ID that no longer exists.
        Nothing is guessed or deleted. Choose the existing account that should
        replace each missing ID. Transfers that would end up with the same
        account on both sides are rejected; edit those transactions individually.
      </p>

      {groups === null && (
        <p className="text-sm text-[var(--ink-muted)]">Loading…</p>
      )}

      {groups !== null && groups.length === 0 && (
        <p role="status" className="text-sm text-[var(--ink-muted)]">
          No missing account references.
        </p>
      )}

      {groups !== null && groups.length > 0 && (
        <div className="space-y-4">
          {groups.map((group) => {
            const targetId = targets[group.accountId] ?? '';
            const selectId = `orphan-target-${group.accountId}`;
            return (
              <div
                key={group.accountId}
                className="rounded-lg border border-[var(--border-hairline)] p-3"
              >
                <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      Missing account ID
                    </p>
                    <code className="block break-all text-xs text-[var(--ink-primary)]">
                      {group.accountId}
                    </code>
                  </div>
                  <p className="shrink-0 text-sm text-[var(--ink-secondary)]">
                    In{' '}
                    <span className="tabular-money">
                      {formatSignedPhp(group.inflow, { hideAmounts })}
                    </span>{' '}
                    · Out{' '}
                    <span className="tabular-money">
                      {formatSignedPhp(group.outflow, { hideAmounts })}
                    </span>
                  </p>
                </div>

                <ul className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
                  {group.transactions.map((tx) => (
                    <li
                      key={tx.id}
                      className="rounded-lg bg-[var(--surface-subtle)] p-2 text-sm"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-1">
                        <span className="font-medium text-[var(--ink-primary)]">
                          {tx.date} · {tx.category}
                        </span>
                        <span className="tabular-money text-[var(--ink-primary)]">
                          {formatSignedPhp(tx.amount, { hideAmounts })}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                        {accountLabel(tx.fromAccount, accounts) || '—'} →{' '}
                        {accountLabel(tx.toAccount, accounts) || '—'}
                      </p>
                      {tx.description && (
                        <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                          {tx.description}
                        </p>
                      )}
                      <p className="mt-0.5 break-all text-xs text-[var(--ink-muted)]">
                        {tx.id}
                      </p>
                    </li>
                  ))}
                </ul>

                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor={selectId}
                      className="mb-1 block text-xs font-medium text-[var(--ink-secondary)]"
                    >
                      Reassign to existing account
                    </label>
                    <select
                      id={selectId}
                      value={targetId}
                      onChange={(event) =>
                        setTargets((prev) => ({
                          ...prev,
                          [group.accountId]: event.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]"
                    >
                      <option value="">Choose an account…</option>
                      {accounts.map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!targetId || busyId === group.accountId}
                    onClick={() =>
                      handleRelink(
                        group.accountId,
                        group.transactions.map((transaction) => transaction.id)
                      )
                    }
                  >
                    {busyId === group.accountId ? 'Re-linking…' : 'Re-link transactions'}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {msg && (
        <p role="status" aria-live="polite" className="mt-3 text-sm text-[var(--ink-secondary)]">
          {msg}
        </p>
      )}
    </section>
  );
}

// ============================================================
// App Lock Section (local PIN-based privacy lock)
// ============================================================

function AppLockSection() {
  const { hasLock, setPin, clearPin, verifyPin } = useAuth();
  const [enabled, setEnabled] = useState(() => hasLock);
  const [mode, setMode] = useState<'idle' | 'setup' | 'change-old' | 'change-new' | 'disable'>('idle');
  const [pinValue, setPinValue] = useState('');
  const [confirmValue, setConfirmValue] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const reset = () => {
    setMode('idle');
    setPinValue('');
    setConfirmValue('');
    setError('');
  };

  const handleEnable = () => {
    setMode('setup');
    setMsg('');
    setError('');
  };

  const handleSetupSave = async () => {
    if (pinValue.length < 6) {
      setError('PIN must be 6 digits.');
      return;
    }
    if (pinValue !== confirmValue) {
      setError('PINs do not match.');
      return;
    }
    await setPin(pinValue);
    setEnabled(true);
    setMsg('App lock enabled. You will be asked for your PIN on next app load.');
    reset();
  };

  const handleChangePin = () => {
    setMode('change-old');
    setMsg('');
    setError('');
  };

  const handleVerifyOld = async () => {
    const ok = await verifyPin(pinValue);
    if (!ok) {
      setError('Incorrect PIN.');
      setPinValue('');
      return;
    }
    setMode('change-new');
    setPinValue('');
    setError('');
  };

  const handleNewPinSave = async () => {
    if (pinValue.length < 6) {
      setError('PIN must be 6 digits.');
      return;
    }
    if (pinValue !== confirmValue) {
      setError('PINs do not match.');
      return;
    }
    await setPin(pinValue);
    setMsg('PIN changed successfully.');
    reset();
  };

  const handleDisable = () => {
    setMode('disable');
    setMsg('');
    setError('');
  };

  const handleDisableConfirm = async () => {
    const ok = await verifyPin(pinValue);
    if (!ok) {
      setError('Incorrect PIN.');
      setPinValue('');
      return;
    }
    clearPin();
    setEnabled(false);
    setMsg('App lock disabled.');
    reset();
  };

  return (
    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6">
      <h2 className="mb-1 text-base font-semibold text-[var(--ink-primary)]">
        App Lock
      </h2>
      <p className="mb-4 text-sm text-[var(--ink-muted)]">
        Add a local PIN lock for privacy. The PIN is hashed with PBKDF2 and
        stored only on this device. This is an honest privacy lock — it does
        not encrypt your data.
      </p>

      {msg && (
        <p role="status" aria-live="polite" className="mb-3 rounded-lg bg-[var(--semantic-positive-soft)] px-3 py-2 text-sm text-[var(--semantic-positive)]">
          {msg}
        </p>
      )}

      {error && (
        <p role="alert" className="mb-3 rounded-lg bg-[var(--semantic-danger-soft)] px-3 py-2 text-sm text-[var(--semantic-danger)]">
          {error}
        </p>
      )}

      {/* Status */}
      <div className="mb-4 flex items-center gap-2">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${enabled ? 'bg-[var(--semantic-positive)]' : 'bg-[var(--ink-muted)]'}`} />
        <span className="text-sm text-[var(--ink-primary)]">
          {enabled ? 'Enabled' : 'Disabled'}
        </span>
      </div>

      {/* Idle state — show action buttons */}
      {mode === 'idle' && (
        <div className="flex flex-wrap gap-3">
          {!enabled && (
            <Button variant="primary" size="sm" onClick={handleEnable}>
              Enable App Lock
            </Button>
          )}
          {enabled && (
            <>
              <Button variant="secondary" size="sm" onClick={handleChangePin}>
                Change PIN
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleDisable}
                className="text-[var(--semantic-danger)] hover:text-[var(--semantic-danger)]"
              >
                Disable Lock
              </Button>
            </>
          )}
        </div>
      )}

      {/* Setup — enter + confirm new PIN */}
      {mode === 'setup' && (
        <div className="space-y-3">
          <Input
            type="password"
            inputMode="numeric"
            label="New PIN (6 digits)"
            value={pinValue}
            onChange={(e) => setPinValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
            autoFocus
            autoComplete="new-password"
          />
          <Input
            type="password"
            inputMode="numeric"
            label="Confirm PIN"
            value={confirmValue}
            onChange={(e) => setConfirmValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
            autoComplete="new-password"
          />
          <div className="flex gap-2">
            <Button variant="primary" size="sm" onClick={handleSetupSave}>Save PIN</Button>
            <Button variant="ghost" size="sm" onClick={reset}>Cancel</Button>
          </div>
        </div>
      )}

      {/* Change PIN — verify old first */}
      {mode === 'change-old' && (
        <div className="space-y-3">
          <Input
            type="password"
            inputMode="numeric"
            label="Current PIN"
            value={pinValue}
            onChange={(e) => setPinValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
            autoFocus
            autoComplete="current-password"
          />
          <div className="flex gap-2">
            <Button variant="primary" size="sm" onClick={handleVerifyOld}>Verify</Button>
            <Button variant="ghost" size="sm" onClick={reset}>Cancel</Button>
          </div>
        </div>
      )}

      {/* Change PIN — enter new PIN */}
      {mode === 'change-new' && (
        <div className="space-y-3">
          <Input
            type="password"
            inputMode="numeric"
            label="New PIN (6 digits)"
            value={pinValue}
            onChange={(e) => setPinValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
            autoFocus
            autoComplete="new-password"
          />
          <Input
            type="password"
            inputMode="numeric"
            label="Confirm new PIN"
            value={confirmValue}
            onChange={(e) => setConfirmValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
            autoComplete="new-password"
          />
          <div className="flex gap-2">
            <Button variant="primary" size="sm" onClick={handleNewPinSave}>Save New PIN</Button>
            <Button variant="ghost" size="sm" onClick={reset}>Cancel</Button>
          </div>
        </div>
      )}

      {/* Disable — require PIN verification */}
      {mode === 'disable' && (
        <div className="space-y-3">
          <p className="text-sm text-[var(--ink-secondary)]">
            Enter your current PIN to disable the app lock.
          </p>
          <Input
            type="password"
            inputMode="numeric"
            label="Current PIN"
            value={pinValue}
            onChange={(e) => setPinValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
            autoFocus
            autoComplete="current-password"
          />
          <div className="flex gap-2">
            <Button
              variant="danger"
              size="sm"
              onClick={handleDisableConfirm}
            >
              Disable Lock
            </Button>
            <Button variant="ghost" size="sm" onClick={reset}>Cancel</Button>
          </div>
        </div>
      )}
    </section>
  );
}

// ============================================================
// Loading skeleton
// ============================================================

function LoadingSkeleton() {
  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6">
        <div className="mb-4 h-6 w-32 animate-pulse rounded bg-[var(--surface-subtle)]" />
        <div className="h-32 animate-pulse rounded bg-[var(--surface-subtle)]" />
      </div>
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6">
        <div className="mb-4 h-6 w-32 animate-pulse rounded bg-[var(--surface-subtle)]" />
        <div className="h-48 animate-pulse rounded bg-[var(--surface-subtle)]" />
      </div>
    </div>
  );
}

// ── Helpers ──────────────────────────────────────────────────

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
