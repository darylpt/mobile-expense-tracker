'use client';

// ============================================================
// Accounts Hub Page
//
// Unified destination for:
//   - Accounts (default): Per-account monthly cards with links
//     to static-export Passbook Detail (/accounts/detail/?id=...)
//   - Reconcile: Inline reconciliation workspace & Cash
//     denominations + link to /available-balance
//   - Stocks: Embedded PortfolioSummaryCard + link to /stocks
//
// URL query `?tab=accounts|reconcile|stocks` is read inside
// <Suspense> for Next.js static export compatibility.
// ============================================================

import React, {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useDialogBehavior } from '@/hooks/useDialogBehavior';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Header } from '@/components/layout/Header';
import { ReconcileDrawer } from '@/components/accounts/ReconcileDrawer';
import { PortfolioSummaryCard } from '@/components/summary/PortfolioSummaryCard';
import { useTransactions } from '@/hooks/useTransactions';
import { useTransactionContext } from '@/context/TransactionContext';
import { useAuth } from '@/context/AuthContext';
import { useQuickAdd } from '@/context/QuickAddContext';
import { useStocks } from '@/hooks/useStocks';
import { getAuthGeneration } from '@/lib/auth-scope';
import {
  getAllDividends,
  getAllStockTransactions,
  getBalanceSnapshots,
} from '@/lib/idb';
import { computeHoldings, type HoldingsResult } from '@/lib/holdings';
import {
  calculateExpectedBalances,
  calculateReconciliationDiff,
  isCashAccount,
} from '@/lib/reconciliation';
import { formatSignedPhp } from '@/lib/money';
import { getRovingTabTarget } from '@/lib/roving-tablist';
import {
  ACCOUNT_TYPE_LABELS,
  isArchivedAccount,
  isCustodialAccount,
  isLiabilityAccount,
  isSavingsOrGoalAccount,
  normalizeAccountMetadata,
} from '@/lib/account-types';
import { toDisplayLiabilityBalance } from '@/lib/passbook';
import { getPayLiabilityLabel } from '@/lib/account-labels';
import { getTransferCategoryName } from '@/lib/pay-prefill';
import {
  formatMonthYear,
  getNextMonthYear,
  getPreviousMonthYear,
  getToday,
} from '@/lib/utils';
import type { Account } from '@/types';

type AccountsTab = 'accounts' | 'reconcile' | 'stocks';
const ACCOUNTS_TAB_ORDER: readonly AccountsTab[] = ['accounts', 'reconcile', 'stocks'];

type SnapshotMap = Awaited<ReturnType<typeof getBalanceSnapshots>>;

interface HubScopeToken {
  readonly kind: 'accounts-hub-scope';
}

interface HubAuxiliaryBucket {
  readonly key: string;
  readonly token: HubScopeToken;
  readonly snapshots: SnapshotMap;
  readonly holdings: HoldingsResult | null;
  readonly stocksLoaded: boolean;
}

function parseTabParam(raw: string | null): AccountsTab {
  if (raw === 'reconcile' || raw === 'stocks') return raw;
  return 'accounts';
}

function isScopeCurrent(
  token: HubScopeToken,
  generation: number,
  liveToken: HubScopeToken
): boolean {
  return getAuthGeneration() === generation && liveToken === token;
}

const RECONCILE_MOBILE_QUERY = '(max-width: 1023px)';

function subscribeReconcileMobile(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const query = window.matchMedia(RECONCILE_MOBILE_QUERY);
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }
  if (typeof query.addListener === 'function') {
    query.addListener(onChange);
    return () => query.removeListener(onChange);
  }
  return () => undefined;
}

function getReconcileMobileSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(RECONCILE_MOBILE_QUERY).matches;
}

function getReconcileMobileServerSnapshot(): boolean {
  return false;
}

