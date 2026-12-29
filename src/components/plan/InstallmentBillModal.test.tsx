import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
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
