import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SettingsPage from './page';
import { CsvImportPreview } from '@/components/forms/CsvImportPreview';
import type { DatasetReplacementMarker } from '@/lib/dataset-replacement';
import type { ParsedCsv } from '@/lib/csv-import';
import type { Account, Category, Transaction, TransactionTemplate } from '@/types';
import { THEME_STORAGE_KEY } from '@/lib/theme';

let mockMarker: DatasetReplacementMarker | null;
let mockAutoBackup: { backup: unknown; timestamp: number } | null = null;
let mockIsScopeVerified = true;
let mockHideAmounts = false;
let mockOrphanGroups: Array<{
  accountId: string;
  transactions: Transaction[];
  inflow: number;
  outflow: number;
}> = [];
let mockAuthState: 'disabled' | 'loading' | 'authenticated' | 'unauthenticated' = 'authenticated';
let mockUserId: string | null = 'user-1';
let mockAuthGeneration = 0;
const mockImportAllData = jest.fn(async () => {});
const mockResyncAll = jest.fn(async () => ({ enqueued: 0, skipped: 0 }));
let mockSyncOverview: {
  paused: number;
  blocked: number;
  manual: number;
  ownership: number;
  upgrade: number;
  pending: number;
  recoverableDeletionsCount: number;
  datasetMarkerStatus: 'applied' | 'pending' | 'conflict' | 'failed' | null;
  datasetMarkerError: string | null;
  lastSyncTime: number | null;
};
let mockSearchParams = new URLSearchParams();
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockRefreshNav = jest.fn();
const mockRefresh = jest.fn(async () => {});
const mockRecords: never[] = [];
let mockTransactions: Transaction[] = [];
let mockAccounts: Account[] = [];
let mockCategories: Category[] = [];
const mockAddAccount = jest.fn(async (account: Omit<Account, 'id' | 'createdAt' | 'updatedAt'>) => {
  const id = `acct-${mockAccounts.length + 1}`;
  mockAccounts = [...mockAccounts, { ...account, id, createdAt: 1, updatedAt: 1 }];
  return id;
});
const mockUpdateAccount = jest.fn(async (account: Partial<Account> & Pick<Account, 'id'>) => {
  mockAccounts = mockAccounts.map((a) => (a.id === account.id ? { ...a, ...account } : a));
});
const mockDeleteAccount = jest.fn(async () => {});
const mockMoveAccountTo = jest.fn(async () => {});
const mockAddCategory = jest.fn(
  async (category: Omit<Category, 'id' | 'createdAt' | 'updatedAt'>) => {
    const id = `cat-${mockCategories.length + 1}`;
    mockCategories = [...mockCategories, { ...category, id, createdAt: 1, updatedAt: 1 }];
    return id;
  }
);
const mockUpdateCategory = jest.fn(async () => {});
const mockDeleteCategory = jest.fn(async () => {});
const mockMoveCategoryTo = jest.fn(async () => {});
let mockTemplates: TransactionTemplate[] = [];
const mockAddTemplate = jest.fn(async (input: Partial<TransactionTemplate>) => {
  const created = {
    ...input,
    id: `tpl-${mockTemplates.length + 1}`,
    sortOrder: mockTemplates.length * 1000,
    createdAt: 1,
    updatedAt: 1,
  } as TransactionTemplate;
  mockTemplates = [...mockTemplates, created];
  return created;
});
const mockUpdateTemplate = jest.fn(async () => mockTemplates[0]);
const mockDeleteTemplate = jest.fn(async () => {});
const mockMoveTemplateTo = jest.fn(async () => {});
const mockRefreshTemplates = jest.fn(async () => {});

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    state: mockAuthState,
    user: mockUserId ? { id: mockUserId } : null,
    authGeneration: mockAuthGeneration,
  }),
}));
jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => ({
    transactions: mockTransactions,
    refreshTransactions: mockRefresh,
    isScopeVerified: mockIsScopeVerified,
    hideAmounts: mockHideAmounts,
  }),
}));
jest.mock('@/hooks/useAccounts', () => ({
  useAccounts: () => ({
    accounts: mockAccounts,
    isLoading: false,
    refreshAccounts: mockRefresh,
    addAccount: mockAddAccount,
    updateAccount: mockUpdateAccount,
    deleteAccount: mockDeleteAccount,
    moveAccountTo: mockMoveAccountTo,
  }),
}));
jest.mock('@/hooks/useCategories', () => ({
  useCategories: () => ({
    categories: mockCategories,
    isLoading: false,
    refreshCategories: mockRefresh,
    addCategory: mockAddCategory,
    updateCategory: mockUpdateCategory,
    deleteCategory: mockDeleteCategory,
    moveCategoryTo: mockMoveCategoryTo,
  }),
}));
jest.mock('@/hooks/useStocks', () => ({
  useStocks: () => ({ stocks: mockRecords, isLoading: false }),
}));
jest.mock('@/hooks/useTemplates', () => ({
  useTemplates: () => ({
    templates: mockTemplates,
    isLoading: false,
    error: null,
    refreshTemplates: mockRefreshTemplates,
    addTemplate: mockAddTemplate,
    updateTemplate: mockUpdateTemplate,
    deleteTemplate: mockDeleteTemplate,
    moveTemplateTo: mockMoveTemplateTo,
  }),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    refresh: mockRefreshNav,
    back: jest.fn(),
  }),
  usePathname: () => '/settings',
  useSearchParams: () => mockSearchParams,
}));
jest.mock('@/components/layout/Header', () => ({ Header: () => null }));
jest.mock('@/components/stocks/ManageTickers', () => ({ ManageTickers: () => null }));
jest.mock('@/lib/idb', () => ({
  getDatasetReplacementMarker: async () => mockMarker,
  getRecoverableSyncDeletions: async () => [],
  restoreDeletedSnapshotAsNewCopy: jest.fn(async () => ({ storeName: 'stocks', newRecordId: 'new' })),
  dismissSyncDeletionSnapshot: jest.fn(async () => true),
  getOrphanAccountGroups: async () => mockOrphanGroups,
  getAutoBackup: () => mockAutoBackup,
  importAllData: (backup: unknown) => {
    void backup;
    return mockImportAllData();
  },
  resyncAll: () => mockResyncAll(),
  getSyncQueueCount: async () => 0,
  getAllTransactions: async () => mockTransactions,
  countTransactionsForCategory: (
    category: Pick<Category, 'id' | 'name' | 'type'>,
    transactions: Transaction[]
  ) => {
    let count = 0;
    for (const tx of transactions) {
      const matchesCategory =
        tx.categoryId === category.id ||
        (!tx.categoryId &&
          tx.category === category.name &&
          tx.type === category.type);
      const matchesFeeCategory =
        tx.feeCategoryId === category.id ||
        (category.type === 'expense' &&
          !tx.feeCategoryId &&
          (tx.feeAmount ?? 0) > 0 &&
          tx.feeCategory === category.name);
      if (matchesCategory || matchesFeeCategory) count += 1;
    }
    return count;
  },
}));
jest.mock('@/lib/sync', () => ({
  backgroundSync: jest.fn(),
  resolveReplacementConflict: jest.fn(),
  retryPausedEntries: jest.fn(async () => 2),
  getSyncFailureSummary: jest.fn(async () => ({
    paused: 0, blocked: 0, manual: 0, ownership: 0, upgrade: 0,
  })),
  resolveRevisionBlockedUploads: jest.fn(async () => 0),
  getSyncStatusOverview: jest.fn(async () => mockSyncOverview),
  getSyncIssueItems: jest.fn(async () => []),
  fetchCloudComparisonRow: jest.fn(async () => ({ status: 'missing' })),
  keepLocalRevisionEntry: jest.fn(async () => 'requeued'),
  useCloudCopyForEntry: jest.fn(async () => 'applied'),
  restoreBlockedDelete: jest.fn(async () => 'restored-local'),
  confirmBlockedDelete: jest.fn(async () => 'requeued'),
  discardManualEntry: jest.fn(async () => true),
  discardManualBlockedUploads: jest.fn(async () => 0),
  retrySyncEntry: jest.fn(async () => true),
  retryUpgradeBlockedEntries: jest.fn(async () => 0),
}));

