import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { InstallmentBillModal } from './InstallmentBillModal';
import type { Account } from '@/types';

const CARD: Account = {
  id: 'acct-card',
  name: 'BPI Card',
  startingBalance: -2000,
  sortOrder: 0,
  accountClass: 'liability',
  accountType: 'credit_card',
  includeInSpendableTotal: false,
  statementDay: 5,
  paymentDueDay: 25,
  creditLimit: 50000,
  createdAt: 1,
  updatedAt: 1,
};

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

test('uses min-h-11 lg:min-h-9 on modal inputs and the custom split-ratio input', () => {
  render(
    <InstallmentBillModal
      open
      bill={null}
      accounts={[CARD]}
      onClose={jest.fn()}
      onSave={jest.fn()}
    />,
  );

  const accountSelect = screen.getByLabelText('Liability Account');
  expect(accountSelect.className).toContain('min-h-11');
  expect(accountSelect.className).toContain('lg:min-h-9');

  const customRatio = screen.getByLabelText('Custom ratio');
  expect(customRatio.className).toContain('min-h-11');
  expect(customRatio.className).toContain('lg:min-h-9');

  const fields = document.querySelectorAll<HTMLElement>('[role="dialog"] input:not([type="checkbox"]):not([type="radio"]):not([type="file"]), [role="dialog"] select, [role="dialog"] textarea');
  expect(fields.length).toBeGreaterThan(2);
  for (const field of Array.from(fields)) {
    expect(field.className).toContain('min-h-11');
    expect(field.className).toContain('lg:min-h-9');
  }
});

test('masks the computed Total/Monthly preview and unfocused monetary inputs under hideAmounts while term counts stay visible', () => {
  const onSave = jest.fn().mockResolvedValue(undefined);
  render(
    <InstallmentBillModal
      open
      bill={null}
      accounts={[CARD]}
      hideAmounts
      onClose={jest.fn()}
      onSave={onSave}
    />,
  );

  const totalInput = screen.getByLabelText('Total Amount (₱)') as HTMLInputElement;
  const monthlyInput = screen.getByLabelText('Monthly Bill (₱)') as HTMLInputElement;
  const termsInput = screen.getByLabelText('Total Terms') as HTMLInputElement;
  expect(totalInput.value).toBe('');
  expect(totalInput.placeholder).toBe('****');
  expect(monthlyInput.value).toBe('');
  expect(monthlyInput.placeholder).toBe('****');
  expect(termsInput.value).toBe('');

  fireEvent.focus(totalInput);
  expect(totalInput.value).toBe('');
  fireEvent.change(totalInput, { target: { value: '1200' } });
  expect(totalInput.value).toBe('1200');
  expect(totalInput.placeholder).toBe('Optional');

  // Term counts are not monetary and stay visible/usable without masking.
  fireEvent.change(termsInput, { target: { value: '12' } });
  expect(termsInput.value).toBe('12');

  const preview = screen.getByTestId('installment-monthly-preview');
  expect(preview.textContent).toContain('Total preview: **** ÷ 12 terms ≈ ****/month');
  expect(preview.textContent).not.toContain('₱');

  fireEvent.blur(totalInput);
  expect(totalInput.value).toBe('');
  expect(totalInput.placeholder).toBe('****');

  fireEvent.focus(monthlyInput);
  fireEvent.change(monthlyInput, { target: { value: '100' } });
  fireEvent.blur(monthlyInput);
  expect(monthlyInput.value).toBe('');
  expect(monthlyInput.placeholder).toBe('****');

  fireEvent.click(screen.getByRole('button', { name: 'Add Bill' }));
});
