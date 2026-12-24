import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SettingsPage from './page';
import { CsvImportPreview } from '@/components/forms/CsvImportPreview';
import type { DatasetReplacementMarker } from '@/lib/dataset-replacement';
import type { ParsedCsv } from '@/lib/csv-import';

let mockMarker: DatasetReplacementMarker | null;
const mockRefresh = jest.fn(async () => {});
const mockRecords: never[] = [];

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ state: 'authenticated', user: { id: 'user-1' } }),
}));
jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({ transactions: mockRecords, refreshTransactions: mockRefresh }),
}));
jest.mock('@/hooks/useAccounts', () => ({
  useAccounts: () => ({ accounts: mockRecords, isLoading: false, refreshAccounts: mockRefresh }),
}));
jest.mock('@/hooks/useCategories', () => ({
  useCategories: () => ({ categories: mockRecords, isLoading: false, refreshCategories: mockRefresh }),
}));
jest.mock('@/hooks/useStocks', () => ({
  useStocks: () => ({ stocks: mockRecords, isLoading: false }),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), refresh: jest.fn() }),
  usePathname: () => '/settings',
}));
jest.mock('@/components/layout/Header', () => ({ Header: () => null }));
jest.mock('@/components/stocks/ManageTickers', () => ({ ManageTickers: () => null }));
jest.mock('@/lib/idb', () => ({
  getDatasetReplacementMarker: async () => mockMarker,
  getOrphanAccountGroups: async () => [],
  getAutoBackup: () => null,
  getSyncQueueCount: async () => 0,
}));
jest.mock('@/lib/sync', () => ({
  backgroundSync: jest.fn(),
  resolveReplacementConflict: jest.fn(),
  retryPausedEntries: jest.fn(async () => 2),
  getSyncFailureSummary: jest.fn(async () => ({ paused: 0, blocked: 0, manual: 0, ownership: 0 })),
  resolveRevisionBlockedUploads: jest.fn(async () => 0),
}));

beforeEach(() => {
  window.history.replaceState(null, '', '/settings');
  localStorage.removeItem('passbook_label_mode');
  localStorage.removeItem('last_sync_time');
  mockMarker = {
    userId: 'user-1', generation: 2, snapshotId: 'snapshot', status: 'applied', snapshot: null,
    remoteGeneration: null, attempts: 0, lastError: null, updatedAt: 1,
  };
});

it.each(['Data Tools', 'Import / Export Data'])(
  'refreshes status and recovery controls while %s remains open', async (entry) => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(entry) }));
    const panel = within(screen.getByRole('heading', { name: 'Import from Google Sheets' }).closest('section')!);
    await panel.findByText('Saved locally and replaced in the cloud.');
    expect(screen.queryByRole('button', { name: 'Replace cloud data with this snapshot' })).toBeNull();

    await act(async () => {
      mockMarker = { ...mockMarker!, status: 'conflict', remoteGeneration: 2, lastError: 'Local edits waiting.' };
      window.dispatchEvent(new CustomEvent('sync-complete'));
    });
    await screen.findByRole('button', { name: 'Replace cloud data with this snapshot' });
    expect(screen.queryByText('Saved locally and replaced in the cloud.')).toBeNull();
    expect(panel.getByRole('status').textContent).toContain('Cloud records conflict with local edits.');
    expect(panel.getByRole('status').textContent).toContain('Local edits waiting.');
    expect(panel.queryByText(/another device/i)).toBeNull();
    expect(panel.getByText(/Replace the entire cloud dataset/).textContent).toContain('Cloud records conflict with local edits.');

    await act(async () => {
      mockMarker = { ...mockMarker!, remoteGeneration: 3, lastError: 'Cloud generation 3. Local edits waiting.' };
      window.dispatchEvent(new CustomEvent('sync-complete'));
    });
    await waitFor(() => expect(panel.getByRole('status').textContent).toContain('The cloud dataset was replaced by another device.'));
    expect(panel.getByRole('status').textContent).toContain('Cloud generation 3.');
    expect(panel.getByText(/Replace the entire cloud dataset/).textContent).toContain('The cloud dataset was replaced by another device.');
    expect(panel.queryByText(/after this import/)).toBeNull();

    await act(async () => {
      mockMarker = { ...mockMarker!, status: 'failed', lastError: 'Permission denied' };
      window.dispatchEvent(new CustomEvent('sync-complete'));
    });
    await screen.findByRole('button', { name: 'Retry cloud replacement' });
    expect(screen.queryByRole('button', { name: 'Replace cloud data with this snapshot' })).toBeNull();
    expect(panel.getByRole('status').textContent).toContain('Permission denied');

    await act(async () => {
      mockMarker = { ...mockMarker!, status: 'applied', lastError: null };
      window.dispatchEvent(new CustomEvent('sync-complete'));
    });
    await screen.findByText('Saved locally and replaced in the cloud.');
    expect(screen.queryByRole('button', { name: 'Retry cloud replacement' })).toBeNull();

    await act(async () => {
      mockMarker = null;
      window.dispatchEvent(new CustomEvent('sync-complete'));
    });
    await waitFor(() => expect(panel.queryByRole('status')).toBeNull());
  }
);