beforeEach(() => {
  mockSearchParams = new URLSearchParams();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockRefreshNav.mockReset();
  window.history.replaceState(null, '', '/settings');
  localStorage.removeItem('passbook_label_mode');
  localStorage.removeItem('last_sync_time');
  localStorage.removeItem(THEME_STORAGE_KEY);
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.colorScheme = '';
  mockRefresh.mockClear();
  mockAccounts = [];
  mockCategories = [];
  mockTransactions = [];
  mockTemplates = [];
  mockAutoBackup = null;
  mockIsScopeVerified = true;
  mockHideAmounts = false;
  mockOrphanGroups = [];
  mockAuthState = 'authenticated';
  mockUserId = 'user-1';
  mockAuthGeneration = 0;
  mockImportAllData.mockClear();
  mockResyncAll.mockClear();
  mockAddAccount.mockClear();
  mockUpdateAccount.mockClear();
  mockDeleteAccount.mockClear();
  mockMoveAccountTo.mockClear();
  mockAddCategory.mockClear();
  mockUpdateCategory.mockClear();
  mockDeleteCategory.mockClear();
  mockMoveCategoryTo.mockClear();
  mockAddTemplate.mockClear();
  mockUpdateTemplate.mockClear();
  mockDeleteTemplate.mockClear();
  mockMoveTemplateTo.mockClear();
  mockRefreshTemplates.mockClear();
  mockMarker = {
    userId: 'user-1', generation: 2, snapshotId: 'snapshot', status: 'applied', snapshot: null,
    remoteGeneration: null, attempts: 0, lastError: null, updatedAt: 1,
  };
  mockSyncOverview = {
    paused: 0, blocked: 0, manual: 0, ownership: 0, upgrade: 0, pending: 0,
    recoverableDeletionsCount: 0, datasetMarkerStatus: 'applied',
    datasetMarkerError: null, lastSyncTime: null,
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
    expect(panel.getByRole('status').textContent).toContain('A full import conflicts with newer cloud data.');
    expect(panel.getByRole('status').textContent).not.toContain('Local edits waiting.');
    expect(panel.getByText(/Replace the entire cloud dataset/).textContent).toContain('A full import conflicts with newer cloud data.');

    await act(async () => {
      mockMarker = { ...mockMarker!, remoteGeneration: 3, lastError: 'Cloud generation 3. Local edits waiting.' };
      window.dispatchEvent(new CustomEvent('sync-complete'));
    });
    await waitFor(() => expect(panel.getByRole('status').textContent).toContain('Another device replaced your cloud data with a newer import.'));
    expect(panel.getByRole('status').textContent).not.toContain('Cloud generation 3.');
    expect(panel.getByText(/Replace the entire cloud dataset/).textContent).toContain('Another device replaced your cloud data with a newer import.');
    expect(panel.queryByText(/after this import/)).toBeNull();

    await act(async () => {
      mockMarker = { ...mockMarker!, status: 'failed', lastError: 'Permission denied' };
      window.dispatchEvent(new CustomEvent('sync-complete'));
    });
    await screen.findByRole('button', { name: 'Retry cloud replacement' });
    expect(screen.queryByRole('button', { name: 'Replace cloud data with this snapshot' })).toBeNull();
    expect(panel.getByRole('status').textContent).toContain('Your last full import couldn’t finish replacing cloud data. Retry cloud replacement below.');
    expect(panel.getByRole('status').textContent).not.toContain('Permission denied');
    expect(panel.getAllByText(/couldn’t finish replacing cloud data/).length).toBeGreaterThan(0);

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
  mockSyncOverview = { ...mockSyncOverview, paused: 2 };
  const { retryPausedEntries, backgroundSync } = jest.requireMock('@/lib/sync') as {
    retryPausedEntries: jest.Mock;
    backgroundSync: jest.Mock;
  };

  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Preferences/ })[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

  await waitFor(() => expect(retryPausedEntries).toHaveBeenCalledTimes(1));
  await screen.findByText('Retried 2 paused changes.');
  expect(backgroundSync).toHaveBeenCalled();
});

