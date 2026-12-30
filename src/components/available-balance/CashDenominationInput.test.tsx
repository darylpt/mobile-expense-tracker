import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CashDenominationInput } from './CashDenominationInput';

const mockGetCashDenominationsForAccountDate = jest.fn();
const mockAddCashDenomination = jest.fn();
const mockDeleteCashDenominationsByDate = jest.fn();

jest.mock('@/lib/idb', () => ({
  getCashDenominationsForAccountDate: (...args: unknown[]) =>
    mockGetCashDenominationsForAccountDate(...args),
  addCashDenomination: (...args: unknown[]) => mockAddCashDenomination(...args),
  deleteCashDenominationsByDate: (...args: unknown[]) =>
    mockDeleteCashDenominationsByDate(...args),
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ state: 'disabled', user: null, authGeneration: 0 }),
}));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({ isScopeVerified: true }),
}));

beforeEach(() => {
  mockGetCashDenominationsForAccountDate.mockReset().mockResolvedValue([]);
  mockAddCashDenomination.mockReset().mockResolvedValue(undefined);
  mockDeleteCashDenominationsByDate.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

test('carries the saved plain total without firing saves until an explicit breakdown save', async () => {
  const onTotalChange = jest.fn();
  render(
    <CashDenominationInput
      accountId="acct-cash"
      date="2026-12-30"
      fallbackTotal={1000}
      onTotalChange={onTotalChange}
    />,
  );
  await waitFor(() =>
    expect(mockGetCashDenominationsForAccountDate).toHaveBeenCalledWith(
      'acct-cash',
      '2026-12-30',
    ),
  );
  expect(screen.getByText('Showing your saved total until you enter a breakdown.')).toBeTruthy();
  expect(screen.getByText('₱1,000.00')).toBeTruthy();
  const saveButton = screen.getByRole('button', { name: 'Save Breakdown' }) as HTMLButtonElement;
  expect(saveButton.disabled).toBe(true);

  fireEvent.change(screen.getByLabelText('₱100'), { target: { value: '5' } });
  expect(screen.getByText('₱500.00')).toBeTruthy();
  expect(onTotalChange).not.toHaveBeenCalled();
  expect(mockAddCashDenomination).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Save Breakdown' }));
  await waitFor(() => expect(mockAddCashDenomination).toHaveBeenCalledWith({
    accountId: 'acct-cash',
    date: '2026-12-30',
    denomination: 100,
    count: 5,
  }));
  expect(mockDeleteCashDenominationsByDate).toHaveBeenCalledWith('2026-12-30', 'acct-cash');
  expect(onTotalChange).toHaveBeenCalledWith(500, { source: 'edit' });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Saved!' })).toBeTruthy());
});

test('loads an existing breakdown snapshot for its own account and hydrates the total on load', async () => {
  mockGetCashDenominationsForAccountDate.mockResolvedValue([
    { id: 'd1', accountId: 'acct-cash', date: '2026-12-30', denomination: 100, count: 10 },
    { id: 'd2', accountId: 'acct-cash', date: '2026-12-30', denomination: 50, count: 2 },
    // Another account's row (or a legacy null scope) must never hydrate this picker.
    { id: 'other', accountId: 'acct-other', date: '2026-12-30', denomination: 100, count: 99 },
    { id: 'legacy', accountId: null, date: '2026-12-30', denomination: 500, count: 1 },
  ]);
  const onTotalChange = jest.fn();
  render(
    <CashDenominationInput
      accountId="acct-cash"
      date="2026-12-30"
      onTotalChange={onTotalChange}
    />,
  );
  await waitFor(() =>
    expect(onTotalChange).toHaveBeenCalledWith(1100, { source: 'load' })
  );
  expect(screen.getByText('₱1,100.00')).toBeTruthy();
  expect((screen.getByLabelText('₱100') as HTMLInputElement).value).toBe('10');
  expect((screen.getByLabelText('₱500') as HTMLInputElement).value).toBe('0');
  const saveButton = screen.getByRole('button', { name: 'Save Breakdown' }) as HTMLButtonElement;
  expect(saveButton.disabled).toBe(false);
});

test('prefers a carried saved plain total over a conflicting stored breakdown and does not hydrate load total', async () => {
  mockGetCashDenominationsForAccountDate.mockResolvedValue([
    { id: 'd1', accountId: 'acct-cash', date: '2026-12-30', denomination: 100, count: 5 },
  ]);
  const onTotalChange = jest.fn();
  render(
    <CashDenominationInput
      accountId="acct-cash"
      date="2026-12-30"
      fallbackTotal={1234}
      onTotalChange={onTotalChange}
    />,
  );
  await waitFor(() => expect(mockGetCashDenominationsForAccountDate).toHaveBeenCalled());
  expect(screen.getByText('Showing your saved total until you enter a breakdown.')).toBeTruthy();
  expect(screen.getByText('₱1,234.00')).toBeTruthy();
  expect((screen.getByLabelText('₱100') as HTMLInputElement).value).toBe('0');
  const saveButton = screen.getByRole('button', { name: 'Save Breakdown' }) as HTMLButtonElement;
  expect(saveButton.disabled).toBe(true);
  expect(onTotalChange).not.toHaveBeenCalledWith(500, { source: 'load' });
  expect(onTotalChange).not.toHaveBeenCalled();

  // Editing starts from an empty breakdown, not the stale counts.
  fireEvent.change(screen.getByLabelText('₱100'), { target: { value: '2' } });
  expect(screen.getByText('₱200.00')).toBeTruthy();
  expect((screen.getByLabelText('₱500') as HTMLInputElement).value).toBe('0');
});

test('resets the saved indicator and counts when the account or date changes', async () => {
  mockGetCashDenominationsForAccountDate.mockResolvedValue([]);
  const { rerender } = render(
    <CashDenominationInput accountId="acct-cash" date="2026-12-30" />,
  );
  await waitFor(() => expect(mockGetCashDenominationsForAccountDate).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText('₱100'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Breakdown' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Saved!' })).toBeTruthy());

  mockGetCashDenominationsForAccountDate.mockResolvedValue([]);
  rerender(<CashDenominationInput accountId="acct-cash" date="2026-12-31" />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save Breakdown' })).toBeTruthy(),
  );
  expect((screen.getByLabelText('₱100') as HTMLInputElement).value).toBe('0');

  fireEvent.change(screen.getByLabelText('₱100'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Breakdown' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Saved!' })).toBeTruthy());

  mockGetCashDenominationsForAccountDate.mockResolvedValue([]);
  rerender(<CashDenominationInput accountId="acct-other" date="2026-12-31" />);
  await waitFor(() =>
    expect(mockGetCashDenominationsForAccountDate).toHaveBeenLastCalledWith(
      'acct-other',
      '2026-12-31',
    ),
  );
  expect(await screen.findByRole('button', { name: 'Save Breakdown' })).toBeTruthy();
  expect((screen.getByLabelText('₱100') as HTMLInputElement).value).toBe('0');
});
