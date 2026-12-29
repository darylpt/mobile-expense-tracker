import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CloudSyncSection } from './CloudSyncSection';
import type {
  CloudComparisonResult,
  SyncIssueItem,
  SyncStatusOverview,
} from '@/lib/sync';
import type { SyncDeletionSnapshot } from '@/lib/idb';

const USER = 'user-1';
let mockAuth: {
  state: 'disabled' | 'loading' | 'authenticated' | 'unauthenticated';
  user: { id: string; email?: string } | null;
  authGeneration: number;
};
let mockTx: { isScopeVerified: boolean; hideAmounts: boolean };
let mockOverview: SyncStatusOverview;
let mockItems: SyncIssueItem[];
let mockDeletions: SyncDeletionSnapshot[];
let mockCloudResult: CloudComparisonResult;

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => mockAuth,
}));

jest.mock('@/context/TransactionContext', () => ({
  useTransactionContext: () => mockTx,
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    children,
    href,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

jest.mock('@/lib/idb', () => ({
  getRecoverableSyncDeletions: jest.fn(async () => mockDeletions),
  resyncAll: jest.fn(async () => ({ enqueued: 1, skipped: 0 })),
  restoreDeletedSnapshotAsNewCopy: jest.fn(async () => ({
    storeName: 'stocks',
    newRecordId: 'new-stock',
  })),
  dismissSyncDeletionSnapshot: jest.fn(async () => true),
}));

jest.mock('@/lib/sync', () => ({
  backgroundSync: jest.fn(async () => {}),
  confirmBlockedDelete: jest.fn(async () => 'requeued'),
  discardManualBlockedUploads: jest.fn(async () => 1),
  discardManualEntry: jest.fn(async () => true),
  fetchCloudComparisonRow: jest.fn(async () => mockCloudResult),
  getSyncIssueItems: jest.fn(async () => mockItems),
  getSyncStatusOverview: jest.fn(async () => mockOverview),
  keepLocalRevisionEntry: jest.fn(async () => 'requeued'),
  restoreBlockedDelete: jest.fn(async () => 'restored-cloud'),
  retryPausedEntries: jest.fn(async () => 2),
  retrySyncEntry: jest.fn(async () => true),
  retryUpgradeBlockedEntries: jest.fn(async () => 1),
  useCloudCopyForEntry: jest.fn(async () => 'applied'),
}));

import * as idb from '@/lib/idb';
import * as sync from '@/lib/sync';

const mockedIdb = idb as unknown as Record<string, jest.Mock>;
const mockedSync = sync as unknown as Record<string, jest.Mock>;

function baseOverview(overrides: Partial<SyncStatusOverview> = {}): SyncStatusOverview {
  return {
    paused: 0,
    blocked: 0,
    manual: 0,
    ownership: 0,
    upgrade: 0,
    pending: 0,
    recoverableDeletionsCount: 0,
    datasetMarkerStatus: 'applied',
    datasetMarkerError: null,
    lastSyncTime: Date.now() - 120_000,
    ...overrides,
  };
}

function issue(
  id: string,
  overrides: Partial<SyncIssueItem['entry']> = {},
  bucket: SyncIssueItem['bucket'] = 'revision',
  localRecord: Record<string, unknown> | null = null,
): SyncIssueItem {
  const entry = {
    id,
    storeName: 'installmentBills',
    recordId: `record-${id}`,
    operation: 'update',
    payload: {
      id: `record-${id}`,
      product: 'MacBook Pro',
      monthlyBill: 4500,
      paidTerms: 1,
      totalTerms: 12,
    },
    timestamp: Date.now(),
    retryCount: 0,
    ownerId: USER,
    state: bucket === 'paused' ? 'paused' : 'blocked',
    blockReason:
      bucket === 'manual'
        ? 'manual'
        : bucket === 'upgrade'
          ? 'upgrade'
          : bucket === 'revision'
            ? 'revision'
            : undefined,
    ...overrides,
  } as SyncIssueItem['entry'];
  return {
    entry,
    bucket,
    localSnapshot: null,
    localRecord: localRecord ?? (entry.payload as Record<string, unknown> | null),
  };
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { value, configurable: true });
}

beforeEach(() => {
  mockAuth = {
    state: 'authenticated',
    user: { id: USER, email: 'user@example.invalid' },
    authGeneration: 0,
  };
  mockTx = { isScopeVerified: true, hideAmounts: false };
  mockOverview = baseOverview();
  mockItems = [];
  mockDeletions = [];
  mockCloudResult = {
    status: 'found',
    record: {
      id: 'record-e1',
      product: 'MacBook Pro',
      monthlyBill: 5200,
      paidTerms: 2,
      totalTerms: 12,
    },
    updatedAt: Date.now() - 30_000,
  };
  setOnline(true);
  Object.values(mockedSync).forEach((fn) => {
    if (typeof fn?.mockClear === 'function') fn.mockClear();
  });
  Object.values(mockedIdb).forEach((fn) => {
    if (typeof fn?.mockClear === 'function') fn.mockClear();
  });
  mockedSync.backgroundSync.mockResolvedValue(undefined);
  mockedSync.getSyncStatusOverview.mockImplementation(async () => mockOverview);
  mockedSync.getSyncIssueItems.mockImplementation(async () => mockItems);
  mockedIdb.getRecoverableSyncDeletions.mockImplementation(async () => mockDeletions);
  mockedIdb.resyncAll.mockResolvedValue({ enqueued: 1, skipped: 0 });
  mockedIdb.restoreDeletedSnapshotAsNewCopy.mockResolvedValue({
    storeName: 'stocks', newRecordId: 'new-stock',
  });
  mockedIdb.dismissSyncDeletionSnapshot.mockResolvedValue(true);
  mockedSync.fetchCloudComparisonRow.mockImplementation(async () => mockCloudResult);
  mockedSync.keepLocalRevisionEntry.mockResolvedValue('requeued');
  mockedSync.useCloudCopyForEntry.mockResolvedValue('applied');
  mockedSync.restoreBlockedDelete.mockResolvedValue('restored-cloud');
  mockedSync.confirmBlockedDelete.mockResolvedValue('requeued');
  mockedSync.retryPausedEntries.mockResolvedValue(2);
  mockedSync.retrySyncEntry.mockResolvedValue(true);
  mockedSync.retryUpgradeBlockedEntries.mockResolvedValue(1);
  mockedSync.discardManualBlockedUploads.mockResolvedValue(1);
  mockedSync.discardManualEntry.mockResolvedValue(true);
});

afterEach(() => {
  setOnline(true);
});

describe('CloudSyncSection — states, copy, and accessibility', () => {
  it('renders a calm read-only local-only card when auth is disabled', () => {
    mockAuth = { state: 'disabled', user: null, authGeneration: 0 };
    render(<CloudSyncSection />);
    expect(screen.getByRole('heading', { name: 'Cloud Sync' })).toBeTruthy();
    expect(screen.getByText('Local-only mode — saved on this device.')).toBeTruthy();
    expect(screen.getByText(/Cloud sync is not configured/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Sync now/ })).toBeNull();
    expect(screen.queryByText('Needs your decision')).toBeNull();
  });

  it('renders the ownership lock read-only with zero mutation controls', async () => {
    mockOverview = baseOverview({ ownership: 1 });
    mockItems = [issue('foreign', { ownerId: 'another' })];
    render(<CloudSyncSection />);
    await screen.findByText('Different account');
    expect(screen.getByText(/belongs to another account/)).toBeTruthy();
    expect(screen.getAllByText(/to sync it\./).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
    expect(screen.queryByText('Needs your decision')).toBeNull();
    expect(screen.queryByRole('button', { name: /Restore item/ })).toBeNull();
  });

  it('renders synced state with last sync copy and hides Retry paused when zero', async () => {
    render(<CloudSyncSection />);
    await screen.findByText('All caught up');
    expect(screen.getByText(/Last synced/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByText(/paused uploads/i)).toBeNull();
    const statusRegions = screen.getAllByRole('status');
    expect(statusRegions).toHaveLength(1);
    expect(statusRegions[0].getAttribute('aria-live')).toBe('polite');
    expect(statusRegions[0].getAttribute('aria-atomic')).toBe('true');
  });

  it('shows skeleton while loading and reports connection errors with role=alert', async () => {
    const deferred = Promise.withResolvers<SyncStatusOverview>();
    mockedSync.getSyncStatusOverview.mockImplementationOnce(() => deferred.promise);
    render(<CloudSyncSection />);
    expect(screen.getByLabelText('Loading sync status')).toBeTruthy();
    await act(async () => {
      deferred.resolve(baseOverview());
    });
    await screen.findByText('All caught up');

    mockedSync.getSyncStatusOverview.mockRejectedValueOnce(new Error('offline'));
    mockedSync.getSyncIssueItems.mockRejectedValueOnce(new Error('offline'));
    mockedIdb.getRecoverableSyncDeletions.mockRejectedValueOnce(new Error('offline'));
    render(<CloudSyncSection />);
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((alert) => /Couldn't reach the cloud/.test(alert.textContent ?? ''))).toBe(true);
  });

  it('updates offline/pending state on online/offline events without reload', async () => {
    setOnline(false);
    mockOverview = baseOverview({ pending: 2 });
    render(<CloudSyncSection />);
    await screen.findByText('Offline');
    expect(document.querySelector('#cloud-sync path[d="M4 4l16 16"]')).not.toBeNull();
    expect(screen.getByText(/2 changes saved on this device/)).toBeTruthy();
    const syncNow = screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement;
    expect(syncNow.disabled).toBe(true);

    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await screen.findByText('2 changes waiting to sync');
    expect((screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement).disabled)
      .toBe(false);
  });

  it('shows paused state and Try again only when paused > 0', async () => {
    mockOverview = baseOverview({ paused: 2 });
    mockItems = [issue('p1', {}, 'paused'), issue('p2', {}, 'paused')];
    render(<CloudSyncSection />);
    await screen.findByText('Sync paused');
    expect(screen.getByText(/2 changes paused after connection errors/)).toBeTruthy();
    const retryButtons = screen.getAllByRole('button', { name: 'Try again' });
    expect(retryButtons.length).toBeGreaterThan(0);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try all 2 paused again' }));
    });
    await waitFor(() => expect(mockedSync.retryPausedEntries).toHaveBeenCalledWith(USER));
    expect(mockedSync.backgroundSync).toHaveBeenCalled();
  });

  it('renders upgrade-required state with Refresh app, Export backup, and retry item', async () => {
    mockOverview = baseOverview({ upgrade: 1 });
    mockItems = [issue('u1', {}, 'upgrade')];
    render(<CloudSyncSection />);
    await screen.findAllByText('App update required');
    expect(screen.getAllByText(/refresh or update the app before syncing again/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Refresh app' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Export backup' }).getAttribute('href'))
      .toBe('/settings?section=data');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    await waitFor(() => expect(mockedSync.retrySyncEntry).toHaveBeenCalledWith('u1', USER));
  });

  it('renders dataset replacement conflict with a link to Data Tools anchor', async () => {
    mockOverview = baseOverview({
      datasetMarkerStatus: 'conflict',
      datasetMarkerError: 'A full import conflicts with newer cloud data.',
    });
    render(<CloudSyncSection />);
    await screen.findByText('Cloud replacement conflict');
    expect(screen.getByText('Another device replaced your cloud data with a newer import.')).toBeTruthy();
    expect(screen.queryByText(/generation|Local edits waiting/)).toBeNull();
    const link = screen.getByRole('link', { name: 'Review import conflict' });
    expect(link.getAttribute('href')).toBe('/settings?section=data#cloud-replacement');
    expect(mockOverview.datasetMarkerError).toBeTruthy();
  });

  it('syncs on demand and announces outcomes without writing last_sync_time locally', async () => {
    localStorage.removeItem('last_sync_time');
    render(<CloudSyncSection />);
    await screen.findByText('All caught up');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    });
    await waitFor(() => expect(mockedSync.backgroundSync).toHaveBeenCalledTimes(1));
    await screen.findByText('Synced all changes.');
    expect(localStorage.getItem('last_sync_time')).toBeNull();
  });

  it('skips manual sync while offline and announces it', async () => {
    setOnline(false);
    mockOverview = baseOverview({ pending: 1 });
    render(<CloudSyncSection />);
    await screen.findByText('Offline');
    const button = screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBeNull();
  });
});

