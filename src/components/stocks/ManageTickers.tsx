// ============================================================
// ManageTickers — shared stock/fund ticker management component
// Used in Settings (Stocks tab) and Stocks page (inline manage)
// ============================================================

'use client';

import { Input } from '@/components/common/Input';
import { Button } from '@/components/common/Button';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { useState, useEffect, useRef } from 'react';
import type { Stock } from '@/types';
import { formatSignedPhp } from '@/lib/money';

interface ManageTickersProps {
  stocks: Stock[];
  hideAmounts?: boolean;
  onAdd: (stock: Omit<Stock, 'id' | 'createdAt' | 'updatedAt'>) => Promise<string>;
  onUpdate: (stock: Partial<Stock> & Pick<Stock, 'id'>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onMoveTo: (id: string, targetIndex: number) => Promise<void>;
}

export function ManageTickers({ stocks, hideAmounts = false, onAdd, onUpdate, onDelete, onMoveTo }: ManageTickersProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addMode, setAddMode] = useState(false);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [deleteWarning, setDeleteWarning] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Stock | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [pseStocks, setPseStocks] = useState<Array<{ symbol: string; name: string }>>(() => {
    try {
      const cached = localStorage.getItem('pse_stocks_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Date.now() - parsed.ts < 3_600_000) return parsed.data;
      }
    } catch { /* corrupt cache */ }
    return [];
  });
  const [showTickerDropdown, setShowTickerDropdown] = useState(false);
  const catalogAttemptedRef = useRef(false);
  const catalogAbortRef = useRef<AbortController | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const addTickerInputRef = useRef<HTMLInputElement>(null);
  const restoreAddFocusRef = useRef(false);

