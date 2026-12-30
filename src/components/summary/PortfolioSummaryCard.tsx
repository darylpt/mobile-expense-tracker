'use client';

import React from 'react';
import type { HoldingsResult } from '@/lib/holdings';
import { formatSignedPhp } from '@/lib/money';

interface PortfolioSummaryCardProps {
  holdings: HoldingsResult | null;
  hideAmounts?: boolean;
}

export function PortfolioSummaryCard({ holdings, hideAmounts = false }: PortfolioSummaryCardProps) {
  if (!holdings || holdings.holdings.length === 0) return null;

  const fmt = (n: number) => formatSignedPhp(n, { hideAmounts });
  const pct = (n: number | null) => n !== null ? `${n >= 0 ? '+' : ''}${n.toFixed(2)}%` : '—';
  const gainClass = (n: number | null) =>
    n === null ? '' : n >= 0 ? 'text-semantic-positive' : 'text-semantic-danger';

  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 shadow-sm">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold ink-primary">
        <svg
          className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={1.5}
          stroke="currentColor"
          aria-hidden="true"
          focusable="false"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M2.25 18L9 11.25l4.306 4.307a11.95 11.95 0 015.814-5.519l2.74-1.22m0 0l-5.94-2.28m5.94 2.28l-2.28 5.941"
          />
        </svg>
        <span>Portfolio</span>
      </h2>
      <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Stat label="Market Value" value={holdings.totalMarketValue !== null ? fmt(holdings.totalMarketValue) : '—'} />
        <Stat label="Invested" value={fmt(holdings.totalCost)} />
        <Stat
          label="Unrealized Gain / Loss"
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
      <p className={`tabular-money text-sm font-semibold ink-primary ${className}`}>
        {value}
      </p>
    </div>
  );
}
