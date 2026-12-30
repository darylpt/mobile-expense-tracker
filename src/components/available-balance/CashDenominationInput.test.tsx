import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CashDenominationInput } from './CashDenominationInput';

const mockGetAllCashDenominations = jest.fn();
const mockAddCashDenomination = jest.fn();
const mockDeleteCashDenominationsByDate = jest.fn();

jest.mock('@/lib/idb', () => ({
  getAllCashDenominations: (...args: unknown[]) => mockGetAllCashDenominations(...args),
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
  mockGetAllCashDenominations.mockReset().mockResolvedValue([]);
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
      date="2026-12-30"
      fallbackTotal={1000}
      onTotalChange={onTotalChange}
    />,
  );
  await waitFor(() => expect(mockGetAllCashDenominations).toHaveBeenCalled());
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
    date: '2026-12-30',
    denomination: 100,
    count: 5,
  }));
  expect(mockDeleteCashDenominationsByDate).toHaveBeenCalledWith('2026-12-30');
  expect(onTotalChange).toHaveBeenCalledWith(500, { source: 'edit' });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Saved!' })).toBeTruthy());
});

test('loads an existing breakdown snapshot and hydrates the total on load', async () => {
  mockGetAllCashDenominations.mockResolvedValue([
    { id: 'd1', date: '2026-12-30', denomination: 100, count: 10 },
    { id: 'd2', date: '2026-12-30', denomination: 50, count: 2 },
  ]);
  const onTotalChange = jest.fn();
  render(
    <CashDenominationInput date="2026-12-30" onTotalChange={onTotalChange} />,
  );
  await waitFor(() =>
    expect(onTotalChange).toHaveBeenCalledWith(1100, { source: 'load' })
  );
  expect(screen.getByText('₱1,100.00')).toBeTruthy();
  expect((screen.getByLabelText('₱100') as HTMLInputElement).value).toBe('10');
  const saveButton = screen.getByRole('button', { name: 'Save Breakdown' }) as HTMLButtonElement;
  expect(saveButton.disabled).toBe(false);
});

test('prefers a carried saved plain total over a conflicting stored breakdown and does not hydrate load total', async () => {
  mockGetAllCashDenominations.mockResolvedValue([
    { id: 'd1', date: '2026-12-30', denomination: 100, count: 5 },
  ]);
  const onTotalChange = jest.fn();
  render(
    <CashDenominationInput
      date="2026-12-30"
      fallbackTotal={1234}
      onTotalChange={onTotalChange}
    />,
  );
  await waitFor(() => expect(mockGetAllCashDenominations).toHaveBeenCalled());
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

test('resets the saved indicator when the date changes', async () => {
  mockGetAllCashDenominations.mockResolvedValue([]);
  const { rerender } = render(<CashDenominationInput date="2026-12-30" />);
  await waitFor(() => expect(mockGetAllCashDenominations).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText('₱100'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Breakdown' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Saved!' })).toBeTruthy());

  mockGetAllCashDenominations.mockResolvedValue([]);
  rerender(<CashDenominationInput date="2026-12-31" />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save Breakdown' })).toBeTruthy(),
  );
  expect((screen.getByLabelText('₱100') as HTMLInputElement).value).toBe('0');
});