it('re-arms paused uploads from the cloud sync controls', async () => {
  const { retryPausedEntries, backgroundSync } = jest.requireMock('@/lib/sync') as {
    retryPausedEntries: jest.Mock;
    backgroundSync: jest.Mock;
  };

  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Preferences/ })[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry paused uploads' }));

  await waitFor(() => expect(retryPausedEntries).toHaveBeenCalledTimes(1));
  await screen.findByText('Paused work synced.');
  expect(backgroundSync).toHaveBeenCalled();
});

it('does not claim a completed sync while a replacement conflict is unresolved', async () => {
  mockMarker = {
    ...mockMarker!,
    status: 'conflict',
    remoteGeneration: 2,
    lastError: 'Local edits waiting.',
  };

  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Preferences/ })[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));

  await screen.findByText('Cloud replacement conflict — review it below.');
  expect(screen.queryByText('Synced!')).toBeNull();
  expect(localStorage.getItem('last_sync_time')).toBeNull();
});

it('updates localStorage passbook_label_mode cleanly from Passbook Statement Headers', async () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Preferences/ })[0]);

  expect(screen.queryByRole('heading', { name: 'Tab Visibility' })).toBeNull();

  const heading = await screen.findByRole('heading', { name: 'Passbook Statement Headers' });
  const section = within(heading.closest('section')!);

  const consumerRadio = section.getByRole('radio', {
    name: /Consumer: OUT \(-\) \/ IN \(\+\) \/ Balance/i,
  }) as HTMLInputElement;
  const accountingRadio = section.getByRole('radio', {
    name: /Accounting: Debit \/ Credit \/ Balance/i,
  }) as HTMLInputElement;

  expect(consumerRadio.checked).toBe(true);
  expect(accountingRadio.checked).toBe(false);

  fireEvent.click(accountingRadio);
  expect(localStorage.getItem('passbook_label_mode')).toBe('accounting');
  expect(accountingRadio.checked).toBe(true);
  expect(consumerRadio.checked).toBe(false);

  fireEvent.click(consumerRadio);
  expect(localStorage.getItem('passbook_label_mode')).toBe('consumer');
  expect(consumerRadio.checked).toBe(true);
  expect(accountingRadio.checked).toBe(false);
});

it('shows the 20,000-row cap and detected opening Carry over balances in CsvImportPreview', () => {
  const parsed: ParsedCsv = {
    accounts: [
      { id: 'a1', name: 'GoTyme', startingBalance: 5000, createdAt: 1, updatedAt: 1 },
      { id: 'a2', name: 'Maya', startingBalance: 1200, createdAt: 1, updatedAt: 1 },
      { id: 'a3', name: 'Cash', startingBalance: 0, createdAt: 1, updatedAt: 1 },
    ],
    categories: [
      { id: 'c1', name: 'Food', type: 'expense', createdAt: 1, updatedAt: 1 },
    ],
    transactions: [
      {
        id: 't1',
        date: '2026-04-02',
        amount: 250,
        type: 'expense',
        category: 'Food',
        fromAccount: 'a2',
        toAccount: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    errors: [],
    summary: {
      totalRows: 20000,
      validRows: 19995,
      errorRows: 0,
      accountCount: 3,
      categoryCount: 1,
      incomeCount: 0,
      expenseCount: 19995,
      transferCount: 0,
      carryOverCount: 5,
      totalAmount: 100000,
      truncated: true,
    },
  };

  render(
    <CsvImportPreview
      parsed={parsed}
      onImport={jest.fn()}
      onCancel={jest.fn()}
      isImporting={false}
    />
  );

  expect(screen.getByText(/max 20,000/)).toBeTruthy();
  expect(screen.queryByText(/max 2,000/)).toBeNull();
  expect(screen.getByText(/Opening Carry Overs/)).toBeTruthy();
  expect(screen.getByText(/including mid-year accounts/i)).toBeTruthy();
  expect(screen.getByText(/GoTyme:/)).toBeTruthy();
  expect(screen.getByText(/Maya:/)).toBeTruthy();
});
