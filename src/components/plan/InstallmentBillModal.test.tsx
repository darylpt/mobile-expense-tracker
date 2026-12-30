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

test('masks the computed Total/Monthly preview under hideAmounts while keeping inputs and term counts usable', () => {
  render(
    <InstallmentBillModal
      open
      bill={null}
      accounts={[CARD]}
      hideAmounts
      onClose={jest.fn()}
      onSave={jest.fn()}
    />,
  );

  fireEvent.change(screen.getByLabelText('Total Amount (₱)'), {
    target: { value: '1200' },
  });
  fireEvent.change(screen.getByLabelText('Total Terms'), {
    target: { value: '12' },
  });

  const preview = screen.getByTestId('installment-monthly-preview');
  expect(preview.textContent).toContain('Total preview: **** ÷ 12 terms ≈ ****/month');
  expect(preview.textContent).not.toContain('₱');
  expect((screen.getByLabelText('Total Amount (₱)') as HTMLInputElement).value).toBe('1200');
  expect((screen.getByLabelText('Total Terms') as HTMLInputElement).value).toBe('12');
});
