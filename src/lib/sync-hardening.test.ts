import 'fake-indexeddb/auto';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (val: unknown) => JSON.parse(JSON.stringify(val));
}

import { STORES } from './constants';
import {
  backgroundSync,
  confirmBlockedDelete,
  discardManualEntry,
  fetchCloudComparisonRow,
  getSyncFailureSummary,
  getSyncIssueItems,
  getSyncStatusOverview,
  keepLocalRevisionEntry,
  preparePayloadForRemote,
  processSyncQueue,
  pullStore,
  resetRevisionProtocolState,
  restoreBlockedDelete,
  retrySyncEntry,
  retryUpgradeBlockedEntries,
  useCloudCopyForEntry,
} from './sync';
import {
  clearAllLocalData,
  deleteStockTransaction,
  getDB,
  getLocalDeleteSnapshotByQueueId,
  getSyncQueueCount,
  putDatasetReplacementMarker,
  putSyncBaseline,
  upsertBalanceSnapshot,
  getBalanceSnapshots,
} from './idb';

const USER = 'user-hardening';
const OTHER = 'other-user';
const GENERATION = 2;

interface MockState {
  remoteGeneration: number;
  tables: Record<string, Record<string, unknown>[]>;
  failTables: Record<string, boolean>;
  rpcHandler: ((params: Record<string, unknown>) => { data: unknown; error: unknown }) | null;
  rpcCalls: Array<{ name: string; params: Record<string, unknown> }>;
  directWrites: Array<{ kind: string; table: string; payload: unknown }>;
  user: { id: string } | null;
}

jest.mock('./supabase', () => {
  const state: MockState = {
    remoteGeneration: 0,
    tables: {},
    failTables: {},
    rpcHandler: null,
    rpcCalls: [],
    directWrites: [],
    user: { id: 'user-hardening' },
  };

  function createQuery(table: string) {
    const filters: Record<string, unknown> = {};
    let writePayload: Record<string, unknown> | null = null;
    let directKind: string | null = null;
    const query = {
      select() { return query; },
      eq(column: string, value: unknown) {
        filters[column] = value;
        return query;
      },
      order() { return query; },
      range() { return query; },
      maybeSingle() {
        if (state.failTables[table]) {
          return Promise.resolve({ data: null, error: { message: 'boom' } });
        }
        if (table === 'dataset_generations') {
          return Promise.resolve({
            data: state.remoteGeneration === null ? null : { generation: state.remoteGeneration },
            error: null,
          });
        }
        const rows = (state.tables[table] ?? []).filter((row) =>
          Object.entries(filters).every(([key, value]) =>
            row[key] === undefined || row[key] === value,
          ),
        );
        return Promise.resolve({ data: rows[0] ?? null, error: null });
      },
      update(payload: Record<string, unknown>) {
        directKind = 'update';
        writePayload = payload;
        state.directWrites.push({ kind: 'update', table, payload });
        return query;
      },
      insert(payload: Record<string, unknown>) {
        directKind = 'insert';
        writePayload = payload;
        state.directWrites.push({ kind: 'insert', table, payload });
        return query;
      },
      upsert(payload: Record<string, unknown>) {
        directKind = 'upsert';
        writePayload = payload;
        state.directWrites.push({ kind: 'upsert', table, payload });
        return query;
      },
      delete() {
        directKind = 'delete';
        state.directWrites.push({ kind: 'delete', table, payload: null });
        return query;
      },
      then(
        onfulfilled?: ((value: unknown) => unknown) | null,
        onrejected?: ((reason: unknown) => unknown) | null,
      ) {
        void directKind;
        void writePayload;
        if (state.failTables[table]) {
          return Promise.resolve({ data: null, error: { message: 'boom' } }).then(
            onfulfilled,
            onrejected,
          );
        }
        const rows = (state.tables[table] ?? []).filter((row) =>
          Object.entries(filters).every(([key, value]) =>
            row[key] === undefined || row[key] === value,
          ),
        );
        return Promise.resolve({ data: rows, error: null }).then(onfulfilled, onrejected);
      },
    };
    return query;
  }

  const client = {
    auth: {
      getUser: jest.fn(async () => ({
        data: { user: state.user },
        error: null,
      })),
    },
    from: jest.fn((table: string) => createQuery(table)),
    rpc: jest.fn(async (name: string, params: Record<string, unknown>) => {
      state.rpcCalls.push({ name, params });
      if (name === 'apply_revision_write') {
        if (state.rpcHandler) return state.rpcHandler(params);
        return { data: { status: 'applied', revision: 5 }, error: null };
      }
      if (name === 'apply_managed_write') {
        return {
          data: { status: 'applied', generation: params.p_generation },
          error: null,
        };
      }
      if (name === 'replace_user_dataset') {
        return {
          data: { status: 'applied', generation: params.p_generation },
          error: null,
        };
      }
      return { data: null, error: { message: 'RPC not configured' } };
    }),
    __state: state,
  };

  return { supabase: client };
});

import { supabase } from './supabase';

const state = (supabase as unknown as { __state: MockState }).__state;

function marker(status: 'applied' | 'conflict' | 'pending' = 'applied') {
  return {
    userId: USER,
    generation: GENERATION,
    snapshotId: 'snap',
    status,
    snapshot: null,
    remoteGeneration: null,
    attempts: 0,
    lastError: null,
    updatedAt: 1,
  };
}

async function seedQueue(entry: Record<string, unknown>): Promise<void> {
  const db = await getDB();
  await db.put(STORES.SYNC_QUEUE, {
    retryCount: 0,
    timestamp: Date.now(),
    ownerId: USER,
    state: 'pending',
    ...entry,
  } as never);
}

