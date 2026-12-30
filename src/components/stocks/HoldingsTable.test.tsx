import React from 'react';
import { render, screen } from '@testing-library/react';
import { HoldingsTable } from './HoldingsTable';
import type { HoldingsResult } from '@/lib/holdings';
import type { Stock } from '@/types';

const STOCK: Stock = {
  id: 's1',
  ticker: 'BDO',
  name: 'BDO Unibank',
  currentPrice: 110,
  priceUpdatedAt: 1,
  sortOrder: 0,
  type: 'stock',
  createdAt: 1,
  updatedAt: 1,
};

const HOLDINGS: HoldingsResult = {
  holdings: [
    {
      stockId: 's1',
      ticker: 'BDO',
      name: 'BDO Unibank',
      shares: 10,
      avgCostPerShare: 100,
      totalCost: 1000,
      currentPrice: 110,
      marketValue: 1100,
      unrealizedGainLoss: 100,
      unrealizedGainLossPct: 10,
    },
  ],
  totalCost: 1000,
  totalMarketValue: 1100,
  totalUnrealizedGainLoss: 100,
  totalUnrealizedGainLossPct: 10,
  totalRealizedGainLoss: 0,
  totalDividends: 0,
};

describe('HoldingsTable hideAmounts', () => {
  test('masks every displayed price/value while shares and names stay visible', () => {
    const { container } = render(
      <HoldingsTable holdings={HOLDINGS} stocks={[STOCK]} hideAmounts />
    );
    expect(container.textContent).not.toContain('₱');
    expect(screen.getAllByText('****').length).toBeGreaterThan(0);
    expect(screen.getAllByText('BDO').length).toBeGreaterThan(0);
    expect(container.textContent).toContain('10.0000');
  });

  test('formats visible negative gains with leading sign', () => {
    const negative: HoldingsResult = {
      ...HOLDINGS,
      holdings: [
        {
          ...HOLDINGS.holdings[0],
          unrealizedGainLoss: -50,
          unrealizedGainLossPct: -5,
        },
      ],
      totalUnrealizedGainLoss: -50,
      totalUnrealizedGainLossPct: -5,
    };
    const { container } = render(
      <HoldingsTable holdings={negative} stocks={[STOCK]} />
    );
    expect(container.textContent).toContain('-₱50.00');
    expect(container.textContent).not.toContain('₱-50');
  });
});