function MobileReconcileSheet({
  account,
  date,
  onClose,
  onSaved,
}: {
  account: Account;
  date: string;
  onClose: () => void;
  onSaved: (value: number) => void;
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useDialogBehavior(containerRef, {
    isOpen: true,
    onClose,
    initialFocusRef: headingRef,
  });
  useEffect(() => {
    const heading = headingRef.current;
    if (!heading) return;
    if (typeof heading.scrollIntoView === 'function') {
      const reducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      heading.scrollIntoView({
        block: 'start',
        inline: 'nearest',
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    }
  }, [account.id]);
  return (
    <div
      data-testid="reconcile-mobile-backdrop"
      className="fixed inset-0 z-50 cursor-default bg-black/50 backdrop-blur-[2px] lg:hidden"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Reconcile ${account.name}`}
        tabIndex={-1}
        className="fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] overflow-y-auto overscroll-contain rounded-t-2xl bg-[var(--surface-canvas)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl focus:outline-none"
      >
        <ReconcileDrawer
          account={account}
          initialDate={date}
          onClose={onClose}
          onSaved={onSaved}
          headingRef={headingRef}
        />
      </div>
    </div>
  );
}

function AccountsLoadingFallback() {
  return (
    <div className="space-y-4">
      <div className="h-10 w-72 animate-pulse rounded-lg bg-[var(--surface-subtle)]" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((n) => (
          <div key={n} className="passbook-card h-44 animate-pulse p-5" />
        ))}
      </div>
    </div>
  );
}

interface AccountCardRow {
  accountId: string;
  accountName: string;
  startingBalance: number;
  inflow: number;
  outflow: number;
  endingBalance: number;
}

function AccountCard({
  account,
  row,
  hideAmounts,
  onQuickAdd,
  onPayCard,
}: {
  account: Account;
  row: AccountCardRow;
  hideAmounts: boolean;
  onQuickAdd: (account: Account) => void;
  onPayCard: (account: Account) => void;
}) {
  const meta = normalizeAccountMetadata(account);
  const liability = isLiabilityAccount(meta);
  const archived = isArchivedAccount(account);
  const custodial = isCustodialAccount(meta);
  const display = toDisplayLiabilityBalance(row.endingBalance);
  const isCash = isCashAccount(account);
  const typeLabel = account.accountType ? ACCOUNT_TYPE_LABELS[account.accountType] : null;
  const detailHref = `/accounts/detail/?id=${encodeURIComponent(account.id)}`;
  const reconcileHref = `/accounts/detail/?id=${encodeURIComponent(account.id)}&reconcile=1`;

  const creditLimit = meta.creditLimit;
  const utilizationPct =
    liability && creditLimit !== null && creditLimit > 0
      ? (display.amountOwed / creditLimit) * 100
      : null;

  return (
    <article className="passbook-card flex flex-col justify-between transition-colors hover:border-[var(--accent-primary)]/40">
      {/* Clickable Card Body -> Account Passbook Detail */}
      <Link
        href={detailHref}
        className="block rounded-t-2xl p-4 pb-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-ring)]"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="truncate text-sm font-bold text-[var(--ink-primary)]">
                {account.name}
              </h3>
              {(typeLabel || isCash) && (
                <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ink-secondary)]">
                  {typeLabel ?? 'Cash'}
                </span>
              )}
              {custodial && (
                <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ink-secondary)]">
                  Excluded from Spendable
                </span>
              )}
              {liability && meta.paymentDueDay !== null && (
                <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ink-secondary)]">
                  Due day {meta.paymentDueDay}
                </span>
              )}
              {liability && meta.statementDay !== null && (
                <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                  Statement day {meta.statementDay}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
              {liability ? 'Amount Owed' : 'Ending balance'}
            </p>
          </div>
          <span
            className={`shrink-0 text-lg font-bold tabular-money ${
              liability
                ? 'text-[var(--ink-primary)]'
                : row.endingBalance < 0
                  ? 'text-[var(--semantic-danger)]'
                  : 'text-[var(--ink-primary)]'
            }`}
          >
            {liability
              ? formatSignedPhp(display.amountOwed, { hideAmounts })
              : formatSignedPhp(row.endingBalance, { hideAmounts })}
          </span>
        </div>

        {liability && display.isOverpayment && (
          <div className="mt-2">
            <span className="inline-flex rounded-full bg-semantic-positive-soft px-2 py-0.5 text-xs font-semibold text-semantic-positive">
              Credit balance {formatSignedPhp(display.overpaymentAmount, { hideAmounts })}
            </span>
          </div>
        )}

        {utilizationPct !== null && creditLimit !== null && (
          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between text-xs text-[var(--ink-muted)]">
              <span>Utilization</span>
              <span
                className={`tabular-money font-semibold ${
                  utilizationPct >= 80
                    ? 'text-[var(--semantic-danger)]'
                    : utilizationPct >= 50
                      ? 'text-[var(--semantic-warning)]'
                      : 'text-[var(--ink-secondary)]'
                }`}
              >
                {Math.round(utilizationPct)}% of {formatSignedPhp(creditLimit, { hideAmounts })}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label={`${account.name} credit utilization`}
              aria-valuemin={0}
              aria-valuemax={Math.max(100, Math.ceil(utilizationPct))}
              aria-valuenow={Math.max(0, Math.round(utilizationPct))}
              aria-valuetext={`${Math.max(0, Math.round(utilizationPct))}% used`}
              className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]"
            >
              <div
                className={`h-full rounded-full ${
                  utilizationPct >= 80
                    ? 'bg-[var(--semantic-danger)]'
                    : utilizationPct >= 50
                      ? 'bg-[var(--semantic-warning)]'
                      : 'bg-[var(--ink-secondary)]'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, utilizationPct))}%` }}
              />
            </div>
          </div>
        )}

        {/* Starting / Inflow / Outflow grid */}
        <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-[var(--border-hairline)] pt-3 text-xs">
          {liability ? (
            <>
              <div>
                <dt className="text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  Starting Owed
                </dt>
                <dd className="mt-0.5 font-semibold tabular-money text-[var(--ink-primary)]">
                  {formatSignedPhp(
                    toDisplayLiabilityBalance(row.startingBalance).amountOwed,
                    { hideAmounts }
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  Payments
                </dt>
                <dd className="mt-0.5 font-semibold tabular-money text-semantic-positive">
                  {formatSignedPhp(row.inflow, {
                    showPlus: row.inflow > 0,
                    hideAmounts,
                  })}
                </dd>
              </div>
              <div className="text-right">
                <dt className="text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  Charges
                </dt>
                <dd className="mt-0.5 font-semibold tabular-money text-[var(--ink-primary)]">
                  {formatSignedPhp(row.outflow, { hideAmounts })}
                </dd>
              </div>
            </>
          ) : (
            <>
              <div>
                <dt className="text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  Starting
                </dt>
                <dd
                  className={`mt-0.5 font-semibold tabular-money ${
                    row.startingBalance < 0
                      ? 'text-semantic-danger'
                      : 'text-[var(--ink-secondary)]'
                  }`}
                >
                  {formatSignedPhp(row.startingBalance, { hideAmounts })}
                </dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  Inflow
                </dt>
                <dd className="mt-0.5 font-semibold tabular-money text-semantic-positive">
                  {formatSignedPhp(row.inflow, {
                    showPlus: row.inflow > 0,
                    hideAmounts,
                  })}
                </dd>
              </div>
              <div className="text-right">
                <dt className="text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  Outflow
                </dt>
                <dd className="mt-0.5 font-semibold tabular-money text-[var(--ink-primary)]">
                  {formatSignedPhp(row.outflow, { hideAmounts })}
                </dd>
              </div>
            </>
          )}
        </dl>
      </Link>

      {/* Quick Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--surface-subtle)]/40 px-4 py-1.5 text-xs">
        <div className="flex items-center gap-1">
          <Link
            href={detailHref}
            className="inline-flex min-h-11 items-center rounded-md px-2 font-semibold text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          >
            Statement
          </Link>
          <Link
            href={reconcileHref}
            className="inline-flex min-h-11 items-center rounded-md px-2 font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          >
            Reconcile
          </Link>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {archived && (
            <span className="text-xs font-medium text-[var(--ink-muted)]">
              Archived — no new entries.
            </span>
          )}
          {liability && (
            <button
              type="button"
              onClick={() => onPayCard(account)}
              disabled={archived}
              className="inline-flex min-h-11 items-center gap-1 rounded-md bg-[var(--accent-primary)] px-3 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] disabled:opacity-100"
            >
              {getPayLiabilityLabel(account.accountType)}
            </button>
          )}
          <button
            type="button"
            onClick={() => onQuickAdd(account)}
            disabled={archived}
            className="inline-flex min-h-11 items-center gap-1 rounded-md bg-[var(--surface-card)] px-3 text-xs font-semibold text-[var(--ink-primary)] ring-1 ring-[var(--border-hairline)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-disabled)] disabled:text-[var(--ink-disabled)] disabled:opacity-100"
          >
            + Add
          </button>
        </div>
      </div>
    </article>
  );
}

function AccountGroupSection({
  title,
  description,
  accounts,
  balanceByAccountId,
  hideAmounts,
  onQuickAdd,
  onPayCard,
}: {
  title: string;
  description?: string;
  accounts: Account[];
  balanceByAccountId: Map<string, AccountCardRow>;
  hideAmounts: boolean;
  onQuickAdd: (account: Account) => void;
  onPayCard: (account: Account) => void;
}) {
  if (accounts.length === 0) return null;
  return (
    <section aria-label={title} className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-[var(--ink-primary)]">{title}</h2>
        {description && (
          <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">{description}</p>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {accounts.map((account) => {
          const row = balanceByAccountId.get(account.id) ?? {
            accountId: account.id,
            accountName: account.name,
            startingBalance: account.startingBalance,
            inflow: 0,
            outflow: 0,
            endingBalance: account.startingBalance,
          };
          return (
            <AccountCard
              key={account.id}
              account={account}
              row={row}
              hideAmounts={hideAmounts}
              onQuickAdd={onQuickAdd}
              onPayCard={onPayCard}
            />
          );
        })}
      </div>
    </section>
  );
}

function AccountsHubContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = parseTabParam(searchParams.get('tab'));

  const [tabSelection, setTabSelection] = useState<{
    sourceParam: AccountsTab;
    tab: AccountsTab;
  }>({ sourceParam: tabParam, tab: tabParam });

  const activeTab =
    tabSelection.sourceParam === tabParam ? tabSelection.tab : tabParam;

  const handleTabChange = useCallback(
    (nextTab: AccountsTab) => {
      setTabSelection({ sourceParam: tabParam, tab: nextTab });
      const href = nextTab === 'accounts' ? '/accounts' : `/accounts?tab=${nextTab}`;
      router.replace(href, { scroll: false });
    },
    [router, tabParam]
  );

  const handleTabKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, current: AccountsTab) => {
      const next = getRovingTabTarget(event.key, ACCOUNTS_TAB_ORDER, current);
      if (!next) return;
      event.preventDefault();
      handleTabChange(next);
      document.getElementById(`accounts-tab-${next}`)?.focus();
    },
    [handleTabChange]
  );

  const {
    accountBalances,
    monthYear,
    setMonthYear,
    isLoading,
    balanceSheet,
  } = useTransactions();
  const {
    accounts,
    transactions,
    categories,
    isScopeVerified,
    hideAmounts = false,
  } = useTransactionContext();
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const { openQuickAdd } = useQuickAdd();
  const { stocks, isLoading: stocksLoading } = useStocks();

  const userId = user?.id ?? '';
  const canReadLocalData =
    isScopeVerified &&
    (authState === 'disabled' ||
      (authState === 'authenticated' && userId !== ''));

  const scopeKey = `${authState}\u0000${userId}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [auxState, setAuxState] = useState<HubAuxiliaryBucket>(() => ({
    key: scopeKey,
    token: { kind: 'accounts-hub-scope' },
    snapshots: {},
    holdings: null,
    stocksLoaded: false,
  }));

  let aux = auxState;
  if (auxState.key !== scopeKey) {
    aux = {
      key: scopeKey,
      token: { kind: 'accounts-hub-scope' },
      snapshots: {},
      holdings: null,
      stocksLoaded: false,
    };
    setAuxState(aux);
  }

  const scopeToken = aux.token;
  const scopeTokenRef = useRef(scopeToken);
  useLayoutEffect(() => {
    scopeTokenRef.current = scopeToken;
  }, [scopeToken]);

  const [reconcileDate, setReconcileDate] = useState<string>(() => getToday());
  const [selectedReconcileId, setSelectedReconcileId] = useState<string | null>(null);
  const isMobileReconcile = useSyncExternalStore(
    subscribeReconcileMobile,
    getReconcileMobileSnapshot,
    getReconcileMobileServerSnapshot,
  );

  // Load saved balance snapshots when Reconcile tab is active (fenced by scope)
  const refreshSnapshots = useCallback(() => {
    if (!canReadLocalData) return;
    const token = scopeToken;
    const generation = authGeneration;

    getBalanceSnapshots()
      .then((snaps) => {
        if (!isScopeCurrent(token, generation, scopeTokenRef.current)) return;
        setAuxState((prev) =>
          prev.token === token ? { ...prev, snapshots: snaps } : prev
        );
      })
      .catch(() => {});
  }, [canReadLocalData, scopeToken, authGeneration]);

  useEffect(() => {
    if (!canReadLocalData || activeTab !== 'reconcile') return;
    refreshSnapshots();
  }, [canReadLocalData, activeTab, refreshSnapshots]);

  // Load stock holdings summary when Stocks tab is active (fenced by scope)
  useEffect(() => {
    if (!canReadLocalData || activeTab !== 'stocks' || stocksLoading) return;

    const token = scopeToken;
    const generation = authGeneration;
    let cancelled = false;
    const isCurrent = () =>
      !cancelled &&
      canReadLocalData &&
      isScopeCurrent(token, generation, scopeTokenRef.current);

    Promise.all([getAllStockTransactions(), getAllDividends()])
      .then(([stockTxs, dividends]) => {
        if (!isCurrent()) return;
        const computed = computeHoldings(stocks, stockTxs, dividends);
        setAuxState((prev) =>
          prev.token === token
            ? { ...prev, holdings: computed, stocksLoaded: true }
            : prev
        );
      })
      .catch(() => {
        if (!isCurrent()) return;
        setAuxState((prev) =>
          prev.token === token ? { ...prev, stocksLoaded: true } : prev
        );
      });

    return () => {
      cancelled = true;
    };
  }, [canReadLocalData, activeTab, stocksLoading, stocks, scopeToken, authGeneration]);

  // Expected balances for Reconcile tab
  const expectedRows = useMemo(
    () =>
      canReadLocalData
        ? calculateExpectedBalances(transactions, accounts, reconcileDate)
        : [],
    [canReadLocalData, transactions, accounts, reconcileDate]
  );

  // Map account balances by accountId for quick lookup
  const balanceByAccountId = useMemo(() => {
    const map = new Map<string, (typeof accountBalances)[number]>();
    for (const row of accountBalances) {
      map.set(row.accountId, row);
    }
    return map;
  }, [accountBalances]);

  const transferCategory = useMemo(
    () => getTransferCategoryName(categories),
    [categories]
  );

  const accountGroups = useMemo(() => {
    const groups = {
      spendable: [] as Account[],
      liabilities: [] as Account[],
      savings: [] as Account[],
      custodial: [] as Account[],
      otherAssets: [] as Account[],
    };
    for (const account of accounts) {
      const meta = normalizeAccountMetadata(account);
      if (isLiabilityAccount(meta)) {
        groups.liabilities.push(account);
      } else if (isCustodialAccount(meta)) {
        groups.custodial.push(account);
      } else if (isSavingsOrGoalAccount(meta)) {
        groups.savings.push(account);
      } else if (meta.includeInSpendableTotal) {
        groups.spendable.push(account);
      } else {
        groups.otherAssets.push(account);
      }
    }
    return groups;
  }, [accounts]);

  const handleQuickAddAccount = useCallback(
    (account: Account) => {
      if (isArchivedAccount(account)) return;
      openQuickAdd({ accountContext: { accountId: account.id } });
    },
    [openQuickAdd]
  );

  const handlePayCard = useCallback(
    (account: Account) => {
      if (isArchivedAccount(account)) return;
      openQuickAdd({
        type: 'transaction',
        accountContext: { accountId: account.id, direction: 'in' },
        category: transferCategory,
        description: `Pay ${account.name}`,
      });
    },
    [openQuickAdd, transferCategory]
  );

  const activeReconcileAccount = useMemo(() => {
    if (accounts.length === 0) return null;
    if (selectedReconcileId) {
      const found = accounts.find((a) => a.id === selectedReconcileId);
      if (found) return found;
    }
    return accounts[0];
  }, [accounts, selectedReconcileId]);

  const mobileSelectedReconcileAccount = useMemo(() => {
    if (!selectedReconcileId || accounts.length === 0) return null;
    return accounts.find((a) => a.id === selectedReconcileId) ?? null;
  }, [accounts, selectedReconcileId]);

  const creditOwedWithLimitProp = (
    balanceSheet as typeof balanceSheet & { creditOwedWithLimit?: number }
  ).creditOwedWithLimit;
  const creditOwedForUtilization =
    typeof creditOwedWithLimitProp === 'number'
      ? creditOwedWithLimitProp
      : balanceSheet.creditOwed;
  const creditUtilizationPct =
    balanceSheet.creditLimitTotal > 0
      ? (creditOwedForUtilization / balanceSheet.creditLimitTotal) * 100
      : null;
  const creditOwedColorClass =
    balanceSheet.creditOwed === 0 && balanceSheet.creditOverpayment > 0
      ? 'text-[var(--semantic-positive)]'
      : creditUtilizationPct !== null && creditUtilizationPct >= 80
        ? 'text-[var(--semantic-danger)]'
        : creditUtilizationPct !== null && creditUtilizationPct >= 50
          ? 'text-[var(--semantic-warning)]'
          : 'text-[var(--ink-primary)]';

  if (isLoading || !canReadLocalData) {
    return <AccountsLoadingFallback />;
  }

  return (
    <div className="space-y-6">
      {/* Top Segmented Tabs */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="Accounts workspace sections"
          className="inline-flex w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-1 sm:w-auto"
        >
          {(
            [
              { id: 'accounts', label: 'Accounts' },
              { id: 'reconcile', label: 'Reconcile' },
              { id: 'stocks', label: 'Stocks' },
            ] as const
          ).map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`accounts-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={selected ? `accounts-panel-${tab.id}` : undefined}
                tabIndex={selected ? 0 : -1}
                onClick={() => handleTabChange(tab.id)}
                onKeyDown={(event) => handleTabKeyDown(event, tab.id)}
                className={`min-h-11 flex-1 rounded-lg px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] sm:flex-none sm:text-sm ${
                  selected
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Context-aware right action */}
        {activeTab === 'accounts' && (
          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-1.5 py-1">
              <button
                type="button"
                onClick={() => setMonthYear(getPreviousMonthYear(monthYear))}
                aria-label="Previous month"
                className="inline-flex h-11 w-11 items-center justify-center rounded text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="h-4 w-4"
                >
                  <path
                    fillRule="evenodd"
                    d="M12.79 5.23a.75.75 0 01-.02 1.06L8.832 10l3.938 3.71a.75.75 0 11-1.04 1.08l-4.5-4.25a.75.75 0 010-1.08l4.5-4.25a.75.75 0 011.06.02z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>
              <span className="min-w-[110px] text-center text-xs font-semibold text-[var(--ink-primary)]">
                {formatMonthYear(monthYear)}
              </span>
              <button
                type="button"
                onClick={() => setMonthYear(getNextMonthYear(monthYear))}
                aria-label="Next month"
                className="inline-flex h-11 w-11 items-center justify-center rounded text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="h-4 w-4"
                >
                  <path
                    fillRule="evenodd"
                    d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'reconcile' && (
          <Link
            href="/available-balance"
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
          >
            <span>Open Full Reconciliation Table</span>
            <span aria-hidden="true">→</span>
          </Link>
        )}

        {activeTab === 'stocks' && (
          <Link
            href="/stocks"
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-canvas)]"
          >
            <span>Open Full Stocks Portfolio</span>
            <span aria-hidden="true">→</span>
          </Link>
        )}
      </div>

      {/* ── TAB 1: ACCOUNTS ──────────────────────────────── */}
      {activeTab === 'accounts' && (
        <div
          id="accounts-panel-accounts"
          role="tabpanel"
          aria-label="Accounts"
          aria-labelledby="accounts-tab-accounts"
          className="space-y-5"
        >
          {accounts.length === 0 ? (
            <div className="passbook-card mx-auto max-w-lg px-6 py-12 text-center">
              <p className="text-base font-semibold text-[var(--ink-primary)]">
                No accounts yet
              </p>
              <p className="mt-2 text-sm text-[var(--ink-secondary)]">
                Add your bank, e-wallet, or Cash accounts in Settings to track
                balances and view passbook statements.
              </p>
              <Link
                href="/settings"
                className="mt-5 inline-flex min-h-11 items-center rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)]"
              >
                Manage Accounts in Settings
              </Link>
            </div>
          ) : (
            <>
              {/* Balance Sheet Summary Bar */}
              <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-4">
                <div className="passbook-card min-w-0 p-3 sm:p-3.5">
                  <p className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                    Spendable Cash
                  </p>
                  <p className="mt-1 whitespace-nowrap text-sm font-bold tabular-money text-[var(--ink-primary)] sm:text-base">
                    {formatSignedPhp(balanceSheet.spendableCash, { hideAmounts })}
                  </p>
                </div>

                <div className="passbook-card min-w-0 p-3 sm:p-3.5">
                  <p className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                    Credit Owed
                  </p>
                  <p className={`mt-1 whitespace-nowrap text-sm font-bold tabular-money sm:text-base ${creditOwedColorClass}`}>
                    {formatSignedPhp(balanceSheet.creditOwed, { hideAmounts })}
                  </p>
                  {creditUtilizationPct !== null && (
                    <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                      {Math.round(creditUtilizationPct)}%{' '}utilized
                    </p>
                  )}
                </div>

                <div className="passbook-card min-w-0 p-3 sm:p-3.5">
                  <p className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                    Savings &amp; Goals
                  </p>
                  <p className="mt-1 whitespace-nowrap text-sm font-bold tabular-money text-[var(--ink-primary)] sm:text-base">
                    {formatSignedPhp(balanceSheet.savingsAndGoals, { hideAmounts })}
                  </p>
                </div>

                <div className="passbook-card min-w-0 p-3 sm:p-3.5">
                  <p className="text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                    Net Worth
                  </p>
                  <p
                    className={`mt-1 whitespace-nowrap text-sm font-bold tabular-money sm:text-base ${
                      balanceSheet.netWorth < 0
                        ? 'text-semantic-danger'
                        : 'text-[var(--ink-primary)]'
                    }`}
                  >
                    {formatSignedPhp(balanceSheet.netWorth, {
                      showPlus: balanceSheet.netWorth > 0,
                      hideAmounts,
                    })}
                  </p>
                </div>
              </div>

              {/* Grouped Accounts */}
              {balanceSheet.rollups.length > 0 && (
                <section aria-label="Grouped Accounts" className="passbook-card p-4">
                  <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                    Grouped Accounts
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
                    Related accounts combined into one summary. Internal transfers
                    between them are not double-counted.
                  </p>
                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                    {balanceSheet.rollups.map((rollup) => (
                      <div
                        key={rollup.groupName}
                        className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/50 p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-semibold text-[var(--ink-primary)]">
                            {rollup.groupName}
                          </p>
                          <span className="shrink-0 text-base font-bold tabular-money text-[var(--ink-primary)]">
                            {formatSignedPhp(rollup.endingBalance, { hideAmounts })}
                          </span>
                        </div>
                        <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                          <div>
                            <dt className="text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                              Starting
                            </dt>
                            <dd className="mt-0.5 font-semibold tabular-money text-[var(--ink-secondary)]">
                              {formatSignedPhp(rollup.startingBalance, { hideAmounts })}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                              Inflow
                            </dt>
                            <dd className="mt-0.5 font-semibold tabular-money text-semantic-positive">
                              {formatSignedPhp(rollup.inflow, {
                                showPlus: rollup.inflow > 0,
                                hideAmounts,
                              })}
                            </dd>
                          </div>
                          <div className="text-right">
                            <dt className="text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                              Outflow
                            </dt>
                            <dd className="mt-0.5 font-semibold tabular-money text-[var(--ink-primary)]">
                              {formatSignedPhp(rollup.outflow, { hideAmounts })}
                            </dd>
                          </div>
                        </dl>
                        <p className="mt-2 text-xs text-[var(--ink-muted)]">
                          {rollup.accountIds.length}{' '}
                          {rollup.accountIds.length === 1 ? 'account' : 'accounts'}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Grouped Account Cards */}
              <AccountGroupSection
                title="Spendable Cash, Banks & E-Wallets"
                accounts={accountGroups.spendable}
                balanceByAccountId={balanceByAccountId}
                hideAmounts={hideAmounts}
                onQuickAdd={handleQuickAddAccount}
                onPayCard={handlePayCard}
              />
              <AccountGroupSection
                title="Credit Cards & Payables"
                accounts={accountGroups.liabilities}
                balanceByAccountId={balanceByAccountId}
                hideAmounts={hideAmounts}
                onQuickAdd={handleQuickAddAccount}
                onPayCard={handlePayCard}
              />
              <AccountGroupSection
                title="Savings & Goals"
                accounts={accountGroups.savings}
                balanceByAccountId={balanceByAccountId}
                hideAmounts={hideAmounts}
                onQuickAdd={handleQuickAddAccount}
                onPayCard={handlePayCard}
              />
              <AccountGroupSection
                title="Custodial / Shared"
                description="Shared or custodial money is tracked here separately and left out of Spendable Cash and Net Worth."
                accounts={accountGroups.custodial}
                balanceByAccountId={balanceByAccountId}
                hideAmounts={hideAmounts}
                onQuickAdd={handleQuickAddAccount}
                onPayCard={handlePayCard}
              />
              <AccountGroupSection
                title="Other Assets"
                accounts={accountGroups.otherAssets}
                balanceByAccountId={balanceByAccountId}
                hideAmounts={hideAmounts}
                onQuickAdd={handleQuickAddAccount}
                onPayCard={handlePayCard}
              />
            </>
          )}
        </div>
      )}

      {/* ── TAB 2: RECONCILE ─────────────────────────────── */}
      {activeTab === 'reconcile' && (
        <div
          id="accounts-panel-reconcile"
          role="tabpanel"
          aria-label="Reconcile"
          aria-labelledby="accounts-tab-reconcile"
          className="space-y-5"
        >
          {accounts.length === 0 ? (
            <div className="passbook-card px-6 py-10 text-center text-sm text-[var(--ink-secondary)]">
              Add at least one account in{' '}
              <Link
                href="/settings"
                className="rounded font-semibold text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                Settings
              </Link>{' '}
              to reconcile balances.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Left: Account Reconciliation Overview List */}
              <div className="space-y-3 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                    Select an account to reconcile
                  </h2>
                  <label className="flex items-center gap-1.5 text-xs text-[var(--ink-secondary)]">
                    <span>As of</span>
                    <input
                      type="date"
                      value={reconcileDate}
                      onChange={(e) => setReconcileDate(e.target.value || getToday())}
                      aria-label="Reconciliation overview date"
                      className="min-h-11 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1 text-xs tabular-money text-[var(--ink-primary)] focus-visible:border-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] lg:min-h-9"
                    />
                  </label>
                </div>

                <div className="passbook-card divide-y divide-[var(--border-hairline)] overflow-hidden">
                  {expectedRows.map((row) => {
                    const snapshotEntry = aux.snapshots[row.accountId];
                    const hasSnapshot = snapshotEntry !== undefined;
                    const savedCurrent = snapshotEntry?.value ?? 0;
                    const { difference, status } = calculateReconciliationDiff(
                      savedCurrent,
                      row.expected
                    );
                    const isSelected = activeReconcileAccount?.id === row.accountId;
                    const isLiability = isLiabilityAccount({
                      accountType: row.accountType,
                    });
                    const expectedDisplay = isLiability
                      ? toDisplayLiabilityBalance(row.expected)
                      : null;
                    const currentDisplay =
                      isLiability && hasSnapshot
                        ? toDisplayLiabilityBalance(savedCurrent)
                        : null;
                    const isCash = isCashAccount({
                      id: row.accountId,
                      name: row.accountName,
                      accountType: row.accountType,
                    });
                    const diffClass = !hasSnapshot
                      ? 'text-[var(--ink-muted)]'
                      : status === 'surplus'
                        ? 'text-semantic-positive'
                        : status === 'shortage'
                          ? 'text-semantic-danger'
                          : 'text-[var(--ink-muted)]';

                    return (
                      <button
                        key={row.accountId}
                        type="button"
                        data-testid={`reconcile-row-${row.accountId}`}
                        aria-pressed={isSelected}
                        onClick={() => setSelectedReconcileId(row.accountId)}
                        className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-ring)] ${
                          isSelected
                            ? 'bg-[var(--accent-soft)]/70'
                            : 'hover:bg-[var(--surface-subtle)]/60'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-[var(--ink-primary)]">
                              {row.accountName}
                            </span>
                            {isCash && (
                              <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                                Cash Denominations
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--ink-muted)]">
                            <span
                              data-testid={`reconcile-expected-${row.accountId}`}
                              className="tabular-money"
                            >
                              {isLiability && expectedDisplay ? (
                                <>
                                  Expected Owed:{' '}
                                  <span className="whitespace-nowrap">
                                    {formatSignedPhp(expectedDisplay.amountOwed, { hideAmounts })}
                                  </span>
                                  {expectedDisplay.isOverpayment && (
                                    <span className="ml-1 inline-flex whitespace-nowrap rounded-full bg-semantic-positive-soft px-1.5 py-0.5 text-xs font-semibold text-semantic-positive">
                                      Credit{' '}
                                      {formatSignedPhp(expectedDisplay.overpaymentAmount, { hideAmounts })}
                                    </span>
                                  )}
                                </>
                              ) : (
                                <>
                                  Expected: {formatSignedPhp(row.expected, { hideAmounts })}
                                </>
                              )}
                            </span>
                            <span
                              data-testid={`reconcile-current-${row.accountId}`}
                              className="tabular-money"
                            >
                              {!hasSnapshot ? (
                                <>Current: —</>
                              ) : isLiability && currentDisplay ? (
                                <>
                                  Current Owed:{' '}
                                  <span className="whitespace-nowrap">
                                    {formatSignedPhp(currentDisplay.amountOwed, { hideAmounts })}
                                  </span>
                                  {currentDisplay.isOverpayment && (
                                    <span className="ml-1 inline-flex whitespace-nowrap rounded-full bg-semantic-positive-soft px-1.5 py-0.5 text-xs font-semibold text-semantic-positive">
                                      Credit{' '}
                                      {formatSignedPhp(currentDisplay.overpaymentAmount, { hideAmounts })}
                                    </span>
                                  )}
                                </>
                              ) : (
                                <>Current: {formatSignedPhp(savedCurrent, { hideAmounts })}</>
                              )}
                            </span>
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <div
                            data-testid={`reconcile-diff-${row.accountId}`}
                            className={`text-sm font-bold tabular-money ${diffClass}`}
                          >
                            {hasSnapshot
                              ? formatSignedPhp(difference, {
                                  showPlus: true,
                                  hideAmounts,
                                })
                              : '—'}
                          </div>
                          <div
                            data-testid={`reconcile-status-${row.accountId}`}
                            className="text-xs uppercase tracking-wider text-[var(--ink-muted)]"
                          >
                            {hasSnapshot ? status : '—'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right: Inline ReconcileDrawer for the Selected Account (desktop) */}
              {!isMobileReconcile && (
                <div className="hidden lg:col-span-5 lg:block">
                  {activeReconcileAccount && (
                    <ReconcileDrawer
                      key={`${activeReconcileAccount.id}-${reconcileDate}`}
                      account={activeReconcileAccount}
                      initialDate={reconcileDate}
                      onSaved={refreshSnapshots}
                    />
                  )}
                </div>
              )}
            </div>
          )}
          {isMobileReconcile && mobileSelectedReconcileAccount && (
            <MobileReconcileSheet
              key={`${mobileSelectedReconcileAccount.id}-${reconcileDate}`}
              account={mobileSelectedReconcileAccount}
              date={reconcileDate}
              onClose={() => setSelectedReconcileId(null)}
              onSaved={refreshSnapshots}
            />
          )}
        </div>
      )}

      {/* ── TAB 3: STOCKS ────────────────────────────────── */}
      {activeTab === 'stocks' && (
        <div
          id="accounts-panel-stocks"
          role="tabpanel"
          aria-label="Stocks"
          aria-labelledby="accounts-tab-stocks"
          className="space-y-5"
        >
          {stocksLoading || !aux.stocksLoaded ? (
            <div className="passbook-card h-36 animate-pulse p-5" />
          ) : aux.holdings && aux.holdings.holdings.length > 0 ? (
            <div className="space-y-4">
              <PortfolioSummaryCard holdings={aux.holdings} hideAmounts={hideAmounts} />

              <div className="passbook-card flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                    Holdings, Stock Transactions &amp; Dividends
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
                    Tracking {stocks.length} ticker{stocks.length === 1 ? '' : 's'}. Open the full Stocks workspace to refresh prices, record buys/sells, or log dividends.
                  </p>
                </div>
                <Link
                  href="/stocks"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3.5 py-2 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                >
                  <span>Go to Stocks</span>
                  <span aria-hidden="true">→</span>
                </Link>
              </div>
            </div>
          ) : (
            <div className="passbook-card mx-auto max-w-lg px-6 py-12 text-center">
              <h2 className="text-base font-semibold text-[var(--ink-primary)]">
                Track your Stocks &amp; Funds
              </h2>
              <p className="mt-2 text-sm text-[var(--ink-secondary)]">
                Monitor PSE holdings, UITF/mutual funds, unrealized gains, and
                dividends in one place.
              </p>
              <Link
                href="/stocks"
                className="mt-5 inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-card)]"
              >
                <span>Open Stocks Portfolio</span>
                <span aria-hidden="true">→</span>
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function AccountsPage() {
  return (
    <div className="flex flex-1 flex-col surface-canvas">
      <Header title="Accounts" />

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 sm:px-6 focus:outline-none"
      >
        <Suspense fallback={<AccountsLoadingFallback />}>
          <AccountsHubContent />
        </Suspense>
      </main>
    </div>
  );
}