beforeAll(() => {
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

beforeEach(async () => {
  await clearAllLocalData();
  localStorage.clear();
  localStorage.setItem('lastUserId', USER);
  localStorage.setItem('uuid_migration_v2_done', '1');
  state.remoteGeneration = 0;
  state.tables = {};
  state.failTables = {};
  state.rpcHandler = null;
  state.rpcCalls = [];
  state.directWrites = [];
  state.user = { id: USER };
  resetRevisionProtocolState();
  await putDatasetReplacementMarker(marker('applied'));
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

describe('sync hardening — no direct DML fallback', () => {
  it.each([
    ['PGRST202', { code: 'PGRST202', message: 'function not found' }],
    ['42501', { code: '42501', message: 'permission denied' }],
    ['403', { status: 403, message: 'forbidden' }],
  ])('blocks all six revision stores as upgrade on %s without direct writes', async (_label, rpcError) => {
    const stores = [
      [STORES.STOCKS, 'stocks', { id: 's1', ticker: 'T', name: 'T' }],
      [STORES.STOCK_TRANSACTIONS, 'stock_transactions', { id: 'st1', stockId: 's1', date: '2026-01-01', type: 'buy', shares: 1, pricePerShare: 1, fees: 0, totalAmount: 1 }],
      [STORES.DIVIDENDS, 'dividends', { id: 'd1', stockId: 's1', exDate: '2026-01-01', payDate: '2026-01-02', type: 'cash', qty: 1, rate: 1, amount: 1, fee: 0 }],
      [STORES.BALANCE_SNAPSHOTS, 'balance_snapshots', { id: 'b1', accountId: 'a1', value: 1, updatedAt: 1, createdAt: 1 }],
      [STORES.PAYOUT_PLANS, 'payout_plans', { id: 'p1', payoutDate: '2026-01-01', incomeSources: [], allocations: [], savingsSplits: [] }],
      [STORES.INSTALLMENT_BILLS, 'installment_bills', { id: 'i1', accountId: 'a1', billingDay: 5, purchaseDate: '2026-01-01', product: 'Phone', monthlyBill: 10 }],
    ] as const;

    state.rpcHandler = () => ({ data: null, error: rpcError });
    for (const [store, , payload] of stores) {
      await seedQueue({
        id: `q-${store}`,
        storeName: store,
        recordId: payload.id,
        operation: 'create',
        payload,
        timestamp: Date.now(),
      });
    }
    await processSyncQueue(GENERATION);

    const db = await getDB();
    const queue = await db.getAll(STORES.SYNC_QUEUE);
    expect(queue).toHaveLength(6);
    for (const entry of queue) {
      expect(entry.state).toBe('blocked');
      expect(entry.blockReason).toBe('upgrade');
    }
    expect(state.directWrites).toEqual([]);
    expect(state.rpcCalls.filter((call) => call.name === 'apply_revision_write').length)
      .toBeGreaterThanOrEqual(1);
  });
});

describe('sync hardening — missing revision state machine', () => {
  const snapshot = {
    id: 'snap-1',
    accountId: 'acct-1',
    value: 500,
    useSubSplit: false,
    subSplits: [],
    createdAt: 1,
    updatedAt: 1,
  };

  function remoteSnapshot(overrides: Record<string, unknown> = {}) {
    return {
      ...preparePayloadForRemote({ ...snapshot, userId: USER }),
      user_id: USER,
      updated_at: '2026-01-01T00:00:00.000Z',
      revision: 4,
      ...overrides,
    };
  }

  it('acknowledges an update when the cloud row already matches the intent', async () => {
    state.tables.balance_snapshots = [
      remoteSnapshot({ updated_at: new Date(snapshot.updatedAt).toISOString() }),
    ];
    await seedQueue({
      id: 'q-match', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, operation: 'update', payload: snapshot,
    });

    await processSyncQueue(GENERATION);

    expect(await getSyncQueueCount()).toBe(0);
    expect(state.rpcCalls.filter((c) => c.name === 'apply_revision_write')).toHaveLength(0);
    const db = await getDB();
    expect(await db.get(STORES.SYNC_META, `balanceSnapshots:${snapshot.id}`))
      .toMatchObject({ revision: 4, baselineRevision: new Date(1).toISOString() });
  });

  it('backfills a matching baseline revision and calls the RPC', async () => {
    const changed = { ...snapshot, value: 777 };
    state.tables.balance_snapshots = [remoteSnapshot()];
    await putSyncBaseline(
      STORES.BALANCE_SNAPSHOTS,
      snapshot.id,
      USER,
      '2026-01-01T00:00:00.000Z',
      null,
    );
    await seedQueue({
      id: 'q-backfill', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, operation: 'update', payload: changed,
    });

    await processSyncQueue(GENERATION);

    expect(await getSyncQueueCount()).toBe(0);
    const call = state.rpcCalls.find((c) => c.name === 'apply_revision_write');
    expect(call?.params).toMatchObject({
      p_store: 'balance_snapshots',
      p_operation: 'update',
      p_expected_revision: 4,
    });
    const db = await getDB();
    expect(await db.get(STORES.SYNC_META, `balanceSnapshots:${snapshot.id}`))
      .toMatchObject({ revision: 5, baselineRevision: '2026-01-01T00:00:00.000Z' });
  });

  it('blocks update as revision when the remote changed or has no baseline', async () => {
    state.tables.balance_snapshots = [remoteSnapshot({ value: 999 })];
    await seedQueue({
      id: 'q-changed', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, operation: 'update', payload: snapshot,
    });
    await processSyncQueue(GENERATION);
    const db = await getDB();
    const entry = await db.get(STORES.SYNC_QUEUE, 'q-changed');
    expect(entry?.blockReason).toBe('revision');
    expect(await getSyncQueueCount()).toBe(1);
    expect(state.rpcCalls).toHaveLength(0);
  });

  it('blocks update as manual when the remote row is missing or deleted', async () => {
    state.tables.balance_snapshots = [remoteSnapshot({ deleted_at: '2026-01-02T00:00:00.000Z' })];
    await seedQueue({
      id: 'q-deleted', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, operation: 'update', payload: snapshot,
    });
    await processSyncQueue(GENERATION);
    const db = await getDB();
    expect((await db.get(STORES.SYNC_QUEUE, 'q-deleted'))?.blockReason).toBe('manual');
  });

  it('blocks update as upgrade when the remote row lacks a numeric revision', async () => {
    state.tables.balance_snapshots = [remoteSnapshot({ revision: undefined, value: 999 })];
    await seedQueue({
      id: 'q-no-rev', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, operation: 'update', payload: snapshot,
    });
    await processSyncQueue(GENERATION);
    const db = await getDB();
    const entry = await db.get(STORES.SYNC_QUEUE, 'q-no-rev');
    expect(entry?.blockReason).toBe('upgrade');
    expect(entry?.lastError).toMatch(/numeric revision/i);
  });

  it('blocks a resolved update as manual when the baseline no longer matches', async () => {
    state.tables.balance_snapshots = [remoteSnapshot({ value: 999 })];
    await putSyncBaseline(
      STORES.BALANCE_SNAPSHOTS,
      snapshot.id,
      USER,
      '2025-01-01T00:00:00.000Z',
      null,
    );
    await seedQueue({
      id: 'q-resolved', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, operation: 'update', payload: snapshot,
      requiresRevisionRpc: true,
    });
    await processSyncQueue(GENERATION);
    const db = await getDB();
    expect((await db.get(STORES.SYNC_QUEUE, 'q-resolved'))?.blockReason).toBe('manual');
  });

  it('satisfies a missing-revision delete when the row is already gone and cleans the snapshot', async () => {
    const db = await getDB();
    await seedQueue({
      id: 'q-del-gone', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, operation: 'delete', payload: null,
    });
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'local-delete:q-del-gone', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, payload: snapshot, deletedAt: 1,
      reason: 'local-delete', remoteDeletedAt: null, ownerId: USER,
      queueEntryId: 'q-del-gone',
    });
    state.tables.balance_snapshots = [];

    await processSyncQueue(GENERATION);

    expect(await getSyncQueueCount()).toBe(0);
    expect(await db.get(STORES.SYNC_DELETIONS, 'local-delete:q-del-gone')).toBeUndefined();
    expect(state.rpcCalls).toHaveLength(0);
  });

  it('backfills and applies a delete against a numeric revision', async () => {
    state.tables.balance_snapshots = [remoteSnapshot()];
    await putSyncBaseline(
      STORES.BALANCE_SNAPSHOTS,
      snapshot.id,
      USER,
      '2026-01-01T00:00:00.000Z',
      null,
    );
    await seedQueue({
      id: 'q-del', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, operation: 'delete', payload: null,
    });
    await processSyncQueue(GENERATION);
    expect(await getSyncQueueCount()).toBe(0);
    const call = state.rpcCalls.find((c) => c.name === 'apply_revision_write');
    expect(call?.params).toMatchObject({
      p_operation: 'delete',
      p_expected_revision: 4,
      p_record: null,
    });
  });

  it('blocks delete as revision when baseline changed and as upgrade when revision is missing', async () => {
    state.tables.balance_snapshots = [remoteSnapshot()];
    await putSyncBaseline(
      STORES.BALANCE_SNAPSHOTS,
      snapshot.id,
      USER,
      '2025-01-01T00:00:00.000Z',
      null,
    );
    await seedQueue({
      id: 'q-del-changed', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, operation: 'delete', payload: null,
    });
    await processSyncQueue(GENERATION);
    const db = await getDB();
    expect((await db.get(STORES.SYNC_QUEUE, 'q-del-changed'))?.blockReason).toBe('revision');

    state.tables.balance_snapshots = [remoteSnapshot({ revision: undefined })];
    await seedQueue({
      id: 'q-del-upgrade', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: 'snap-2', operation: 'delete', payload: null,
    });
    state.tables.balance_snapshots = [remoteSnapshot({ id: 'snap-2', revision: undefined })];
    await processSyncQueue(GENERATION);
    expect((await db.get(STORES.SYNC_QUEUE, 'q-del-upgrade'))?.blockReason).toBe('upgrade');
  });

  it('cleans the linked local-delete snapshot in the same cleanup transaction as an acknowledged delete', async () => {
    const db = await getDB();
    await seedQueue({
      id: 'q-ack-del', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, operation: 'delete', payload: null, expectedRevision: 4,
    });
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'local-delete:q-ack-del', storeName: STORES.BALANCE_SNAPSHOTS,
      recordId: snapshot.id, payload: snapshot, deletedAt: 1,
      reason: 'local-delete', remoteDeletedAt: null, ownerId: USER,
      queueEntryId: 'q-ack-del',
    });
    await processSyncQueue(GENERATION);
    expect(await getSyncQueueCount()).toBe(0);
    expect(await db.get(STORES.SYNC_DELETIONS, 'local-delete:q-ack-del')).toBeUndefined();
  });
});

