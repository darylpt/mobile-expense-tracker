import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CashFlowTrendChart } from './CashFlowTrendChart';
import type { OverviewTrendSeries } from '@/lib/trends';

afterEach(cleanup);

function makeSeries(): OverviewTrendSeries {
  const points = [
    { key: '2026-07', monthYear: { year: 2026, month: 6 }, shortLabel: 'Jul', fullLabel: 'July 2026', income: 1000, expenses: 600, net: 400, netWorth: 5000, hasActivity: true },
    { key: '2026-08', monthYear: { year: 2026, month: 7 }, shortLabel: 'Aug', fullLabel: 'August 2026', income: 1200, expenses: 800, net: 400, netWorth: 5400, hasActivity: true },
    { key: '2026-09', monthYear: { year: 2026, month: 8 }, shortLabel: 'Sep', fullLabel: 'September 2026', income: 1100, expenses: 900, net: 200, netWorth: 5600, hasActivity: true },
    { key: '2026-10', monthYear: { year: 2026, month: 9 }, shortLabel: 'Oct', fullLabel: 'October 2026', income: 2000, expenses: 1000, net: 1000, netWorth: 6600, hasActivity: true },
    { key: '2026-11', monthYear: { year: 2026, month: 10 }, shortLabel: 'Nov', fullLabel: 'November 2026', income: 1500, expenses: 1200, net: 300, netWorth: 6900, hasActivity: true },
    { key: '2026-12', monthYear: { year: 2026, month: 11 }, shortLabel: 'Dec', fullLabel: 'December 2026', income: 1800, expenses: 1400, net: 400, netWorth: 7300, hasActivity: true },
  ];
  return {
    points,
    maxCashFlow: 2000,
    minNetWorth: 5000,
    maxNetWorth: 7300,
    netWorthChange: 2300,
  };
}

test('renders 6 month labels, sr-only values, selected highlight, and Net pill', () => {
  const onSelectMonth = jest.fn();
  render(
    <CashFlowTrendChart
      series={makeSeries()}
      selectedMonthKey="2026-12"
      onSelectMonth={onSelectMonth}
    />,
  );

  const figure = screen.getByRole('figure', { name: 'Cash Flow Trend' });
  expect(figure).toBeTruthy();
  const grid = figure.querySelector('.grid');
  expect(grid?.className).toContain('grid-cols-3');
  expect(grid?.className).toContain('sm:grid-cols-6');

  for (const label of ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']) {
    expect(within(figure).getByText(label)).toBeTruthy();
  }
  expect(screen.getByTestId('cash-flow-selected-net').textContent).toContain('+₱400.00');

  const selectedButton = screen.getByTestId('cash-flow-month-2026-12');
  expect(selectedButton.getAttribute('aria-pressed')).toBe('true');
  expect(selectedButton.className).toContain('bg-[var(--accent-soft)]');
  expect(selectedButton.className).toContain('text-[var(--accent-text)]');
  const otherButton = screen.getByTestId('cash-flow-month-2026-07');
  expect(otherButton.getAttribute('aria-pressed')).toBe('false');

  const table = screen.getByRole('table', { name: 'Monthly cash flow trend' });
  expect(within(table).getByText('December 2026')).toBeTruthy();
  expect(within(table).getByText('₱1,800.00')).toBeTruthy();
  expect(within(table).getByText('₱1,400.00')).toBeTruthy();
  expect(within(table).getAllByText('+₱400.00').length).toBeGreaterThan(0);

  fireEvent.click(otherButton);
  expect(onSelectMonth).toHaveBeenCalledWith({ year: 2026, month: 6 });
});

test('hideAmounts masks DOM/table/geometry with flat neutral masked bars', () => {
  const { container } = render(
    <CashFlowTrendChart
      series={makeSeries()}
      selectedMonthKey="2026-12"
      hideAmounts
    />,
  );

  expect(container.textContent).not.toContain('₱');
  expect(container.textContent).not.toContain('1,800');
  expect(screen.getByTestId('cash-flow-selected-net').textContent).toContain('****');
  expect(screen.getByTestId('cash-flow-trend-summary').textContent).not.toContain('1,800');

  const table = screen.getByRole('table', { name: 'Monthly cash flow trend' });
  expect(within(table).getAllByText('****').length).toBeGreaterThanOrEqual(12);
  expect(table.textContent).not.toContain('₱');

  for (const key of makeSeries().points.map((p) => p.key)) {
    const incomeBar = screen.getByTestId(`cash-flow-income-bar-${key}`);
    const expenseBar = screen.getByTestId(`cash-flow-expense-bar-${key}`);
    expect(incomeBar.style.height).toBe('40%');
    expect(expenseBar.style.height).toBe('40%');
    expect(incomeBar.className).toContain('bg-[var(--surface-subtle)]');
    expect(incomeBar.className).not.toContain('semantic-positive');
    expect(expenseBar.className).toContain('bg-[var(--surface-subtle)]');
    expect(expenseBar.className).not.toContain('semantic-danger');
  }
});

test('zero dataset renders finite bars without NaN or Infinity', () => {
  const series = makeSeries();
  const zeroSeries: OverviewTrendSeries = {
    ...series,
    points: series.points.map((p) => ({
      ...p,
      income: 0,
      expenses: 0,
      net: 0,
      netWorth: 0,
    })),
    maxCashFlow: 0,
    minNetWorth: 0,
    maxNetWorth: 0,
    netWorthChange: 0,
  };
  const { container } = render(
    <CashFlowTrendChart series={zeroSeries} selectedMonthKey="2026-12" />,
  );
  expect(container.innerHTML).not.toContain('NaN');
  expect(container.innerHTML).not.toContain('Infinity');
  for (const key of zeroSeries.points.map((p) => p.key)) {
    expect(screen.getByTestId(`cash-flow-income-bar-${key}`).style.height).toBe('0%');
    expect(screen.getByTestId(`cash-flow-expense-bar-${key}`).style.height).toBe('0%');
  }
});


test('refund-dominant negative monthly expenses clamp to a zero-height bar', () => {
  const base = makeSeries();
  const series: OverviewTrendSeries = {
    ...base,
    points: base.points.map((point, index) => {
      if (index === 0) {
        return {
          ...point,
          income: 0,
          expenses: -300,
          net: 300,
        };
      }
      if (index === 1) {
        return {
          ...point,
          income: 200,
          expenses: 100,
          net: 100,
        };
      }
      return { ...point, income: 0, expenses: 0, net: 0 };
    }),
    maxCashFlow: 200,
    netWorthChange: 0,
  };
  render(<CashFlowTrendChart series={series} selectedMonthKey="2026-07" />);
  const july = series.points[0].key;
  expect(screen.getByTestId(`cash-flow-income-bar-${july}`).style.height).toBe('0%');
  expect(screen.getByTestId(`cash-flow-expense-bar-${july}`).style.height).toBe('0%');
  const august = series.points[1].key;
  expect(screen.getByTestId(`cash-flow-income-bar-${august}`).style.height).toBe('100%');
  expect(screen.getByTestId(`cash-flow-expense-bar-${august}`).style.height).toBe('50%');
});
