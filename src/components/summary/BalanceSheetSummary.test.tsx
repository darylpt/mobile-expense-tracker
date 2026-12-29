import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { BalanceSheetSummary } from './BalanceSheetSummary';
import type { BalanceSheetSummary as BalanceSheetData } from '@/lib/aggregations';
import type { OverviewTrendSeries } from '@/lib/trends';

afterEach(cleanup);

const BASE_SHEET: BalanceSheetData = {
  spendableCash: 1000,
  savingsAndGoals: 500,
  custodialTotal: 0,
  creditOwed: 0,
  creditOwedWithLimit: 0,
  creditLimitTotal: 0,
  creditOverpayment: 0,
  netWorth: 7300,
  grossTotalWithCustodial: 7300,
  rollups: [],
  monthlySaved: 0,
  internalTransfersTotal: 0,
};

function makeSeries(netWorths: number[]): OverviewTrendSeries {
  const points = netWorths.map((netWorth, index) => ({
    key: `2026-0${index + 1}`,
    monthYear: { year: 2026, month: index },
    shortLabel: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'][index] ?? `M${index}`,
    fullLabel: `Month ${index + 1} 2026`,
    income: 0,
    expenses: 0,
    net: 0,
    netWorth,
    hasActivity: true,
  }));
  return {
    points,
    maxCashFlow: 0,
    minNetWorth: Math.min(...netWorths),
    maxNetWorth: Math.max(...netWorths),
    netWorthChange: netWorths[netWorths.length - 1] - netWorths[0],
  };
}

test('renders positive net-worth sparkline, delta, semantic color, and sr-only table', () => {
  const { container } = render(
    <BalanceSheetSummary
      balanceSheet={BASE_SHEET}
      trendSeries={makeSeries([100, 120, 90, 150, 170, 200])}
    />,
  );
  expect(screen.getByTestId('balance-sheet-net-worth-trend-delta').textContent).toBe(
    '6-mo: +₱100.00',
  );
  expect(screen.getByTestId('balance-sheet-net-worth-trend-delta').className).toContain(
    'text-semantic-positive',
  );
  const svg = screen.getByTestId('balance-sheet-net-worth-sparkline');
  expect(svg.querySelector('polyline')).toBeTruthy();
  expect(svg.querySelector('path')).toBeTruthy();
  expect(svg.querySelector('circle')).toBeTruthy();
  expect(svg.innerHTML).toContain('var(--semantic-positive)');
  expect(container.innerHTML).not.toContain('NaN');

  const table = screen.getByRole('table', { name: 'Monthly net worth trend' });
  expect(within(table).getAllByRole('row')).toHaveLength(7);
  expect(within(table).getByText('₱200.00')).toBeTruthy();
});

test('renders negative delta in danger color and handles all-equal values as centered horizontal line', () => {
  const { rerender } = render(
    <BalanceSheetSummary
      balanceSheet={BASE_SHEET}
      trendSeries={makeSeries([500, 450, 400])}
    />,
  );
  const delta = screen.getByTestId('balance-sheet-net-worth-trend-delta');
  expect(delta.textContent).toBe('3-mo: -₱100.00');
  expect(delta.className).toContain('text-semantic-danger');
  expect(screen.getByTestId('balance-sheet-net-worth-sparkline').innerHTML).toContain(
    'var(--semantic-danger)',
  );

  rerender(
    <BalanceSheetSummary
      balanceSheet={BASE_SHEET}
      trendSeries={makeSeries([300, 300, 300, 300, 300, 300])}
    />,
  );
  const svg = screen.getByTestId('balance-sheet-net-worth-sparkline');
  const points = svg.querySelector('polyline')?.getAttribute('points') ?? '';
  const ys = points
    .trim()
    .split(' ')
    .map((pair) => Number(pair.split(',')[1]));
  expect(ys).toHaveLength(6);
  for (const y of ys) {
    expect(Number.isFinite(y)).toBe(true);
    expect(y).toBe(22);
  }
});

test('hideAmounts masks delta/table and renders only a flat muted baseline; absent prop omits sparkline', () => {
  const { container, rerender } = render(
    <BalanceSheetSummary
      balanceSheet={BASE_SHEET}
      hideAmounts
      trendSeries={makeSeries([100, 120, 90, 150, 170, 200])}
    />,
  );
  expect(container.textContent).not.toContain('₱');
  expect(screen.getByTestId('balance-sheet-net-worth-trend-delta').textContent).toBe(
    '6-mo: ****',
  );
  const svg = screen.getByTestId('balance-sheet-net-worth-sparkline');
  expect(svg.querySelector('line')).toBeTruthy();
  expect(svg.querySelector('polyline')).toBeNull();
  expect(svg.querySelector('path')).toBeNull();
  expect(svg.querySelector('circle')).toBeNull();
  expect(svg.innerHTML).not.toContain('semantic');
  const table = screen.getByRole('table', { name: 'Monthly net worth trend' });
  expect(within(table).getAllByText('****')).toHaveLength(6);

  rerender(<BalanceSheetSummary balanceSheet={BASE_SHEET} />);
  expect(screen.queryByTestId('balance-sheet-net-worth-trend')).toBeNull();
});