describe('sync hardening — last_sync_time gating and payload defaults', () => {
  it('advances last_sync_time only when all pulls succeed, queue is empty, and marker is applied', async () => {
    await backgroundSync();
    expect(localStorage.getItem('last_sync_time')).not.toBeNull();
    expect(state.directWrites).toEqual([]);

    localStorage.removeItem('last_sync_time');
    state.failTables.balance_snapshots = true;
    await backgroundSync();
    expect(localStorage.getItem('last_sync_time')).toBeNull();

    localStorage.removeItem('last_sync_time');
    state.failTables = {};
    await seedQueue({
      id: 'q-paused', storeName: STORES.STOCKS, recordId: 's-paused',
      operation: 'create', payload: { id: 's-paused', ticker: 'P', name: 'Paused' },
      state: 'paused',
    });
    await backgroundSync();
    expect(localStorage.getItem('last_sync_time')).toBeNull();
  });

  it('does not advance last_sync_time while the dataset marker is conflicted', async () => {
    await putDatasetReplacementMarker(marker('conflict'));
    await backgroundSync();
    expect(localStorage.getItem('last_sync_time')).toBeNull();
  });

  it('fills non-managed NOT NULL defaults in preparePayloadForRemote', () => {
    const stock = preparePayloadForRemote({ id: 's1', ticker: 'BDO', name: 'BDO' });
    expect(stock).toMatchObject({ sort_order: 0 });
    expect(typeof stock.created_at).toBe('string');
    expect(typeof stock.updated_at).toBe('string');

    const tx = preparePayloadForRemote({
      id: 'st1', stockId: 's1', date: '2026-01-01', type: 'buy',
      shares: 1, pricePerShare: 1, totalAmount: 1,
    });
    expect(tx).toMatchObject({ fees: 0 });

    const balance = preparePayloadForRemote({ id: 'a1', accountId: 'a1' });
    expect(balance).toMatchObject({
      value: 0, use_sub_split: false, sub_splits: [],
    });
    expect(typeof balance.created_at).toBe('string');
    expect(typeof balance.updated_at).toBe('string');

    const dividend = preparePayloadForRemote({
      id: 'd1', stockId: 's1', exDate: '2026-01-01', type: 'cash', amount: 1,
    });
    expect(dividend).toMatchObject({ qty: 0, rate: 0, fee: 0, date: '2026-01-01' });

    const template = preparePayloadForRemote({
      id: 'tpl1', name: 'Internet Bill', type: 'expense', entryKind: 'standard',
      category: 'Utilities',
    });
    expect(template).toMatchObject({
      entry_kind: 'standard', description: '', fee_amount: 0, sort_order: 0,
    });
    expect(typeof template.created_at).toBe('string');
    expect(typeof template.updated_at).toBe('string');

    const occurrence = preparePayloadForRemote({
      id: 'occ1', occurrenceKey: 'template:tpl1:2026-03-15', sourceKind: 'template',
      sourceId: 'tpl1', dueDate: '2026-03-15', status: 'skipped',
    });
    expect(occurrence).toMatchObject({
      occurrence_key: 'template:tpl1:2026-03-15',
      source_kind: 'template',
      source_id: 'tpl1',
      due_date: '2026-03-15',
      status: 'skipped',
    });
    expect(typeof occurrence.resolved_at).toBe('string');
    expect(typeof occurrence.created_at).toBe('string');
    expect(typeof occurrence.updated_at).toBe('string');
  });
});

