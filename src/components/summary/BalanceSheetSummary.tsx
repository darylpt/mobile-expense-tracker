// ============================================================
// BalanceSheetSummary - Compact Overview balance sheet card
//
// Emphasizes Net Worth with compact divided blocks for Spendable
// Cash, Credit & Payables, Savings & Goals, and optional
// Custodial / Shared. The redundant Saved-this-month memo lives
// in the Hero's Saved metric instead.
// ============================================================

'use client';

import React from 'react';
import type { BalanceSheetSummary as BalanceSheetSummaryData } from '@/lib/aggregations';
import { formatSignedPhp } from '@/lib/money';

type BalanceSheetWithLimit = BalanceSheetSummaryData & {
  creditOwedWithLimit?: number;
};

export interface BalanceSheetSummaryProps {
  balanceSheet: BalanceSheetSummaryData;
  hideAmounts?: boolean;
}

interface BalanceSheetBlock {
  label: string;
  value: string;
  sub: string;
  color: string;
}

export function BalanceSheetSummary({
  balanceSheet,
  hideAmounts = false,
}: BalanceSheetSummaryProps): React.JSX.Element {
  const creditOwedWithLimitProp = (balanceSheet as BalanceSheetWithLimit).creditOwedWithLimit;
  const creditOwedWithLimit =
    typeof creditOwedWithLimitProp === 'number'
      ? creditOwedWithLimitProp
      : balanceSheet.creditOwed;
  const utilizationPct =
    balanceSheet.creditLimitTotal > 0
      ? (creditOwedWithLimit / balanceSheet.creditLimitTotal) * 100
      : null;
  const hasCustodial = balanceSheet.custodialTotal !== 0;
  const creditColorClass =
    balanceSheet.creditOverpayment > 0
      ? 'text-semantic-positive'
      : utilizationPct !== null && utilizationPct >= 80
        ? 'text-semantic-danger'
        : utilizationPct !== null && utilizationPct >= 50
          ? 'text-semantic-warning'
          : 'ink-primary';
  const netWorthColorClass = balanceSheet.netWorth < 0 ? 'text-semantic-danger' : 'ink-primary';

  const blocks: BalanceSheetBlock[] = [
    {
      label: 'Spendable Cash',
      value: formatSignedPhp(balanceSheet.spendableCash, { hideAmounts }),
      sub: 'Cash, banks & e-wallets',
      color: 'ink-primary',
    },
    {
      label: 'Credit & Payables',
      value: formatSignedPhp(balanceSheet.creditOwed, { hideAmounts }),
      sub:
        utilizationPct !== null
          ? `${Math.round(utilizationPct)}% utilized`
          : balanceSheet.creditOwed > 0
            ? 'Amount owed'
            : 'No credit owed',
      color: creditColorClass,
    },
    {
      label: 'Savings & Goals',
      value: formatSignedPhp(balanceSheet.savingsAndGoals, { hideAmounts }),
      sub: 'Savings, investments & receivables',
      color: 'ink-primary',
    },
  ];

  if (hasCustodial) {
    blocks.push({
      label: 'Custodial / Shared',
      value: formatSignedPhp(balanceSheet.custodialTotal, { hideAmounts }),
      sub: 'Excluded from Net Worth',
      color: 'ink-primary',
    });
  }

  return (
    <section
      aria-label="Balance Sheet"
      className="surface-card border-hairline rounded-xl border p-4 shadow-xs sm:p-6"
    >
      <h2 className="text-base font-semibold ink-primary">Balance Sheet</h2>

      <div className="mt-3">
        <p className="text-xs font-medium uppercase tracking-wider ink-muted">Net Worth</p>
        <p
          data-testid="balance-sheet-net-worth"
          className={`tabular-money mt-1 whitespace-nowrap text-2xl font-bold sm:text-3xl ${netWorthColorClass}`}
        >
          {formatSignedPhp(balanceSheet.netWorth, {
            showPlus: balanceSheet.netWorth > 0,
            hideAmounts,
          })}
        </p>
        <p className="mt-0.5 text-xs ink-secondary">Assets minus liabilities</p>
      </div>

      <div className="mt-4 space-y-3 border-t border-[var(--border-hairline)] pt-4">
        {blocks.map((block) => (
          <div
            key={block.label}
            className="flex items-start justify-between gap-3 border-t border-[var(--border-hairline)] pt-3 first:border-t-0 first:pt-0"
          >
            <div className="min-w-0">
              <p className="break-words text-xs font-medium ink-secondary">{block.label}</p>
              <p className="mt-0.5 break-words text-xs ink-muted">{block.sub}</p>
            </div>
            <p
              className={`tabular-money shrink-0 whitespace-nowrap text-right text-sm font-semibold ${block.color}`}
            >
              {block.value}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
