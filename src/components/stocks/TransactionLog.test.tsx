import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { TransactionLog } from './TransactionLog';
import type { Stock, StockTransaction } from '@/types';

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

const TX: StockTransaction = {
  id: 't1',
  stockId: 's1',
  date: '2026-01-02',
  type: 'buy',
  shares: 10,
  pricePerShare: 100,
  fees: 25,
  totalAmount: 1025,
  createdAt: 1,
  updatedAt: 1,
};

describe('TransactionLog hideAmounts', () => {
  test('masks displayed price/total/fee values and unfocused monetary edit inputs while shares stay visible', () => {
    const { container } = render(
      <TransactionLog
        transactions={[TX]}
        stocks={[STOCK]}
        hideAmounts
        onDelete={jest.fn()}
        onUpdate={jest.fn().mockResolvedValue(undefined)}
      />
    );
    expect(container.textContent).not.toContain('₱');
    expect(screen.getAllByText('****').length).toBeGreaterThan(0);
    expect(container.textContent).toContain('10.0000');

    const editButtons = screen.getAllByRole('button', { name: 'Edit transaction' });
    fireEvent.click(editButtons[0]);
    const priceInputs = screen.getAllByLabelText('Price per share') as HTMLInputElement[];
    expect(priceInputs.length).toBeGreaterThan(0);
    expect(priceInputs[0].type).toBe('number');
    expect(priceInputs[0].value).toBe('');
    expect(priceInputs[0].placeholder).toBe('****');
    // Shares quantity stays visible.
    expect((screen.getAllByLabelText('Shares')[0] as HTMLInputElement).value).toBe('10');

    fireEvent.focus(priceInputs[0]);
    expect(priceInputs[0].value).toBe('100');
    fireEvent.blur(priceInputs[0]);
    expect(priceInputs[0].value).toBe('');
    expect(priceInputs[0].placeholder).toBe('****');
  });
});
