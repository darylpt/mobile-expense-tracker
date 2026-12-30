// ============================================================
// StockTransactionForm.test.tsx — DD-115 masked monetary inputs
// ============================================================

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StockTransactionForm } from './StockTransactionForm';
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

afterEach(cleanup);

test('masks amount/price/fees inputs under hideAmounts while shares stay visible and save uses raw drafts', async () => {
  const onSubmit = jest.fn().mockResolvedValue(undefined);
  const { container } = render(
    <StockTransactionForm stocks={[STOCK]} hideAmounts onSubmit={onSubmit} />,
  );

  const sharesInput = screen.getByLabelText('Shares') as HTMLInputElement;
  const priceInput = screen.getByLabelText('Price per Share') as HTMLInputElement;
  const feesInput = screen.getByLabelText('Fees') as HTMLInputElement;
  expect(priceInput.value).toBe('');
  expect(priceInput.placeholder).toBe('****');
  expect(feesInput.value).toBe('');
  expect(feesInput.placeholder).toBe('****');
  // Shares is a quantity, not a peso amount — stays visible/usable.
  expect(sharesInput.placeholder).toBe('e.g. 100');
  fireEvent.change(screen.getByLabelText('Stock'), { target: { value: 's1' } });
  fireEvent.change(sharesInput, { target: { value: '10' } });
  expect(sharesInput.value).toBe('10');

  fireEvent.focus(priceInput);
  expect(priceInput.placeholder).toBe('0.00');
  fireEvent.change(priceInput, { target: { value: '100' } });
  expect(priceInput.value).toBe('100');
  fireEvent.blur(priceInput);
  expect(priceInput.value).toBe('');
  expect(container.innerHTML).not.toContain('value="100"');

  fireEvent.focus(feesInput);
  fireEvent.change(feesInput, { target: { value: '5' } });
  expect(feesInput.value).toBe('5');
  fireEvent.blur(feesInput);
  expect(feesInput.value).toBe('');

  // Computed preview stays masked.
  const totalRow = screen.getByText(/^Total \(/).parentElement as HTMLElement;
  expect(totalRow.textContent).toContain('****');
  expect(totalRow.textContent).not.toContain('₱');

  fireEvent.click(screen.getByRole('button', { name: /Add Transaction/i }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      stockId: 's1',
      shares: 10,
      pricePerShare: 100,
      fees: 5,
      totalAmount: 1005,
    }),
  );
});