  // Lazy, online-only ticker catalog fetch: only when the user opens Add mode
  // and focuses/types in the Stock ticker field. Manual entry always works
  // offline; no request is made on mount.
  const loadTickerCatalog = () => {
    if (catalogAttemptedRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    let stale = true;
    try {
      const cached = localStorage.getItem('pse_stocks_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Date.now() - parsed.ts < 3_600_000) stale = false;
      }
    } catch { /* corrupt cache */ }
    if (!stale) return;

    catalogAttemptedRef.current = true;
    const controller = new AbortController();
    catalogAbortRef.current = controller;
    fetch('https://phisix-api3.appspot.com/stocks.json', { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error('Ticker catalog request failed');
        return r.json();
      })
      .then((data: { stock?: Array<{ symbol: string; name: string }> }) => {
        if (controller.signal.aborted) return;
        const mapped = (data.stock ?? []).map((entry) => ({
          symbol: entry.symbol,
          name: entry.name,
        }));
        setPseStocks(mapped);
        localStorage.setItem(
          'pse_stocks_cache',
          JSON.stringify({ data: mapped, ts: Date.now() }),
        );
      })
      .catch(() => {
        /* aborted or offline/network failure — manual entry remains available */
      })
      .finally(() => {
        if (catalogAbortRef.current === controller) {
          catalogAbortRef.current = null;
        }
      });
  };

  useEffect(() => {
    if (!addMode) return;
    addTickerInputRef.current?.focus();
  }, [addMode]);

  useEffect(() => {
    if (addMode || !restoreAddFocusRef.current) return;
    restoreAddFocusRef.current = false;
    addButtonRef.current?.focus();
  }, [addMode]);

  useEffect(() => {
    if (addMode) return;
    if (catalogAbortRef.current) {
      catalogAbortRef.current.abort();
      catalogAbortRef.current = null;
      // Closing Add mode mid-fetch aborts that attempt; reopening may retry.
      catalogAttemptedRef.current = false;
    }
  }, [addMode]);

  useEffect(() => {
    return () => {
      if (catalogAbortRef.current) {
        catalogAbortRef.current.abort();
        catalogAbortRef.current = null;
        catalogAttemptedRef.current = false;
      }
    };
  }, []);

  const startEdit = (stock: Stock) => {
    setEditingId(stock.id);
    setEditValues({ ticker: stock.ticker, name: stock.name, stockType: stock.type || 'stock' });
    setAddMode(false);
    setDeleteWarning(null);
  };

  const startAdd = () => {
    setAddMode(true);
    setEditingId(null);
    setEditValues({ ticker: '', name: '', stockType: 'stock' });
    setDeleteWarning(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditValues({});
  };

  const cancelAdd = () => {
    restoreAddFocusRef.current = true;
    setAddMode(false);
    setEditValues({});
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    const ticker = editValues.ticker?.trim().toUpperCase();
    const name = editValues.name?.trim();
    const stockType = editValues.stockType || 'stock';
    if (!ticker || !name) return;
    if (stockType === 'fund' ? !/^[A-Z0-9-]{2,20}$/.test(ticker) : !/^[A-Z0-9]{2,8}$/.test(ticker)) {
      setDeleteWarning(stockType === 'fund'
        ? 'Fund ticker must be 2-20 uppercase letters/numbers/dashes (e.g. BPI-EQUITY).'
        : 'Ticker must be 2-8 uppercase letters/numbers (e.g. BDO, SM, JFC).');
      return;
    }
    try {
      await onUpdate({ id: editingId, ticker, name, type: stockType as 'stock' | 'fund' });
      setEditingId(null);
      setEditValues({});
      setDeleteWarning(null);
    } catch {
      setDeleteWarning('Failed to save stock.');
    }
  };

  const handleSaveAdd = async () => {
    const ticker = editValues.ticker?.trim().toUpperCase();
    const name = editValues.name?.trim();
    const stockType = editValues.stockType || 'stock';
    if (!ticker || !name) return;
    if (stockType === 'fund' ? !/^[A-Z0-9-]{2,20}$/.test(ticker) : !/^[A-Z0-9]{2,8}$/.test(ticker)) {
      setDeleteWarning(stockType === 'fund'
        ? 'Fund ticker must be 2-20 uppercase letters/numbers/dashes (e.g. BPI-EQUITY).'
        : 'Ticker must be 2-8 uppercase letters/numbers (e.g. BDO, SM, JFC).');
      return;
    }
    const duplicate = stocks.find(s => s.ticker === ticker);
    if (duplicate) {
      setDeleteWarning(`Ticker "${ticker}" already exists.`);
      return;
    }
    try {
      await onAdd({ ticker, name, currentPrice: null, priceUpdatedAt: null, sortOrder: 0, type: stockType as 'stock' | 'fund' });
      restoreAddFocusRef.current = true;
      setAddMode(false);
      setEditValues({});
      setDeleteWarning(null);
    } catch {
      setDeleteWarning('Failed to add stock.');
    }
  };

  const handleDelete = (stock: Stock) => {
    setDeleteWarning(null);
    setPendingDelete(stock);
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      await onDelete(pendingDelete.id);
      setPendingDelete(null);
    } catch {
      setDeleteWarning('Failed to delete stock.');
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
    const targetIndex = stocks.findIndex(s => s.id === targetId);
    if (targetIndex < 0) return;
    onMoveTo(draggedId, targetIndex);
  };

  const sorted = [...stocks].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const tickerQuery = (editValues.ticker ?? '').toLowerCase();
  const filteredPseStocks = pseStocks.filter(s => s.symbol.toLowerCase().startsWith(tickerQuery)).slice(0, 8);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--ink-primary)]">Stocks</h2>
          <p className="text-sm text-[var(--ink-muted)]">
            Manage your stock tickers. Add tickers here, then record buys/sells on the Stocks page.
          </p>
        </div>
        <Button
          ref={addButtonRef}
          variant="primary"
          size="sm"
          aria-expanded={addMode}
          aria-controls={addMode ? 'manage-tickers-add-form' : undefined}
          onClick={() => {
            if (addMode) {
              cancelAdd();
            } else {
              startAdd();
            }
          }}
          className="shrink-0 whitespace-nowrap"
        >
          + Add Ticker
        </Button>
      </div>

      {deleteWarning && (
        <p role="status" aria-live="polite" className="rounded-lg bg-[var(--semantic-danger-soft)] px-3 py-2 text-sm text-[var(--semantic-danger)]">
          {deleteWarning}
        </p>
      )}