describe('CloudSyncSection — itemized decisions, comparison, dialogs, masking', () => {
  it('shows local-vs-cloud comparison without internal fields and masks amounts when hideAmounts is on', async () => {
    mockTx = { isScopeVerified: true, hideAmounts: true };
    mockOverview = baseOverview({ blocked: 1 });
    mockItems = [issue('e1')];
    render(<CloudSyncSection />);
    await screen.findByRole('heading', { name: 'Needs your decision' });
    expect(screen.getByText(/1 change conflicts with updates from another device/)).toBeTruthy();
    expect(screen.getAllByText(/MacBook Pro/).length).toBeGreaterThan(0);
    expect(screen.getByText('On this device')).toBeTruthy();
    expect(screen.getByText('In the cloud')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getAllByText('****').length).toBeGreaterThanOrEqual(2),
    );
    expect(screen.queryByText(/₱4,500/)).toBeNull();
    expect(screen.queryByText(/₱5,200/)).toBeNull();
    expect(screen.queryByText(/user_id|dataset_generation|"monthlyBill"/)).toBeNull();
    expect(screen.getByText('Technical details')).toBeTruthy();
  });

  it('checks the cloud copy on demand and renders deleted/missing/offline/error states', async () => {
    mockOverview = baseOverview({ blocked: 1 });
    mockItems = [issue('e1')];
    mockCloudResult = { status: 'deleted', deletedAt: Date.now() };
    render(<CloudSyncSection />);
    await screen.findByText('Deleted on another device');
    mockedSync.fetchCloudComparisonRow.mockResolvedValueOnce({ status: 'missing' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Check cloud copy' }));
    });
    await screen.findByText('Not found in the cloud.');
    mockedSync.fetchCloudComparisonRow.mockResolvedValueOnce({ status: 'offline' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Check cloud copy' }));
    });
    await screen.findByText('Connect to load the latest cloud version.');
    mockedSync.fetchCloudComparisonRow.mockResolvedValueOnce({ status: 'error' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Check cloud copy' }));
    });
    await screen.findByText(/Couldn't reach the cloud/);
  });

  it('offers both Keep this device edit and Use cloud copy with Cancel-first confirmations and re-checks scope', async () => {
    mockOverview = baseOverview({ blocked: 1 });
    mockItems = [issue('e1')];
    const { rerender } = render(<CloudSyncSection />);
    await screen.findByText("Keep this device's edit");
    fireEvent.click(screen.getByRole('button', { name: "Keep this device's edit" }));
    let dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Overwrite Cloud Copy?');
    expect(document.activeElement).toBe(screen.getByTestId('confirm-dialog-cancel'));
    expect(screen.getByTestId('confirm-dialog-confirm').textContent).toBe('Overwrite Cloud Copy');
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mockedSync.keepLocalRevisionEntry).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: "Keep this device's edit" }));
    await screen.findByRole('alertdialog');
    mockAuth = { ...mockAuth, authGeneration: 1 };
    rerender(<CloudSyncSection />);
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(mockedSync.keepLocalRevisionEntry).not.toHaveBeenCalled();
    expect(screen.getAllByText('Local data is locked to another account.').length)
      .toBeGreaterThan(0);

    mockAuth = { ...mockAuth, authGeneration: 0 };
    mockItems = [issue('e1')];
    rerender(<CloudSyncSection />);
    await screen.findByText('Use cloud copy');
    fireEvent.click(screen.getByRole('button', { name: 'Use cloud copy' }));
    dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Discard Local Change?');
    expect(dialog.textContent).toContain('Export a JSON backup');
    expect(screen.getByTestId('confirm-dialog-confirm').textContent).toBe('Discard Local Change');
    mockedSync.useCloudCopyForEntry.mockImplementationOnce(async () => {
      mockItems = [];
      return 'applied';
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    });
    await waitFor(() => expect(mockedSync.useCloudCopyForEntry).toHaveBeenCalledWith('e1', USER));
    await screen.findByText('Restored the cloud copy.');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Cloud Sync' }),
      ),
    );
  });

  it('offers Restore item and confirmed Delete from cloud for blocked local deletes', async () => {
    const deleteEntry = issue('d1', {
      operation: 'delete',
      payload: null,
    });
    deleteEntry.localSnapshot = {
      id: 'record-d1',
      product: 'MacBook Pro',
      monthlyBill: 4500,
    };
    deleteEntry.localRecord = null;
    mockOverview = baseOverview({ blocked: 1 });
    mockItems = [deleteEntry];
    render(<CloudSyncSection />);
    await screen.findByText('Deleted on this device');
    expect(screen.getByRole('button', { name: 'Restore item' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Restore item' }));
    });
    await waitFor(() => expect(mockedSync.restoreBlockedDelete).toHaveBeenCalledWith('d1', USER));

    fireEvent.click(screen.getByRole('button', { name: 'Delete from cloud' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Delete From Cloud?');
    expect(dialog.textContent).toContain('MacBook Pro');
    expect(screen.getByTestId('confirm-dialog-confirm').textContent).toBe('Delete From Cloud');
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    });
    await waitFor(() => expect(mockedSync.confirmBlockedDelete).toHaveBeenCalledWith('d1', USER));
    await waitFor(() => expect(mockedSync.backgroundSync).toHaveBeenCalled());
  });

  it('discards only the chosen manual conflict and preserves revision conflicts', async () => {
    mockOverview = baseOverview({ manual: 1, blocked: 1 });
    mockItems = [issue('m1', {}, 'manual'), issue('r1', {}, 'revision')];
    render(<CloudSyncSection />);
    await screen.findByRole('heading', { name: 'Cloud Sync' });
    await screen.findByText('Needs manual decision');
    expect(
      screen.getByText(
        '1 change couldn’t be matched automatically and won’t retry on its own.',
      ),
    ).toBeTruthy();
    const cards = await screen.findAllByRole('listitem');
    expect(cards.length).toBe(2);
    mockedSync.discardManualEntry.mockImplementationOnce(async (id: string) => {
      expect(id).toBe('m1');
      mockItems = mockItems.filter((item) => item.entry.id !== id);
      return true;
    });
    fireEvent.click(screen.getByRole('button', { name: 'Discard local change' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Discard Local Change?');
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    });
    await waitFor(() => expect(mockedSync.discardManualEntry).toHaveBeenCalledWith('m1', USER));
    expect(mockedSync.useCloudCopyForEntry).not.toHaveBeenCalled();
    expect(mockedSync.keepLocalRevisionEntry).not.toHaveBeenCalled();
    await screen.findByText('Discarded 1 local change.');
    expect(screen.getByRole('button', { name: "Keep this device's edit" })).toBeTruthy();
  });

  it('supports bulk actions and caps the initial list at 5 with Show all', async () => {
    mockOverview = baseOverview({ blocked: 6 });
    mockItems = Array.from({ length: 6 }, (_, index) => issue(`b${index}`));
    render(<CloudSyncSection />);
    await screen.findByRole('heading', { name: 'Needs your decision' });
    expect(screen.getAllByText(/Installment Bill/)).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 6 items' }));
    expect(screen.getAllByText(/Installment Bill/)).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'Keep all mine (6)' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Overwrite Cloud Copy?');
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    });
    await waitFor(() =>
      expect(mockedSync.keepLocalRevisionEntry).toHaveBeenCalledTimes(6),
    );
  });

  it('confirms bulk manual discard with accurate copy', async () => {
    mockOverview = baseOverview({ manual: 2 });
    mockItems = [issue('m1', {}, 'manual'), issue('m2', {}, 'manual')];
    render(<CloudSyncSection />);
    await screen.findByText('Needs manual decision');
    fireEvent.click(screen.getByRole('button', { name: 'Discard all 2 manual changes' }));
    const discardDialog = await screen.findByRole('alertdialog');
    expect(discardDialog.textContent).toContain('Discard Local Change?');
    expect(discardDialog.textContent).toContain('Discard 2 local changes');
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    });
    await waitFor(() =>
      expect(mockedSync.discardManualBlockedUploads).toHaveBeenCalledWith(USER),
    );
  });
});

