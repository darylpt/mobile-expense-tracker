'use client';

import React, { Suspense, useState, useEffect, useCallback, useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Header } from '@/components/layout/Header';
import { Button } from '@/components/common/Button';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { HoldingsTable } from '@/components/stocks/HoldingsTable';
import { TransactionLog } from '@/components/stocks/TransactionLog';
import { DividendLog } from '@/components/stocks/DividendLog';
import { StockTransactionForm } from '@/components/forms/StockTransactionForm';
import { DividendForm } from '@/components/forms/DividendForm';
import { PortfolioSummaryCard } from '@/components/summary/PortfolioSummaryCard';
import { useStocks } from '@/hooks/useStocks';
import { useTransactionContext } from '@/context/TransactionContext';
import { useAuth } from '@/context/AuthContext';
import { getAuthGeneration } from '@/lib/auth-scope';
import { getAllStockTransactions, addStockTransaction, deleteStockTransaction, updateStockTransaction } from '@/lib/idb';
import { getAllDividends, addDividend, deleteDividend, updateDividend } from '@/lib/idb';
import { refreshAllPrices } from '@/lib/stock-prices';
import { computeHoldings, type HoldingsResult } from '@/lib/holdings';
import { formatSignedPhp } from '@/lib/money';
import { ManageTickers } from '@/components/stocks/ManageTickers';
import type { StockTransaction, Dividend } from '@/types';

type Section = 'holdings' | 'transactions' | 'dividends';

function parseSection(value: string | null): Section | null {
  return value === 'holdings' || value === 'transactions' || value === 'dividends'
    ? value
    : null;
}

/** Identity of one page scope instance. Shape is irrelevant; only identity is. */
interface StocksPageScopeToken {
  readonly kind: 'stocks-page-scope';
}

interface StocksPageBucket {
  /** Auth descriptor this bucket belongs to. */
  readonly key: string;
  /** Unique per scope instance; never reused across transitions. */
  readonly token: StocksPageScopeToken;
  readonly transactions: StockTransaction[];
  readonly dividends: Dividend[];
  readonly holdings: HoldingsResult | null;
  readonly isLoading: boolean;
  readonly refreshing: boolean;
  /** Ticker-bearing copy result; never survives a scope transition. */
  readonly priceMsg: string | null;
}

type StocksPagePatch = Partial<
  Pick<
    StocksPageBucket,
    'transactions' | 'dividends' | 'holdings' | 'isLoading' | 'refreshing' | 'priceMsg'
  >
>;

/**
 * True only while work captured under `token`/`generation` is still the live
 * scope. Every async continuation and retained callback shares this fence.
 */
function isScopeCurrent(
  token: StocksPageScopeToken,
  generation: number,
  liveToken: StocksPageScopeToken,
): boolean {
  return getAuthGeneration() === generation && liveToken === token;
}

export default function StocksPage() {
  return (
    <div className="flex flex-1 flex-col surface-canvas">
      <Header title="Stocks" />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 focus:outline-none sm:px-6 sm:py-8"
      >
        <Suspense
          fallback={
            <div className="py-12 text-center text-sm text-[var(--ink-secondary)]">Loading…</div>
          }
        >
          <StocksContent />
        </Suspense>
      </main>
    </div>
  );
}