      {/* Add form */}
      {addMode && (
        <div
          id="manage-tickers-add-form"
          className="rounded-lg border border-[var(--accent-ring)] bg-[var(--accent-soft)] p-3"
        >
          <div className="mb-3">
            <span className="text-sm font-medium text-[var(--ink-primary)]">Type</span>
            <div className="mt-1 flex flex-wrap gap-4">
              <label className="flex min-h-11 items-center gap-1.5 text-sm cursor-pointer lg:min-h-9">
                <input
                  type="radio"
                  name="stock-type-add"
                  value="stock"
                  checked={editValues.stockType === 'stock' || !editValues.stockType}
                  onChange={() => setEditValues({ ...editValues, stockType: 'stock' })}
                  className="h-5 w-5 text-[var(--accent-text)] focus:ring-[var(--accent-ring)]"
                />
                <span className="text-[var(--ink-primary)]">Stock</span>
              </label>
              <label className="flex min-h-11 items-center gap-1.5 text-sm cursor-pointer lg:min-h-9">
                <input
                  type="radio"
                  name="stock-type-add"
                  value="fund"
                  checked={editValues.stockType === 'fund'}
                  onChange={() => setEditValues({ ...editValues, stockType: 'fund' })}
                  className="h-5 w-5 text-[var(--accent-text)] focus:ring-[var(--accent-ring)]"
                />
                <span className="text-[var(--ink-primary)]">Fund</span>
              </label>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="relative">
              {editValues.stockType === 'fund' ? (
                <Input
                  ref={addTickerInputRef}
                  id="manage-tickers-add-ticker"
                  label="Ticker"
                  value={editValues.ticker ?? ''}
                  onChange={(e) => setEditValues({ ...editValues, ticker: e.target.value.toUpperCase() })}
                  placeholder="Ticker (e.g. BPI-EQUITY)"
                  className="w-36"
                  maxLength={20}
                />
              ) : (
                <>
                  <Input
                    ref={addTickerInputRef}
                    id="manage-tickers-add-ticker"
                    label="Ticker"
                    value={editValues.ticker ?? ''}
                    onChange={(e) => {
                      setEditValues({ ...editValues, ticker: e.target.value.toUpperCase() });
                      loadTickerCatalog();
                    }}
                    onFocus={() => {
                      setShowTickerDropdown(true);
                      loadTickerCatalog();
                    }}
                    onBlur={() => setShowTickerDropdown(false)}
                    placeholder="Ticker (e.g. BDO)"
                    className="w-28"
                    maxLength={8}
                  />
                  {showTickerDropdown && (editValues.ticker ?? '').length >= 1 && !editValues.name && (
                    <div className="absolute left-0 top-full z-10 mt-1 w-72 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] shadow-lg">
                      {filteredPseStocks.length === 0 ? (
                        <div className="px-3 py-2 text-sm text-[var(--ink-muted)]">No ticker found</div>
                      ) : (
                        <div className="max-h-64 divide-y divide-[var(--border-hairline)] overflow-y-auto">
                          {filteredPseStocks.map(s => (
                            <button
                              key={s.symbol}
                              type="button"
                              className="flex min-h-11 w-full items-center px-3 py-2 text-left text-sm hover:bg-[var(--accent-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-ring)]"
                              onMouseDown={e => e.preventDefault()}
                              onClick={() => {
                                setEditValues({ ...editValues, ticker: s.symbol, name: s.name });
                                setShowTickerDropdown(false);
                              }}
                            >
                              <span className="font-semibold text-[var(--ink-primary)]">{s.symbol}</span>
                              <span className="ml-1 text-[var(--ink-muted)]">— {s.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
            <Input
              id="manage-tickers-add-name"
              label="Name"
              value={editValues.name ?? ''}
              onChange={(e) => setEditValues({ ...editValues, name: e.target.value })}
              placeholder="Company or fund name"
              className="flex-1"
            />
            <Button variant="primary" size="sm" onClick={handleSaveAdd}>Save</Button>
            <Button variant="ghost" size="sm" onClick={cancelAdd}>Cancel</Button>
          </div>
        </div>
      )}

      {/* Stock list */}
      {sorted.length === 0 && !addMode ? (
        <p className="py-6 text-center text-sm text-[var(--ink-secondary)]">
          No stocks configured yet. Add your first ticker to start tracking holdings.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)]">
          <div className="divide-y divide-[var(--border-hairline)]">
            {sorted.map((stock, index) => (
              <div
                key={stock.id}
                draggable
                onDragStart={(e) => handleDragStart(e, stock.id)}
                onDragOver={(e) => handleDragOver(e, stock.id)}
                onDrop={(e) => handleDrop(e, stock.id)}
                className={`flex flex-wrap items-center gap-2 px-3 py-3 transition-colors sm:gap-3 sm:px-4 ${
                  dragOverId === stock.id ? 'bg-[var(--accent-soft)]' : ''
                } ${editingId === stock.id ? 'bg-[var(--semantic-warning-soft)]' : ''}`}
              >
                <span className="inline-flex shrink-0 items-center text-[var(--ink-muted)]">
                  <svg className="h-4 w-4 cursor-grab" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M8 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM8 22a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm8 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z" />
                  </svg>
                  <TickerMoveButtons
                    ticker={stock.ticker}
                    index={index}
                    total={sorted.length}
                    onMove={(targetIndex) => onMoveTo(stock.id, targetIndex)}
                  />
                </span>

                {editingId === stock.id ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex min-h-11 items-center gap-1.5 text-xs cursor-pointer lg:min-h-9">
                        <input
                          type="radio"
                          name="stock-type-edit"
                          value="stock"
                          checked={editValues.stockType === 'stock' || !editValues.stockType}
                          onChange={() => setEditValues({ ...editValues, stockType: 'stock' })}
                          className="h-5 w-5 text-[var(--accent-text)] focus:ring-[var(--accent-ring)]"
                        />
                        <span className="text-[var(--ink-secondary)]">Stock</span>
                      </label>
                      <label className="flex min-h-11 items-center gap-1.5 text-xs cursor-pointer lg:min-h-9">
                        <input
                          type="radio"
                          name="stock-type-edit"
                          value="fund"
                          checked={editValues.stockType === 'fund'}
                          onChange={() => setEditValues({ ...editValues, stockType: 'fund' })}
                          className="h-5 w-5 text-[var(--accent-text)] focus:ring-[var(--accent-ring)]"
                        />
                        <span className="text-[var(--ink-secondary)]">Fund</span>
                      </label>
                    </div>
                    <Input
                      id={`manage-tickers-edit-ticker-${stock.id}`}
                      label="Ticker"
                      value={editValues.ticker ?? stock.ticker}
                      onChange={(e) => setEditValues({ ...editValues, ticker: e.target.value.toUpperCase() })}
                      className="w-24"
                      maxLength={editValues.stockType === 'fund' ? 20 : 8}
                    />
                    <Input
                      id={`manage-tickers-edit-name-${stock.id}`}
                      label="Name"
                      value={editValues.name ?? stock.name}
                      onChange={(e) => setEditValues({ ...editValues, name: e.target.value })}
                      className="flex-1"
                    />
                    <Button variant="primary" size="sm" onClick={handleSaveEdit}>Save</Button>
                    <Button variant="ghost" size="sm" onClick={cancelEdit}>Cancel</Button>
                  </>
                ) : (
                  <>
                    <span className="w-20 shrink-0 rounded bg-[var(--surface-subtle)] px-2 py-0.5 text-center font-mono text-sm font-semibold text-[var(--ink-primary)]">
                      {stock.ticker}
                    </span>
                    <span className={`inline-block rounded-full px-1.5 py-0.5 text-xs font-semibold uppercase ${
                      (stock.type ?? 'stock') === 'fund'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        : 'bg-[var(--semantic-positive-soft)] text-[var(--semantic-positive)]'
                    }`}>
                      {stock.type ?? 'stock'}
                    </span>
                    <span className="min-w-0 flex-1 text-sm text-[var(--ink-primary)]">{stock.name}</span>
                    {stock.currentPrice !== null && (
                      <span className="tabular-money text-xs text-[var(--ink-muted)]">
                        {formatSignedPhp(stock.currentPrice, { hideAmounts })}
                      </span>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => startEdit(stock)}>Edit</Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleDelete(stock)}
                      aria-label={`Delete ${stock.ticker}`}
                      className="text-[var(--semantic-danger)] enabled:hover:text-[var(--semantic-danger)]"
                    >
                      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </Button>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete Ticker"
        description={
          pendingDelete
            ? `Delete "${pendingDelete.ticker}" and all its transactions and dividends?`
            : 'Delete this ticker and all its transactions and dividends?'
        }
        confirmLabel="Delete Ticker"
        variant="danger"
        isLoading={isDeleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  );
}

function TickerMoveButtons({
  ticker,
  index,
  total,
  onMove,
}: {
  ticker: string;
  index: number;
  total: number;
  onMove: (targetIndex: number) => void | Promise<void>;
}) {
  const buttonClass =
    'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:cursor-not-allowed disabled:text-[var(--ink-disabled)] disabled:hover:bg-transparent';
  return (
    <span className="inline-flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => {
          void onMove(index - 1);
        }}
        disabled={index <= 0}
        aria-label={`Move ${ticker} up`}
        className={buttonClass}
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
        aria-label={`Move ${ticker} down`}
        className={buttonClass}
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
        </svg>
      </button>
    </span>
  );
}
