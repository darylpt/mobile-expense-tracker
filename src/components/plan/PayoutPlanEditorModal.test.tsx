import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PayoutPlanEditorModal } from './PayoutPlanEditorModal';
import type { Account } from '@/types';

const ACCOUNTS: Account[] = [
  {
    id: 'acct-bank',
    name: 'BPI Checking',
    startingBalance: 1000,
    sortOrder: 0,
    accountClass: 'asset',
    accountType: 'bank',
    includeInSpendableTotal: true,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'acct-card',
    name: 'BPI Card',
    startingBalance: -2000,
    sortOrder: 1,
    accountClass: 'liability',
    accountType: 'credit_card',
    includeInSpendableTotal: false,
    createdAt: 1,
    updatedAt: 1,
  },
];

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

test('uses a bounded flex shell with scrollable body, sticky footer, and 44px-below-lg fields', () => {
  const onClose = jest.fn();
  render(
    <PayoutPlanEditorModal
      isOpen
      plan={null}
      accounts={ACCOUNTS}
      onClose={onClose}
      onSubmit={jest.fn()}
    />,
  );

  const modal = screen.getByTestId('payout-editor-modal');
  expect(modal.className).toContain('flex');
  expect(modal.className).toContain('max-h-[90dvh]');
  expect(modal.className).toContain('flex-col');
  expect(modal.className).toContain('overflow-hidden');

  const body = screen.getByTestId('payout-editor-scroll-body');
  expect(body.className).toContain('min-h-0');
  expect(body.className).toContain('flex-1');
  expect(body.className).toContain('overflow-y-auto');
  expect(body.className).toContain('overscroll-contain');

  const footer = screen.getByTestId('payout-editor-footer');
  expect(footer.className).toContain('shrink-0');
  expect(body.contains(footer)).toBe(false);
  expect(footer.contains(screen.getByTestId('btn-save-payout'))).toBe(true);
  expect(footer.contains(screen.getByTestId('btn-cancel-payout'))).toBe(true);
  expect(body.contains(screen.getByTestId('payout-date-input'))).toBe(true);

  const dateInput = screen.getByTestId('payout-date-input');
  expect(dateInput.className).toContain('min-h-11');
  expect(dateInput.className).toContain('lg:min-h-9');
  const numberInputs = body.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"]):not([type="radio"]):not([type="file"]), select, textarea');
  expect(numberInputs.length).toBeGreaterThan(1);
  for (const input of Array.from(numberInputs)) {
    expect(input.className).toContain('min-h-11');
    expect(input.className).toContain('lg:min-h-9');
  }

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onClose).toHaveBeenCalled();
});


test('validation errors render in the sticky footer above Cancel/Save, not in the scroll body', async () => {
  render(
    <PayoutPlanEditorModal
      isOpen
      plan={null}
      accounts={ACCOUNTS}
      onClose={jest.fn()}
      onSubmit={jest.fn()}
    />,
  );

  fireEvent.change(screen.getByTestId('payout-date-input'), {
    target: { value: '' },
  });
  fireEvent.click(screen.getByTestId('btn-save-payout'));

  const error = await screen.findByTestId('payout-editor-errors');
  const footer = screen.getByTestId('payout-editor-footer');
  const body = screen.getByTestId('payout-editor-scroll-body');
  const save = screen.getByTestId('btn-save-payout');
  expect(footer.contains(error)).toBe(true);
  expect(body.contains(error)).toBe(false);
  expect(
    error.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});