it('does not claim a completed sync while a replacement conflict is unresolved', async () => {
  mockMarker = {
    ...mockMarker!,
    status: 'conflict',
    remoteGeneration: 2,
    lastError: 'Local edits waiting.',
  };

  mockSyncOverview = {
    ...mockSyncOverview,
    datasetMarkerStatus: 'conflict',
    datasetMarkerError: 'Local edits waiting.',
  };
  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Preferences/ })[0]);
  await screen.findByText('Cloud replacement conflict');
  expect(screen.getByRole('link', { name: 'Review import conflict' }).getAttribute('href'))
    .toBe('/settings?section=data#cloud-replacement');
  expect(screen.queryByText('Synced all changes.')).toBeNull();
  expect(localStorage.getItem('last_sync_time')).toBeNull();
});

it('defaults the Appearance selector to Light without the dark class', async () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Preferences/ })[0]);

  const group = await screen.findByRole('radiogroup', { name: 'Appearance theme' });
  const light = within(group).getByTestId('theme-option-light');
  const twilight = within(group).getByTestId('theme-option-twilight');
  const system = within(group).getByTestId('theme-option-system');

  expect(light.getAttribute('aria-checked')).toBe('true');
  expect(twilight.getAttribute('aria-checked')).toBe('false');
  expect(system.getAttribute('aria-checked')).toBe('false');
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  expect(document.documentElement.style.colorScheme).toBe('light');
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  expect(screen.getByTestId('theme-active-description').textContent).toBe(
    'Whisper Lavender & white cards (default)'
  );
});

it('switches to Twilight, persists it, and adds the dark class to <html>', async () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Preferences/ })[0]);

  const group = await screen.findByRole('radiogroup', { name: 'Appearance theme' });
  const twilight = within(group).getByTestId('theme-option-twilight');
  fireEvent.click(twilight);

  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('twilight');
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(document.documentElement.style.colorScheme).toBe('dark');
  expect(twilight.getAttribute('aria-checked')).toBe('true');
  expect(within(group).getByTestId('theme-option-light').getAttribute('aria-checked')).toBe(
    'false'
  );
  expect(screen.getByTestId('theme-active-description').textContent).toBe(
    'Soft Deep Twilight Slate'
  );
});

it('switches back to Light, persists it, and removes the dark class', async () => {
  localStorage.setItem(THEME_STORAGE_KEY, 'twilight');
  document.documentElement.classList.add('dark');
  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Preferences/ })[0]);

  const group = await screen.findByRole('radiogroup', { name: 'Appearance theme' });
  const light = within(group).getByTestId('theme-option-light');
  fireEvent.click(light);

  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  expect(document.documentElement.style.colorScheme).toBe('light');
  expect(light.getAttribute('aria-checked')).toBe('true');
  expect(screen.getByTestId('theme-active-description').textContent).toBe(
    'Whisper Lavender & white cards (default)'
  );
});

it('persists System preference from the Appearance selector', async () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Preferences/ })[0]);

  const group = await screen.findByRole('radiogroup', { name: 'Appearance theme' });
  const system = within(group).getByTestId('theme-option-system');
  fireEvent.click(system);

  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('system');
  expect(system.getAttribute('aria-checked')).toBe('true');
  expect(document.documentElement.style.colorScheme).toBe('light');
  expect(screen.getByTestId('theme-active-description').textContent).toBe(
    'Match device Light / Dark setting'
  );
});

it('supports ArrowRight/ArrowLeft navigation in the Appearance radiogroup', async () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Preferences/ })[0]);

  const group = await screen.findByRole('radiogroup', { name: 'Appearance theme' });
  const light = within(group).getByTestId('theme-option-light');
  const twilight = within(group).getByTestId('theme-option-twilight');

  expect(light.getAttribute('tabindex')).toBe('0');
  expect(twilight.getAttribute('tabindex')).toBe('-1');

  light.focus();
  fireEvent.keyDown(light, { key: 'ArrowRight' });

  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('twilight');
  expect(document.documentElement.style.colorScheme).toBe('dark');
  expect(twilight.getAttribute('aria-checked')).toBe('true');
  expect(twilight.getAttribute('tabindex')).toBe('0');
  expect(light.getAttribute('tabindex')).toBe('-1');
  expect(document.activeElement).toBe(twilight);

  fireEvent.keyDown(twilight, { key: 'ArrowLeft' });

  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  expect(light.getAttribute('aria-checked')).toBe('true');
  expect(document.activeElement).toBe(light);
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  expect(document.documentElement.style.colorScheme).toBe('light');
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

