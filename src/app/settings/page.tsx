// ============================================================
// Settings page — responsive layout
//
// Desktop (≥768px): sidebar sub-navigation + content panel
// Mobile (<768px): hub-and-spoke directory with drill-down sub-pages
// ============================================================

'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Header } from '@/components/layout/Header';
import { Button } from '@/components/common/Button';
import { Input } from '@/components/common/Input';
import { useAuth } from '@/context/AuthContext';
import { useTransactionContext } from '@/context/TransactionContext';
import { useAccounts } from '@/hooks/useAccounts';
import { useCategories } from '@/hooks/useCategories';
import { useStocks } from '@/hooks/useStocks';
import { usePassbookMode } from '@/hooks/usePassbookMode';
import { useThemePreference, type ThemePreference } from '@/lib/theme';
import { useRouter } from 'next/navigation';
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
import { formatCurrency, formatImportError } from '@/lib/utils';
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
import { getSyncQueueCount, resyncAll } from '@/lib/idb';
import {
  backgroundSync,
  resolveReplacementConflict,
  retryPausedEntries,
  discardManualBlockedUploads,
  resolveRevisionBlockedUploads,
  getSyncFailureSummary,
} from '@/lib/sync';
import {
  LOCAL_DATASET_OWNER,
  type DatasetReplacementMarker,
} from '@/lib/dataset-replacement';
import { accountLabel, type MissingAccountGroup } from '@/lib/orphans';
import { CsvImportPreview } from '@/components/forms/CsvImportPreview';
import { ManageTickers } from '@/components/stocks/ManageTickers';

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

