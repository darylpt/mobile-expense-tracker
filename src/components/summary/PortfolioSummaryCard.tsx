'use client';

import React from 'react';
import type { HoldingsResult } from '@/lib/holdings';

export function PortfolioSummaryCard({ holdings }: { holdings: HoldingsResult | null }) {
  if (!holdings || holdings.holdings.length === 0) return null;

  const fmt = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const pct = (n: number | null) => n !== null ? `${n >= 0 ? '+' : ''}${n.toFixed(2)}%` : '—';
  const gainClass = (n: number | null) =>
    n === null ? '' : n >= 0 ? 'text-semantic-positive' : 'text-semantic-danger';

  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold ink-primary">
        📈 Portfolio
      </h2>
      <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Stat label="Market Value" value={holdings.totalMarketValue !== null ? fmt(holdings.totalMarketValue) : '—'} />
        <Stat label="Invested" value={fmt(holdings.totalCost)} />
        <Stat
          label="Unrealized G/L"
          value={`${fmt(holdings.totalUnrealizedGainLoss ?? 0)} (${pct(holdings.totalUnrealizedGainLossPct)})`}
          className={gainClass(holdings.totalUnrealizedGainLoss)}
        />
        <Stat label="Dividends" value={fmt(holdings.totalDividends)} />
      </div>
    </div>
  );
}

function Stat({ label, value, className = '' }: { label: string; value: string; className?: string }) {
  return (
    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-2">
      <p className="text-xs ink-muted">{label}</p>
      <p className={`text-sm font-semibold ink-primary tabular-nums ${className}`}>
        {value}
      </p>
    </div>
  );
}