it('creates a Credit Card with liability metadata and negated starting owed, then a Custodial account with rollup', async () => {
  const { rerender } = render(<SettingsPage />);

  fireEvent.click(screen.getByRole('button', { name: '+ Add Account' }));
  const table = screen.getByRole('table');
  let addRow = within(table).getByRole('button', { name: 'Save' }).closest('tr')!;

  fireEvent.change(within(addRow).getByLabelText('Account name'), {
    target: { value: 'BPI Visa' },
  });
  fireEvent.change(within(addRow).getByLabelText('Account Type'), {
    target: { value: 'credit_card' },
  });
  expect(within(addRow).queryByLabelText('Include in Spendable Cash')).toBeNull();
  expect(within(addRow).getByLabelText('Starting Amount Owed (₱)')).toBeTruthy();

  fireEvent.change(within(addRow).getByLabelText('Starting Amount Owed (₱)'), {
    target: { value: '5000' },
  });
  fireEvent.change(within(addRow).getByLabelText('Credit Limit (₱)'), {
    target: { value: '50000' },
  });
  fireEvent.change(within(addRow).getByLabelText('Statement Day (1–28)'), {
    target: { value: '14' },
  });
  fireEvent.change(within(addRow).getByLabelText('Payment Due Day (1–28)'), {
    target: { value: '4' },
  });
  fireEvent.change(within(addRow).getByLabelText('Rollup Group'), {
    target: { value: 'BPI Cards' },
  });
  fireEvent.click(within(addRow).getByRole('button', { name: 'Save' }));

  await waitFor(() => {
    expect(mockAddAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'BPI Visa',
        startingBalance: -5000,
        accountClass: 'liability',
        accountType: 'credit_card',
        includeInSpendableTotal: false,
        creditLimit: 50000,
        statementDay: 14,
        paymentDueDay: 4,
        rollupGroup: 'BPI Cards',
      })
    );
  });

  fireEvent.click(screen.getByRole('button', { name: '+ Add Account' }));
  addRow = within(screen.getByRole('table')).getByRole('button', { name: 'Save' }).closest('tr')!;
  fireEvent.change(within(addRow).getByLabelText('Account name'), {
    target: { value: 'Shared Pool' },
  });
  fireEvent.change(within(addRow).getByLabelText('Account Type'), {
    target: { value: 'custodial' },
  });
  fireEvent.change(within(addRow).getByLabelText('Starting balance'), {
    target: { value: '1200' },
  });
  expect(within(addRow).queryByLabelText('Include in Spendable Cash')).toBeNull();
  expect(
    within(addRow).getByText(
      'Custodial / shared accounts are always excluded from Spendable Cash and Net Worth'
    )
  ).toBeTruthy();
  fireEvent.change(within(addRow).getByLabelText('Rollup Group'), {
    target: { value: 'Family Pool' },
  });
  fireEvent.click(within(addRow).getByRole('button', { name: 'Save' }));

  await waitFor(() => {
    expect(mockAddAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Shared Pool',
        startingBalance: 1200,
        accountClass: 'asset',
        accountType: 'custodial',
        includeInSpendableTotal: false,
        creditLimit: null,
        statementDay: null,
        paymentDueDay: null,
        rollupGroup: 'Family Pool',
      })
    );
  });

  rerender(<SettingsPage />);
  await waitFor(() => {
    expect(screen.getAllByText('BPI Visa').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Credit Card').length).toBeGreaterThan(0);
    expect(screen.getAllByText('BPI Cards').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Custodial / Shared').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Family Pool').length).toBeGreaterThan(0);
  });
});

it('defaults Hide from pickers unchecked, shows the Archived badge, and emits boolean archived on add/edit', async () => {
  mockAccounts = [
    {
      id: 'acct-old',
      name: 'Old GoTyme',
      startingBalance: 100,
      sortOrder: 0,
      accountClass: 'asset',
      accountType: 'ewallet',
      includeInSpendableTotal: true,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      archived: true,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  render(<SettingsPage />);

  expect(screen.getAllByText('Archived').length).toBeGreaterThanOrEqual(2);
  const table = screen.getByRole('table');
  expect(within(table).getByText('Archived')).toBeTruthy();

  fireEvent.click(within(table).getByRole('button', { name: 'Edit' }));
  const editRow = within(table).getByRole('button', { name: 'Save' }).closest('tr')!;
  const editCheckbox = within(editRow).getByLabelText(
    'Hide from pickers'
  ) as HTMLInputElement;
  expect(editCheckbox.checked).toBe(true);
  expect(
    within(editRow).getByText(
      'Keeps this account out of new transaction, payout-plan, and installment pickers. History, balances, and reports stay visible.'
    )
  ).toBeTruthy();

  fireEvent.click(editCheckbox);
  fireEvent.click(within(editRow).getByRole('button', { name: 'Save' }));
  await waitFor(() => {
    expect(mockUpdateAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'acct-old',
        archived: false,
      })
    );
  });

  fireEvent.click(screen.getByRole('button', { name: '+ Add Account' }));
  const addRow = within(screen.getByRole('table'))
    .getByRole('button', { name: 'Save' })
    .closest('tr')!;
  const addCheckbox = within(addRow).getByLabelText(
    'Hide from pickers'
  ) as HTMLInputElement;
  expect(addCheckbox.checked).toBe(false);
  fireEvent.change(within(addRow).getByLabelText('Account name'), {
    target: { value: 'Retired Account' },
  });
  fireEvent.click(addCheckbox);
  fireEvent.click(within(addRow).getByRole('button', { name: 'Save' }));

  await waitFor(() => {
    expect(mockAddAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Retired Account',
        archived: true,
      })
    );
  });
});