function StocksContent() {
  const { stocks, isLoading: stocksLoading, refreshStocks, addStock, updateStock, deleteStock, moveStockTo } = useStocks();
  const { isScopeVerified, hideAmounts = false } = useTransactionContext();
  const { state: authState, user, authGeneration = 0 } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlSection = parseSection(searchParams.get('section'));
  const [activeSection, setActiveSection] = useState<Section>(urlSection ?? 'holdings');
  const [showTxForm, setShowTxForm] = useState(false);
  const [showDivForm, setShowDivForm] = useState(false);
  const [showManage, setShowManage] = useState(false);
  const [pendingDeleteTxId, setPendingDeleteTxId] = useState<string | null>(null);
  const [pendingDeleteDivId, setPendingDeleteDivId] = useState<string | null>(null);
  const [isDeletingTx, setIsDeletingTx] = useState(false);
  const [isDeletingDiv, setIsDeletingDiv] = useState(false);
  const mountedRef = useRef(true);

  /* eslint-disable react-hooks/set-state-in-effect -- external URL state is read after hydration */
  useEffect(() => {
    setActiveSection(urlSection ?? 'holdings');
  }, [urlSection]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const selectSection = (section: Section) => {
    setActiveSection(section);
    router.replace(`/stocks?section=${section}`, { scroll: false });
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const userId = user?.id ?? '';
  // IndexedDB is readable only once the provider verified local ownership.
  // Disabled (no Supabase) mode is local-only, so verification alone owns it.
  const canReadLocalData =
    isScopeVerified &&
    (authState === 'disabled' ||
      (authState === 'authenticated' && userId !== ''));

  // Identity + ownership descriptor for this render. Generation advances on
  // every identity transition; the marker distinguishes verification flips.
  const scopeKey = `${authState}\u0000${userId}\u0000${authGeneration}\u0000${
    isScopeVerified ? 'verified' : 'locked'
  }`;

  const [bucketState, setBucketState] = useState<StocksPageBucket>(() => ({
    key: scopeKey,
    token: { kind: 'stocks-page-scope' },
    transactions: [],
    dividends: [],
    holdings: null,
    isLoading: canReadLocalData,
    refreshing: false,
    priceMsg: null,
  }));

  // Descriptor change: reset during render and return the safe empty/locked
  // bucket for this very render. No previous-scope row, loading flag, or
  // ticker message is ever observable, even before the passive load effect
  // runs. A fresh token means old continuations cannot regain authority if
  // the descriptor later becomes equal again (A verified -> locked -> A
  // verified).
  let bucket = bucketState;
  if (bucketState.key !== scopeKey) {
    bucket = {
      key: scopeKey,
      token: { kind: 'stocks-page-scope' },
      transactions: [],
      dividends: [],
      holdings: null,
      isLoading: canReadLocalData,
      refreshing: false,
      priceMsg: null,
    };
    setBucketState(bucket);
  }
  const scopeToken = bucket.token;
  const { transactions, dividends, holdings, priceMsg } = bucket;

  // Latest committed scope token, readable from async continuations.
  const scopeTokenRef = useRef(scopeToken);
  useLayoutEffect(() => {
    scopeTokenRef.current = scopeToken;
  }, [scopeToken]);

  // A publication is applied only while its bucket is still the live one.
  const updateBucket = useCallback(
    (token: StocksPageScopeToken, patch: StocksPagePatch) => {
      setBucketState((previous) =>
        previous.token === token ? { ...previous, ...patch } : previous,
      );
    },
    [],
  );

  // ponytail: load initial data once stocks are ready. No local read starts
  // while the scope is locked or the stocks hook is still loading.
  useEffect(() => {
    if (!canReadLocalData || stocksLoading) return;

    const token = scopeToken;
    const generation = authGeneration;
    let cancelled = false;
    const isCurrent = () =>
      !cancelled &&
      mountedRef.current &&
      isScopeCurrent(token, generation, scopeTokenRef.current);

    Promise.all([getAllStockTransactions(), getAllDividends()])
      .then(([txs, divs]) => {
        if (!isCurrent()) return;
        updateBucket(token, {
          transactions: txs,
          dividends: divs,
          holdings: computeHoldings(stocks, txs, divs),
          isLoading: false,
        });
      })
      .catch(() => {
        if (!isCurrent()) return;
        updateBucket(token, { isLoading: false });
      });

    return () => {
      cancelled = true;
    };
  }, [stocksLoading, stocks, canReadLocalData, scopeToken, authGeneration, updateBucket]);

  const reloadData = useCallback(async () => {
    if (!canReadLocalData) return;

    const token = scopeToken;
    const generation = authGeneration;
    const isCurrent = () =>
      mountedRef.current &&
      isScopeCurrent(token, generation, scopeTokenRef.current);
    if (!isCurrent()) return;

    const [txs, divs] = await Promise.all([
      getAllStockTransactions(),
      getAllDividends(),
    ]);
    if (!isCurrent()) return;
    updateBucket(token, {
      transactions: txs,
      dividends: divs,
      holdings: computeHoldings(stocks, txs, divs),
    });
  }, [stocks, canReadLocalData, scopeToken, authGeneration, updateBucket]);

  // Reload from IDB after a background sync pulls fresh remote data. The
  // retained handler is fenced so a transition that has not rerendered yet
  // still cannot read or publish for the old scope.
  useEffect(() => {
    const handler = () => {
      if (!canReadLocalData) return;
      if (!isScopeCurrent(scopeToken, authGeneration, scopeTokenRef.current)) {
        return;
      }
      refreshStocks();
      reloadData();
    };
    window.addEventListener('sync-complete', handler);
    return () => window.removeEventListener('sync-complete', handler);
  }, [refreshStocks, reloadData, canReadLocalData, scopeToken, authGeneration]);


  const handleRefreshPrices = async () => {
    if (!canReadLocalData) return;
    const token = scopeToken;
    const generation = authGeneration;
    const isCurrent = () =>
      mountedRef.current &&
      isScopeCurrent(token, generation, scopeTokenRef.current);
    if (!isCurrent()) return;

    updateBucket(token, { refreshing: true, priceMsg: null });
    try {
      const results = await refreshAllPrices(isCurrent);
      if (!isCurrent()) return;
      const failed = results.filter(r => r.price === null);
      let message: string;
      if (results.length === 0) {
        message = 'No stocks to refresh. Add a stock first.';
      } else if (failed.length === results.length) {
        message = 'Could not fetch any prices. Check your connection or try again later.';
      } else if (failed.length > 0) {
        message = `Prices updated, but ${failed.length} ticker(s) failed: ${failed.map(f => f.ticker).join(', ')}`;
      } else {
        message = 'All prices updated.';
      }
      updateBucket(token, { priceMsg: message });
      await refreshStocks();
      if (!isCurrent()) return;
      await reloadData();
    } catch {
      if (isCurrent()) updateBucket(token, { priceMsg: 'Price refresh failed.' });
    } finally {
      if (isCurrent()) updateBucket(token, { refreshing: false });
    }
  };

  const handleAddTx = async (tx: Omit<StockTransaction, 'id' | 'createdAt' | 'updatedAt'>) => {
    if (!canReadLocalData) return;
    const token = scopeToken;
    const generation = authGeneration;
    const isCurrent = () =>
      mountedRef.current &&
      isScopeCurrent(token, generation, scopeTokenRef.current);
    if (!isCurrent()) return;
    await addStockTransaction(tx);
    if (!isCurrent()) return;
    setShowTxForm(false);
    await reloadData();
  };

  const handleDeleteTx = (id: string) => {
    if (!canReadLocalData) return;
    setPendingDeleteTxId(id);
  };

  const confirmDeleteTx = async () => {
    if (!canReadLocalData || !pendingDeleteTxId) return;
    const id = pendingDeleteTxId;
    const token = scopeToken;
    const generation = authGeneration;
    const isCurrent = () =>
      mountedRef.current &&
      isScopeCurrent(token, generation, scopeTokenRef.current);
    if (!isCurrent()) {
      if (mountedRef.current) setPendingDeleteTxId(null);
      return;
    }
    updateBucket(token, { priceMsg: null });
    setIsDeletingTx(true);
    try {
      await deleteStockTransaction(id);
      if (!isCurrent()) return;
      await reloadData();
    } catch {
      // Leave the row intact for a retry and surface the failure.
      if (isCurrent() && mountedRef.current) {
        updateBucket(token, {
          priceMsg: 'Could not delete transaction. Please try again.',
        });
      }
    } finally {
      if (mountedRef.current) {
        setIsDeletingTx(false);
        setPendingDeleteTxId(null);
      }
    }
  };

  const handleAddDiv = async (d: Omit<Dividend, 'id' | 'createdAt' | 'updatedAt'>) => {
    if (!canReadLocalData) return;
    const token = scopeToken;
    const generation = authGeneration;
    const isCurrent = () =>
      mountedRef.current &&
      isScopeCurrent(token, generation, scopeTokenRef.current);
    if (!isCurrent()) return;
    await addDividend(d);
    if (!isCurrent()) return;
    setShowDivForm(false);
    await reloadData();
  };

  const handleDeleteDiv = (id: string) => {
    if (!canReadLocalData) return;
    setPendingDeleteDivId(id);
  };

  const confirmDeleteDiv = async () => {
    if (!canReadLocalData || !pendingDeleteDivId) return;
    const id = pendingDeleteDivId;
    const token = scopeToken;
    const generation = authGeneration;
    const isCurrent = () =>
      mountedRef.current &&
      isScopeCurrent(token, generation, scopeTokenRef.current);
    if (!isCurrent()) {
      if (mountedRef.current) setPendingDeleteDivId(null);
      return;
    }
    updateBucket(token, { priceMsg: null });
    setIsDeletingDiv(true);
    try {
      await deleteDividend(id);
      if (!isCurrent()) return;
      await reloadData();
    } catch {
      // Leave the row intact for a retry and surface the failure.
      if (isCurrent() && mountedRef.current) {
        updateBucket(token, {
          priceMsg: 'Could not delete dividend. Please try again.',
        });
      }
    } finally {
      if (mountedRef.current) {
        setIsDeletingDiv(false);
        setPendingDeleteDivId(null);
      }
    }
  };

  const handleUpdateTx = async (id: string, updates: Partial<StockTransaction>) => {
    if (!canReadLocalData) return;
    const token = scopeToken;
    const generation = authGeneration;
    const isCurrent = () =>
      mountedRef.current &&
      isScopeCurrent(token, generation, scopeTokenRef.current);
    if (!isCurrent()) return;
    await updateStockTransaction(id, updates);
    if (!isCurrent()) return;
    await reloadData();
  };

  const handleUpdateDiv = async (id: string, updates: Partial<Dividend>) => {
    if (!canReadLocalData) return;
    const token = scopeToken;
    const generation = authGeneration;
    const isCurrent = () =>
      mountedRef.current &&
      isScopeCurrent(token, generation, scopeTokenRef.current);
    if (!isCurrent()) return;
    await updateDividend(id, updates);
    if (!isCurrent()) return;
    await reloadData();
  };

  const isLoading = stocksLoading || bucket.isLoading;
  const hasStocks = stocks.length > 0;


  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    current: Section,
  ) => {
    const order: Section[] = ['holdings', 'transactions', 'dividends'];
    const currentIndex = order.indexOf(current);
    let next: Section | null = null;
    if (event.key === 'ArrowRight') next = order[(currentIndex + 1) % order.length];
    else if (event.key === 'ArrowLeft') next = order[(currentIndex - 1 + order.length) % order.length];
    else if (event.key === 'Home') next = order[0];
    else if (event.key === 'End') next = order[order.length - 1];
    if (!next) return;
    event.preventDefault();
    selectSection(next);
    document.getElementById(`stocks-tab-${next}`)?.focus();
  };

  return (
    <>
      <div className="mb-5 flex items-center gap-2 text-xs font-medium text-[var(--ink-secondary)]">
        <Link
          href="/accounts"
          className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 py-1 transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
        >
          <span aria-hidden="true">←</span>
          <span>Accounts</span>
        </Link>
        <span className="text-[var(--ink-muted)]">/</span>
        <span className="text-[var(--ink-primary)]">Stocks</span>
      </div>

      {isLoading || !canReadLocalData ? (
        <div className="py-12 text-center text-sm text-[var(--ink-secondary)]">Loading…</div>
      ) : !hasStocks ? (
        /* Empty state — show manage tickers inline */
        <div className="space-y-6">
          <ManageTickers stocks={stocks} hideAmounts={hideAmounts} onAdd={addStock} onUpdate={updateStock} onDelete={deleteStock} onMoveTo={moveStockTo} />
        </div>
      ) : (
        <div className="space-y-6">
          {/* ── Price refresh bar ── */}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleRefreshPrices}
              disabled={bucket.refreshing}
              isLoading={bucket.refreshing}
            >
              {bucket.refreshing ? 'Refreshing…' : 'Refresh Prices'}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setShowManage(!showManage)}>
              {showManage ? 'Close' : 'Manage Tickers'}
            </Button>
            <button
              type="button"
              onClick={() => {
                if (!holdings || !canReadLocalData) return;
                const token = scopeToken;
                const generation = authGeneration;
                const isCurrent = () =>
                  mountedRef.current &&
                  isScopeCurrent(token, generation, scopeTokenRef.current);
                if (!isCurrent()) return;
                const money = (amount: number) =>
                  formatSignedPhp(amount, { hideAmounts });
                const lines: string[] = [
                  `My Portfolio (as of ${new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' })})`,
                  '',
                  ...holdings.holdings.map(h => {
                    const gl = h.unrealizedGainLoss;
                    const glPct = h.unrealizedGainLossPct;
                    const glStr = gl !== null
                      ? `${formatSignedPhp(gl, { showPlus: true, hideAmounts })}${glPct !== null ? ` (${glPct >= 0 ? '+' : ''}${glPct.toFixed(2)}%)` : ''}`
                      : '—';
                    const val = h.marketValue !== null ? money(h.marketValue) : '—';
                    const hStock = stocks.find(s => s.id === h.stockId);
                    const typeLabel = hStock?.type === 'fund' ? ' [Fund]' : '';
                    return `${h.ticker}${typeLabel}  ${h.shares.toFixed(2)} shs  @ ${money(h.avgCostPerShare)}  = ${val}  ${glStr}`;
                  }),
                  '',
                  `Total Invested:      ${money(holdings.totalCost)}`,
                  `Total Market Value:  ${holdings.totalMarketValue !== null ? money(holdings.totalMarketValue) : '—'}`,
                  `Total Unrealized Gain / Loss: ${holdings.totalUnrealizedGainLoss !== null ? money(holdings.totalUnrealizedGainLoss) : '—'}`,
                  `Total Dividends:     ${money(holdings.totalDividends)}`,
                  `Total Realized Gain / Loss:  ${money(holdings.totalRealizedGainLoss)}`,
                ];
                navigator.clipboard.writeText(lines.join('\n')).then(() => {
                  if (isCurrent()) {
                    updateBucket(token, { priceMsg: 'Portfolio summary copied!' });
                  }
                }).catch(() => {
                  if (isCurrent()) {
                    updateBucket(token, { priceMsg: 'Failed to copy' });
                  }
                });
              }}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              title="Copy portfolio summary as text for your AI assistant"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" aria-hidden="true" focusable="false">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75" />
              </svg>
              <span>Copy Summary</span>
            </button>
            {priceMsg && (
              <p role="status" aria-live="polite" className="text-sm text-[var(--ink-secondary)]">
                {priceMsg}
              </p>
            )}
          </div>

          {showManage && (
            <ManageTickers
              stocks={stocks}
              hideAmounts={hideAmounts}
              onAdd={addStock}
              onUpdate={updateStock}
              onDelete={deleteStock}
              onMoveTo={moveStockTo}
            />
          )}

          {/* ── Portfolio summary card ── */}
          <PortfolioSummaryCard holdings={holdings} hideAmounts={hideAmounts} />

          {/* ── Section tabs ── */}
          <div
            role="tablist"
            aria-label="Stock sections"
            className="flex w-full gap-1 overflow-x-auto border-b border-[var(--border-hairline)]"
          >
            {(['holdings', 'transactions', 'dividends'] as Section[]).map((s) => (
              <button
                key={s}
                type="button"
                role="tab"
                id={`stocks-tab-${s}`}
                aria-selected={activeSection === s}
                aria-controls={activeSection === s ? `stocks-panel-${s}` : undefined}
                tabIndex={activeSection === s ? 0 : -1}
                onClick={() => selectSection(s)}
                onKeyDown={(event) => handleTabKeyDown(event, s)}
                className={`min-h-11 shrink-0 whitespace-nowrap px-2.5 py-2 text-sm font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] sm:px-4 ${
                  activeSection === s
                    ? 'border-b-2 border-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          {/* ── Section content ── */}
          {activeSection === 'holdings' && holdings && (
            <div
              id="stocks-panel-holdings"
              role="tabpanel"
              aria-labelledby="stocks-tab-holdings"
            >
              <HoldingsTable holdings={holdings} stocks={stocks} hideAmounts={hideAmounts} />
            </div>
          )}

          {activeSection === 'transactions' && (
            <div
              id="stocks-panel-transactions"
              role="tabpanel"
              aria-labelledby="stocks-tab-transactions"
              className="space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-[var(--ink-primary)]">
                  Transactions
                </h2>
                <Button variant="primary" size="sm" onClick={() => setShowTxForm(!showTxForm)}>
                  {showTxForm ? 'Cancel' : '+ Add Transaction'}
                </Button>
              </div>
              {showTxForm && (
                <StockTransactionForm stocks={stocks} hideAmounts={hideAmounts} onSubmit={handleAddTx} />
              )}
              <TransactionLog
                transactions={transactions}
                stocks={stocks}
                hideAmounts={hideAmounts}
                onDelete={handleDeleteTx}
                onUpdate={handleUpdateTx}
              />
            </div>
          )}

          {activeSection === 'dividends' && (
            <div
              id="stocks-panel-dividends"
              role="tabpanel"
              aria-labelledby="stocks-tab-dividends"
              className="space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-[var(--ink-primary)]">
                  Dividends
                </h2>
                <Button variant="primary" size="sm" onClick={() => setShowDivForm(!showDivForm)}>
                  {showDivForm ? 'Cancel' : '+ Add Dividend'}
                </Button>
              </div>
              {showDivForm && (
                <DividendForm stocks={stocks} hideAmounts={hideAmounts} onSubmit={handleAddDiv} />
              )}
              <DividendLog
                dividends={dividends}
                stocks={stocks}
                hideAmounts={hideAmounts}
                onDelete={handleDeleteDiv}
                onUpdate={handleUpdateDiv}
              />
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={pendingDeleteTxId !== null}
        title="Delete Stock Transaction"
        description="Delete this transaction?"
        confirmLabel="Delete Stock Transaction"
        variant="danger"
        isLoading={isDeletingTx}
        onConfirm={confirmDeleteTx}
        onCancel={() => setPendingDeleteTxId(null)}
      />
      <ConfirmDialog
        open={pendingDeleteDivId !== null}
        title="Delete Dividend"
        description="Delete this dividend record?"
        confirmLabel="Delete Dividend"
        variant="danger"
        isLoading={isDeletingDiv}
        onConfirm={confirmDeleteDiv}
        onCancel={() => setPendingDeleteDivId(null)}
      />
    </>
  );
}