export default function SettingsPage() {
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

  const { refreshTransactions, transactions = [] } = useTransactionContext();

  const refreshAfterReplacement = useCallback(async () => {
    await Promise.all([refreshAccounts(), refreshCategories(), refreshTransactions()]);
  }, [refreshAccounts, refreshCategories, refreshTransactions]);

  const refreshAfterCategoryRename = useCallback(async () => {
    await Promise.all([refreshCategories(), refreshTransactions()]);
  }, [refreshCategories, refreshTransactions]);

  // Server and first client render must agree, so the hash is applied after mount.
  const [activeTab, setActiveTab] = useState<'accounts' | 'categories' | 'stocks' | 'preferences' | 'data' | 'applock'>(
    'accounts'
  );
  const [mobilePage, setMobilePage] = useState<string | null>(null);
  const [pendingOrphanScroll, setPendingOrphanScroll] = useState(false);
  const isLoading = accountsLoading || categoriesLoading || stocksLoading;

  /* eslint-disable react-hooks/set-state-in-effect -- the fragment is external state read after hydration */
  useEffect(() => {
    if (window.location.hash !== '#orphan-review') return;
    setActiveTab('data');
    setMobilePage('data');
    setPendingOrphanScroll(true);
  }, []);

  useEffect(() => {
    if (!pendingOrphanScroll || isLoading) return;
    document.getElementById('orphan-review')?.scrollIntoView({ block: 'start' });
    setPendingOrphanScroll(false);
  }, [pendingOrphanScroll, isLoading]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // ── Mobile drill-down sub-page ──
  if (mobilePage) {
    return (
      <div className="flex min-h-screen flex-col bg-[var(--surface-canvas)]">
        <Header title="Settings" />

        <button
          onClick={() => setMobilePage(null)}
          className="mx-3 mt-3 flex items-center gap-1 rounded-md px-1.5 py-1 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] md:hidden"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
          </svg>
          Back to Settings
        </button>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
          {accountsLoading || categoriesLoading || stocksLoading ? (
            <LoadingSkeleton />
          ) : (
            <>
              {mobilePage === 'accounts' && (
                <AccountsSection
                  accounts={accounts}
                  onAdd={addAccount}
                  onUpdate={updateAccount}
                  onDelete={deleteAccount}
                  onMoveTo={moveAccountTo}
                />
              )}
              {mobilePage === 'categories' && (
                <CategoriesSection
                  categories={categories}
                  transactions={transactions}
                  onAdd={addCategory}
                  onUpdate={updateCategory}
                  onDelete={deleteCategory}
                  onMoveTo={moveCategoryTo}
                  onRefreshAfterRename={refreshAfterCategoryRename}
                />
              )}
              {mobilePage === 'stocks' && (
                <ManageTickers
                  stocks={stocks}
                  onAdd={addStockFn}
                  onUpdate={updateStockFn}
                  onDelete={deleteStockFn}
                  onMoveTo={moveStockTo}
                />
              )}
              {mobilePage === 'preferences' && (
                <div className="space-y-6">
                  <AppearanceSection />
                  <PassbookPreferencesSection />
                  <SyncSection />
                </div>
              )}
              {mobilePage === 'data' && (
                <div className="space-y-6">
                  <BackupSection />
                  <ImportSection onImported={refreshAfterReplacement} />
                  <OrphanReviewSection accounts={accounts} onRelinked={refreshAfterReplacement} />
                </div>
              )}
              {mobilePage === 'applock' && (
                <AppLockSection />
              )}
            </>
          )}
        </main>
      </div>
  );
}

  // ── Main hub / desktop layout ──
  const content = accountsLoading || categoriesLoading || stocksLoading ? (
    <LoadingSkeleton />
  ) : (
    <>
      {/* Desktop: sidebar + content */}
      <div className="hidden md:flex md:gap-6">
        <aside className="w-56 shrink-0">
          <nav className="space-y-1">
            <SidebarTab active={activeTab === 'accounts'} onClick={() => setActiveTab('accounts')} icon={CreditCardIcon}>
              Accounts
            </SidebarTab>
            <SidebarTab active={activeTab === 'categories'} onClick={() => setActiveTab('categories')} icon={TagIcon}>
              Categories
            </SidebarTab>
            <SidebarTab active={activeTab === 'stocks'} onClick={() => setActiveTab('stocks')} icon={TrendingUpIcon}>
              Stocks
            </SidebarTab>
            <SidebarTab active={activeTab === 'preferences'} onClick={() => setActiveTab('preferences')} icon={CloudIcon}>
              Preferences &amp; Sync
            </SidebarTab>
            <SidebarTab active={activeTab === 'data'} onClick={() => setActiveTab('data')} icon={CircleStackIcon}>
              Data Tools
            </SidebarTab>
            <SidebarTab active={activeTab === 'applock'} onClick={() => setActiveTab('applock')} icon={LockClosedIcon}>
              App Lock
            </SidebarTab>
          </nav>
        </aside>

        <div className="min-w-0 flex-1">
          {activeTab === 'accounts' && (
            <AccountsSection
              accounts={accounts}
              onAdd={addAccount}
              onUpdate={updateAccount}
              onDelete={deleteAccount}
              onMoveTo={moveAccountTo}
            />
          )}
          {activeTab === 'categories' && (
            <CategoriesSection
              categories={categories}
              transactions={transactions}
              onAdd={addCategory}
              onUpdate={updateCategory}
              onDelete={deleteCategory}
              onMoveTo={moveCategoryTo}
              onRefreshAfterRename={refreshAfterCategoryRename}
            />
          )}
          {activeTab === 'stocks' && (
            <ManageTickers
              stocks={stocks}
              onAdd={addStockFn}
              onUpdate={updateStockFn}
              onDelete={deleteStockFn}
              onMoveTo={moveStockTo}
            />
          )}
          {activeTab === 'preferences' && (
            <div className="space-y-6">
              <AppearanceSection />
              <PassbookPreferencesSection />
              <SyncSection />
            </div>
          )}
          {activeTab === 'data' && (
            <div className="space-y-6">
              <BackupSection />
              <ImportSection onImported={refreshAfterReplacement} />
              <OrphanReviewSection accounts={accounts} onRelinked={refreshAfterReplacement} />
            </div>
          )}
          {activeTab === 'applock' && (
            <AppLockSection />
          )}
        </div>
      </div>

      {/* Mobile: hub-and-spoke directory */}
      <div className="space-y-6 md:hidden">
        <div>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            App Management
          </h2>
          <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)]">
            <HubLink onClick={() => setMobilePage('accounts')} icon={CreditCardIcon}>Accounts &amp; Balances</HubLink>
            <HubLink onClick={() => setMobilePage('categories')} icon={TagIcon}>Category Mapping</HubLink>
            <HubLink onClick={() => setMobilePage('stocks')} icon={TrendingUpIcon}>Stock Tickers</HubLink>
          </div>
        </div>
        <div>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Data Utilities
          </h2>
          <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)]">
            <HubLink onClick={() => setMobilePage('preferences')} icon={CloudIcon}>Preferences &amp; Cloud Sync</HubLink>
            <HubLink onClick={() => setMobilePage('data')} icon={CircleStackIcon}>Import / Export Data</HubLink>
            <HubLink onClick={() => setMobilePage('applock')} icon={LockClosedIcon}>App Lock</HubLink>
          </div>
        </div>
      </div>
    </>
  );

  return (
    <div className="flex min-h-screen flex-col bg-[var(--surface-canvas)]">
      <Header title="Settings" />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        {content}
      </main>
    </div>
  );
}