it('allows deleting an archived account with no transactions through ConfirmDialog', async () => {
  mockAccounts = [
    {
      id: 'acct-archived-empty',
      name: 'Retired Empty',
      startingBalance: 0,
      sortOrder: 0,
      archived: true,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  render(<SettingsPage />);

  const table = screen.getByRole('table');
  fireEvent.click(within(table).getByRole('button', { name: 'Delete' }));
  await screen.findByRole('alertdialog');
  fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
  await waitFor(() =>
    expect(mockDeleteAccount).toHaveBeenCalledWith('acct-archived-empty')
  );
});

it('round-trips an overpaid liability starting balance without flipping its sign', async () => {
  mockAccounts = [
    {
      id: 'card-1',
      name: 'BPI Card',
      startingBalance: 500,
      sortOrder: 0,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 10000,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  render(<SettingsPage />);
  const table = screen.getByRole('table');
  expect(within(table).getByText('Credit: ₱500.00')).toBeTruthy();

  fireEvent.click(within(table).getByRole('button', { name: 'Edit' }));
  const editRow = within(table).getByRole('button', { name: 'Save' }).closest('tr')!;
  const startingInput = within(editRow).getByLabelText(
    'Starting Amount Owed (₱)'
  ) as HTMLInputElement;
  expect(startingInput.value).toBe('-500');

  fireEvent.click(within(editRow).getByRole('button', { name: 'Save' }));

  await waitFor(() => {
    expect(mockUpdateAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'card-1',
        startingBalance: 500,
        accountClass: 'liability',
        accountType: 'credit_card',
      })
    );
  });
});

it('passes creditLimit <= 0 through validation and surfaces the error', async () => {
  mockAddAccount.mockRejectedValueOnce(new Error('Credit limit must be a positive number.'));
  render(<SettingsPage />);

  fireEvent.click(screen.getByRole('button', { name: '+ Add Account' }));
  const addRow = within(screen.getByRole('table')).getByRole('button', { name: 'Save' }).closest('tr')!;
  fireEvent.change(within(addRow).getByLabelText('Account name'), {
    target: { value: 'Zero Limit Card' },
  });
  fireEvent.change(within(addRow).getByLabelText('Account Type'), {
    target: { value: 'credit_card' },
  });
  fireEvent.change(within(addRow).getByLabelText('Starting Amount Owed (₱)'), {
    target: { value: '100' },
  });
  fireEvent.change(within(addRow).getByLabelText('Credit Limit (₱)'), {
    target: { value: '0' },
  });
  fireEvent.click(within(addRow).getByRole('button', { name: 'Save' }));

  await waitFor(() => {
    expect(mockAddAccount).toHaveBeenCalledWith(
      expect.objectContaining({ creditLimit: 0 })
    );
  });
  await screen.findByText('Credit limit must be a positive number.');
});

it('forces custodial accounts out of Spendable Cash when editing', async () => {
  mockAccounts = [
    {
      id: 'cust-1',
      name: 'Family Pool',
      startingBalance: 1000,
      sortOrder: 0,
      accountClass: 'asset',
      accountType: 'custodial',
      includeInSpendableTotal: true,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  render(<SettingsPage />);
  const table = screen.getByRole('table');

  fireEvent.click(within(table).getByRole('button', { name: 'Edit' }));
  const editRow = within(table).getByRole('button', { name: 'Save' }).closest('tr')!;
  expect(within(editRow).queryByLabelText('Include in Spendable Cash')).toBeNull();
  expect(
    within(editRow).getByText(
      'Custodial / shared accounts are always excluded from Spendable Cash and Net Worth'
    )
  ).toBeTruthy();

  fireEvent.click(within(editRow).getByRole('button', { name: 'Save' }));
  await waitFor(() => {
    expect(mockUpdateAccount).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cust-1', includeInSpendableTotal: false })
    );
  });
});

it('retires the legacy Requires To Account control when adding an expense category', async () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Categories' })[0]);
  fireEvent.click(screen.getByRole('button', { name: '+ Add Expense Category' }));

  expect(screen.queryByText('Requires To Account')).toBeNull();

  const expenseGroup = screen.getByRole('heading', { name: 'Expense' }).parentElement!;
  const table = within(expenseGroup).getByRole('table');
  const addRow = within(table).getByRole('button', { name: 'Save' }).closest('tr')!;
  fireEvent.change(within(addRow).getByLabelText('Category name'), {
    target: { value: 'Coffee' },
  });
  fireEvent.click(within(addRow).getByRole('button', { name: 'Save' }));

  await waitFor(() => {
    expect(mockAddCategory).toHaveBeenCalledWith({ name: 'Coffee', type: 'expense' });
  });
  expect(mockAddCategory.mock.calls[0][0]).not.toHaveProperty('hasDestinationAccount');
});

it('blocks deleting a category referenced by categoryId even when the stored name is stale', async () => {
  mockCategories = [
    { id: 'cat-food', name: 'Food', type: 'expense', createdAt: 1, updatedAt: 1 },
  ];
  mockTransactions = [
    {
      id: 'tx-1',
      amount: 120,
      date: '2026-12-01',
      type: 'expense',
      category: 'Old Food Label',
      categoryId: 'cat-food',
      fromAccount: 'acct-1',
      toAccount: null,
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Categories' })[0]);
  const expenseGroup = screen.getByRole('heading', { name: 'Expense' }).parentElement!;
  const table = within(expenseGroup).getByRole('table');
  fireEvent.click(within(table).getByRole('button', { name: 'Delete' }));

  expect(await screen.findByText(/Cannot delete "Food"/)).toBeTruthy();
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(mockDeleteCategory).not.toHaveBeenCalled();
});

it('blocks deleting a category referenced by feeCategoryId on a transfer fee', async () => {
  mockCategories = [
    { id: 'cat-fees', name: 'Bank Fees', type: 'expense', createdAt: 1, updatedAt: 1 },
  ];
  mockTransactions = [
    {
      id: 'tx-fee',
      amount: 500,
      date: '2026-12-02',
      type: 'transaction',
      category: 'Transfer',
      fromAccount: 'acct-1',
      toAccount: 'acct-2',
      feeAmount: 15,
      feeCategory: 'Old Fee Label',
      feeCategoryId: 'cat-fees',
      createdAt: 2,
      updatedAt: 2,
    },
  ];

  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Categories' })[0]);
  const expenseGroup = screen.getByRole('heading', { name: 'Expense' }).parentElement!;
  const table = within(expenseGroup).getByRole('table');
  fireEvent.click(within(table).getByRole('button', { name: 'Delete' }));

  expect(await screen.findByText(/Cannot delete "Bank Fees"/)).toBeTruthy();
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(mockDeleteCategory).not.toHaveBeenCalled();
});

it('surfaces rename confirmation feedback and refreshes transactions/categories', async () => {
  mockCategories = [
    { id: 'cat-food', name: 'Food', type: 'expense', createdAt: 1, updatedAt: 1 },
  ];
  mockRefresh.mockClear();

  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Categories' })[0]);
  const expenseGroup = screen.getByRole('heading', { name: 'Expense' }).parentElement!;
  fireEvent.click(within(expenseGroup).getByRole('button', { name: 'Edit' }));

  const nameInput = within(expenseGroup).getAllByLabelText('Category name')[0];
  fireEvent.change(nameInput, { target: { value: 'Dining' } });
  fireEvent.click(within(expenseGroup).getAllByRole('button', { name: 'Save' })[0]);

  await waitFor(() => {
    expect(mockUpdateCategory).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cat-food', name: 'Dining', type: 'expense' })
    );
  });
  expect(
    await screen.findByText('Renamed category and updated linked transactions & budgets.')
  ).toBeTruthy();
  await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
  expect(mockRefreshTemplates).toHaveBeenCalledTimes(1);
});

it('refreshes templates after a same-SPA category rename so Templates editor shows the new category', async () => {
  mockAccounts = [
    {
      id: 'acct-1',
      name: 'Wallet',
      startingBalance: 0,
      accountClass: 'asset',
      accountType: 'cash',
      includeInSpendableTotal: true,
      createdAt: 1,
      updatedAt: 1,
    } as Account,
  ];
  mockCategories = [
    { id: 'cat-food', name: 'Food', type: 'expense', createdAt: 1, updatedAt: 1 },
    { id: 'cat-util', name: 'Utilities', type: 'expense', createdAt: 1, updatedAt: 1 },
  ];
  mockTemplates = [
    {
      id: 'tpl-1',
      name: 'Meal Template',
      type: 'expense',
      entryKind: 'standard',
      amount: 100,
      category: 'Food',
      categoryId: 'cat-food',
      fromAccount: 'acct-1',
      toAccount: null,
      description: '',
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      schedule: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  (mockUpdateCategory as jest.Mock).mockImplementationOnce(
    async (updates: Partial<Category> & Pick<Category, 'id'>) => {
      mockCategories = mockCategories.map((category) =>
        category.id === updates.id ? { ...category, ...updates } : category,
      );
      mockTemplates = mockTemplates.map((template) =>
        template.categoryId === updates.id
          ? { ...template, category: updates.name ?? template.category }
          : template,
      );
    },
  );

  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Categories' })[0]);
  const expenseGroup = screen.getByRole('heading', { name: 'Expense' }).parentElement!;
  fireEvent.click(within(expenseGroup).getAllByRole('button', { name: 'Edit' })[0]);
  fireEvent.change(within(expenseGroup).getAllByLabelText('Category name')[0], {
    target: { value: 'Dining' },
  });
  fireEvent.click(within(expenseGroup).getAllByRole('button', { name: 'Save' })[0]);
  await waitFor(() => expect(mockRefreshTemplates).toHaveBeenCalledTimes(1));

  fireEvent.click(screen.getByRole('button', { name: 'Templates' }));
  expect(screen.getByRole('heading', { name: 'Templates' })).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
  const categorySelect = screen.getByTestId(
    'template-category-select',
  ) as HTMLSelectElement;
  expect(categorySelect.value).toBe('Dining');
});


it('syncs settings sections with the URL, desktop replace, mobile push, and Back to hub', () => {
  mockSearchParams = new URLSearchParams('section=categories');
  render(<SettingsPage />);

  expect(screen.getByRole('main').id).toBe('main-content');
  expect(screen.getByRole('heading', { name: 'Categories' })).toBeTruthy();

  const backButton = screen.getByRole('button', { name: /Back to Settings/ });
  expect(backButton.getAttribute('type')).toBe('button');
  expect(backButton.className).toContain('min-h-11');
  fireEvent.click(backButton);
  expect(mockPush).toHaveBeenCalledWith('/settings');

  fireEvent.click(screen.getByRole('button', { name: 'Accounts' }));
  expect(mockReplace).toHaveBeenCalledWith('/settings?section=accounts', { scroll: false });
  expect(screen.getByRole('heading', { name: 'Accounts' })).toBeTruthy();
});

it('pushes ?section= from the mobile hub and returns to the hub', () => {
  render(<SettingsPage />);

  fireEvent.click(screen.getAllByRole('button', { name: 'Categories' })[1]);
  expect(mockPush).toHaveBeenCalledWith('/settings?section=categories');
  expect(screen.getByRole('heading', { name: 'Categories' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /Back to Settings/ }));
  expect(mockPush).toHaveBeenLastCalledWith('/settings');
  expect(screen.getByText('App Management')).toBeTruthy();
});

it('reorders accounts with keyboard Move up/down buttons beside drag handles', () => {
  mockAccounts = [
    {
      id: 'acct-a',
      name: 'Alpha Wallet',
      startingBalance: 0,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'acct-b',
      name: 'Beta Bank',
      startingBalance: 0,
      sortOrder: 1,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  render(<SettingsPage />);

  const alphaDown = screen.getAllByRole('button', { name: 'Move Alpha Wallet down' })[0];
  const betaUp = screen.getAllByRole('button', { name: 'Move Beta Bank up' })[0];
  expect(alphaDown.getAttribute('type')).toBe('button');
  expect(alphaDown.className).toContain('h-11');
  expect((screen.getAllByRole('button', { name: 'Move Alpha Wallet up' })[0] as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getAllByRole('button', { name: 'Move Beta Bank down' })[0] as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(alphaDown);
  expect(mockMoveAccountTo).toHaveBeenCalledWith('acct-a', 1);
  fireEvent.click(betaUp);
  expect(mockMoveAccountTo).toHaveBeenCalledWith('acct-b', 0);
});

it('confirms account deletion through ConfirmDialog with Cancel focused first', async () => {
  mockAccounts = [
    {
      id: 'acct-del',
      name: 'Old Wallet',
      startingBalance: 100,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  render(<SettingsPage />);

  const table = screen.getByRole('table');
  const deleteButton = within(table).getByRole('button', { name: 'Delete' });
  expect(deleteButton.className).toContain('text-[var(--semantic-danger)]');
  fireEvent.click(deleteButton);

  const dialog = await screen.findByRole('alertdialog');
  expect(dialog.textContent).toContain('Delete Account');
  expect(dialog.textContent).toContain('Old Wallet');
  expect(document.activeElement).toBe(screen.getByTestId('confirm-dialog-cancel'));
  expect(screen.getByTestId('confirm-dialog-confirm').className).toContain('danger');

  fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(mockDeleteAccount).not.toHaveBeenCalled();

  fireEvent.click(deleteButton);
  await screen.findByRole('alertdialog');
  fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
  await waitFor(() => expect(mockDeleteAccount).toHaveBeenCalledWith('acct-del'));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
});

it('confirms category deletion through ConfirmDialog and supports Cancel', async () => {
  mockCategories = [
    { id: 'cat-food', name: 'Food', type: 'expense', createdAt: 1, updatedAt: 1 },
  ];
  render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Categories' })[0]);

  const expenseGroup = screen.getByRole('heading', { name: 'Expense' }).parentElement!;
  const table = within(expenseGroup).getByRole('table');
  const deleteButton = within(table).getByRole('button', { name: 'Delete' });
  expect(deleteButton.className).toContain('text-[var(--semantic-danger)]');

  fireEvent.click(deleteButton);
  const dialog = screen.getByRole('alertdialog');
  expect(dialog.textContent).toContain('Delete Category');
  expect(dialog.textContent).toContain('Food');
  expect(document.activeElement).toBe(screen.getByTestId('confirm-dialog-cancel'));
  fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
  expect(mockDeleteCategory).not.toHaveBeenCalled();

  fireEvent.click(deleteButton);
  fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
  await waitFor(() => expect(mockDeleteCategory).toHaveBeenCalledWith('cat-food'));
});

it('re-checks verified scope when confirming auto-backup restore', async () => {
  mockAutoBackup = {
    backup: { version: 1, data: {} },
    timestamp: Date.now(),
  };
  const { rerender } = render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Data Tools|Import \/ Export Data/ })[0]);

  const restoreButton = await screen.findByRole('button', { name: 'Restore from auto-backup' });
  fireEvent.click(restoreButton);
  expect(screen.getByRole('alertdialog').textContent).toContain('Restore Auto-Backup');

  mockIsScopeVerified = false;
  rerender(<SettingsPage />);
  fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));

  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(mockImportAllData).not.toHaveBeenCalled();
  expect(screen.getAllByText('Local data is locked to another account.').length).toBeGreaterThan(0);
});

it('re-checks verified scope when confirming cloud replacement', async () => {
  mockMarker = {
    ...mockMarker!,
    status: 'conflict',
    remoteGeneration: 2,
    lastError: 'Local edits waiting.',
  };
  const { resolveReplacementConflict, backgroundSync } = jest.requireMock('@/lib/sync') as {
    resolveReplacementConflict: jest.Mock;
    backgroundSync: jest.Mock;
  };
  resolveReplacementConflict.mockClear();
  backgroundSync.mockClear();

  const { rerender } = render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Data Tools|Import \/ Export Data/ })[0]);

  const replaceButton = await screen.findByRole('button', {
    name: 'Replace cloud data with this snapshot',
  });
  fireEvent.click(replaceButton);
  expect(screen.getByRole('alertdialog').textContent).toContain('Replace Cloud Data');

  mockIsScopeVerified = false;
  rerender(<SettingsPage />);
  fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));

  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(resolveReplacementConflict).not.toHaveBeenCalled();
  expect(backgroundSync).not.toHaveBeenCalled();
  expect(screen.getAllByText('Local data is locked to another account.').length).toBeGreaterThan(0);
});

it('re-checks verified scope when confirming re-sync all', async () => {
  const { rerender } = render(<SettingsPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Preferences.*Sync/ })[0]);

  fireEvent.click(await screen.findByText('Advanced'));
  fireEvent.click(screen.getByRole('button', { name: 'Re-sync all' }));
  expect(screen.getByRole('alertdialog').textContent).toContain('Re-sync All Data');

  mockAuthGeneration = 1;
  rerender(<SettingsPage />);
  fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));

  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(mockResyncAll).not.toHaveBeenCalled();
  expect(screen.getAllByText('Local data is locked to another account.').length).toBeGreaterThan(0);
});


