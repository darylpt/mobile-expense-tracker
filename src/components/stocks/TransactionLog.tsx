// ============================================================
// TransactionLog - Buy/sell transaction log
// Desktop: table. Mobile: card list.
// Sort by date descending.
// ============================================================

'use client';

import React, { useState } from 'react';
import { formatSignedPhp } from '@/lib/money';
import { Input } from '@/components/common/Input';
import { Button } from '@/components/common/Button';
import type { StockTransaction, Stock } from '@/types';

interface TransactionLogProps {
  transactions: StockTransaction[];
  stocks: Stock[];
  hideAmounts?: boolean;
  onDelete: (id: string) => void;
  onUpdate: (id: string, updates: Partial<StockTransaction>) => Promise<void>;
}

interface EditForm {
  date: string;
  type: 'buy' | 'sell';
  shares: string;
  pricePerShare: string;
  fees: string;
}

export function TransactionLog({ transactions, stocks, hideAmounts = false, onDelete, onUpdate }: TransactionLogProps) {
  const money = (amount: number) => formatSignedPhp(amount, { hideAmounts });
  const stockMap = new Map(stocks.map((s) => [s.id, s]));
  const sorted = [...transactions].sort((a, b) => b.date.localeCompare(a.date));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditForm>({ date: '', type: 'buy', shares: '', pricePerShare: '', fees: '' });
  const [editError, setEditError] = useState<string | null>(null);

  const startEdit = (tx: StockTransaction) => {
    setEditingId(tx.id);
    setEditForm({
      date: tx.date,
      type: tx.type,
      shares: String(tx.shares),
      pricePerShare: String(tx.pricePerShare),
      fees: String(tx.fees),
    });
    setEditError(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditError(null);
  };

  const handleSaveEdit = async (id: string) => {
    setEditError(null);
    const s = parseFloat(editForm.shares);
    const p = parseFloat(editForm.pricePerShare);
    const f = parseFloat(editForm.fees) || 0;
    if (!editForm.date) { setEditError('Date is required.'); return; }
    if (isNaN(s) || s <= 0) { setEditError('Shares must be a positive number.'); return; }
    if (isNaN(p) || p <= 0) { setEditError('Price per share must be a positive number.'); return; }
    if (f < 0) { setEditError('Fees cannot be negative.'); return; }
    const totalAmount = editForm.type === 'buy' ? s * p + f : s * p - f;
    try {
      await onUpdate(id, {
        date: editForm.date,
        type: editForm.type,
        shares: s,
        pricePerShare: p,
        fees: f,
        totalAmount,
      });
      setEditingId(null);
    } catch {
      setEditError('Failed to save transaction.');
    }
  };

  if (sorted.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6 text-center shadow-sm">
        <p className="text-sm text-[var(--ink-muted)]">No transactions yet.</p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] shadow-sm">
      {/* ── Desktop table ── */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Stock transactions</caption>
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-left text-xs font-medium uppercase text-[var(--ink-muted)]">
              <th scope="col" className="px-4 pb-3 pt-3">Date</th>
              <th scope="col" className="px-4 pb-3 pt-3">Ticker</th>
              <th scope="col" className="px-4 pb-3 pt-3">Type</th>
              <th scope="col" className="px-4 pb-3 pt-3 text-right">Shares</th>
              <th scope="col" className="px-4 pb-3 pt-3 text-right">Price/Share</th>
              <th scope="col" className="px-4 pb-3 pt-3 text-right">Total</th>
              <th scope="col" className="w-24 px-4 pb-3 pt-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((tx) => (
              editingId === tx.id ? (
                <tr
                  key={tx.id}
                  className="border-b border-[var(--border-hairline)] bg-[var(--accent-soft)]"
                >
                  <td className="px-4 py-2">
                    <Input
                      type="date"
                      value={editForm.date}
                      onChange={(e) => setEditForm({ ...editForm, date: e.target.value })}
                      aria-label="Date"
                    />
                  </td>
                  <td className="px-4 py-2 font-medium text-[var(--ink-muted)]">
                    {stockMap.get(tx.stockId)?.ticker ?? tx.stockId}
                  </td>
                  <td className="px-4 py-2">
                    <select
                      value={editForm.type}
                      onChange={(e) => setEditForm({ ...editForm, type: e.target.value as 'buy' | 'sell' })}
                      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-1.5 text-sm text-[var(--ink-primary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]"
                      aria-label="Type"
                    >
                      <option value="buy">Buy</option>
                      <option value="sell">Sell</option>
                    </select>
                  </td>
                  <td className="px-4 py-2">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      value={editForm.shares}
                      onChange={(e) => setEditForm({ ...editForm, shares: e.target.value })}
                      aria-label="Shares"
                    />
                  </td>
                  <td className="px-4 py-2">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      value={editForm.pricePerShare}
                      onChange={(e) => setEditForm({ ...editForm, pricePerShare: e.target.value })}
                      aria-label="Price per share"
                      leading={<span>₱</span>}
                      masked={hideAmounts}
                    />
                  </td>
                  <td className="px-4 py-2 text-right tabular-money text-[var(--ink-primary)]">
                    {money(
                      (parseFloat(editForm.shares) || 0) * (parseFloat(editForm.pricePerShare) || 0) + (parseFloat(editForm.fees) || 0)
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button variant="primary" size="sm" onClick={() => handleSaveEdit(tx.id)}>Save</Button>
                      <Button variant="ghost" size="sm" onClick={cancelEdit}>Cancel</Button>
                    </div>
                  </td>
                </tr>
              ) : (
                <tr
                  key={tx.id}
                  className="border-b border-[var(--border-hairline)] transition-colors hover:bg-[var(--surface-subtle)]"
                >
                  <td className="tabular-money whitespace-nowrap px-4 py-3 text-[var(--ink-muted)]">
                    {new Date(tx.date + 'T00:00:00').toLocaleDateString('en-US', {
                      month: 'short', day: 'numeric', year: 'numeric',
                    })}
                  </td>
                  <td className="px-4 py-3 font-medium text-[var(--ink-primary)]">
                    {stockMap.get(tx.stockId)?.ticker ?? tx.stockId}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                        tx.type === 'buy'
                          ? 'bg-[var(--semantic-positive-soft)] text-[var(--semantic-positive)]'
                          : 'bg-[var(--semantic-danger-soft)] text-[var(--semantic-danger)]'
                      }`}
                    >
                      {tx.type === 'buy' ? 'Buy' : 'Sell'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
                    {tx.shares.toFixed(4)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
                    {money(tx.pricePerShare)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
                    {money(tx.totalAmount)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-0.5">
                      <button
                        onClick={() => startEdit(tx)}
                        className="rounded p-1.5 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--accent-text)]"
                        aria-label="Edit transaction"
                      >
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                        </svg>
                      </button>
                      <button
                        onClick={() => onDelete(tx.id)}
                        className="rounded p-1.5 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--semantic-danger)]"
                        aria-label="Delete transaction"
                      >
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </div>
                  </td>
                </tr>
              )
            ))}
          </tbody>
        </table>
        {editError && (
          <div className="border-t border-[var(--border-hairline)] px-4 py-2 text-sm text-[var(--semantic-danger)]">
            {editError}
          </div>
        )}
      </div>

      {/* ── Mobile cards ── */}
      <div className="divide-y divide-[var(--border-hairline)] md:hidden">
        {sorted.map((tx) => {
          const ticker = stockMap.get(tx.stockId)?.ticker ?? tx.stockId;
          return editingId === tx.id ? (
            <div key={tx.id} className="space-y-3 px-4 py-3">
              <Input
                type="date"
                value={editForm.date}
                onChange={(e) => setEditForm({ ...editForm, date: e.target.value })}
                label="Date"
              />
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-[var(--ink-primary)]">Type</span>
                <select
                  value={editForm.type}
                  onChange={(e) => setEditForm({ ...editForm, type: e.target.value as 'buy' | 'sell' })}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--ink-primary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]"
                  aria-label="Type"
                >
                  <option value="buy">Buy</option>
                  <option value="sell">Sell</option>
                </select>
              </div>
              <Input
                type="number"
                step="any"
                min="0"
                value={editForm.shares}
                onChange={(e) => setEditForm({ ...editForm, shares: e.target.value })}
                label="Shares"
              />
              <Input
                type="number"
                step="any"
                min="0"
                value={editForm.pricePerShare}
                onChange={(e) => setEditForm({ ...editForm, pricePerShare: e.target.value })}
                label="Price per Share"
                leading={<span>₱</span>}
                masked={hideAmounts}
              />
              <Input
                type="number"
                step="any"
                min="0"
                value={editForm.fees}
                onChange={(e) => setEditForm({ ...editForm, fees: e.target.value })}
                label="Fees"
                leading={<span>₱</span>}
                masked={hideAmounts}
              />
              <div className="text-sm text-[var(--ink-secondary)]">
                Total: <span className="font-semibold tabular-money text-[var(--ink-primary)]">
                  {money(
                    (parseFloat(editForm.shares) || 0) * (parseFloat(editForm.pricePerShare) || 0) + (parseFloat(editForm.fees) || 0)
                  )}
                </span>
              </div>
              {editError && (
                <div className="text-sm text-[var(--semantic-danger)]">{editError}</div>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="primary" size="sm" onClick={() => handleSaveEdit(tx.id)}>Save</Button>
                <Button variant="ghost" size="sm" onClick={cancelEdit}>Cancel</Button>
              </div>
            </div>
          ) : (
            <div key={tx.id} className="px-4 py-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-[var(--ink-primary)]">{ticker}</span>
                  <span
                    className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                      tx.type === 'buy'
                        ? 'bg-[var(--semantic-positive-soft)] text-[var(--semantic-positive)]'
                        : 'bg-[var(--semantic-danger-soft)] text-[var(--semantic-danger)]'
                    }`}
                  >
                    {tx.type === 'buy' ? 'Buy' : 'Sell'}
                  </span>
                </div>
                <div className="flex items-center gap-0.5">
                  <button
                    onClick={() => startEdit(tx)}
                    className="rounded p-1.5 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--accent-text)]"
                    aria-label="Edit transaction"
                  >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                    </svg>
                  </button>
                  <button
                    onClick={() => onDelete(tx.id)}
                    className="rounded p-1.5 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--semantic-danger)]"
                    aria-label="Delete transaction"
                  >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                </div>
              </div>
              <div className="mt-1 grid grid-cols-2 gap-1 text-xs">
                <div>
                  <span className="text-[var(--ink-muted)]">Date </span>
                  <span className="tabular-money text-[var(--ink-primary)]">
                    {new Date(tx.date + 'T00:00:00').toLocaleDateString('en-US', {
                      month: 'short', day: 'numeric', year: 'numeric',
                    })}
                  </span>
                </div>
                <div className="text-right">
                  <span className="tabular-money text-[var(--ink-primary)]">
                    {money(tx.totalAmount)}
                  </span>
                </div>
              </div>
              <div className="mt-0.5 grid grid-cols-2 gap-1 text-xs">
                <div>
                  <span className="text-[var(--ink-muted)]">Shares </span>
                  <span className="tabular-money text-[var(--ink-primary)]">{tx.shares.toFixed(4)}</span>
                </div>
                <div className="text-right">
                  <span className="text-[var(--ink-muted)]">@ </span>
                  <span className="tabular-money text-[var(--ink-primary)]">{money(tx.pricePerShare)}</span>
                </div>
              </div>
              {tx.fees > 0 && (
                <div className="mt-0.5 text-xs text-[var(--ink-muted)]">
                  Fees: <span className="tabular-money">{money(tx.fees)}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
