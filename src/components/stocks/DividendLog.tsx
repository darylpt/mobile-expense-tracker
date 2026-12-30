// ============================================================
// DividendLog - Dividend records log
// Desktop: table. Mobile: card list.
// Sort by date descending.
// ============================================================

'use client';

import React, { useState } from 'react';
import { formatSignedPhp } from '@/lib/money';
import { normalizeDividendRecord } from '@/lib/dividends';
import { Input } from '@/components/common/Input';
import { Button } from '@/components/common/Button';
import type { Dividend, Stock } from '@/types';

interface DividendLogProps {
  dividends: Dividend[];
  stocks: Stock[];
  hideAmounts?: boolean;
  onDelete: (id: string) => void;
  onUpdate: (id: string, updates: Partial<Dividend>) => Promise<void>;
}

interface EditForm {
  exDate: string;
  payDate: string;
  type: 'cash' | 'stock';
  qty: string;
  rate: string;
  fee: string;
  dividendYield: string;
  sharesReceived: string;
  notes: string;
}

export function DividendLog({ dividends, stocks, hideAmounts = false, onDelete, onUpdate }: DividendLogProps) {
  const money = (amount: number) => formatSignedPhp(amount, { hideAmounts });
  const stockMap = new Map(stocks.map((s) => [s.id, s]));
  const sorted = dividends
    .map((dividend) => normalizeDividendRecord(dividend as unknown as Record<string, unknown>) as unknown as Dividend)
    .sort((a, b) => b.exDate.localeCompare(a.exDate));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditForm>({
    exDate: '', payDate: '', type: 'cash',
    qty: '', rate: '', fee: '', dividendYield: '',
    sharesReceived: '', notes: '',
  });
  const [editError, setEditError] = useState<string | null>(null);

  const startEdit = (d: Dividend) => {
    setEditingId(d.id);
    setEditForm({
      exDate: d.exDate,
      payDate: d.payDate,
      type: d.type,
      qty: d.qty ? String(d.qty) : '',
      rate: d.rate ? String(d.rate) : '',
      fee: d.fee ? String(d.fee) : '',
      dividendYield: d.dividendYield != null ? String(d.dividendYield) : '',
      sharesReceived: d.sharesReceived != null ? String(d.sharesReceived) : '',
      notes: d.notes ?? '',
    });
    setEditError(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditError(null);
  };

  const handleSaveEdit = async (id: string) => {
    setEditError(null);
    const qtyNum = parseFloat(editForm.qty);
    const rateNum = parseFloat(editForm.rate);
    if (isNaN(qtyNum) || qtyNum <= 0) { setEditError('Qty must be a positive number.'); return; }
    if (isNaN(rateNum) || rateNum <= 0) { setEditError('Rate must be a positive number.'); return; }
    if (!editForm.exDate) { setEditError('Ex-date is required.'); return; }
    if (!editForm.payDate) { setEditError('Pay date is required.'); return; }
    const feeNum = parseFloat(editForm.fee) || 0;
    const yieldNum = editForm.dividendYield ? parseFloat(editForm.dividendYield) : null;
    let shares: number | null = null;
    if (editForm.type === 'stock') {
      const s = parseFloat(editForm.sharesReceived);
      if (isNaN(s) || s <= 0) { setEditError('Shares received must be a positive number for stock dividends.'); return; }
      shares = s;
    }
    try {
      await onUpdate(id, {
        exDate: editForm.exDate,
        payDate: editForm.payDate,
        type: editForm.type,
        qty: qtyNum,
        rate: rateNum,
        amount: qtyNum * rateNum,
        fee: feeNum,
        dividendYield: yieldNum,
        sharesReceived: shares,
        notes: editForm.notes.trim() || null,
      });
      setEditingId(null);
    } catch {
      setEditError('Failed to save dividend.');
    }
  };

  if (sorted.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6 text-center shadow-sm">
        <p className="text-sm text-[var(--ink-muted)]">No dividends recorded yet.</p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] shadow-sm">
      {/* ── Desktop table ── */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Dividend records</caption>
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-left text-xs font-medium uppercase text-[var(--ink-muted)]">
              <th scope="col" className="px-2 pb-3 pt-3">Stock</th>
              <th scope="col" className="px-2 pb-3 pt-3 text-right">Qty</th>
              <th scope="col" className="px-2 pb-3 pt-3 text-right">Rate</th>
              <th scope="col" className="px-2 pb-3 pt-3 text-right">Yield</th>
              <th scope="col" className="px-2 pb-3 pt-3">Ex-Date</th>
              <th scope="col" className="px-2 pb-3 pt-3">Pay Date</th>
              <th scope="col" className="px-2 pb-3 pt-3 text-right">Gross</th>
              <th scope="col" className="px-2 pb-3 pt-3 text-right">Fee</th>
              <th scope="col" className="px-2 pb-3 pt-3 text-right">Net</th>
              <th scope="col" className="px-2 pb-3 pt-3">Type</th>
              <th scope="col" className="w-24 px-2 pb-3 pt-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((d) => {
              const gross = d.qty > 0 ? d.qty * d.rate : d.amount;
              const net = gross - d.fee;
              return editingId === d.id ? (
                <tr
                  key={d.id}
                  className="border-b border-[var(--border-hairline)] bg-[var(--accent-soft)]"
                >
                  <td className="px-2 py-2 font-medium text-[var(--ink-muted)]">
                    {stockMap.get(d.stockId)?.ticker ?? d.stockId}
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      value={editForm.qty}
                      onChange={(e) => setEditForm({ ...editForm, qty: e.target.value })}
                      aria-label="Qty"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      value={editForm.rate}
                      onChange={(e) => setEditForm({ ...editForm, rate: e.target.value })}
                      aria-label="Rate"
                      leading={<span>₱</span>}
                      masked={hideAmounts}
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      value={editForm.dividendYield}
                      onChange={(e) => setEditForm({ ...editForm, dividendYield: e.target.value })}
                      aria-label="Yield %"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      type="date"
                      value={editForm.exDate}
                      onChange={(e) => setEditForm({ ...editForm, exDate: e.target.value })}
                      aria-label="Ex-Date"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      type="date"
                      value={editForm.payDate}
                      onChange={(e) => setEditForm({ ...editForm, payDate: e.target.value })}
                      aria-label="Pay Date"
                    />
                  </td>
                  <td className="px-2 py-2 text-right tabular-money text-[var(--ink-muted)]">
                    {money((parseFloat(editForm.qty) || 0) * (parseFloat(editForm.rate) || 0))}
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      value={editForm.fee}
                      onChange={(e) => setEditForm({ ...editForm, fee: e.target.value })}
                      aria-label="Fee"
                      leading={<span>₱</span>}
                      masked={hideAmounts}
                    />
                  </td>
                  <td className="px-2 py-2 text-right tabular-money text-[var(--ink-muted)]">
                    {money((parseFloat(editForm.qty) || 0) * (parseFloat(editForm.rate) || 0) - (parseFloat(editForm.fee) || 0))}
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex gap-1">
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="radio"
                          name={`div-type-${d.id}`}
                          value="cash"
                          checked={editForm.type === 'cash'}
                          onChange={() => setEditForm({ ...editForm, type: 'cash', sharesReceived: '' })}
                          className="text-[var(--accent-text)] focus:ring-[var(--accent-ring)]"
                        />
                        <span className="text-xs text-[var(--ink-primary)]">Cash</span>
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="radio"
                          name={`div-type-${d.id}`}
                          value="stock"
                          checked={editForm.type === 'stock'}
                          onChange={() => setEditForm({ ...editForm, type: 'stock' })}
                          className="text-[var(--accent-text)] focus:ring-[var(--accent-ring)]"
                        />
                        <span className="text-xs text-[var(--ink-primary)]">Stock</span>
                      </label>
                    </div>
                    {editForm.type === 'stock' && (
                      <Input
                        type="number"
                        step="any"
                        min="0"
                        value={editForm.sharesReceived}
                        onChange={(e) => setEditForm({ ...editForm, sharesReceived: e.target.value })}
                        aria-label="Shares received"
                        className="mt-1"
                      />
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button variant="primary" size="sm" onClick={() => handleSaveEdit(d.id)}>Save</Button>
                      <Button variant="ghost" size="sm" onClick={cancelEdit}>Cancel</Button>
                    </div>
                  </td>
                </tr>
              ) : (
                <tr
                  key={d.id}
                  className="border-b border-[var(--border-hairline)] transition-colors hover:bg-[var(--surface-subtle)]"
                >
                  <td className="px-2 py-3 font-medium text-[var(--ink-primary)]">
                    {stockMap.get(d.stockId)?.ticker ?? d.stockId}
                  </td>
                  <td className="px-2 py-3 text-right tabular-money text-[var(--ink-primary)]">
                    {d.qty > 0 ? d.qty.toLocaleString() : '—'}
                  </td>
                  <td className="px-2 py-3 text-right tabular-money text-[var(--ink-primary)]">
                    {d.rate > 0 ? money(d.rate) : '—'}
                  </td>
                  <td className="px-2 py-3 text-right tabular-money text-[var(--ink-primary)]">
                    {d.dividendYield != null ? d.dividendYield.toFixed(2) + '%' : '—'}
                  </td>
                  <td className="tabular-money whitespace-nowrap px-2 py-3 text-[var(--ink-muted)]">
                    {new Date(d.exDate + 'T00:00:00').toLocaleDateString('en-US', {
                      month: 'short', day: 'numeric', year: 'numeric',
                    })}
                  </td>
                  <td className="tabular-money whitespace-nowrap px-2 py-3 text-[var(--ink-muted)]">
                    {new Date(d.payDate + 'T00:00:00').toLocaleDateString('en-US', {
                      month: 'short', day: 'numeric', year: 'numeric',
                    })}
                  </td>
                  <td className="px-2 py-3 text-right tabular-money text-[var(--ink-primary)]">
                    {money(gross)}
                  </td>
                  <td className="px-2 py-3 text-right tabular-money text-[var(--ink-primary)]">
                    {d.fee > 0 ? money(d.fee) : '—'}
                  </td>
                  <td className={`px-2 py-3 text-right tabular-money ${net < 0 ? 'text-[var(--semantic-danger)]' : 'text-[var(--ink-primary)]'}`}>
                    {money(net)}
                  </td>
                  <td className="px-2 py-3">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                        d.type === 'cash'
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                          : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      }`}
                    >
                      {d.type === 'cash' ? 'Cash' : 'Stock'}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-2 py-3 text-right">
                    <div className="flex items-center justify-end gap-0.5">
                      <button
                        onClick={() => startEdit(d)}
                        className="rounded p-1.5 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--accent-text)]"
                        aria-label="Edit dividend record"
                      >
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                        </svg>
                      </button>
                      <button
                        onClick={() => onDelete(d.id)}
                        className="rounded p-1.5 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--semantic-danger)]"
                        aria-label="Delete dividend record"
                      >
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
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
        {sorted.map((d) => {
          const ticker = stockMap.get(d.stockId)?.ticker ?? d.stockId;
          const gross = d.qty > 0 ? d.qty * d.rate : d.amount;
          const net = gross - d.fee;
          return editingId === d.id ? (
            <div key={d.id} className="space-y-3 px-4 py-3">
              <Input
                type="number"
                step="any"
                min="0"
                value={editForm.qty}
                onChange={(e) => setEditForm({ ...editForm, qty: e.target.value })}
                label="Qty (Shares)"
              />
              <Input
                type="number"
                step="any"
                min="0"
                value={editForm.rate}
                onChange={(e) => setEditForm({ ...editForm, rate: e.target.value })}
                label="Rate per Share"
                leading={<span>₱</span>}
                masked={hideAmounts}
              />
              <Input
                type="date"
                value={editForm.exDate}
                onChange={(e) => setEditForm({ ...editForm, exDate: e.target.value })}
                label="Ex-Date"
              />
              <Input
                type="date"
                value={editForm.payDate}
                onChange={(e) => setEditForm({ ...editForm, payDate: e.target.value })}
                label="Payment Date"
              />
              <Input
                type="number"
                step="any"
                min="0"
                value={editForm.fee}
                onChange={(e) => setEditForm({ ...editForm, fee: e.target.value })}
                label="Fee (Tax)"
                leading={<span>₱</span>}
                masked={hideAmounts}
              />
              <Input
                type="number"
                step="any"
                min="0"
                value={editForm.dividendYield}
                onChange={(e) => setEditForm({ ...editForm, dividendYield: e.target.value })}
                label="Yield % (optional)"
              />
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-[var(--ink-primary)]">Type</span>
                <div className="flex gap-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name={`div-type-mobile-${d.id}`}
                      value="cash"
                      checked={editForm.type === 'cash'}
                      onChange={() => setEditForm({ ...editForm, type: 'cash', sharesReceived: '' })}
                      className="text-[var(--accent-text)] focus:ring-[var(--accent-ring)]"
                    />
                    <span className="text-sm text-[var(--ink-primary)]">Cash</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name={`div-type-mobile-${d.id}`}
                      value="stock"
                      checked={editForm.type === 'stock'}
                      onChange={() => setEditForm({ ...editForm, type: 'stock' })}
                      className="text-[var(--accent-text)] focus:ring-[var(--accent-ring)]"
                    />
                    <span className="text-sm text-[var(--ink-primary)]">Stock</span>
                  </label>
                </div>
              </div>
              {editForm.type === 'stock' && (
                <Input
                  type="number"
                  step="any"
                  min="0"
                  value={editForm.sharesReceived}
                  onChange={(e) => setEditForm({ ...editForm, sharesReceived: e.target.value })}
                  label="Shares Received"
                />
              )}
              <Input
                type="text"
                value={editForm.notes}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                label="Notes (optional)"
              />
              {editError && (
                <div className="text-sm text-[var(--semantic-danger)]">{editError}</div>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="primary" size="sm" onClick={() => handleSaveEdit(d.id)}>Save</Button>
                <Button variant="ghost" size="sm" onClick={cancelEdit}>Cancel</Button>
              </div>
            </div>
          ) : (
            <div key={d.id} className="px-4 py-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-[var(--ink-primary)]">{ticker}</span>
                  <span
                    className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                      d.type === 'cash'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    }`}
                  >
                    {d.type === 'cash' ? 'Cash' : 'Stock'}
                  </span>
                </div>
                <div className="flex items-center gap-0.5">
                  <button
                    onClick={() => startEdit(d)}
                    className="rounded p-1.5 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--accent-text)]"
                    aria-label="Edit dividend record"
                  >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                    </svg>
                  </button>
                  <button
                    onClick={() => onDelete(d.id)}
                    className="rounded p-1.5 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--semantic-danger)]"
                    aria-label="Delete dividend record"
                  >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                </div>
              </div>
              <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
                <div>
                  <span className="text-[var(--ink-muted)]">Ex-Date </span>
                  <span className="tabular-money text-[var(--ink-primary)]">
                    {new Date(d.exDate + 'T00:00:00').toLocaleDateString('en-US', {
                      month: 'short', day: 'numeric', year: 'numeric',
                    })}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--ink-muted)]">Pay Date </span>
                  <span className="tabular-money text-[var(--ink-primary)]">
                    {new Date(d.payDate + 'T00:00:00').toLocaleDateString('en-US', {
                      month: 'short', day: 'numeric', year: 'numeric',
                    })}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--ink-muted)]">Gross </span>
                  <span className="tabular-money text-[var(--ink-primary)]">
                    {money(gross)}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--ink-muted)]">Fee </span>
                  <span className="tabular-money text-[var(--ink-primary)]">
                    {d.fee > 0 ? money(d.fee) : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--ink-muted)]">Net </span>
                  <span className={`tabular-money ${net < 0 ? 'text-[var(--semantic-danger)]' : 'text-[var(--ink-primary)]'}`}>
                    {money(net)}
                  </span>
                </div>
              </div>
              {d.qty > 0 && (
                <div className="mt-0.5 text-xs text-[var(--ink-muted)]">
                  <span className="tabular-money">
                    {d.qty.toLocaleString()} × {money(d.rate)} = {money(gross)}
                  </span>
                </div>
              )}
              {d.dividendYield != null && (
                <div className="mt-0.5 text-xs text-[var(--ink-muted)]">
                  Yield: <span className="tabular-money">{d.dividendYield.toFixed(2)}%</span>
                </div>
              )}
              {d.type === 'stock' && d.sharesReceived != null && (
                <div className="mt-0.5 text-xs text-[var(--ink-muted)]">
                  Shares received: <span className="tabular-money">{d.sharesReceived.toFixed(4)}</span>
                </div>
              )}
              {d.notes && (
                <div className="mt-0.5 text-xs text-[var(--ink-muted)]">{d.notes}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