it('keeps the accounts desktop table at lg+ and uses stacked cards below lg', () => {
  mockAccounts = [
    {
      id: 'acct-liability',
      name: 'BPI Credit Card',
      startingBalance: -14250,
      sortOrder: 0,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 50000,
      statementDay: 5,
      paymentDueDay: 25,
      rollupGroup: null,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  render(<SettingsPage />);
  const accountsTable = screen.getByRole('table', { name: 'Accounts' });
  const tableWrapper = accountsTable.parentElement as HTMLElement;
  expect(tableWrapper.className).toContain('hidden');
  expect(tableWrapper.className).toContain('lg:block');
  expect(tableWrapper.className).not.toContain('md:block');
  expect(
    Array.from(document.querySelectorAll('div')).some(
      (el) =>
        el.className.includes('space-y-2') && el.className.includes('lg:hidden'),
    ),
  ).toBe(true);
});

it('deep-links ?section=templates and renders the Templates section with template rows', () => {
  mockSearchParams = new URLSearchParams('section=templates');
  mockTemplates = [
    {
      id: 'tpl-1',
      name: 'Internet Bill',
      type: 'expense',
      entryKind: 'standard',
      amount: 1699,
      category: 'Utilities',
      categoryId: 'cat-util',
      fromAccount: 'acct-1',
      toAccount: null,
      description: '',
      feeAmount: 0,
      feeCategory: null,
      feeCategoryId: null,
      schedule: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  render(<SettingsPage />);
  expect(screen.getByRole('heading', { name: 'Templates' })).toBeTruthy();
  expect(screen.getByTestId('templates-section').textContent).toContain('Internet Bill');
  fireEvent.click(screen.getByRole('button', { name: 'Accounts' }));
  expect(mockReplace).toHaveBeenCalledWith('/settings?section=accounts', { scroll: false });
});

it('pushes ?section=templates from the mobile hub Quick Add Templates entry', () => {
  mockSearchParams = new URLSearchParams();
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Quick Add Templates' }));
  expect(mockPush).toHaveBeenCalledWith('/settings?section=templates');
  expect(screen.getByRole('heading', { name: 'Templates' })).toBeTruthy();
});

it('masks account starting balances under hideAmounts while keeping account names and edit forms usable', () => {
  mockHideAmounts = true;
  mockAccounts = [
    {
      id: 'acct-asset',
      name: 'BPI Checking',
      startingBalance: 12345,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'acct-liability',
      name: 'BPI Credit Card',
      startingBalance: -14250,
      sortOrder: 1,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 50000,
      statementDay: 5,
      paymentDueDay: 25,
      rollupGroup: null,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'acct-overpaid',
      name: 'Rewards Card',
      startingBalance: 500,
      sortOrder: 2,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 10000,
      statementDay: 5,
      paymentDueDay: 25,
      rollupGroup: null,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  const { container } = render(<SettingsPage />);
  const table = screen.getByRole('table', { name: 'Accounts' });
  const assetTableRow = within(table)
    .getByText('BPI Checking')
    .closest('tr') as HTMLElement;
  expect(assetTableRow.textContent).toContain('****');
  expect(container.textContent).toContain('Starting: ****');
  expect(table.textContent).toContain('Owed: ****');
  expect(table.textContent).toContain('Credit: ****');
  expect(container.textContent).not.toContain('₱');
  expect(container.textContent).not.toContain('12,345');
  expect(container.textContent).not.toContain('14,250');

  // Edit form inputs stay usable: masked while unfocused, raw draft revealed on focus.
  const assetRow = within(table)
    .getByText('BPI Checking')
    .closest('tr') as HTMLElement;
  fireEvent.click(within(assetRow).getByRole('button', { name: 'Edit' }));
  const editRow = within(table).getByRole('button', { name: 'Save' }).closest('tr') as HTMLElement;
  const startingInput = within(editRow).getByLabelText(/Starting/i) as HTMLInputElement;
  expect(startingInput.value).toBe('');
  expect(startingInput.placeholder).toBe('****');
  fireEvent.focus(startingInput);
  expect(startingInput.value).toBe('12345');
  fireEvent.blur(startingInput);
  expect(startingInput.value).toBe('');
  // Non-monetary fields stay visible/usable.
  expect((within(editRow).getByLabelText('Account name') as HTMLInputElement).value).toBe('BPI Checking');
});

it('masks Missing Account Review totals and transaction amounts under hideAmounts', async () => {
  mockHideAmounts = true;
  mockSearchParams = new URLSearchParams('section=data');
  mockAccounts = [
    {
      id: 'acct-1',
      name: 'BPI Checking',
      startingBalance: 1000,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  mockOrphanGroups = [
    {
      accountId: 'missing-account-id',
      inflow: 2500,
      outflow: 1200,
      transactions: [
        {
          id: 'tx-orphan',
          amount: 1200,
          date: '2026-12-02',
          type: 'expense',
          category: 'Food',
          fromAccount: 'missing-account-id',
          toAccount: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    },
  ];
  render(<SettingsPage />);
  const section = await screen.findByRole('heading', { name: 'Missing Account Review' });
  const root = section.closest('section') as HTMLElement;
  await waitFor(() => expect(root.textContent).toContain('missing-account-id'));
  expect(root.textContent).toContain('In ****');
  expect(root.textContent).toContain('Out ****');
  expect(root.textContent).toContain('****');
  expect(root.textContent).not.toContain('₱');
  expect(root.textContent).not.toContain('2,500');
  expect(root.textContent).not.toContain('1,200');
  expect(root.textContent).toContain('Food');
});

it('renders persistent visible AccountFormFields labels tied by htmlFor/id and a 44px spendable checkbox row', () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '+ Add Account' }));
  const table = screen.getByRole('table');
  const addRow = within(table).getByRole('button', { name: 'Save' }).closest('tr')!;

  const nameInput = within(addRow).getByLabelText('Account name') as HTMLInputElement;
  expect(
    within(addRow).getByText('Account name', { selector: 'label' }).getAttribute('for'),
  ).toBe(nameInput.id);

  const startingInput = within(addRow).getByLabelText(
    'Starting balance',
  ) as HTMLInputElement;
  expect(
    within(addRow)
      .getByText('Starting balance', { selector: 'label' })
      .getAttribute('for'),
  ).toBe(startingInput.id);

  const rollupInput = within(addRow).getByLabelText('Rollup Group') as HTMLInputElement;
  expect(
    within(addRow).getByText('Rollup Group', { selector: 'label' }).getAttribute('for'),
  ).toBe(rollupInput.id);

  const spendableCheckbox = within(addRow).getByLabelText(
    'Include in Spendable Cash',
  );
  const spendableLabel = spendableCheckbox.closest('label') as HTMLElement;
  expect(spendableLabel.className).toContain('min-h-11');
  expect(spendableLabel.className).toContain('lg:min-h-9');

  fireEvent.change(within(addRow).getByLabelText('Account Type'), {
    target: { value: 'credit_card' },
  });
  for (const label of [
    'Starting Amount Owed (₱)',
    'Credit Limit (₱)',
    'Statement Day (1–28)',
    'Payment Due Day (1–28)',
  ]) {
    const input = within(addRow).getByLabelText(label) as HTMLInputElement;
    expect(
      within(addRow).getByText(label, { selector: 'label' }).getAttribute('for'),
    ).toBe(input.id);
  }
});

it('renders persistent visible Category inline labels tied by htmlFor/id', () => {
  mockSearchParams = new URLSearchParams('section=categories');
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '+ Add Expense Category' }));
  const inputs = screen.getAllByLabelText('Category name') as HTMLInputElement[];
  const visibleEditInput = inputs.find((input) => {
    const id = input.id;
    const label = document.querySelector(`label[for="${id}"]`);
    return label?.textContent === 'Category name';
  });
  expect(visibleEditInput).toBeTruthy();
  const label = document.querySelector(
    `label[for="${visibleEditInput!.id}"]`,
  ) as HTMLElement;
  expect(label.textContent).toBe('Category name');
});

it('masks CsvImportPreview amounts when hideAmounts is on while keeping counts and names', () => {
  const parsed: ParsedCsv = {
    accounts: [
      { id: 'a1', name: 'GoTyme', startingBalance: 5000, createdAt: 1, updatedAt: 1 },
      { id: 'a2', name: 'Maya', startingBalance: -1200, createdAt: 1, updatedAt: 1 },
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
      totalRows: 10,
      validRows: 9,
      errorRows: 0,
      accountCount: 2,
      categoryCount: 1,
      incomeCount: 0,
      expenseCount: 9,
      transferCount: 0,
      carryOverCount: 2,
      totalAmount: 1000,
      truncated: false,
    },
  };
  const { container } = render(
    <CsvImportPreview
      parsed={parsed}
      onImport={jest.fn()}
      onCancel={jest.fn()}
      isImporting={false}
      hideAmounts
    />
  );
  expect(container.textContent).not.toContain('₱');
  expect(container.textContent).toContain('****');
  expect(container.textContent).toContain('GoTyme');
  expect(container.textContent).toContain('Maya');
  expect(container.textContent).toContain('Valid Rows');
  expect(container.textContent).toContain('9');
});
