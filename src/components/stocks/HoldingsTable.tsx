// ============================================================
// HoldingsTable - Portfolio holdings with summary row
// Desktop: full table. Mobile: card-based layout.
// ============================================================

'use client';

import React from 'react';
import { formatSignedPhp } from '@/lib/money';
import type { HoldingsResult, HoldingRow } from '@/lib/holdings';
import type { Stock } from '@/types';

interface HoldingsTableProps {
  holdings: HoldingsResult;
  stocks: Stock[];
  hideAmounts?: boolean;
}

export function HoldingsTable({ holdings, stocks, hideAmounts = false }: HoldingsTableProps) {
  const { holdings: rows } = holdings;

  const stockMap = new Map(stocks.map(s => [s.id, s]));
  const stockRows = rows.filter(r => stockMap.get(r.stockId)?.type !== 'fund');
  const fundRows = rows.filter(r => stockMap.get(r.stockId)?.type === 'fund');

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6 text-center shadow-sm">
        <p className="text-sm text-[var(--ink-muted)]">No holdings yet. Add buy transactions to get started.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* ── Stocks card ── */}
      {stockRows.length > 0 && (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] shadow-sm">
          <div className="px-4 pt-4 pb-1">
            <h3 className="text-sm font-semibold text-[var(--ink-primary)]">Stocks ({stockRows.length})</h3>
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Stock holdings</caption>
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-left text-xs font-medium uppercase text-[var(--ink-muted)]">
                  <th scope="col" className="px-4 pb-3 pt-3">Ticker</th>
                  <th scope="col" className="px-4 pb-3 pt-3 text-right">Shares</th>
                  <th scope="col" className="px-4 pb-3 pt-3 text-right">Avg Cost</th>
                  <th scope="col" className="px-4 pb-3 pt-3 text-right">Current Price</th>
                  <th scope="col" className="px-4 pb-3 pt-3 text-right">Market Value</th>
                  <th scope="col" className="px-4 pb-3 pt-3 text-right">Gain/Loss</th>
                  <th scope="col" className="px-4 pb-3 pt-3 text-right">Return</th>
                </tr>
              </thead>
              <tbody>
                {stockRows.map((r) => (
                  <HoldingRowDesktop key={r.stockId} row={r} hideAmounts={hideAmounts} />
                ))}
               </tbody>
             </table>
          </div>

          {/* ── Mobile cards (stock rows) ── */}
          <div className="divide-y divide-[var(--border-hairline)] md:hidden">
            {stockRows.map((r) => (
              <HoldingCard key={r.stockId} row={r} hideAmounts={hideAmounts} />
            ))}
          </div>
        </div>
      )}

      {/* ── Funds card ── */}
      {fundRows.length > 0 && (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] shadow-sm">
          <div className="px-4 pt-4 pb-1">
            <h3 className="text-sm font-semibold text-[var(--ink-primary)]">Funds ({fundRows.length})</h3>
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Fund holdings</caption>
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-left text-xs font-medium uppercase text-[var(--ink-muted)]">
                  <th scope="col" className="px-4 pb-3 pt-3">Ticker</th>
                  <th scope="col" className="px-4 pb-3 pt-3 text-right">Shares</th>
                  <th scope="col" className="px-4 pb-3 pt-3 text-right">Avg Cost</th>
                  <th scope="col" className="px-4 pb-3 pt-3 text-right">Current Price</th>
                  <th scope="col" className="px-4 pb-3 pt-3 text-right">Market Value</th>
                  <th scope="col" className="px-4 pb-3 pt-3 text-right">Total Cost</th>
                </tr>
              </thead>
              <tbody>
                {fundRows.map((r) => (
                  <FundRowDesktop key={r.stockId} row={r} hideAmounts={hideAmounts} />
                ))}
              </tbody>
            </table>
          </div>

          {/* ── Mobile cards (fund rows) ── */}
          <div className="divide-y divide-[var(--border-hairline)] md:hidden">
            {fundRows.map((r) => (
              <FundCard key={r.stockId} row={r} hideAmounts={hideAmounts} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Fund desktop row (no G/L columns) ──

function FundRowDesktop({ row, hideAmounts }: { row: HoldingRow; hideAmounts: boolean }) {
  const money = (amount: number) => formatSignedPhp(amount, { hideAmounts });
  return (
    <tr className="border-b border-[var(--border-hairline)] transition-colors hover:bg-[var(--surface-subtle)]">
      <td className="px-4 py-3 font-medium text-[var(--ink-primary)]">
        {row.ticker}
        <span className="ml-1.5 text-xs font-normal text-[var(--ink-muted)]">{row.name}</span>
      </td>
      <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
        {row.shares.toFixed(4)}
      </td>
      <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
        {money(row.avgCostPerShare)}
      </td>
      <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
        {row.currentPrice !== null ? money(row.currentPrice) : '—'}
      </td>
      <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
        {row.marketValue !== null ? money(row.marketValue) : '—'}
      </td>
      <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
        {money(row.totalCost)}
      </td>
    </tr>
  );
}

// ── Fund mobile card (no G/L lines) ──

function FundCard({ row, hideAmounts }: { row: HoldingRow; hideAmounts: boolean }) {
  const money = (amount: number) => formatSignedPhp(amount, { hideAmounts });
  return (
    <div className="px-4 py-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="font-medium text-[var(--ink-primary)]">{row.ticker}</span>
        <span className="text-xs text-[var(--ink-muted)]">{row.name}</span>
      </div>
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div>
          <span className="text-[var(--ink-muted)]">Shares </span>
          <span className="tabular-money text-[var(--ink-primary)]">{row.shares.toFixed(4)}</span>
        </div>
        <div>
          <span className="text-[var(--ink-muted)]">Avg </span>
          <span className="tabular-money text-[var(--ink-primary)]">{money(row.avgCostPerShare)}</span>
        </div>
        <div>
          <span className="text-[var(--ink-muted)]">Price </span>
          <span className="tabular-money text-[var(--ink-primary)]">
            {row.currentPrice !== null ? money(row.currentPrice) : '—'}
          </span>
        </div>
      </div>
      <div className="mt-1 grid grid-cols-2 gap-2 text-xs">
        <div>
          <span className="text-[var(--ink-muted)]">Value </span>
          <span className="tabular-money text-[var(--ink-primary)]">
            {row.marketValue !== null ? money(row.marketValue) : '—'}
          </span>
        </div>
        <div>
          <span className="text-[var(--ink-muted)]">Cost </span>
          <span className="tabular-money text-[var(--ink-primary)]">{money(row.totalCost)}</span>
        </div>
      </div>
    </div>
  );
}

// ── Desktop row ──

function HoldingRowDesktop({ row, hideAmounts }: { row: HoldingRow; hideAmounts: boolean }) {
  const money = (amount: number) => formatSignedPhp(amount, { hideAmounts });
  const gl = row.unrealizedGainLoss;
  const glPct = row.unrealizedGainLossPct;
  return (
    <tr className="border-b border-[var(--border-hairline)] transition-colors hover:bg-[var(--surface-subtle)]">
      <td className="px-4 py-3 font-medium text-[var(--ink-primary)]">
        {row.ticker}
        <span className="ml-1.5 text-xs font-normal text-[var(--ink-muted)]">{row.name}</span>
      </td>
      <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
        {row.shares.toFixed(4)}
      </td>
      <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
        {money(row.avgCostPerShare)}
      </td>
      <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
        {row.currentPrice !== null ? money(row.currentPrice) : '—'}
      </td>
      <td className="px-4 py-3 text-right tabular-money text-[var(--ink-primary)]">
        {row.marketValue !== null ? money(row.marketValue) : '—'}
      </td>
      <td className={`px-4 py-3 text-right tabular-money ${gainLossClass(gl)}`}>
        {gl !== null ? money(gl) : '—'}
      </td>
      <td className={`px-4 py-3 text-right tabular-money ${gainLossClass(gl)}`}>
        {glPct !== null ? `${glPct >= 0 ? '+' : ''}${glPct.toFixed(2)}%` : '—'}
      </td>
    </tr>
  );
}

// ── Mobile card ──

function HoldingCard({ row, hideAmounts }: { row: HoldingRow; hideAmounts: boolean }) {
  const money = (amount: number) => formatSignedPhp(amount, { hideAmounts });
  const gl = row.unrealizedGainLoss;
  const glPct = row.unrealizedGainLossPct;
  return (
    <div className="px-4 py-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="font-medium text-[var(--ink-primary)]">{row.ticker}</span>
        <span className="text-xs text-[var(--ink-muted)]">{row.name}</span>
      </div>
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div>
          <span className="text-[var(--ink-muted)]">Shares </span>
          <span className="tabular-money text-[var(--ink-primary)]">{row.shares.toFixed(4)}</span>
        </div>
        <div>
          <span className="text-[var(--ink-muted)]">Avg </span>
          <span className="tabular-money text-[var(--ink-primary)]">{money(row.avgCostPerShare)}</span>
        </div>
        <div>
          <span className="text-[var(--ink-muted)]">Price </span>
          <span className="tabular-money text-[var(--ink-primary)]">
            {row.currentPrice !== null ? money(row.currentPrice) : '—'}
          </span>
        </div>
      </div>
      <div className="mt-1 grid grid-cols-3 gap-2 text-xs">
        <div>
          <span className="text-[var(--ink-muted)]">Value </span>
          <span className="tabular-money text-[var(--ink-primary)]">
            {row.marketValue !== null ? money(row.marketValue) : '—'}
          </span>
        </div>
        <div className={`${gainLossClass(gl)}`}>
          <span className="text-[var(--ink-muted)]">G/L </span>
          <span className="tabular-money">
            {gl !== null ? money(gl) : '—'}
          </span>
        </div>
        <div className={`${gainLossClass(gl)}`}>
          <span className="text-[var(--ink-muted)]">Return </span>
          <span className="tabular-money">
            {glPct !== null ? `${glPct >= 0 ? '+' : ''}${glPct.toFixed(2)}%` : '—'}
          </span>
        </div>
      </div>
    </div>
  );
}

// ── Helper ──

function gainLossClass(value: number | null): string {
  if (value === null) return '';
  if (value > 0) return 'text-[var(--semantic-positive)]';
  if (value < 0) return 'text-[var(--semantic-danger)]';
  return 'text-[var(--ink-primary)]';
}