describe('CloudSyncSection — recently removed archive and Advanced', () => {
  const deletions: SyncDeletionSnapshot[] = [
    {
      id: 'del-1', storeName: 'stocks', recordId: 'stock-1',
      payload: { id: 'stock-1', ticker: 'BPI', name: 'BPI', currentPrice: 120.5 },
      deletedAt: Date.now() - 3_600_000, reason: 'remote-tombstone',
      remoteDeletedAt: '2026-01-01T00:00:00Z', ownerId: USER,
    },
    {
      id: 'del-2', storeName: 'installmentBills', recordId: 'bill-1',
      payload: { id: 'bill-1', product: 'Laptop', monthlyBill: 2500 },
      deletedAt: Date.now() - 7_200_000, reason: 'stale-dataset-generation',
      remoteDeletedAt: null, ownerId: USER,
    },
  ];

  it('collapses Recently removed by sync, masks amounts, restores new copy, and confirms dismiss', async () => {
    mockTx = { isScopeVerified: true, hideAmounts: true };
    mockOverview = baseOverview({ recoverableDeletionsCount: 2 });
    mockDeletions = deletions;
    render(<CloudSyncSection />);
    const toggle = await screen.findByRole('button', { name: /Recently removed by sync \(2\)/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/Deleted on another device/)).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Deleted on another device')).toBeTruthy();
    expect(screen.getByText('Replaced by newer import')).toBeTruthy();
    expect(screen.queryByText(/120.50/)).toBeNull();
    expect(screen.getAllByText('****').length).toBeGreaterThan(0);

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Restore as new copy' })[0]);
    });
    await waitFor(() =>
      expect(mockedIdb.restoreDeletedSnapshotAsNewCopy).toHaveBeenCalledWith('del-1', USER),
    );
    await screen.findByText(/Restored Stock/);

    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss archive entry' })[0]);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Dismiss Archived Item?');
    expect(screen.getByTestId('confirm-dialog-confirm').textContent).toBe('Dismiss');
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    });
    await waitFor(() =>
      expect(mockedIdb.dismissSyncDeletionSnapshot).toHaveBeenCalledWith('del-1', USER),
    );
  });

  it('surfaces parent-guard errors when restoring an archived child item', async () => {
    mockOverview = baseOverview({ recoverableDeletionsCount: 1 });
    mockDeletions = [deletions[0]];
    mockedIdb.restoreDeletedSnapshotAsNewCopy.mockRejectedValueOnce(
      new Error('The stock for this archived item no longer exists.'),
    );
    render(<CloudSyncSection />);
    fireEvent.click(await screen.findByRole('button', { name: /Recently removed by sync \(1\)/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Restore as new copy' }));
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('no longer exists');
  });

  it('uses accurate Re-sync All copy and enqueues without wiping the queue', async () => {
    render(<CloudSyncSection />);
    await screen.findByText('All caught up');
    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.click(screen.getByRole('button', { name: 'Re-sync all' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Re-sync All Data');
    expect(dialog.textContent).toContain("aren’t synced yet");
    expect(dialog.textContent).toContain('Existing paused or conflicted changes stay untouched.');
    expect(dialog.textContent).not.toContain('clear the current sync queue');
    expect(screen.getByTestId('confirm-dialog-confirm').textContent).toBe('Re-sync All Data');
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    });
    await waitFor(() => expect(mockedIdb.resyncAll).toHaveBeenCalledTimes(1));
    expect(mockedSync.backgroundSync).toHaveBeenCalled();
  });
});


describe('CloudSyncSection — regression hardening', () => {
  it('clears unsettled cloud fetches on refresh so comparison never sticks on loading', async () => {
    mockOverview = baseOverview({ blocked: 1 });
    mockItems = [issue('e1')];
    const first = Promise.withResolvers<CloudComparisonResult>();
    mockedSync.fetchCloudComparisonRow
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(async () => mockCloudResult);
    mockedSync.getSyncIssueItems.mockImplementation(async () =>
      mockItems.map((item) => ({ ...item })),
    );
    render(<CloudSyncSection />);
    await screen.findByText('Loading cloud copy…');
    expect(mockedSync.fetchCloudComparisonRow).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new CustomEvent('sync-status-changed'));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(mockedSync.fetchCloudComparisonRow.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    await waitFor(() => expect(screen.queryByText('Loading cloud copy…')).toBeNull());
    await screen.findByText(/₱5,200\.00/);
  });

  it('clears requested ids and refetches when the verified user changes', async () => {
    mockOverview = baseOverview({ blocked: 1 });
    mockItems = [issue('e1')];
    const { rerender } = render(<CloudSyncSection />);
    await screen.findByText(/₱5,200\.00/);
    const callsBefore = mockedSync.fetchCloudComparisonRow.mock.calls.length;

    mockAuth = { ...mockAuth, user: { id: 'user-2', email: 'two@example.invalid' } };
    mockOverview = baseOverview({ blocked: 1 });
    mockItems = [issue('e1', { ownerId: 'user-2' })];
    rerender(<CloudSyncSection />);
    await waitFor(() =>
      expect(mockedSync.fetchCloudComparisonRow.mock.calls.length).toBeGreaterThan(callsBefore),
    );
    expect(mockedSync.fetchCloudComparisonRow).toHaveBeenLastCalledWith(
      'installmentBills',
      'record-e1',
      'user-2',
    );
    await screen.findByText(/₱5,200\.00/);
  });

  it('keeps ConfirmDialog open and locked until an async resolution finishes', async () => {
    mockOverview = baseOverview({ blocked: 1 });
    mockItems = [issue('e1')];
    const pending = Promise.withResolvers<'requeued'>();
    mockedSync.keepLocalRevisionEntry.mockImplementationOnce(() => pending.promise);
    render(<CloudSyncSection />);
    await screen.findByText("Keep this device's edit");
    fireEvent.click(screen.getByRole('button', { name: "Keep this device's edit" }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));

    await waitFor(() => expect(dialog.getAttribute('aria-busy')).toBe('true'));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect((screen.getByTestId('confirm-dialog-confirm') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      pending.resolve('requeued');
    });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(mockedSync.keepLocalRevisionEntry).toHaveBeenCalledWith('e1', USER);
  });

  it('disables per-item Try again while offline and guards the handler', async () => {
    mockOverview = baseOverview({ paused: 1 });
    mockItems = [issue('p1', {}, 'paused')];
    setOnline(false);
    render(<CloudSyncSection />);
    await screen.findByText('Sync paused');
    const buttons = screen.getAllByRole('button', { name: 'Try again' }) as HTMLButtonElement[];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) expect(button.disabled).toBe(true);
    fireEvent.click(buttons[buttons.length - 1]);
    expect(mockedSync.retrySyncEntry).not.toHaveBeenCalled();
  });

  it('dedupes matching stock ticker/name and renders one delete badge', async () => {
    mockOverview = baseOverview({ blocked: 1 });
    const stockDelete = issue(
      'del-stock',
      {
        storeName: 'stocks',
        operation: 'delete',
        payload: { id: 'record-del-stock', ticker: 'BPI', name: 'bpi' },
      },
      'revision',
      null,
    );
    stockDelete.localSnapshot = { id: 'record-del-stock', ticker: 'BPI', name: 'bpi' };
    mockItems = [stockDelete];
    render(<CloudSyncSection />);
    await screen.findByText('Deleted on this device');
    expect(screen.getByText('Stock · BPI')).toBeTruthy();
    expect(screen.queryByText('Stock · BPI · bpi')).toBeNull();
    expect(screen.queryByText('Deleted', { exact: true })).toBeNull();
    expect(screen.getAllByText('Deleted on this device')).toHaveLength(1);
  });

  it.each([
    ['conflict', 'Another device replaced your cloud data with a newer import.'],
    ['failed', 'Your last full import couldn’t finish replacing cloud data.'],
  ] as const)('uses plain-language dataset %s copy without raw marker errors', async (status, copy) => {
    mockOverview = baseOverview({
      datasetMarkerStatus: status,
      datasetMarkerError: 'Cloud data was replaced by another device (generation 9).',
    });
    render(<CloudSyncSection />);
    await screen.findByText('Cloud replacement conflict');
    expect(screen.getByText(copy)).toBeTruthy();
    expect(screen.queryByText(/generation 9|Cloud data was replaced/)).toBeNull();
  });
});