describe('sync hardening — summaries, overview, issues, comparison, per-item helpers', () => {
  it('fixes ownership and upgrade counting without leaking foreign issue items', async () => {
    const db = await getDB();
    const entries = [
      { id: 'own-paused', ownerId: USER, state: 'paused' },
      { id: 'own-rev', ownerId: USER, state: 'blocked', blockReason: 'revision' },
      { id: 'own-manual', ownerId: USER, state: 'blocked', blockReason: 'manual' },
      { id: 'own-upgrade', ownerId: USER, state: 'blocked', blockReason: 'upgrade' },
      { id: 'own-own', ownerId: USER, state: 'blocked', blockReason: 'ownership' },
      { id: 'foreign-rev', ownerId: OTHER, state: 'blocked', blockReason: 'revision' },
      { id: 'foreign-own', ownerId: OTHER, state: 'blocked', blockReason: 'ownership' },
      { id: 'foreign-pending', ownerId: OTHER, state: 'pending' },
    ];
    for (const [i, entry] of entries.entries()) {
      await db.put(STORES.SYNC_QUEUE, {
        storeName: STORES.STOCKS, recordId: `r-${entry.id}`, operation: 'create',
        payload: { id: `r-${entry.id}` }, timestamp: i + 1,
        ...entry,
      } as never);
    }
    expect(await getSyncFailureSummary(USER)).toEqual({
      paused: 1, blocked: 1, manual: 1, ownership: 3, upgrade: 1,
    });
    const issues = await getSyncIssueItems(USER);
    expect(issues.map((item) => item.entry.id).sort()).toEqual([
      'own-manual', 'own-paused', 'own-rev', 'own-upgrade',
    ]);
    expect(issues.find((item) => item.entry.id === 'own-upgrade')?.bucket).toBe('upgrade');

    await db.put(STORES.SYNC_DELETIONS, {
      id: 'rec-1', storeName: STORES.STOCKS, recordId: 'old',
      payload: { id: 'old' }, deletedAt: 1, reason: 'remote-tombstone',
      remoteDeletedAt: null, ownerId: USER,
    });
    localStorage.setItem('last_sync_time', '12345');
    const overview = await getSyncStatusOverview(USER);
    expect(overview).toMatchObject({
      paused: 1, blocked: 1, manual: 1, ownership: 3, upgrade: 1,
      recoverableDeletionsCount: 1, datasetMarkerStatus: 'applied', lastSyncTime: 12345,
    });
  });

  it('compares cloud rows as found, deleted, missing, offline, and error', async () => {
    state.tables.stocks = [
      { id: 's1', user_id: USER, ticker: 'BDO', name: 'BDO', updated_at: '2026-01-01T00:00:00.000Z' },
      { id: 's-deleted', user_id: USER, deleted_at: '2026-01-01T00:00:00.000Z' },
    ];
    expect(await fetchCloudComparisonRow(STORES.STOCKS, 's1', USER)).toMatchObject({
      status: 'found', record: { ticker: 'BDO', name: 'BDO' },
    });
    expect(await fetchCloudComparisonRow(STORES.STOCKS, 's-deleted', USER)).toMatchObject({
      status: 'deleted',
    });
    expect(await fetchCloudComparisonRow(STORES.STOCKS, 'missing', USER)).toEqual({ status: 'missing' });
    state.failTables.stocks = true;
    expect(await fetchCloudComparisonRow(STORES.STOCKS, 's1', USER)).toEqual({ status: 'error' });
    state.failTables = {};
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    expect(await fetchCloudComparisonRow(STORES.STOCKS, 's1', USER)).toEqual({ status: 'offline' });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('per-item retry helpers re-arm only owned paused/upgrade entries and reset protocol state', async () => {
    const db = await getDB();
    await seedQueue({
      id: 'p1', storeName: STORES.STOCKS, recordId: 's1', operation: 'create',
      payload: {}, state: 'paused', retryCount: 5, ownerId: USER,
    });
    await seedQueue({
      id: 'u1', storeName: STORES.STOCKS, recordId: 's2', operation: 'create',
      payload: {}, state: 'blocked', blockReason: 'upgrade', ownerId: USER,
    });
    await seedQueue({
      id: 'foreign-u', storeName: STORES.STOCKS, recordId: 's3', operation: 'create',
      payload: {}, state: 'blocked', blockReason: 'upgrade', ownerId: OTHER,
    });
    expect(await retrySyncEntry('foreign-u', USER)).toBe(false);
    expect(await retrySyncEntry('u1', USER)).toBe(true);
    expect((await db.get(STORES.SYNC_QUEUE, 'u1'))?.state).toBe('pending');
    expect(await retryUpgradeBlockedEntries(USER)).toBe(0);
    const db2 = await getDB();
    await db2.put(STORES.SYNC_QUEUE, {
      id: 'u2', storeName: STORES.STOCKS, recordId: 's4', operation: 'create',
      payload: {}, state: 'blocked', blockReason: 'upgrade', ownerId: USER,
      timestamp: 99, retryCount: 0,
    } as never);
    expect(await retryUpgradeBlockedEntries(USER)).toBe(1);
    expect(await retryPausedForTest()).toBe(1);
  });

  async function retryPausedForTest(): Promise<number> {
    const { retryPausedEntries } = await import('./sync');
    return retryPausedEntries(USER);
  }

  it('keepLocalRevisionEntry handles match, tombstone, and scoped unavailability', async () => {
    const db = await getDB();
    state.tables.stocks = [
      { id: 's1', user_id: USER, ticker: 'BDO', name: 'BDO', revision: 7, updated_at: '2026-01-01T00:00:00.000Z' },
      { id: 'tomb', user_id: USER, ticker: 'T', name: 'T', revision: 8, updated_at: '2026-01-01T00:00:00.000Z', deleted_at: '2026-01-02T00:00:00.000Z' },
    ];
    await seedQueue({
      id: 'rev-1', storeName: STORES.STOCKS, recordId: 's1', operation: 'update',
      payload: { id: 's1', name: 'Mine' }, state: 'blocked', blockReason: 'revision',
    });
    expect(await keepLocalRevisionEntry('rev-1', OTHER)).toBe('unavailable');
    expect(await keepLocalRevisionEntry('rev-1', USER)).toBe('requeued');
    const rev1 = await db.get(STORES.SYNC_QUEUE, 'rev-1');
    expect(rev1).toMatchObject({ state: 'pending', requiresRevisionRpc: true });
    expect(rev1?.expectedRevision).toBeUndefined();
    expect(rev1?.blockReason).toBeUndefined();
    expect(await db.get(STORES.SYNC_META, `stocks:s1`)).toMatchObject({ revision: 7 });

    await seedQueue({
      id: 'rev-tomb', storeName: STORES.STOCKS, recordId: 'tomb', operation: 'create',
      payload: { id: 'tomb', name: 'Mine' }, state: 'blocked', blockReason: 'revision',
    });
    expect(await keepLocalRevisionEntry('rev-tomb', USER)).toBe('manual');
    expect((await db.get(STORES.SYNC_QUEUE, 'rev-tomb'))?.blockReason).toBe('manual');
  });

  it('useCloudCopyForEntry applies, deletes, restores local delete, and scopes access', async () => {
    const db = await getDB();
    await db.put(STORES.STOCKS, { id: 's1', ticker: 'OLD', name: 'Old' });
    await db.put(STORES.STOCKS, { id: 's-del', ticker: 'DEL', name: 'Del' });
    state.tables.stocks = [
      { id: 's1', user_id: USER, ticker: 'CLOUD', name: 'Cloud', revision: 3, updated_at: '2026-01-01T00:00:00.000Z' },
      { id: 's-del', user_id: USER, deleted_at: '2026-01-01T00:00:00.000Z' },
    ];
    await seedQueue({
      id: 'c1', storeName: STORES.STOCKS, recordId: 's1', operation: 'update',
      payload: { id: 's1', ticker: 'LOCAL' }, state: 'blocked', blockReason: 'revision',
    });
    await seedQueue({
      id: 'c2', storeName: STORES.STOCKS, recordId: 's-del', operation: 'update',
      payload: { id: 's-del', ticker: 'LOCAL' }, state: 'blocked', blockReason: 'revision',
    });
    expect(await useCloudCopyForEntry('c1', OTHER)).toBe('unavailable');
    expect(await useCloudCopyForEntry('c1', USER)).toBe('applied');
    expect(await db.get(STORES.STOCKS, 's1')).toMatchObject({ ticker: 'CLOUD' });
    expect(await db.get(STORES.SYNC_QUEUE, 'c1')).toBeUndefined();
    expect(await db.get(STORES.SYNC_META, `stocks:s1`)).toMatchObject({ revision: 3 });

    expect(await useCloudCopyForEntry('c2', USER)).toBe('deleted');
    expect(await db.get(STORES.STOCKS, 's-del')).toBeUndefined();
    expect(await db.get(STORES.SYNC_QUEUE, 'c2')).toBeUndefined();
    const archivedDelete = (await db.getAll(STORES.SYNC_DELETIONS))
      .find((snap) => snap.storeName === STORES.STOCKS && snap.reason === 'remote-tombstone');
    expect(archivedDelete).toMatchObject({
      recordId: 's-del',
      reason: 'remote-tombstone',
      ownerId: USER,
      payload: expect.objectContaining({ ticker: 'DEL', name: 'Del' }),
    });
  });

  it('discardManualEntry drops only the owned manual block and its archive snapshot', async () => {
    const db = await getDB();
    await seedQueue({
      id: 'm1', storeName: STORES.STOCKS, recordId: 's1', operation: 'update',
      payload: { id: 's1' }, state: 'blocked', blockReason: 'manual',
    });
    await db.put(STORES.SYNC_DELETIONS, {
      id: 'local-delete:m1', storeName: STORES.STOCKS, recordId: 's1',
      payload: { id: 's1' }, deletedAt: 1, reason: 'local-delete',
      remoteDeletedAt: null, ownerId: USER, queueEntryId: 'm1',
    });
    expect(await discardManualEntry('m1', OTHER)).toBe(false);
    expect(await discardManualEntry('m1', USER)).toBe(true);
    expect(await db.get(STORES.SYNC_QUEUE, 'm1')).toBeUndefined();
    expect(await getLocalDeleteSnapshotByQueueId('m1')).toBeNull();
  });

  it('restoreBlockedDelete restores cloud, local, and tombstone-as-new-copy', async () => {
    const db = await getDB();
    const seedBlockedDelete = async (id: string, recordId: string) => {
      await seedQueue({
        id, storeName: STORES.STOCKS, recordId, operation: 'delete', payload: null,
        state: 'blocked', blockReason: 'revision',
      });
      await db.put(STORES.SYNC_DELETIONS, {
        id: `local-delete:${id}`, storeName: STORES.STOCKS, recordId,
        payload: { id: recordId, ticker: `T${recordId}`, name: 'Local', createdAt: 1, updatedAt: 1 },
        deletedAt: 1, reason: 'local-delete', remoteDeletedAt: null,
        ownerId: USER, queueEntryId: id,
      });
    };

    await seedBlockedDelete('b-cloud', 's-cloud');
    state.tables.stocks = [
      { id: 's-cloud', user_id: USER, ticker: 'CLD', name: 'Cloud', revision: 4, updated_at: '2026-01-01T00:00:00.000Z' },
    ];
    expect(await restoreBlockedDelete('b-cloud', OTHER)).toBe('unavailable');
    expect(await restoreBlockedDelete('b-cloud', USER)).toBe('restored-cloud');
    expect(await db.get(STORES.STOCKS, 's-cloud')).toMatchObject({ ticker: 'CLD' });
    expect(await db.get(STORES.SYNC_QUEUE, 'b-cloud')).toBeUndefined();
    expect(await getLocalDeleteSnapshotByQueueId('b-cloud')).toBeNull();

    await seedBlockedDelete('b-local', 's-local');
    state.tables.stocks = [];
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    expect(await restoreBlockedDelete('b-local', USER)).toBe('restored-local');
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    expect(await db.get(STORES.STOCKS, 's-local')).toMatchObject({ ticker: 'Ts-local' });
    expect(await db.get(STORES.SYNC_QUEUE, 'b-local')).toBeUndefined();

    await seedBlockedDelete('b-tomb', 's-tomb');
    state.tables.stocks = [
      { id: 's-tomb', user_id: USER, deleted_at: '2026-01-01T00:00:00.000Z', revision: 5, updated_at: '2026-01-01T00:00:00.000Z' },
    ];
    expect(await restoreBlockedDelete('b-tomb', USER)).toBe('restored-new-copy');
    expect(await db.get(STORES.STOCKS, 's-tomb')).toBeUndefined();
    const queue = await db.getAll(STORES.SYNC_QUEUE);
    const created = queue.find((entry) =>
      entry.storeName === STORES.STOCKS && entry.operation === 'create' && entry.ownerId === USER,
    );
    expect(created?.recordId).not.toBe('s-tomb');
    expect(await db.get(STORES.SYNC_QUEUE, 'b-tomb')).toBeUndefined();
    expect(await getLocalDeleteSnapshotByQueueId('b-tomb')).toBeNull();
  });

  it('confirmBlockedDelete re-queues against the current revision or satisfies a tombstone', async () => {
    const db = await getDB();
    await seedQueue({
      id: 'del-1', storeName: STORES.STOCKS, recordId: 's1', operation: 'delete',
      payload: null, state: 'blocked', blockReason: 'revision',
    });
    state.tables.stocks = [
      { id: 's1', user_id: USER, ticker: 'T', name: 'T', revision: 9, updated_at: '2026-01-01T00:00:00.000Z' },
    ];
    expect(await confirmBlockedDelete('del-1', OTHER)).toBe('unavailable');
    expect(await confirmBlockedDelete('del-1', USER)).toBe('requeued');
    const requeuedDelete = await db.get(STORES.SYNC_QUEUE, 'del-1');
    expect(requeuedDelete).toMatchObject({
      state: 'pending', operation: 'delete', requiresRevisionRpc: true,
    });
    expect(requeuedDelete?.blockReason).toBeUndefined();
    expect(await db.get(STORES.SYNC_META, 'stocks:s1')).toMatchObject({ revision: 9 });

    await seedQueue({
      id: 'del-2', storeName: STORES.STOCKS, recordId: 's2', operation: 'delete',
      payload: null, state: 'blocked', blockReason: 'revision',
    });
    state.tables.stocks = [
      { id: 's2', user_id: USER, deleted_at: '2026-01-02T00:00:00.000Z', revision: 2 },
    ];
    expect(await confirmBlockedDelete('del-2', USER)).toBe('satisfied');
    expect(await db.get(STORES.SYNC_QUEUE, 'del-2')).toBeUndefined();
  });
});

describe('sync hardening — pullStore boolean and deletion owner stamp', () => {
  it('returns true on success, false on pull error, and stamps ownerId on archived deletions', async () => {
    const db = await getDB();
    await db.put(STORES.STOCKS, { id: 's1', ticker: 'OLD', name: 'Old' });
    state.tables.stocks = [
      { id: 's1', user_id: USER, deleted_at: '2026-01-01T00:00:00.000Z' },
    ];
    expect(await pullStore(STORES.STOCKS, USER, GENERATION)).toBe(true);
    const snapshot = (await db.getAll(STORES.SYNC_DELETIONS))[0];
    expect(snapshot).toMatchObject({
      reason: 'remote-tombstone', ownerId: USER,
    });

    state.failTables.stocks = true;
    expect(await pullStore(STORES.STOCKS, USER, GENERATION)).toBe(false);
  });

  it('real delete API archives snapshot that later ack cleanup removes end-to-end', async () => {
    const db = await getDB();
    await db.put(STORES.STOCK_TRANSACTIONS, {
      id: 'stx-del', stockId: 'stock-x', date: '2026-01-01',
      type: 'buy', shares: 1, pricePerShare: 1, fees: 0, totalAmount: 1,
    });
    await db.clear(STORES.SYNC_QUEUE);
    await db.clear(STORES.SYNC_DELETIONS);
    await deleteStockTransaction('stx-del');
    const queue = await db.getAll(STORES.SYNC_QUEUE);
    expect(queue).toHaveLength(1);
    expect(await getLocalDeleteSnapshotByQueueId(queue[0].id)).not.toBeNull();
    await processSyncQueue(GENERATION);
    expect(await getSyncQueueCount()).toBe(0);
    expect(await db.getAll(STORES.SYNC_DELETIONS)).toHaveLength(0);
  });
});


describe('sync hardening — review regressions', () => {
  it('chains a satisfied missing-revision update into the next queued write in the same cycle', async () => {
    const snapshot = {
      id: 'snap-chain', accountId: 'acct-chain', value: 500,
      useSubSplit: false, subSplits: [], createdAt: 1, updatedAt: 1,
    };
    const remote = {
      ...preparePayloadForRemote({ ...snapshot, userId: USER }),
      user_id: USER,
      revision: 9,
      updated_at: new Date(1).toISOString(),
      created_at: new Date(1).toISOString(),
      deleted_at: null,
    };
    // Second payload changes value, so it must use the chained revision (9).
    state.tables.balance_snapshots = [remote];
    const db = await getDB();
    await db.put(STORES.SYNC_QUEUE, {
      id: 'chain-1', storeName: STORES.BALANCE_SNAPSHOTS, recordId: snapshot.id,
      operation: 'update', payload: snapshot, timestamp: 1, retryCount: 0,
      ownerId: USER, state: 'pending',
    } as never);
    await db.put(STORES.SYNC_QUEUE, {
      id: 'chain-2', storeName: STORES.BALANCE_SNAPSHOTS, recordId: snapshot.id,
      operation: 'update', payload: { ...snapshot, value: 777, updatedAt: 2 },
      timestamp: 2, retryCount: 0, ownerId: USER, state: 'pending',
    } as never);

    await processSyncQueue(GENERATION);

    expect(await getSyncQueueCount()).toBe(0);
    const calls = state.rpcCalls.filter((call) => call.name === 'apply_revision_write');
    expect(calls).toHaveLength(1);
    expect(calls[0].params).toMatchObject({
      p_operation: 'update',
      p_expected_revision: 9,
    });
  });

  it('restores blocked balance snapshot deletes as cloud/local/new UUID copies with guards', async () => {
    const db = await getDB();
    const accountId = 'acct-bal';
    const snapshotPayload = {
      id: accountId, accountId, value: 500, useSubSplit: false,
      subSplits: [], createdAt: 1, updatedAt: 1,
    };
    await db.put(STORES.ACCOUNTS, {
      id: accountId, name: 'Cash', startingBalance: 0, sortOrder: 0,
      createdAt: 1, updatedAt: 1,
    });
    const seedBlocked = async (entryId: string, recordId = accountId) => {
      await seedQueue({
        id: entryId, storeName: STORES.BALANCE_SNAPSHOTS, recordId,
        operation: 'delete', payload: null, state: 'blocked', blockReason: 'revision',
      });
      await db.put(STORES.SYNC_DELETIONS, {
        id: `local-delete:${entryId}`, storeName: STORES.BALANCE_SNAPSHOTS,
        recordId, payload: snapshotPayload, deletedAt: 1, reason: 'local-delete',
        remoteDeletedAt: null, ownerId: USER, queueEntryId: entryId,
      });
    };
    const remoteActiveRow = {
      id: accountId, user_id: USER, account_id: accountId, value: 600,
      use_sub_split: false, sub_splits: [], revision: 4,
      created_at: new Date(1).toISOString(),
      updated_at: '2026-01-02T00:00:00.000Z', deleted_at: null,
    };

    // Active cloud copy.
    await seedBlocked('bal-cloud');
    state.tables.balance_snapshots = [remoteActiveRow];
    expect(await restoreBlockedDelete('bal-cloud', USER)).toBe('restored-cloud');
    expect(await db.get(STORES.BALANCE_SNAPSHOTS, accountId)).toMatchObject({
      id: accountId, accountId, value: 600,
    });
    await db.clear(STORES.BALANCE_SNAPSHOTS);
    await db.clear(STORES.SYNC_QUEUE);
    await db.clear(STORES.SYNC_DELETIONS);

    // Offline local snapshot.
    await seedBlocked('bal-local');
    state.tables.balance_snapshots = [];
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    expect(await restoreBlockedDelete('bal-local', USER)).toBe('restored-local');
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    expect(await db.get(STORES.BALANCE_SNAPSHOTS, accountId)).toMatchObject({
      id: accountId, accountId, value: 500,
    });
    await db.clear(STORES.BALANCE_SNAPSHOTS);
    await db.clear(STORES.SYNC_QUEUE);
    await db.clear(STORES.SYNC_DELETIONS);

    // Remote tombstone: new UUID id with accountId relation, then upsert keeps
    // the restored UUID instead of recreating a row under the tombstoned PK.
    await seedBlocked('bal-tomb');
    state.tables.balance_snapshots = [
      { ...remoteActiveRow, deleted_at: '2026-01-03T00:00:00.000Z' },
    ];
    expect(await restoreBlockedDelete('bal-tomb', USER)).toBe('restored-new-copy');
    const archivedAfter = await db.getAll(STORES.SYNC_DELETIONS);
    expect(archivedAfter.some((s) => s.id === 'local-delete:bal-tomb')).toBe(false);
    const created = (await db.getAll(STORES.SYNC_QUEUE)).find(
      (entry) => entry.storeName === STORES.BALANCE_SNAPSHOTS && entry.operation === 'create',
    );
    expect(created?.recordId).not.toBe(accountId);
    expect(await db.get(STORES.BALANCE_SNAPSHOTS, created!.recordId)).toMatchObject({
      accountId, value: 500,
    });
    await upsertBalanceSnapshot(accountId, { value: 777 });
    const restoredSnapshots = await db.getAll(STORES.BALANCE_SNAPSHOTS);
    expect(restoredSnapshots).toHaveLength(1);
    expect(restoredSnapshots[0]).toMatchObject({
      id: created!.recordId, accountId, value: 777,
    });
    expect((await getBalanceSnapshots())[accountId].value).toBe(777);
    await db.clear(STORES.BALANCE_SNAPSHOTS);
    await db.clear(STORES.SYNC_QUEUE);
    await db.clear(STORES.SYNC_DELETIONS);

    // Duplicate snapshot guard blocks restore.
    await seedBlocked('bal-dup');
    await db.put(STORES.BALANCE_SNAPSHOTS, {
      id: 'existing-snap', accountId, value: 1, updatedAt: 1, createdAt: 1,
    });
    expect(await restoreBlockedDelete('bal-dup', USER)).toBe('unavailable');
    expect(await db.get(STORES.SYNC_QUEUE, 'bal-dup')).toBeDefined();
    await db.clear(STORES.BALANCE_SNAPSHOTS);
    await db.clear(STORES.SYNC_QUEUE);
    await db.clear(STORES.SYNC_DELETIONS);

    // Missing parent account guard blocks restore.
    await seedBlocked('bal-no-acct', 'missing-acct');
    await db.delete(STORES.ACCOUNTS, accountId);
    expect(await restoreBlockedDelete('bal-no-acct', USER)).toBe('unavailable');
  });

  it('refuses restoring a stock child when its parent stock no longer exists', async () => {
    const db = await getDB();
    const entryId = 'child-orphan';
    await seedQueue({
      id: entryId, storeName: STORES.STOCK_TRANSACTIONS, recordId: 'stx-1',
      operation: 'delete', payload: null, state: 'blocked', blockReason: 'revision',
    });
    await db.put(STORES.SYNC_DELETIONS, {
      id: `local-delete:${entryId}`, storeName: STORES.STOCK_TRANSACTIONS,
      recordId: 'stx-1',
      payload: {
        id: 'stx-1', stockId: 'missing-stock', date: '2026-01-01',
        type: 'buy', shares: 1, pricePerShare: 1, fees: 0, totalAmount: 1,
      },
      deletedAt: 1, reason: 'local-delete', remoteDeletedAt: null,
      ownerId: USER, queueEntryId: entryId,
    });
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    state.tables.stock_transactions = [];
    expect(await restoreBlockedDelete(entryId, USER)).toBe('unavailable');
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    expect(await db.get(STORES.SYNC_QUEUE, entryId)).toBeDefined();

    await db.put(STORES.STOCKS, {
      id: 'missing-stock', ticker: 'PAR', name: 'Parent', sortOrder: 0,
      createdAt: 1, updatedAt: 1,
    });
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    expect(await restoreBlockedDelete(entryId, USER)).toBe('restored-local');
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    expect(await db.get(STORES.STOCK_TRANSACTIONS, 'stx-1')).toMatchObject({
      stockId: 'missing-stock',
    });
  });
});
