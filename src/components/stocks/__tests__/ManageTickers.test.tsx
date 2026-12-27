import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ManageTickers } from '@/components/stocks/ManageTickers';
import type { Stock } from '@/types';

const STOCKS: Stock[] = [
  {
    id: 'stock-a',
    ticker: 'BDO',
    name: 'BDO Unibank',
    currentPrice: 150,
    priceUpdatedAt: 1,
    sortOrder: 0,
    type: 'stock',
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'stock-b',
    ticker: 'BPI',
    name: 'Bank of the Philippine Islands',
    currentPrice: null,
    priceUpdatedAt: null,
    sortOrder: 1,
    type: 'stock',
    createdAt: 1,
    updatedAt: 1,
  },
];

describe('ManageTickers', () => {
  beforeEach(() => {
    window.localStorage.setItem(
      'pse_stocks_cache',
      JSON.stringify({ data: [], ts: Date.now() }),
    );
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    document.body.style.overflow = '';
    jest.clearAllMocks();
  });

  test('confirms ticker deletion through ConfirmDialog with Cancel focused first', async () => {
    const onDelete = jest.fn().mockResolvedValue(undefined);
    render(
      <ManageTickers
        stocks={STOCKS}
        onAdd={jest.fn().mockResolvedValue('new')}
        onUpdate={jest.fn().mockResolvedValue(undefined)}
        onDelete={onDelete}
        onMoveTo={jest.fn().mockResolvedValue(undefined)}
      />,
    );

    const deleteButton = screen.getByRole('button', { name: 'Delete BDO' });
    expect(deleteButton.className).toContain('text-[var(--semantic-danger)]');
    fireEvent.click(deleteButton);

    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('Delete Ticker');
    expect(dialog.textContent).toContain(
      'Delete "BDO" and all its transactions and dividends?',
    );
    expect(document.activeElement).toBe(screen.getByTestId('confirm-dialog-cancel'));

    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(deleteButton);
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith('stock-a'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  test('reorders tickers with keyboard Move up/down buttons beside drag handles', () => {
    const onMoveTo = jest.fn().mockResolvedValue(undefined);
    render(
      <ManageTickers
        stocks={STOCKS}
        onAdd={jest.fn().mockResolvedValue('new')}
        onUpdate={jest.fn().mockResolvedValue(undefined)}
        onDelete={jest.fn().mockResolvedValue(undefined)}
        onMoveTo={onMoveTo}
      />,
    );

    const bdoUp = screen.getByRole('button', { name: 'Move BDO up' }) as HTMLButtonElement;
    const bdoDown = screen.getByRole('button', { name: 'Move BDO down' }) as HTMLButtonElement;
    const bpiUp = screen.getByRole('button', { name: 'Move BPI up' }) as HTMLButtonElement;
    const bpiDown = screen.getByRole('button', { name: 'Move BPI down' }) as HTMLButtonElement;

    expect(bdoUp.disabled).toBe(true);
    expect(bpiDown.disabled).toBe(true);
    expect(bdoDown.disabled).toBe(false);
    expect(bpiUp.disabled).toBe(false);
    expect(bdoDown.getAttribute('type')).toBe('button');
    expect(bdoDown.className).toContain('h-11 w-11');
    expect(bdoDown.className).toContain('focus-visible:ring-2');

    fireEvent.click(bdoDown);
    expect(onMoveTo).toHaveBeenCalledWith('stock-a', 1);
    fireEvent.click(bpiUp);
    expect(onMoveTo).toHaveBeenCalledWith('stock-b', 0);

    expect(screen.getByText('₱150.00').className).toContain('tabular-money');
  });
});