// ── Layout sub-components ────────────────────────────────────

function SidebarTab({ active, onClick, icon: Icon, children }: { active: boolean; onClick: () => void; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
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
      onClick={onClick}
      className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-subtle)] active:bg-[var(--surface-subtle)]"
    >
      <span className="flex items-center gap-2">
        <Icon className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
        <span>{children}</span>
      </span>
      <svg className="h-4 w-4 text-[var(--ink-muted)]" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
      </svg>
    </button>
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
}: {
  values: Record<string, string>;
  onPatch: (patch: Record<string, string>) => void;
}) {
  const accountType = (values.accountType as AccountType) || 'cash';
  const accountClass = getAccountClassForType(accountType);
  const liability = accountClass === 'liability';
  const custodial = !liability && accountType === 'custodial';

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Input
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
        type="number"
        step="any"
        value={values.startingBalance ?? '0'}
        onChange={(e) => onPatch({ startingBalance: e.target.value })}
        placeholder={liability ? '0.00' : undefined}
        aria-label={liability ? 'Starting Amount Owed (₱)' : 'Starting balance'}
        leading={<span>₱</span>}
      />
      {!liability && !custodial && (
        <label className="flex items-center gap-2 self-end pb-2 text-sm text-[var(--ink-secondary)] transition-colors hover:text-[var(--ink-primary)]">
          <input
            type="checkbox"
            checked={(values.includeInSpendable ?? 'true') === 'true'}
            onChange={(e) =>
              onPatch({ includeInSpendable: e.target.checked ? 'true' : 'false' })
            }
            className="rounded border-[var(--border-hairline)] text-[var(--accent-text)] focus:ring-[var(--accent-ring)]"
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
            type="number"
            step="any"
            min="0"
            value={values.creditLimit ?? ''}
            onChange={(e) => onPatch({ creditLimit: e.target.value })}
            placeholder="Optional"
            aria-label="Credit Limit (₱)"
            leading={<span>₱</span>}
          />
          <Input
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
        type="text"
        value={values.rollupGroup ?? ''}
        onChange={(e) => onPatch({ rollupGroup: e.target.value })}
        placeholder="e.g. BPI 1145 total"
        aria-label="Rollup Group"
      />
    </div>
  );
}

interface AccountsSectionProps {
  accounts: Account[];
  onAdd: (account: Omit<Account, 'id' | 'createdAt' | 'updatedAt'>) => Promise<string>;
  onUpdate: (account: Partial<Account> & Pick<Account, 'id'>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onMoveTo: (id: string, targetIndex: number) => Promise<void>;
}

function AccountsSection({ accounts, onAdd, onUpdate, onDelete, onMoveTo }: AccountsSectionProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addMode, setAddMode] = useState(false);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [deleteWarning, setDeleteWarning] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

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
    try {
      await onDelete(account.id);
    } catch {
      setDeleteWarning('Failed to delete account.');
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
      <div className="hidden md:block overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-xs uppercase text-[var(--ink-muted)]">
              <th scope="col" className="w-6 pr-1" />
              <th scope="col" className="py-2 pr-4 font-medium">Name</th>
              <th scope="col" className="py-2 px-2 text-right font-medium">Starting Balance</th>
              <th scope="col" className="py-2 pl-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((account) => {
              const meta = normalizeAccountMetadata(account);
              const liability = isLiabilityAccount(meta);
              const typeLabel = ACCOUNT_TYPE_LABELS[meta.accountType];
              const startingDisplay = liability
                ? toDisplayLiabilityBalance(account.startingBalance ?? 0)
                : null;
              const startingBalanceDisplay =
                startingDisplay !== null
                  ? startingDisplay.isOverpayment
                    ? `Credit: ${formatCurrency(startingDisplay.overpaymentAmount)}`
                    : `Owed: ${formatCurrency(startingDisplay.amountOwed)}`
                  : formatCurrency(account.startingBalance ?? 0);

              return editingId === account.id ? (
                <tr key={account.id} className="border-b border-[var(--border-hairline)]">
                  <td colSpan={4} className="py-3">
                    <AccountFormFields values={editValues} onPatch={patchEditValues} />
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
                  <td className="w-6 pr-1 text-[var(--ink-muted)]">
                    <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M8 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 22a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z" />
                    </svg>
                  </td>
                  <td className="py-2 pr-4 font-medium">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{account.name}</span>
                      <span className="rounded-full bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-secondary)]">
                        {typeLabel}
                      </span>
                      {meta.rollupGroup && (
                        <span
                          title={`Rollup Group: ${meta.rollupGroup}`}
                          className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-text)]"
                        >
                          {meta.rollupGroup}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums">
                    {startingDisplay?.isOverpayment ? (
                      <span className="inline-flex rounded-full bg-[var(--semantic-positive-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--semantic-positive)]">
                        {startingBalanceDisplay}
                      </span>
                    ) : (
                      startingBalanceDisplay
                    )}
                  </td>
                  <td className="py-2 pl-2 text-right">
                    <div className="flex justify-end gap-0.5">
                      <Button variant="ghost" size="sm" onClick={() => startEdit(account)}>Edit</Button>
                      <Button variant="ghost" size="sm" onClick={() => handleDelete(account)}>Del</Button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {addMode && (
              <tr className="border-b border-[var(--border-hairline)]">
                <td colSpan={4} className="py-3">
                  <AccountFormFields values={editValues} onPatch={patchEditValues} />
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
      <div className="block md:hidden space-y-2">
        {accounts.length === 0 && !addMode && (
          <p className="py-4 text-center text-sm text-[var(--ink-muted)]">No accounts configured.</p>
        )}
        {accounts.map((account) => {
          const meta = normalizeAccountMetadata(account);
          const liability = isLiabilityAccount(meta);
          const typeLabel = ACCOUNT_TYPE_LABELS[meta.accountType];
          const startingDisplay = liability
            ? toDisplayLiabilityBalance(account.startingBalance ?? 0)
            : null;
          const startingBalanceDisplay =
            startingDisplay !== null
              ? startingDisplay.isOverpayment
                ? `Credit: ${formatCurrency(startingDisplay.overpaymentAmount)}`
                : `Owed: ${formatCurrency(startingDisplay.amountOwed)}`
              : formatCurrency(account.startingBalance ?? 0);

          return editingId === account.id ? (
            <div key={account.id} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3">
              <AccountFormFields values={editValues} onPatch={patchEditValues} />
              <div className="mt-2 flex justify-end gap-2">
                <Button variant="primary" size="sm" onClick={handleSaveEdit}>Save</Button>
                <Button variant="ghost" size="sm" onClick={cancelEdit}>Cancel</Button>
              </div>
            </div>
          ) : (
            <div key={account.id} className="flex items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3">
              <div className="flex items-center gap-2 min-w-0">
                <svg className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M8 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 22a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z" />
                </svg>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="truncate font-medium text-[var(--ink-primary)]">{account.name}</span>
                    <span className="rounded-full bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-secondary)]">
                      {typeLabel}
                    </span>
                    {meta.rollupGroup && (
                      <span
                        title={`Rollup Group: ${meta.rollupGroup}`}
                        className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-text)]"
                      >
                        {meta.rollupGroup}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--ink-muted)]">
                    {startingDisplay?.isOverpayment ? (
                      <span className="inline-flex rounded-full bg-[var(--semantic-positive-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--semantic-positive)]">
                        {startingBalanceDisplay}
                      </span>
                    ) : (
                      <>
                        {liability ? '' : 'Starting: '}
                        {startingBalanceDisplay}
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => startEdit(account)}
                  className="rounded-lg p-2 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--accent-text)]"
                  aria-label={`Edit ${account.name}`}
                >
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(account)}
                  className="rounded-lg p-2 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--semantic-danger)]"
                  aria-label={`Delete ${account.name}`}
                >
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
                  </svg>
                </button>
              </div>
            </div>
          );
        })}
        {addMode && (
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3">
            <AccountFormFields values={editValues} onPatch={patchEditValues} />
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
    try {
      await onDelete(cat.id);
    } catch {
      setDeleteWarning('Failed to delete category.');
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
            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-xs uppercase text-[var(--ink-muted)]">
                    <th scope="col" className="w-6 pr-1" />
                    <th scope="col" className="py-2 pr-4 font-medium">Name</th>
                    <th scope="col" className="py-2 pl-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((cat) =>
                    editingId === cat.id ? (
                      <tr key={cat.id} className="border-b border-[var(--border-hairline)]">
                        <td className="w-6 pr-1" />
                        <td className="py-2 pr-4">
                          <Input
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
                        <td className="w-6 pr-1 text-[var(--ink-muted)]">
                          <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
                            <path d="M8 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 22a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z" />
                          </svg>
                        </td>
                        <td className="py-2 pr-4 font-medium">
                          {cat.name}
                          {cat.hasDestinationAccount && (
                            <span className="ml-2 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-text)]">
                              → To
                            </span>
                          )}
                        </td>
                        <td className="py-2 pl-2 text-right">
                          <div className="flex justify-end gap-0.5">
                            <Button variant="ghost" size="sm" onClick={() => startEdit(cat)}>Edit</Button>
                            <Button variant="ghost" size="sm" onClick={() => handleDelete(cat)}>Del</Button>
                          </div>
                        </td>
                      </tr>
                    )
                  )}
                  {isAdding && (
                    <tr className="border-b border-[var(--border-hairline)]">
                      <td className="w-6 pr-1" />
                      <td className="py-2 pr-4">
                        <Input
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
            <div className="block md:hidden space-y-2">
              {filtered.length === 0 && !isAdding && (
                <p className="py-3 text-center text-sm text-[var(--ink-muted)]">
                  No {label.toLowerCase()} categories.
                </p>
              )}
              {filtered.map((cat) =>
                editingId === cat.id ? (
                  <div key={cat.id} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3">
                    <Input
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
                  <div key={cat.id} className="flex items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <svg className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M8 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 22a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z" />
                      </svg>
                      <span className="truncate font-medium text-[var(--ink-primary)]">{cat.name}</span>
                      {cat.hasDestinationAccount && (
                        <span className="ml-1 shrink-0 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-text)]">
                          → To
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => startEdit(cat)}
                        className="rounded-lg p-2 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--accent-text)]"
                        aria-label={`Edit ${cat.name}`}
                      >
                        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(cat)}
                        className="rounded-lg p-2 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--semantic-danger)]"
                        aria-label={`Delete ${cat.name}`}
                      >
                        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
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
              className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] sm:flex-none ${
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
  const { isScopeVerified } = useTransactionContext();
  const [msg, setMsg] = useState<string | null>(null);
  const [autoBackupTs, setAutoBackupTs] = useState<string | null>(null);

  // Ownership must be proven before cached records are exported, replaced, or
  // restored: an unverified scope may be another account's retained cache.
  const requireVerifiedScope = (): boolean => {
    if (isScopeVerified) return true;
    setMsg('Local data is locked to another account.');
    return false;
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAutoBackupTs(getAutoBackup()?.timestamp ?? null);
  }, []);

  const handleRestoreAutoBackup = async () => {
    if (!requireVerifiedScope()) return;
    if (!window.confirm('Restore auto-backup? This will replace all current data.')) return;
    try {
      const ab = getAutoBackup();
      if (!ab) { setMsg('No auto-backup found.'); return; }
      await importAllData(ab.backup);
      setMsg('Auto-backup restored. Reload to see changes.');
    } catch {
      setMsg('Restore failed.');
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

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!requireVerifiedScope()) {
      e.target.value = '';
      return;
    }
    if (!window.confirm('Import will REPLACE all current data. Are you sure?')) {
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      const backup = JSON.parse(text) as Parameters<typeof importAllData>[0];
      if (!backup.version || !backup.data) throw new Error('Invalid backup file');
      await importAllData(backup);
      setMsg('Data imported. Reload the page to see changes.');
    } catch {
      setMsg('Import failed — check file format.');
    }
    e.target.value = '';
  };

  return (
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
  );
}

// ============================================================
// CSV Import Section
// ============================================================

function replacementConflictMessage(marker: DatasetReplacementMarker): string {
  const condition = marker.remoteGeneration !== null && marker.remoteGeneration > marker.generation
    ? 'The cloud dataset was replaced by another device.'
    : 'Cloud records conflict with local edits.';
  return `${condition}${marker.lastError ? ` ${marker.lastError}` : ''}`;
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
      return `Saved locally. Cloud replacement is blocked${marker.lastError ? `: ${marker.lastError}` : ''}. Retry from Cloud Sync.`;
    case 'conflict':
      return `Saved locally. ${replacementConflictMessage(marker)}`;
  }
}

function ImportSection({ onImported }: { onImported: () => Promise<void> }) {
  const { state: authState, user } = useAuth();
  const [csvText, setCsvText] = useState('');
  const [parsed, setParsed] = useState<ParsedCsv | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [marker, setMarker] = useState<DatasetReplacementMarker | null>(null);
  const [showMobileInput, setShowMobileInput] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const ownerId = user?.id ?? LOCAL_DATASET_OWNER;
  const cloudEnabled = authState !== 'disabled';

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

  const forceCloudReplacement = async () => {
    setMsg('Replacing cloud data with this snapshot…');
    try {
      await resolveReplacementConflict(ownerId);
      await backgroundSync();
    } catch {
      // marker stays in conflict/failed state for another attempt
    }
    const next = await refreshMarker();
    setMsg(replacementStatusMessage(next, cloudEnabled));
    await onImported();
  };

  const handleImport = async () => {
    if (!parsed || parsed.transactions.length === 0) return;
    if (!window.confirm('Import will REPLACE all current data. Are you sure?')) return;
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
    }
  };

  const handleCancel = () => {
    setCsvText('');
    setParsed(null);
    setMsg(null);
  };

  return (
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
          onClick={() => setShowMobileInput((v) => !v)}
          className="mb-3 flex w-full items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2.5 text-sm text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)]"
        >
          <span>{showMobileInput ? '− Hide CSV input' : '+ Tap to paste raw CSV text'}</span>
          <svg className={`h-4 w-4 transition-transform ${showMobileInput ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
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
        <div className="mb-3 rounded-lg border border-[var(--semantic-warning)] bg-[var(--semantic-warning-soft)] p-3 text-sm text-[var(--semantic-warning)]">
          <p>
            The last import is saved on this device, but the cloud replacement is
            blocked{marker.lastError ? `: ${marker.lastError}` : '.'}
          </p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={retryCloudReplacement}>
            Retry cloud replacement
          </Button>
        </div>
      )}

      {marker?.status === 'conflict' && (
        <div className="mb-3 rounded-lg border border-[var(--semantic-danger)] bg-[var(--semantic-danger-soft)] p-3 text-sm text-[var(--semantic-danger)]">
          <p>
            {replacementConflictMessage(marker)} Replace the entire cloud dataset
            with this local snapshot only if it is the copy you want to keep.
          </p>
          <Button variant="danger" size="sm" className="mt-2" onClick={forceCloudReplacement}>
            Replace cloud data with this snapshot
          </Button>
        </div>
      )}

      <CsvImportPreview
        parsed={parsed}
        onImport={handleImport}
        onCancel={handleCancel}
        isImporting={isImporting}
      />
    </section>
  );
}

// ============================================================
// Sync Section
// ============================================================

function SyncSection() {
  const { state: authState, user } = useAuth();
  const userId = user?.id ?? null;
  const mountedRef = useRef(true);
  const summaryRequestIdRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const router = useRouter();
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [summaryState, setSummaryState] = useState<{
    userId: string;
    blocked: number;
    manual: number;
    ownership: number;
  } | null>(null);
  const activeSummary = userId && summaryState?.userId === userId ? summaryState : null;
  const blockedCount = activeSummary?.blocked ?? 0;
  const manualCount = activeSummary?.manual ?? 0;
  const ownershipCount = activeSummary?.ownership ?? 0;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const refresh = () => {
      const reqId = ++summaryRequestIdRef.current;
      getSyncFailureSummary(userId).then(
        (summary) => {
          if (!cancelled && mountedRef.current && summaryRequestIdRef.current === reqId) {
            setSummaryState({
              userId,
              blocked: summary.blocked,
              manual: summary.manual,
              ownership: summary.ownership,
            });
          }
        },
        () => {
          if (!cancelled && mountedRef.current && summaryRequestIdRef.current === reqId) {
            setSummaryState({ userId, blocked: 0, manual: 0, ownership: 0 });
          }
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
  }, [userId]);

  /**
   * An empty queue is not a finished sync: a pending, failed, or conflicting
   * dataset replacement still leaves cloud state unresolved.
   */
  const replacementBlocker = async (): Promise<string | null> => {
    if (!user) return null;
    const marker = await getDatasetReplacementMarker(user.id);
    if (!marker) return null;
    if (marker.status === 'conflict') {
      return 'Cloud replacement conflict — review it below.';
    }
    if (marker.status === 'failed') {
      return marker.lastError
        ? `Cloud replacement is blocked: ${marker.lastError}`
        : 'Cloud replacement is blocked.';
    }
    if (marker.status === 'pending') return 'Cloud replacement is still pending.';
    return null;
  };
  const [lastSync, setLastSync] = useState<string | null>(() => {
    const stored = localStorage.getItem('last_sync_time');
    return stored ? formatSyncTime(Number(stored)) : null;
  });

  if (authState !== 'authenticated') return null;

  const handleSync = async () => {
    setIsSyncing(true);
    setSyncMsg(null);
    try {
      await backgroundSync();
      const remaining = await getSyncQueueCount();
      if (remaining === 0) {
        const blocker = await replacementBlocker();
        if (blocker) {
          setSyncMsg(blocker);
          return;
        }
        const now = Date.now();
        localStorage.setItem('last_sync_time', String(now));
        setLastSync(formatSyncTime(now));
        setSyncMsg('Synced!');
      } else {
        setSyncMsg(`${remaining} entr${remaining === 1 ? 'y' : 'ies'} couldn't be synced — check connection.`);
      }
    } catch {
      setSyncMsg('Sync failed — check connection.');
    } finally {
      setIsSyncing(false);
      router.refresh();
    }
  };

  const handleRetryPaused = async () => {
    if (!user) return;
    setIsSyncing(true);
    setSyncMsg(null);
    try {
      const resumed = await retryPausedEntries(user.id);
      if (resumed === 0) {
        setSyncMsg('No paused uploads.');
        return;
      }
      setSyncMsg(`Retrying ${resumed} paused upload${resumed === 1 ? '' : 's'}…`);
      await backgroundSync();
      const remaining = await getSyncQueueCount();
      if (remaining === 0) {
        setSyncMsg((await replacementBlocker()) ?? 'Paused work synced.');
      } else {
        setSyncMsg(`${remaining} entr${remaining === 1 ? 'y' : 'ies'} still queued.`);
      }
    } catch {
      setSyncMsg('Retry failed — check connection.');
    } finally {
      setIsSyncing(false);
      router.refresh();
    }
  };

  const handleResolveBlocked = async () => {
    if (!userId) return;
    const activeUserId = userId;
    if (!window.confirm(
      `Re-apply ${blockedCount} blocked local edit${blockedCount === 1 ? '' : 's'} on top of the current cloud row? ` +
      'The cloud version is replaced by your local version.',
    )) return;
    setIsSyncing(true);
    setSyncMsg(null);
    try {
      const resolved = await resolveRevisionBlockedUploads(activeUserId);
      if (!mountedRef.current) return;
      setSyncMsg(
        resolved > 0
          ? `Re-queued ${resolved} blocked upload${resolved === 1 ? '' : 's'}.`
          : 'No blocked uploads can be resolved automatically.',
      );
      if (resolved > 0) {
        await backgroundSync();
      }
      const reqId = ++summaryRequestIdRef.current;
      const summary = await getSyncFailureSummary(activeUserId);
      if (mountedRef.current && summaryRequestIdRef.current === reqId) {
        setSummaryState({
          userId: activeUserId,
          blocked: summary.blocked,
          manual: summary.manual,
          ownership: summary.ownership,
        });
      }
    } catch {
      if (mountedRef.current) {
        setSyncMsg('Could not resolve blocked uploads.');
      }
    } finally {
      if (mountedRef.current) {
        setIsSyncing(false);
        router.refresh();
      }
    }
  };

  const handleDiscardManual = async () => {
    if (!userId) return;
    const activeUserId = userId;
    if (!window.confirm(
      `Discard ${manualCount} upload${manualCount === 1 ? '' : 's'} that need manual reconciliation? ` +
      'This removes their local queue payloads without changing the cloud. ' +
      'Export a backup first if you need to keep them.',
    )) return;
    setIsSyncing(true);
    setSyncMsg(null);
    try {
      const discarded = await discardManualBlockedUploads(activeUserId);
      const reqId = ++summaryRequestIdRef.current;
      const summary = await getSyncFailureSummary(activeUserId);
      if (!mountedRef.current) return;
      if (summaryRequestIdRef.current === reqId) {
        setSummaryState({
          userId: activeUserId,
          blocked: summary.blocked,
          manual: summary.manual,
          ownership: summary.ownership,
        });
      }
      setSyncMsg(
        discarded > 0
          ? `Discarded ${discarded} manual upload${discarded === 1 ? '' : 's'}.`
          : 'No manual uploads were discarded.',
      );
    } catch {
      if (mountedRef.current) {
        setSyncMsg('Could not discard manual uploads.');
      }
    } finally {
      if (mountedRef.current) {
        setIsSyncing(false);
        router.refresh();
      }
    }
  };

  const handleResync = async () => {
    if (!window.confirm('Re-enqueue all local data for sync? This will clear the current sync queue and push everything again.')) return;
    setIsSyncing(true);
    setSyncMsg('Re-enqueuing all data…');
    try {
      await resyncAll();
      setSyncMsg('Queue rebuilt. Syncing…');
      await backgroundSync();
      const remaining = await getSyncQueueCount();
      if (remaining === 0) {
        const blocker = await replacementBlocker();
        if (blocker) {
          setSyncMsg(blocker);
          return;
        }
        const now = Date.now();
        localStorage.setItem('last_sync_time', String(now));
        setLastSync(formatSyncTime(now));
        setSyncMsg('All data synced!');
      } else {
        setSyncMsg(`Synced — ${remaining} entries still pending. Try again.`);
      }
    } catch {
      setSyncMsg('Re-sync failed — check connection.');
    } finally {
      setIsSyncing(false);
      router.refresh();
    }
  };

  return (
    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm sm:p-6">
      <h2 className="mb-3 text-sm font-semibold text-[var(--ink-primary)]">
        Cloud Sync
      </h2>
      <p className="mb-4 text-sm text-[var(--ink-muted)]">
        Push local changes to the cloud and pull the latest data.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" size="sm" onClick={handleSync} disabled={isSyncing}>
          {isSyncing ? 'Syncing…' : 'Sync now'}
        </Button>
        <Button variant="ghost" size="sm" onClick={handleRetryPaused} disabled={isSyncing}>
          Retry paused uploads
        </Button>
        {blockedCount > 0 && (
          <Button variant="ghost" size="sm" onClick={handleResolveBlocked} disabled={isSyncing}>
            Resolve {blockedCount} blocked
          </Button>
        )}
        {manualCount > 0 && (
          <>
            <span className="text-xs font-medium text-[var(--semantic-warning)]">
              {manualCount} upload{manualCount === 1 ? '' : 's'} need manual reconciliation
              and will not retry.
            </span>
            <Button variant="ghost" size="sm" onClick={handleDiscardManual} disabled={isSyncing}>
              Discard {manualCount} manual
            </Button>
          </>
        )}
        {ownershipCount > 0 && (
          <span className="text-xs font-medium text-[var(--semantic-warning)]">
            {ownershipCount} upload{ownershipCount === 1 ? '' : 's'} belong to another account
            and need that account to sync.
          </span>
        )}
        <Button variant="ghost" size="sm" onClick={handleResync} disabled={isSyncing}
          className="text-[var(--semantic-danger)] hover:text-[var(--semantic-danger)]">
          Re-sync all
        </Button>
        {lastSync && (
          <span className="text-xs text-[var(--ink-muted)]">
            Last sync: {lastSync}
          </span>
        )}
      </div>
      {syncMsg && (
        <p role="status" aria-live="polite" className="mt-3 text-sm text-[var(--ink-secondary)]">
          {syncMsg}
        </p>
      )}
    </section>
  );
}

function formatSyncTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);

  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;

  const hours = d.getHours().toString().padStart(2, '0');
  const mins = d.getMinutes().toString().padStart(2, '0');
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `today at ${hours}:${mins}`;

  const month = (d.getMonth() + 1).toString().padStart(2, '0');
  const day = d.getDate().toString().padStart(2, '0');
  return `${month}/${day} ${hours}:${mins}`;
}

// ============================================================
// Data Repair Section
// ============================================================

function OrphanReviewSection({
  accounts,
  onRelinked,
}: {
  accounts: Account[];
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
                    In {formatCurrency(group.inflow)} · Out {formatCurrency(group.outflow)}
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
                        <span className="tabular-nums text-[var(--ink-primary)]">
                          {formatCurrency(tx.amount)}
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
                      <p className="mt-0.5 break-all text-[10px] text-[var(--ink-muted)]">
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
