import 'fake-indexeddb/auto';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (val: unknown) => JSON.parse(JSON.stringify(val));
}

import { STORES } from './constants';
import {
  applyDatasetReplacement,
  backgroundSync,
  preparePayloadForRemote,
  pullStore,
  processSyncQueue,
  resetRevisionProtocolState,
  resolveReplacementConflict,
} from './sync';
import {
  clearAllLocalData,
  enqueueSyncEntry,
  getDB,
  getDatasetReplacementMarker,
  getSyncQueueCount,
  importFromCsv,
  putDatasetReplacementMarker,
  setActiveDatasetGeneration,
} from './idb';
import type { Account } from '@/types';
import {
  LOCAL_DATASET_OWNER,
  type DatasetReplacementMarker,
  type DatasetSnapshot,
} from './dataset-replacement';
import {
  describeSyncRecord,
  extractComparableFields,
  storeLabel,
} from './sync-presentation';

const USER = 'user-1';

const IMPORT_CSV = [
  'Date,Amount,Description,Type,Category,From Account,To Account',
  '1/5/2026,₱100.00,Imported,Transfer,Savings Transfer,Imported Cash,Imported Bank',
].join('\n');

async function importOffline(userId: string): Promise<void> {
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  try {
    await importFromCsv(IMPORT_CSV, userId);
  } finally {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  }
}

interface MockState {
  remoteGeneration: number;
  pulls: Record<string, Record<string, unknown>[]>;
  selects: string[];
  upserts: Array<{ table: string; payload: Record<string, unknown>; options: unknown }>;
  updates: Array<{ table: string; payload: Record<string, unknown>; id: unknown }>;
  rpcCalls: Array<{ name: string; params: Record<string, unknown> }>;
  rpc: ((params: Record<string, unknown>) => { data: unknown; error: unknown } | Promise<{ data: unknown; error: unknown }>) | null;
  revisionRpcEnabled: boolean;
  onSelect: ((table: string) => Promise<void> | void) | null;
}

interface MockQuery {
  select(columns: string): MockQuery;
  eq(column: string, value: unknown): MockQuery;
  order(column: string): MockQuery;
  range(from: number, to: number): MockQuery;
  maybeSingle(): Promise<{ data: { generation: number }; error: null }>;
  update(payload: Record<string, unknown>): MockQuery;
  upsert(payload: Record<string, unknown>, options: unknown): Promise<{ error: null }>;
  insert(payload: Record<string, unknown>): Promise<{ error: unknown }>;
  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2>;
}

jest.mock('./supabase', () => {
  const state: MockState = {
    remoteGeneration: 0,
    pulls: {},
    selects: [],
    upserts: [],
    updates: [],
    rpcCalls: [],
    rpc: null,
    revisionRpcEnabled: false,
    onSelect: null,
  };

  function createQuery(table: string): MockQuery {
    let updatePayload: Record<string, unknown> | null = null;
    let idFilter: unknown = null;
    const filters: Record<string, unknown> = {};
    let rangeFrom = 0;
    let rangeTo = Number.MAX_SAFE_INTEGER;

    const query: MockQuery = {
      select(columns: string) {
        void columns;
        state.selects.push(table);
        return query;
      },
      eq(column: string, value: unknown) {
        if (column === 'id') idFilter = value;
        filters[column] = value;
        return query;
      },
      order(column: string) {
        void column;
        return query;
      },
      range(from: number, to: number) {
        rangeFrom = from;
        rangeTo = to;
        return query;
      },
      maybeSingle() {
        return Promise.resolve({
          data: { generation: state.remoteGeneration },
          error: null,
        });
      },
      update(payload: Record<string, unknown>) {
        updatePayload = payload;
        return query;
      },
      upsert(payload: Record<string, unknown>, options: unknown) {
        state.upserts.push({ table, payload, options });
        // Reflect the write so the client's read-back can observe it.
        const row = { ...(payload as Record<string, unknown>) };
        state.pulls[table] = [
          ...(state.pulls[table] ?? []).filter((item) => item.id !== row.id),
          row,
        ];
        return Promise.resolve({ error: null });
      },
      insert(payload: Record<string, unknown>) {
        state.upserts.push({ table, payload, options: { insert: true } });
        const row = { ...(payload as Record<string, unknown>) };
        const exists = (state.pulls[table] ?? []).some((item) => item.id === row.id);
        if (exists) return Promise.resolve({ error: { code: '23505', message: 'duplicate key' } });
        state.pulls[table] = [...(state.pulls[table] ?? []), row];
        return Promise.resolve({ error: null });
      },
      then<TResult1 = unknown, TResult2 = never>(
        onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
      ) {
        if (updatePayload) {
          state.updates.push({ table, payload: updatePayload, id: idFilter });
        }
        const finish = async () => {
          if (state.onSelect) await state.onSelect(table);
          let rows = [...(state.pulls[table] ?? [])];
          // Apply a filter only when the rows define that column: older
          // fixtures model rows without user_id/updated_at, and the client
          // filters on those columns.
          for (const [column, value] of Object.entries(filters)) {
            if (!rows.some((row) => row[column] !== undefined)) continue;
            rows = rows.filter((row) => row[column] === value);
          }
          if (updatePayload) {
            rows = rows.map((row) => ({ ...row, ...updatePayload }));
            state.pulls[table] = [...(state.pulls[table] ?? [])].map((row) =>
              row.id === idFilter ? { ...row, ...updatePayload } : row,
            );
          }
          return { data: rows.slice(rangeFrom, rangeTo + 1), error: null };
        };
        return finish().then(onfulfilled, onrejected);
      },
    };

    return query;
  }

  const client = {
    auth: {
      getUser: jest.fn(async () => ({
        data: { user: { id: 'user-1' } },
        error: null,
      })),
    },
    from: jest.fn((table: string) => createQuery(table)),
    rpc: jest.fn(async (name: string, params: Record<string, unknown>) => {
      state.rpcCalls.push({ name, params });
      // Unless a test enables the revision RPC, model a server without it so
      // the client must fall back to its proven legacy write path.
      if (name === 'apply_revision_write' && !state.revisionRpcEnabled) {
        return { data: null, error: { code: 'PGRST202', message: 'function not found' } };
      }
      if (state.rpc) return await state.rpc(params);
      if (name === 'apply_managed_write') {
        const table = params.p_store as string;
        const row = params.p_record as Record<string, unknown> | null;
        if (row) state.pulls[table] = [...(state.pulls[table] ?? []).filter((item) => item.id !== row.id), row];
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

const mockedSupabase = supabase as unknown as {
  __state: MockState;
  rpc: jest.Mock;
  auth: { getUser: jest.Mock };
};

const state = mockedSupabase.__state;

const ACCOUNT: Account = {
  id: 'acct-cash',
  name: 'Cash',
  startingBalance: 0,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
};

function snapshot(overrides: Partial<DatasetSnapshot> = {}): DatasetSnapshot {
  return {
    accounts: [ACCOUNT],
    categories: [],
    transactions: [],
    cashDenominations: [],
    payouts: [],
    budgetTargets: [],
    ...overrides,
  };
}

function marker(overrides: Partial<DatasetReplacementMarker> = {}): DatasetReplacementMarker {
  return {
    userId: USER,
    generation: 1,
    snapshotId: 'snapshot-1',
    status: 'pending',
    snapshot: snapshot(),
    remoteGeneration: null,
    attempts: 0,
    lastError: null,
    updatedAt: 1,
    ...overrides,
  };
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

beforeAll(() => {
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

beforeEach(async () => {
  await clearAllLocalData();
  localStorage.clear();
  localStorage.setItem('lastUserId', USER);
  state.remoteGeneration = 0;
  state.pulls = {};
  state.selects = [];
  state.upserts = [];
  state.updates = [];
  state.rpcCalls = [];
  state.rpc = null;
  state.revisionRpcEnabled = false;
  state.onSelect = null;
  resetRevisionProtocolState();
});

describe('applyDatasetReplacement', () => {
  it('retries with the same snapshot id until the cloud applies it, then stops', async () => {
    await putDatasetReplacementMarker(marker());
    state.rpc = () => ({ data: null, error: { message: 'Network down' } });

    const failed = await applyDatasetReplacement(USER);

    expect(failed?.status).toBe('failed');
    expect(failed?.attempts).toBe(1);
    expect(failed?.snapshot).not.toBeNull();
    expect(failed?.lastError).toBe('Network down');

    state.rpc = () => ({ data: { status: 'applied', generation: 1 }, error: null });
    const applied = await applyDatasetReplacement(USER);

    expect(applied?.status).toBe('applied');
    expect(applied?.generation).toBe(1);
    expect(applied?.snapshot).toBeNull();
    expect(state.rpcCalls).toHaveLength(2);
    expect(state.rpcCalls[0].name).toBe('replace_user_dataset');
    expect(state.rpcCalls[0].params.p_snapshot_id).toBe('snapshot-1');
    expect(state.rpcCalls[1].params.p_snapshot_id).toBe('snapshot-1');
    expect(state.rpcCalls[0].params.p_accounts).toEqual([
      expect.objectContaining({
        id: 'acct-cash',
        user_id: USER,
        dataset_generation: 1,
      }),
    ]);

    await applyDatasetReplacement(USER);
    expect(state.rpcCalls).toHaveLength(2);
    expect(state.upserts).toHaveLength(0);
  });

  it('keeps an import committed while the replace RPC is in flight', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'pending', generation: 1, snapshotId: 'old-snapshot' })
    );

    const observed: { imported: DatasetReplacementMarker | null } = { imported: null };
    state.rpc = async (params) => {
      if (params.p_snapshot_id === 'old-snapshot') {
        await importOffline(USER);
        observed.imported = await getDatasetReplacementMarker(USER);
      }
      return { data: { status: 'applied', generation: params.p_generation }, error: null };
    };

    const result = await applyDatasetReplacement(USER);

    expect(observed.imported?.status).toBe('pending');
    expect(result).toEqual(observed.imported);
    expect(await getDatasetReplacementMarker(USER)).toEqual(observed.imported);

    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await enqueueSyncEntry(STORES.STOCKS, 'stock-1', 'create', { id: 'stock-1' });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });

    const queued = await (await getDB()).getAll(STORES.SYNC_QUEUE);
    expect(queued.find((entry) => entry.recordId === 'stock-1')?.datasetGeneration).toBe(
      observed.imported!.generation
    );

    const accounts = await (await getDB()).getAll(STORES.ACCOUNTS);
    expect(accounts.map((account) => account.name).sort()).toEqual([
      'Imported Bank',
      'Imported Cash',
    ]);
  });

  it('keeps a conflicted marker and resolves it with a newer generation on explicit action', async () => {
    await putDatasetReplacementMarker(marker({ generation: 3 }));
    state.rpc = () => ({ data: { status: 'conflict', generation: 9 }, error: null });

    const conflicted = await applyDatasetReplacement(USER);

    expect(conflicted?.status).toBe('conflict');
    expect(conflicted?.remoteGeneration).toBe(9);
    expect(conflicted?.snapshot).not.toBeNull();

    state.rpc = () => ({ data: { status: 'applied', generation: 10 }, error: null });
    const resolved = await resolveReplacementConflict(USER);

    expect(resolved?.status).toBe('applied');
    expect(resolved?.generation).toBe(10);
    expect(resolved?.snapshot).toBeNull();
    expect(state.rpcCalls[state.rpcCalls.length - 1].params.p_generation).toBe(10);
  });
});

describe('backgroundSync lifecycle', () => {
  it('releases the single-flight guard when user lookup rejects, then pulls', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    state.remoteGeneration = 1;
    state.pulls[STORES.ACCOUNTS] = [remoteAccount('recovered-account', 1, 2)];

    mockedSupabase.auth.getUser.mockRejectedValueOnce(new Error('auth unavailable'));
    await backgroundSync();

    const db = await getDB();
    expect(await db.get(STORES.ACCOUNTS, 'recovered-account')).toBeUndefined();

    await backgroundSync();

    expect(await db.get(STORES.ACCOUNTS, 'recovered-account')).toBeDefined();
  });

  it('tags normal and conflict completions with the authenticated user id', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    state.remoteGeneration = 1;
    const details: unknown[] = [];
    const onComplete = (event: Event) => details.push((event as CustomEvent).detail);
    window.addEventListener('sync-complete', onComplete);
    try {
      await backgroundSync();
      expect(details).toEqual([{ userId: USER }]);

      await putDatasetReplacementMarker(
        marker({ status: 'conflict', generation: 1, remoteGeneration: 2, snapshot: snapshot() })
      );
      state.remoteGeneration = 2;
      await backgroundSync();
      expect(details).toEqual([{ userId: USER }, { userId: USER }]);
    } finally {
      window.removeEventListener('sync-complete', onComplete);
    }
  });
});

describe('backgroundSync replacement gate', () => {
  it('does not push or pull while a pending replacement cannot be applied', async () => {
    await putDatasetReplacementMarker(marker());
    const db = await getDB();
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queued-account',
      storeName: STORES.ACCOUNTS,
      recordId: ACCOUNT.id,
      operation: 'create',
      payload: ACCOUNT,
      timestamp: 1,
      retryCount: 0,
      datasetGeneration: 1,
    });
    state.rpc = () => ({ data: null, error: { message: 'offline' } });

    await backgroundSync();

    expect(state.upserts).toHaveLength(0);
    expect(state.updates).toHaveLength(0);
    expect(state.selects).not.toContain(STORES.ACCOUNTS);
    expect(await getSyncQueueCount()).toBe(1);
    expect((await getDatasetReplacementMarker(USER))?.status).toBe('failed');
  });

  it('leaves a conflicted marker for explicit resolution', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'conflict', generation: 1, remoteGeneration: 3, snapshot: snapshot() })
    );
    state.remoteGeneration = 3;
    state.rpc = () => ({ data: { status: 'applied', generation: 4 }, error: null });

    await backgroundSync();

    expect(state.rpcCalls.filter((call) => call.name === 'replace_user_dataset')).toHaveLength(0);
    expect((await getDatasetReplacementMarker(USER))?.status).toBe('conflict');
    expect(state.selects).not.toContain(STORES.ACCOUNTS);
  });

  it('turns a stale-generation managed queue entry into a conflict instead of dropping it', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 3, snapshot: null })
    );
    state.remoteGeneration = 3;
    const db = await getDB();
    const staleEdit = {
      ...ACCOUNT,
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Stale Tab Edit',
      updatedAt: 2,
    };
    await db.put(STORES.ACCOUNTS, staleEdit);
    await db.put(STORES.SYNC_QUEUE, {
      id: 'stale-tab-entry',
      storeName: STORES.ACCOUNTS,
      recordId: staleEdit.id,
      operation: 'update',
      payload: staleEdit,
      timestamp: 1,
      retryCount: 0,
      datasetGeneration: 2,
    });

    await backgroundSync();

    const saved = await getDatasetReplacementMarker(USER);
    expect(saved?.status).toBe('conflict');
    expect(saved?.remoteGeneration).toBe(3);
    expect(saved?.snapshot?.accounts.map((account) => account.id)).toContain(staleEdit.id);
    expect(await getSyncQueueCount()).toBe(1);
    expect((await db.get(STORES.ACCOUNTS, staleEdit.id))?.name).toBe('Stale Tab Edit');
    expect(state.rpcCalls.filter((call) => call.name === 'apply_managed_write')).toHaveLength(0);
    expect(state.selects).not.toContain(STORES.ACCOUNTS);
  });

  it('applies the replacement before pulling managed stores', async () => {
    await putDatasetReplacementMarker(marker());
    state.rpc = () => ({ data: { status: 'applied', generation: 2 }, error: null });

    await backgroundSync();

    expect((await getDatasetReplacementMarker(USER))?.status).toBe('applied');
    expect(state.selects).toContain(STORES.ACCOUNTS);
    expect(state.selects).toContain(STORES.TRANSACTIONS);
  });

  it('stamps the applied dataset generation on queued managed writes', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 3, snapshot: null })
    );
    state.remoteGeneration = 3;
    const db = await getDB();
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queued-account',
      storeName: STORES.ACCOUNTS,
      recordId: ACCOUNT.id,
      operation: 'create',
      payload: ACCOUNT,
      timestamp: 1,
      retryCount: 0,
      datasetGeneration: 3,
    });

    await backgroundSync();

    const managedWrite = state.rpcCalls.find((call) => call.name === 'apply_managed_write');
    expect(managedWrite?.params).toMatchObject({
      p_generation: 3,
      p_store: 'accounts',
      p_operation: 'create',
    });
    expect(managedWrite?.params.p_record).toMatchObject({
      dataset_generation: 3,
      user_id: USER,
      updated_at: iso(ACCOUNT.updatedAt),
    });
    expect(state.upserts).toHaveLength(0);
    expect((await getDatasetReplacementMarker(USER))?.generation).toBe(3);
  });

  it('preserves a conflicted managed write at retryCount 4 and records a conflict marker', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    state.remoteGeneration = 1;
    state.rpc = () => ({ data: { status: 'conflict', generation: 2 }, error: null });

    const db = await getDB();
    const accountId = '22222222-2222-4222-8222-222222222222';
    await db.put(STORES.ACCOUNTS, {
      ...ACCOUNT,
      id: accountId,
      name: 'Kept Edit',
      updatedAt: 2,
    });
    await db.put(STORES.SYNC_QUEUE, {
      id: 'retried-write',
      storeName: STORES.ACCOUNTS,
      recordId: accountId,
      operation: 'update',
      payload: { ...ACCOUNT, id: accountId, name: 'Kept Edit', updatedAt: 2 },
      timestamp: 1,
      retryCount: 4,
      datasetGeneration: 1,
    });
    await db.put(STORES.SYNC_QUEUE, {
      id: 'later-write',
      storeName: STORES.CATEGORIES,
      recordId: 'cat-1',
      operation: 'create',
      payload: {
        id: 'cat-1',
        name: 'Later',
        type: 'expense',
        sortOrder: 0,
        createdAt: 1,
        updatedAt: 1,
      },
      timestamp: 2,
      retryCount: 0,
      datasetGeneration: 1,
    });

    await backgroundSync();

    const queued = await db.getAll(STORES.SYNC_QUEUE);
    expect(queued).toHaveLength(2);
    expect(queued.find((entry) => entry.id === 'retried-write')?.retryCount).toBe(4);
    expect(queued.find((entry) => entry.id === 'later-write')?.retryCount).toBe(0);
    expect(state.rpcCalls.filter((call) => call.name === 'apply_managed_write')).toHaveLength(1);

    const saved = await getDatasetReplacementMarker(USER);
    expect(saved?.status).toBe('conflict');
    expect(saved?.remoteGeneration).toBe(2);
    expect(saved?.snapshot?.accounts.map((account) => account.name)).toContain('Kept Edit');
    expect(await db.get(STORES.ACCOUNTS, accountId)).toMatchObject({ name: 'Kept Edit' });
    expect(state.selects).not.toContain(STORES.ACCOUNTS);
  });

  it('routes non-managed stores through apply_revision_write without direct upserts', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null }),
    );
    state.remoteGeneration = 1;
    state.revisionRpcEnabled = true;
    state.rpc = () => ({ data: { status: 'applied', revision: 1 }, error: null });
    const stockId = '11111111-1111-4111-8111-111111111111';
    const db = await getDB();
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queued-stock',
      storeName: STORES.STOCKS,
      recordId: stockId,
      operation: 'create',
      payload: { id: stockId, ticker: 'BDO', name: 'BDO', createdAt: 1, updatedAt: 1 },
      timestamp: 1,
      retryCount: 0,
      ownerId: USER,
      datasetGeneration: 1,
    });

    await backgroundSync();

    expect(state.upserts).toHaveLength(0);
    const stockCall = state.rpcCalls.find(
      (call) =>
        call.name === 'apply_revision_write' &&
        call.params.p_store === 'stocks',
    );
    expect(stockCall?.params).toMatchObject({
      p_store: 'stocks',
      p_operation: 'create',
      p_record_id: stockId,
      p_expected_revision: 0,
    });
    expect(state.rpcCalls.some((call) => call.name === 'apply_managed_write')).toBe(false);
  });

  it('routes managed soft deletes through the generation RPC', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    state.remoteGeneration = 1;
    const db = await getDB();
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queued-delete',
      storeName: STORES.ACCOUNTS,
      recordId: ACCOUNT.id,
      operation: 'delete',
      payload: null,
      timestamp: 1,
      retryCount: 0,
      datasetGeneration: 1,
    });

    await backgroundSync();

    const managedWrite = state.rpcCalls.find((call) => call.name === 'apply_managed_write');
    expect(managedWrite?.params).toMatchObject({
      p_generation: 1,
      p_store: 'accounts',
      p_operation: 'delete',
    });
    expect(state.updates).toHaveLength(0);
    expect(await getSyncQueueCount()).toBe(0);
  });

  it('routes entries stamped by a superseded generation to conflict instead of dropping them', async () => {
    state.remoteGeneration = 4;
    const db = await getDB();
    await db.put(STORES.SYNC_QUEUE, {
      id: 'stale-account',
      storeName: STORES.ACCOUNTS,
      recordId: ACCOUNT.id,
      operation: 'create',
      payload: ACCOUNT,
      timestamp: 1,
      retryCount: 0,
      datasetGeneration: 2,
    });

    await backgroundSync();

    expect(state.upserts).toHaveLength(0);
    expect(state.rpcCalls.filter((call) => call.name === 'apply_managed_write')).toHaveLength(0);
    expect(await getSyncQueueCount()).toBe(1);
    const saved = await getDatasetReplacementMarker(USER);
    expect(saved?.status).toBe('conflict');
    expect(saved?.remoteGeneration).toBe(4);
  });
});

  function remoteAccount(id: string, generation: number, updatedAt: number) {
    return {
      id,
      name: id,
      starting_balance: 0,
      sort_order: 0,
      user_id: USER,
      created_at: iso(1),
      updated_at: iso(updatedAt),
      deleted_at: null,
      dataset_generation: generation,
    };
  }

describe('remote generation refresh', () => {
  it('keeps an import marker committed while the initial marker is created', async () => {
    await importOffline(USER);
    const imported = await getDatasetReplacementMarker(USER);
    if (!imported) throw new Error('import did not write a replacement marker');
    expect(imported.status).toBe('pending');
    setActiveDatasetGeneration(0);

    state.remoteGeneration = 7;

    // The marker read observes absence while the import marker is committed,
    // which is the window a separate read and default-marker write would hit.
    const idbModule = jest.requireActual('./idb') as {
      getDatasetReplacementMarker: (
        userId: string
      ) => Promise<DatasetReplacementMarker | null>;
    };
    const staleRead = jest
      .spyOn(idbModule, 'getDatasetReplacementMarker')
      .mockResolvedValueOnce(null);

    try {
      await backgroundSync();
    } finally {
      staleRead.mockRestore();
    }

    expect(state.selects).toContain('dataset_generations');
    expect(await getDatasetReplacementMarker(USER)).toEqual(imported);

    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    try {
      await enqueueSyncEntry(STORES.ACCOUNTS, 'acct-after-race', 'update', {
        id: 'acct-after-race',
      });
    } finally {
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    }
    const queued = await (await getDB()).getAll(STORES.SYNC_QUEUE);
    expect(queued[0]?.datasetGeneration).toBe(imported.generation);
  });

  it('replaces local managed stores with the newer remote snapshot', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    state.remoteGeneration = 3;
    state.pulls[STORES.ACCOUNTS] = [remoteAccount('remote-1', 3, 3)];
    const db = await getDB();
    await db.put(STORES.ACCOUNTS, {
      id: 'e5555555-5555-4555-8555-555555555555',
      name: 'Stale Local',
      startingBalance: 0,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    });

    await backgroundSync();

    const accounts = await db.getAll(STORES.ACCOUNTS);
    expect(accounts.map((account) => account.id)).toEqual(['remote-1']);
    expect((await getDatasetReplacementMarker(USER))?.generation).toBe(3);
  });

  it('reconciles the remote snapshot for a client with no local marker', async () => {
    // Fresh client: no dataset marker exists locally, but the cloud dataset
    // has already been replaced. The initial marker must be created at
    // generation 0 so the remote generation triggers a full reconcile rather
    // than a later pull preserving stale local-only managed rows.
    state.remoteGeneration = 3;
    state.pulls[STORES.ACCOUNTS] = [remoteAccount('remote-1', 3, 3)];
    const db = await getDB();
    await db.put(STORES.ACCOUNTS, {
      id: 'f6666666-6666-4666-8666-666666666666',
      name: 'Stale Local',
      startingBalance: 0,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.put(STORES.TRANSACTIONS, {
      id: 'stale-local-tx',
      amount: 1,
      date: '2026-01-01',
      type: 'expense',
      category: 'Other',
      description: 'Stale Local',
      createdAt: 1,
      updatedAt: 1,
    });

    await backgroundSync();

    const marker = await getDatasetReplacementMarker(USER);
    expect(marker?.status).toBe('applied');
    expect(marker?.generation).toBe(3);
    expect((await db.getAll(STORES.ACCOUNTS)).map((account) => account.id)).toEqual([
      'remote-1',
    ]);
    expect(await db.getAll(STORES.TRANSACTIONS)).toHaveLength(0);
  });

  it('paginates remote managed rows beyond one page', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    state.remoteGeneration = 3;
    state.pulls[STORES.ACCOUNTS] = Array.from({ length: 1001 }, (_, index) =>
      remoteAccount(`remote-${String(index).padStart(4, '0')}`, 3, 3)
    );

    await backgroundSync();

    const db = await getDB();
    expect(await db.count(STORES.ACCOUNTS)).toBe(1001);
  });

  it('surfaces a conflict and keeps local edits when managed writes are queued', async () => {
    const localId = 'a7777777-7777-4777-8777-777777777777';
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    state.remoteGeneration = 3;
    state.rpc = () => ({ data: { status: 'conflict', generation: 3 }, error: null });
    const db = await getDB();
    await db.put(STORES.ACCOUNTS, {
      id: localId,
      name: 'Pending Local',
      startingBalance: 0,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.put(STORES.SYNC_QUEUE, {
      id: 'pending-write',
      storeName: STORES.ACCOUNTS,
      recordId: localId,
      operation: 'create',
      payload: {
        id: localId,
        name: 'Pending Local',
        startingBalance: 0,
        sortOrder: 0,
        createdAt: 1,
        updatedAt: 1,
      },
      timestamp: 1,
      retryCount: 0,
      datasetGeneration: 1,
    });

    await backgroundSync();

    const saved = await getDatasetReplacementMarker(USER);
    expect(saved?.status).toBe('conflict');
    expect(saved?.remoteGeneration).toBe(3);
    expect(saved?.snapshot?.accounts.map((account) => account.id)).toContain(localId);
    expect(await getSyncQueueCount()).toBe(1);
    expect((await db.getAll(STORES.ACCOUNTS)).map((account) => account.id)).toContain(localId);
  });

  it('saves a conflict when a managed write arrives during remote fetch', async () => {
    const localId = 'c3333333-3333-4333-8333-333333333333';
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    state.remoteGeneration = 3;
    state.rpc = () => ({ data: { status: 'conflict', generation: 3 }, error: null });
    state.pulls[STORES.ACCOUNTS] = [remoteAccount('remote-1', 3, 3)];
    const db = await getDB();
    await db.put(STORES.ACCOUNTS, {
      id: localId,
      name: 'Local',
      startingBalance: 0,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    });

    let injected = false;
    state.onSelect = async (table) => {
      if (table !== STORES.ACCOUNTS || injected) return;
      injected = true;
      await db.put(STORES.SYNC_QUEUE, {
        id: 'arrived-during-fetch',
        storeName: STORES.ACCOUNTS,
        recordId: localId,
        operation: 'create',
        payload: { id: localId, name: 'Local' },
        timestamp: 1,
        retryCount: 0,
        datasetGeneration: 1,
      });
    };

    await backgroundSync();

    const saved = await getDatasetReplacementMarker(USER);
    expect(saved?.status).toBe('conflict');
    expect(saved?.snapshot?.accounts.map((account) => account.id)).toContain(localId);
    expect(await getSyncQueueCount()).toBe(1);
    expect((await db.getAll(STORES.ACCOUNTS)).map((account) => account.id)).toContain(localId);
  });

  it('keeps an import committed while remote managed pages are fetched', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    state.remoteGeneration = 3;
    state.pulls[STORES.ACCOUNTS] = [remoteAccount('stale-remote', 3, 3)];

    const db = await getDB();
    await db.put(STORES.ACCOUNTS, {
      id: 'd4444444-4444-4444-8444-444444444444',
      name: 'Before',
      startingBalance: 0,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    });

    const observed: {
      imported: DatasetReplacementMarker | null;
      pendingDuringReplace: DatasetReplacementMarker | null;
      accountsDuringReplace: Account[];
    } = { imported: null, pendingDuringReplace: null, accountsDuringReplace: [] };
    let injected = false;
    state.onSelect = async (table) => {
      if (table !== STORES.ACCOUNTS || injected) return;
      injected = true;
      await importOffline(USER);
      observed.imported = await getDatasetReplacementMarker(USER);
    };
    state.rpc = async () => {
      observed.pendingDuringReplace = await getDatasetReplacementMarker(USER);
      observed.accountsDuringReplace = await db.getAll(STORES.ACCOUNTS);
      return {
        data: { status: 'conflict', generation: 3 },
        error: null,
      };
    };

    await backgroundSync();

    expect(observed.pendingDuringReplace?.status).toBe('pending');
    expect(observed.pendingDuringReplace?.snapshotId).toBe(observed.imported!.snapshotId);
    expect(observed.pendingDuringReplace?.generation).toBe(observed.imported!.generation);
    expect(observed.accountsDuringReplace.map((account) => account.name).sort()).toEqual([
      'Imported Bank',
      'Imported Cash',
    ]);
    expect(observed.accountsDuringReplace.map((account) => account.id)).not.toContain(
      'stale-remote'
    );

    const accounts = await db.getAll(STORES.ACCOUNTS);
    expect(accounts.map((account) => account.name).sort()).toEqual([
      'Imported Bank',
      'Imported Cash',
    ]);
    expect(accounts.map((account) => account.id)).not.toContain('stale-remote');

    const saved = await getDatasetReplacementMarker(USER);
    expect(saved?.status).toBe('conflict');
    expect(saved?.remoteGeneration).toBe(3);
    expect(saved?.snapshotId).toBe(observed.imported!.snapshotId);
    expect(saved?.snapshot?.accounts.map((account) => account.name).sort()).toEqual([
      'Imported Bank',
      'Imported Cash',
    ]);
    const replaceCall = state.rpcCalls.find((call) => call.name === 'replace_user_dataset');
    expect(replaceCall?.params.p_snapshot_id).toBe(observed.imported!.snapshotId);
    expect(replaceCall?.params.p_generation).toBe(observed.imported!.generation);
  });

  it('adopts a local-only replacement marker for the authenticated user', async () => {
    await putDatasetReplacementMarker(
      marker({ userId: LOCAL_DATASET_OWNER, status: 'pending', generation: 1 })
    );
    state.remoteGeneration = 0;
    state.rpc = () => ({ data: { status: 'applied', generation: 1 }, error: null });

    await backgroundSync();

    const adopted = await getDatasetReplacementMarker(USER);
    expect(adopted?.status).toBe('applied');
    expect(adopted?.generation).toBe(1);
    expect(await getDatasetReplacementMarker(LOCAL_DATASET_OWNER)).toBeNull();
  });

  it('does not overwrite an existing user marker with a local-only marker', async () => {
    const existing = marker({ status: 'applied', generation: 5, snapshot: null });
    await putDatasetReplacementMarker(existing);
    await putDatasetReplacementMarker(
      marker({ userId: LOCAL_DATASET_OWNER, status: 'pending', generation: 2 })
    );
    state.remoteGeneration = 5;

    await backgroundSync();

    expect(await getDatasetReplacementMarker(USER)).toEqual(existing);
    expect((await getDatasetReplacementMarker(LOCAL_DATASET_OWNER))?.status).toBe('pending');
  });

  it('adopts the local marker and deletes the local key in one transaction', async () => {
    await putDatasetReplacementMarker(
      marker({
        userId: LOCAL_DATASET_OWNER,
        status: 'pending',
        generation: 2,
        snapshotId: 'local-snapshot',
      })
    );
    state.remoteGeneration = 0;
    state.rpc = () => ({ data: { status: 'applied', generation: 2 }, error: null });

    await backgroundSync();

    const adopted = await getDatasetReplacementMarker(USER);
    expect(adopted?.status).toBe('applied');
    expect(adopted?.generation).toBe(2);
    expect(adopted?.snapshotId).toBe('local-snapshot');
    expect(await getDatasetReplacementMarker(LOCAL_DATASET_OWNER)).toBeNull();
  });
});

describe('conflict resolution', () => {
  it('rebuilds the snapshot from current rows and keeps edits queued during the RPC', async () => {
    await putDatasetReplacementMarker(
      marker({
        status: 'conflict',
        generation: 1,
        remoteGeneration: 3,
        snapshot: snapshot({ accounts: [ACCOUNT] }),
      })
    );
    const db = await getDB();
    await db.put(STORES.ACCOUNTS, { ...ACCOUNT, name: 'Later' });
    await db.put(STORES.SYNC_QUEUE, {
      id: 'older-edit',
      storeName: STORES.ACCOUNTS,
      recordId: ACCOUNT.id,
      operation: 'update',
      payload: { ...ACCOUNT, name: 'Later' },
      timestamp: 1,
      retryCount: 0,
      datasetGeneration: 1,
    });

    let queuedDuring = false;
    state.rpc = async () => {
      if (!queuedDuring) {
        queuedDuring = true;
        await db.put(STORES.SYNC_QUEUE, {
          id: 'during-rpc',
          storeName: STORES.ACCOUNTS,
          recordId: ACCOUNT.id,
          operation: 'update',
          payload: { ...ACCOUNT, name: 'Latest' },
          timestamp: 2,
          retryCount: 0,
          datasetGeneration: 4,
        });
      }
      return { data: { status: 'applied', generation: 4 }, error: null };
    };

    const result = await resolveReplacementConflict(USER);

    expect(result?.status).toBe('applied');
    const call = state.rpcCalls.find((entry) => entry.name === 'replace_user_dataset');
    expect(call?.params.p_generation).toBe(4);
    expect(
      (call?.params.p_accounts as { name: string }[]).find((row) => row.name === 'Later')
    ).toBeDefined();
    const queued = await db.getAll(STORES.SYNC_QUEUE);
    expect(queued.map((entry) => entry.id)).toEqual(['during-rpc']);
  });

  it('keeps the marker and queued edits when the RPC fails', async () => {
    await putDatasetReplacementMarker(
      marker({
        status: 'conflict',
        generation: 1,
        remoteGeneration: 3,
        snapshot: snapshot(),
      })
    );
    const db = await getDB();
    state.rpc = async () => {
      await db.put(STORES.SYNC_QUEUE, {
        id: 'during-failure',
        storeName: STORES.ACCOUNTS,
        recordId: ACCOUNT.id,
        operation: 'update',
        payload: ACCOUNT,
        timestamp: 2,
        retryCount: 0,
        datasetGeneration: 4,
      });
      return { data: null, error: { message: 'offline' } };
    };

    const result = await resolveReplacementConflict(USER);

    expect(result?.status).toBe('failed');
    expect(result?.snapshot).not.toBeNull();
    expect(await getSyncQueueCount()).toBe(1);
  });

  it('leaves a marker that changed before resolution untouched and applies nothing', async () => {
    await putDatasetReplacementMarker(
      marker({
        status: 'conflict',
        generation: 1,
        remoteGeneration: 3,
        snapshot: snapshot({ accounts: [ACCOUNT] }),
      })
    );
    const imported = marker({
      status: 'pending',
      generation: 5,
      snapshotId: 'imported-snapshot',
      snapshot: snapshot({ accounts: [{ ...ACCOUNT, name: 'Imported' }] }),
    });
    await putDatasetReplacementMarker(imported);

    const result = await resolveReplacementConflict(USER);

    expect(result).toEqual(imported);
    expect(await getDatasetReplacementMarker(USER)).toEqual(imported);
    expect(state.rpcCalls.filter((call) => call.name === 'replace_user_dataset')).toHaveLength(0);
  });
});

describe('pullStore generation fence', () => {
  it('drops rows from superseded generations instead of resurrecting them', async () => {
    await putDatasetReplacementMarker(marker({ status: 'applied', generation: 3, snapshot: null }));
    const db = await getDB();
    await db.put(STORES.ACCOUNTS, {
      id: 'stale-local',
      name: 'Stale Local',
      startingBalance: 0,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    state.pulls[STORES.ACCOUNTS] = [
      {
        id: 'stale-local',
        name: 'Stale Local',
        starting_balance: 0,
        sort_order: 0,
        user_id: USER,
        created_at: iso(1),
        updated_at: iso(2),
        deleted_at: null,
        dataset_generation: 1,
      },
      {
        id: 'stale-remote-only',
        name: 'Stale Remote',
        starting_balance: 0,
        sort_order: 0,
        user_id: USER,
        created_at: iso(1),
        updated_at: iso(2),
        deleted_at: null,
        dataset_generation: 1,
      },
      {
        id: 'current',
        name: 'Current',
        starting_balance: 0,
        sort_order: 0,
        user_id: USER,
        created_at: iso(1),
        updated_at: iso(3),
        deleted_at: null,
        dataset_generation: 3,
      },
    ];

    await pullStore(STORES.ACCOUNTS, USER, 3);

    const accounts = await db.getAll(STORES.ACCOUNTS);
    expect(accounts.map((account) => account.id)).toEqual(['current']);
  });

  it('does not apply remote rows after the cache owner changes', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    const db = await getDB();
    await db.put(STORES.ACCOUNTS, { ...ACCOUNT, name: 'Local' });
    state.pulls[STORES.ACCOUNTS] = [
      remoteAccount(ACCOUNT.id, 1, 10000),
      remoteAccount('next-owner', 1, 10),
    ];
    state.onSelect = async () => {
      state.onSelect = null;
      localStorage.setItem('lastUserId', 'user-2');
    };

    await pullStore(STORES.ACCOUNTS, USER, 1);

    const accounts = await db.getAll(STORES.ACCOUNTS);
    expect(accounts).toEqual([expect.objectContaining({ id: ACCOUNT.id, name: 'Local' })]);
    expect(await db.get(STORES.ACCOUNTS, 'next-owner')).toBeUndefined();
  });
});


describe('cash denomination account scope payload and pull merge', () => {
  it('preparePayloadForRemote preserves non-null account_id and does not fill balance-snapshot fields', () => {
    const outbound = preparePayloadForRemote({
      id: 'cd-1',
      accountId: 'acct-cash',
      date: '2026-12-31',
      denomination: 100,
      count: 3,
    });
    expect(outbound).toMatchObject({
      id: 'cd-1',
      account_id: 'acct-cash',
      date: '2026-12-31',
      denomination: 100,
      count: 3,
    });
    expect(outbound).not.toHaveProperty('value');
    expect(outbound).not.toHaveProperty('use_sub_split');
    expect(outbound).not.toHaveProperty('sub_splits');
    expect(outbound).not.toHaveProperty('updated_at');
  });

  it('preparePayloadForRemote omits null/undefined account_id for cash denominations', () => {
    for (const accountId of [null, undefined]) {
      const outbound = preparePayloadForRemote({
        id: 'cd-1',
        accountId,
        date: '2026-12-31',
        denomination: 100,
        count: 3,
      });
      expect(outbound).not.toHaveProperty('account_id');
      expect(outbound).not.toHaveProperty('value');
      expect(outbound).toMatchObject({ date: '2026-12-31', denomination: 100, count: 3 });
    }
  });

  it('pullStore adopts remote account_id onto unresolved local rows without a pending entry', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null }),
    );
    const db = await getDB();
    const base = {
      date: '2026-12-31',
      denomination: 100,
      count: 2,
    };
    await db.put(STORES.CASH_DENOMINATIONS, { ...base, id: 'cd-null', accountId: null });
    await db.put(STORES.CASH_DENOMINATIONS, {
      ...base,
      id: 'cd-missing',
    } as never);
    await db.put(STORES.CASH_DENOMINATIONS, {
      ...base,
      id: 'cd-local',
      accountId: 'local-acct',
    });
    await db.put(STORES.CASH_DENOMINATIONS, { ...base, id: 'cd-pending', accountId: null });
    await db.put(STORES.SYNC_QUEUE, {
      id: 'pending-cash',
      storeName: STORES.CASH_DENOMINATIONS,
      recordId: 'cd-pending',
      operation: 'update',
      payload: { ...base, id: 'cd-pending', accountId: null },
      timestamp: 1,
      retryCount: 0,
      datasetGeneration: 1,
    });
    const remoteRow = (id: string, accountId: string | null) => ({
      id,
      account_id: accountId,
      date: base.date,
      denomination: base.denomination,
      count: base.count,
      user_id: USER,
      dataset_generation: 1,
      deleted_at: null,
    });
    state.pulls.cash_denominations = [
      remoteRow('cd-null', 'remote-acct'),
      remoteRow('cd-missing', 'remote-acct-2'),
      remoteRow('cd-local', 'remote-different'),
      remoteRow('cd-pending', 'remote-pending'),
    ];

    await pullStore(STORES.CASH_DENOMINATIONS, USER, 1);

    expect(await db.get(STORES.CASH_DENOMINATIONS, 'cd-null')).toMatchObject({
      accountId: 'remote-acct',
      date: base.date,
      denomination: base.denomination,
      count: base.count,
    });
    expect(await db.get(STORES.CASH_DENOMINATIONS, 'cd-missing')).toMatchObject({
      accountId: 'remote-acct-2',
    });
    expect(await db.get(STORES.CASH_DENOMINATIONS, 'cd-local')).toMatchObject({
      accountId: 'local-acct',
    });
    expect(await db.get(STORES.CASH_DENOMINATIONS, 'cd-pending')).toMatchObject({
      accountId: null,
    });
  });
});

describe('import sync interleavings', () => {
  it('rejects an old pull after an import commits during SELECT', async () => {
    await putDatasetReplacementMarker(marker({ status: 'applied', generation: 1, snapshot: null }));
    state.pulls.accounts = [remoteAccount('obsolete', 1, 10)];
    state.onSelect = async () => {
      state.onSelect = null;
      await importOffline(USER);
    };
    await expect(pullStore(STORES.ACCOUNTS, USER, 1)).rejects.toThrow('Local dataset changed');
    const db = await getDB();
    expect(await db.get(STORES.ACCOUNTS, 'obsolete')).toBeUndefined();
    expect(await db.count(STORES.ACCOUNTS)).toBe(2);
  });

  it('does not consume a newer generation queue from an old cycle', async () => {
    await putDatasetReplacementMarker(marker({ status: 'applied', generation: 1, snapshot: null }));
    const db = await getDB();
    await db.put(STORES.SYNC_QUEUE, { id: 'newer', recordId: ACCOUNT.id, storeName: STORES.ACCOUNTS,
      operation: 'update', payload: ACCOUNT, timestamp: 1, retryCount: 0, datasetGeneration: 2 });
    await expect(processSyncQueue(1)).rejects.toThrow();
    expect(state.rpcCalls).toHaveLength(0);
    expect(await getSyncQueueCount()).toBe(1);
  });

  it('rebases and persists a post-snapshot edit after replacement server timestamps', async () => {
    await putDatasetReplacementMarker(marker());
    const db = await getDB();
    await db.put(STORES.ACCOUNTS, { ...ACCOUNT, name: 'Edited', updatedAt: 2 });
    await db.put(STORES.SYNC_QUEUE, { id: 'edit', recordId: ACCOUNT.id, storeName: STORES.ACCOUNTS,
      operation: 'update', payload: { ...ACCOUNT, name: 'Edited', updatedAt: 2 }, timestamp: 2,
      retryCount: 0, datasetGeneration: 2 });
    state.rpc = (params) => {
      if ('p_snapshot_id' in params) {
        state.pulls.accounts = [{ ...remoteAccount(ACCOUNT.id, 2, 10000), name: 'Original' }];
      } else {
        const incoming = params.p_record as Record<string, unknown>;
        const existing = state.pulls.accounts[0];
        if (new Date(incoming.updated_at as string).getTime() > new Date(existing.updated_at as string).getTime()) {
          state.pulls.accounts = [incoming];
        }
      }
      return { data: { status: 'applied', generation: 2 }, error: null };
    };
    await applyDatasetReplacement(USER);
    await processSyncQueue(2);
    await pullStore(STORES.ACCOUNTS, USER, 2);
    expect(await getSyncQueueCount()).toBe(0);
    expect((await db.get(STORES.ACCOUNTS, ACCOUNT.id))?.name).toBe('Edited');
  });

  it('acknowledges cash writes without requiring an absent updated_at column', async () => {
    await putDatasetReplacementMarker(marker({ status: 'applied', generation: 2, snapshot: null }));
    const db = await getDB();
    const payload = {
      id: 'cash-row',
      accountId: 'acct-cash',
      date: '2026-01-01',
      denomination: 100,
      count: 2,
      createdAt: 1,
    };
    await db.put(STORES.SYNC_QUEUE, { id: 'cash-edit', recordId: payload.id,
      storeName: STORES.CASH_DENOMINATIONS, operation: 'create', payload, timestamp: 2,
      retryCount: 0, datasetGeneration: 2 });
    await processSyncQueue(2);
    expect(await getSyncQueueCount()).toBe(0);
    expect(state.pulls.cash_denominations[0].count).toBe(2);
    const managedCall = state.rpcCalls.find((call) => call.name === 'apply_managed_write');
    expect((managedCall?.params.p_record as Record<string, unknown>).account_id).toBe('acct-cash');
  });

  it('omits null/undefined account_id from cash-denomination push payloads', async () => {
    await putDatasetReplacementMarker(marker({ status: 'applied', generation: 2, snapshot: null }));
    const db = await getDB();
    const payload = {
      id: 'cash-null',
      accountId: null,
      date: '2026-01-01',
      denomination: 100,
      count: 2,
      createdAt: 1,
    };
    await db.put(STORES.SYNC_QUEUE, { id: 'cash-null-edit', recordId: payload.id,
      storeName: STORES.CASH_DENOMINATIONS, operation: 'update', payload, timestamp: 2,
      retryCount: 0, datasetGeneration: 2 });
    await processSyncQueue(2);
    expect(await getSyncQueueCount()).toBe(0);
    const managedCall = state.rpcCalls.find((call) => call.name === 'apply_managed_write');
    const outbound = managedCall?.params.p_record as Record<string, unknown>;
    expect(outbound).toBeDefined();
    expect(outbound).not.toHaveProperty('account_id');
    expect(outbound).not.toHaveProperty('value');
    expect(outbound).not.toHaveProperty('use_sub_split');
  });

  it.each([STORES.PAYOUTS, STORES.BUDGET_TARGETS, STORES.CATEGORIES])(
    'verifies %s writes with omitted local timestamps and client-only fields', async (store) => {
      await putDatasetReplacementMarker(marker({ status: 'applied', generation: 2, snapshot: null }));
      const db = await getDB();
      await db.put(STORES.SYNC_QUEUE, { id: 'edit', recordId: 'record', storeName: store,
        operation: 'update', payload: { id: 'record', name: 'Edited', hasDestinationAccount: true },
        timestamp: 1, retryCount: 0, datasetGeneration: 2 });
      state.rpc = (params) => {
        const row = { ...(params.p_record as Record<string, unknown>) };
        delete row.hasDestinationAccount;
        state.pulls[params.p_store as string] = [row];
        return { data: { status: 'applied', generation: 2 }, error: null };
      };
      await processSyncQueue(2);
      expect(await getSyncQueueCount()).toBe(0);
      expect((state.rpcCalls[0].params.p_record as Record<string, unknown>).updated_at).toBeDefined();
    }
  );

  it('acknowledges earlier persisted entries when a later managed write fails', async () => {
    await putDatasetReplacementMarker(marker({ status: 'applied', generation: 2, snapshot: null }));
    const db = await getDB();
    for (const [index, name] of ['First', 'Second'].entries()) {
      await db.put(STORES.SYNC_QUEUE, { id: name, recordId: ACCOUNT.id, storeName: STORES.ACCOUNTS,
        operation: 'update', payload: { ...ACCOUNT, name, updatedAt: index + 2 }, timestamp: index,
        retryCount: 0, datasetGeneration: 2 });
    }
    state.rpc = (params) => {
      const incoming = params.p_record as Record<string, unknown>;
      if (incoming.name === 'First') state.pulls.accounts = [incoming];
      return { data: { status: 'applied', generation: 2 }, error: null };
    };
    await expect(processSyncQueue(2)).rejects.toThrow('not persisted');
    expect((await db.getAll(STORES.SYNC_QUEUE)).map((entry) => entry.id)).toEqual(['Second']);
  });

  it('retains an LWW-rejected edit without exhausting retries or overwriting it on pull', async () => {
    await putDatasetReplacementMarker(marker({ status: 'applied', generation: 2, snapshot: null }));
    const db = await getDB();
    await db.put(STORES.ACCOUNTS, { ...ACCOUNT, name: 'Edited', updatedAt: 2 });
    await db.put(STORES.SYNC_QUEUE, { id: 'edit', recordId: ACCOUNT.id, storeName: STORES.ACCOUNTS,
      operation: 'update', payload: { ...ACCOUNT, name: 'Edited', updatedAt: 2 }, timestamp: 2,
      retryCount: 4, datasetGeneration: 2 });
    state.pulls.accounts = [remoteAccount(ACCOUNT.id, 2, 10000)];
    state.rpc = () => ({ data: { status: 'applied', generation: 2 }, error: null });
    await expect(processSyncQueue(2)).rejects.toThrow('not persisted');
    await pullStore(STORES.ACCOUNTS, USER, 2);
    expect((await db.get(STORES.SYNC_QUEUE, 'edit'))?.retryCount).toBe(4);
    expect((await db.get(STORES.ACCOUNTS, ACCOUNT.id))?.name).toBe('Edited');
  });
});


describe('same-generation managed write conflicts', () => {
  it.each([
    [STORES.ACCOUNTS, { ...ACCOUNT, name: 'Local edit' }],
    [STORES.CATEGORIES, { id: ACCOUNT.id, name: 'Local edit', type: 'expense', createdAt: 1 }],
    [STORES.TRANSACTIONS, { id: ACCOUNT.id, amount: 25, date: '2026-01-01', type: 'expense',
      category: 'Food', fromAccount: null, toAccount: null, createdAt: 1 }],
    [STORES.PAYOUTS, { id: ACCOUNT.id, date: '2026-01-01', totalAmount: 25, splitMode: 'amount', splits: [] }],
    [STORES.BUDGET_TARGETS, { id: ACCOUNT.id, category: 'Food', month: '2026-01', amount: 25 }],
  ] as const)('exposes resolution and recovers a rejected %s edit', async (store, value) => {
    await putDatasetReplacementMarker(marker({ status: 'applied', generation: 2, snapshot: null }));
    state.remoteGeneration = 2;
    const db = await getDB();
    const local = { ...value, id: 'a1111111-1111-4111-8111-111111111111', updatedAt: 2 };
    await db.put(store, local as never);
    await db.put(STORES.SYNC_QUEUE, { id: 'rejected', recordId: local.id, storeName: store,
      operation: 'update', payload: local, timestamp: 1, retryCount: 4, datasetGeneration: 2 });
    await db.put(STORES.SYNC_QUEUE, { id: 'later', recordId: 'later', storeName: STORES.STOCKS,
      operation: 'create', payload: { id: 'later' }, timestamp: 2, retryCount: 0 });
    const table = store === STORES.BUDGET_TARGETS ? 'budget_targets' : store;
    state.pulls[table] = [{ id: local.id, updated_at: iso(10000), dataset_generation: 2 }];
    state.rpc = () => ({ data: { status: 'applied', generation: 2 }, error: null });
    let completions = 0;
    let completionDetail: unknown = null;
    const onComplete = (event: Event) => {
      completions++;
      completionDetail = (event as CustomEvent).detail;
    };
    window.addEventListener('sync-complete', onComplete);
    try {
      await backgroundSync();
      const conflicted = await getDatasetReplacementMarker(USER);
      expect(conflicted?.status).toBe('conflict');
      expect(conflicted?.remoteGeneration).toBe(2);
      expect(conflicted?.lastError).toContain('explicit resolution');
      expect(conflicted?.snapshot?.[store]).toContainEqual(local);
      expect(await db.get(store, local.id)).toEqual(local);
      expect((await db.get(STORES.SYNC_QUEUE, 'rejected'))?.retryCount).toBe(4);
      expect(await db.get(STORES.SYNC_QUEUE, 'later')).toBeDefined();
      expect(completions).toBe(1);
      expect(completionDetail).toEqual({ userId: USER });
      expect(state.selects).toEqual(['dataset_generations', table]);
      const calls = state.rpcCalls.length;
      await backgroundSync();
      expect(state.rpcCalls).toHaveLength(calls);
      state.revisionRpcEnabled = true;
      state.rpc = (params) => {
        if (params.p_store === 'stocks') {
          return { data: { status: 'applied', revision: 1 }, error: null };
        }
        state.remoteGeneration = Number(params.p_generation);
        state.pulls[table] = params[`p_${table}`] as Record<string, unknown>[];
        return { data: { status: 'applied', generation: params.p_generation }, error: null };
      };
      const resolved = await resolveReplacementConflict(USER);
      expect(resolved?.status).toBe('applied');
      expect(resolved?.generation).toBe(3);
      expect(await db.get(store, local.id)).toEqual(local);
      await backgroundSync();
      expect(await getSyncQueueCount()).toBe(0);
      expect(state.upserts).toHaveLength(0);
      expect(
        state.rpcCalls.some(
          (call) => call.name === 'apply_revision_write' && call.params.p_store === 'stocks',
        ),
      ).toBe(true);
      expect(localStorage.getItem('last_sync_time')).not.toBeNull();
    } finally {
      window.removeEventListener('sync-complete', onComplete);
    }
  });
});

describe('typed account metadata sync round-trip', () => {
  it('pushes all typed account fields including archived as snake_case via apply_managed_write and replace_user_dataset', async () => {
    const typedAccount: Account = {
      id: 'a2222222-2222-4222-8222-222222222222',
      name: 'BPI Visa',
      startingBalance: 0,
      sortOrder: 0,
      accountClass: 'liability',
      accountType: 'credit_card',
      includeInSpendableTotal: false,
      creditLimit: 90000,
      statementDay: 15,
      paymentDueDay: 5,
      rollupGroup: 'BPI 1145 total',
      archived: true,
      createdAt: 1000,
      updatedAt: 2000,
    };

    // 1. Outbound via apply_managed_write
    await putDatasetReplacementMarker(marker({ status: 'applied', generation: 1, snapshot: null }));
    state.remoteGeneration = 1;
    setActiveDatasetGeneration(1);
    const db = await getDB();
    await db.put(STORES.ACCOUNTS, typedAccount);
    await enqueueSyncEntry(STORES.ACCOUNTS, typedAccount.id, 'create', typedAccount);

    await processSyncQueue(1);

    const managedCall = state.rpcCalls.find((c) => c.name === 'apply_managed_write');
    expect(managedCall?.params.p_record).toMatchObject({
      account_class: 'liability',
      account_type: 'credit_card',
      include_in_spendable_total: false,
      credit_limit: 90000,
      statement_day: 15,
      payment_due_day: 5,
      rollup_group: 'BPI 1145 total',
      archived: true,
    });

    // 2. Outbound via replace_user_dataset
    state.rpcCalls.length = 0;
    state.rpc = (params) => ({ data: { status: 'applied', generation: params.p_generation }, error: null });
    await putDatasetReplacementMarker(
      marker({
        status: 'pending',
        generation: 2,
        snapshot: snapshot({ accounts: [typedAccount] }),
      })
    );
    await applyDatasetReplacement(USER);
    const replaceCall = state.rpcCalls.find((c) => c.name === 'replace_user_dataset');
    expect((replaceCall?.params.p_accounts as Record<string, unknown>[])[0]).toMatchObject({
      account_class: 'liability',
      account_type: 'credit_card',
      include_in_spendable_total: false,
      credit_limit: 90000,
      statement_day: 15,
      payment_due_day: 5,
      rollup_group: 'BPI 1145 total',
      archived: true,
    });
  });

  it('pulls snake_case typed account fields into camelCase and defaults missing fields on legacy remote rows', async () => {
    await putDatasetReplacementMarker(marker({ status: 'applied', generation: 1, snapshot: null }));
    state.remoteGeneration = 1;
    state.pulls[STORES.ACCOUNTS] = [
      {
        id: 'remote-typed',
        name: 'Emergency Savings',
        starting_balance: 50000,
        sort_order: 0,
        account_class: 'asset',
        account_type: 'savings',
        include_in_spendable_total: false,
        credit_limit: null,
        statement_day: null,
        payment_due_day: null,
        rollup_group: 'Total savings',
        archived: true,
        dataset_generation: 1,
        created_at: iso(1000),
        updated_at: iso(5000),
        deleted_at: null,
        user_id: USER,
      },
      {
        id: 'remote-legacy',
        name: 'Legacy Remote Wallet',
        starting_balance: 1000,
        sort_order: 1000,
        dataset_generation: 1,
        created_at: iso(1000),
        updated_at: iso(5000),
        deleted_at: null,
        user_id: USER,
      },
    ];

    await pullStore(STORES.ACCOUNTS, USER, 1);

    const db = await getDB();
    expect(await db.get(STORES.ACCOUNTS, 'remote-typed')).toMatchObject({
      id: 'remote-typed',
      name: 'Emergency Savings',
      accountClass: 'asset',
      accountType: 'savings',
      includeInSpendableTotal: false,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: 'Total savings',
      archived: true,
    });
    expect(await db.get(STORES.ACCOUNTS, 'remote-legacy')).toMatchObject({
      id: 'remote-legacy',
      name: 'Legacy Remote Wallet',
      accountClass: 'asset',
      accountType: 'other',
      includeInSpendableTotal: true,
      creditLimit: null,
      statementDay: null,
      paymentDueDay: null,
      rollupGroup: null,
      archived: false,
    });
  });

  it('maps archived to snake_case outbound and normalizes malformed remote values to false', async () => {
    expect(
      preparePayloadForRemote({ id: 'acct-1', name: 'Old', archived: true }).archived
    ).toBe(true);
    expect(
      preparePayloadForRemote({ id: 'acct-1', name: 'Old', archived: false }).archived
    ).toBe(false);

    await putDatasetReplacementMarker(marker({ status: 'applied', generation: 1, snapshot: null }));
    state.remoteGeneration = 1;
    state.pulls[STORES.ACCOUNTS] = [
      {
        id: 'remote-archived-false',
        name: 'Active Remote',
        starting_balance: 0,
        sort_order: 0,
        archived: false,
        dataset_generation: 1,
        created_at: iso(1000),
        updated_at: iso(5000),
        deleted_at: null,
        user_id: USER,
      },
      {
        id: 'remote-archived-malformed',
        name: 'Malformed Remote',
        starting_balance: 0,
        sort_order: 1000,
        archived: 'true',
        dataset_generation: 1,
        created_at: iso(1000),
        updated_at: iso(5000),
        deleted_at: null,
        user_id: USER,
      },
    ];

    await pullStore(STORES.ACCOUNTS, USER, 1);

    const db = await getDB();
    expect((await db.get(STORES.ACCOUNTS, 'remote-archived-false'))?.archived).toBe(false);
    expect((await db.get(STORES.ACCOUNTS, 'remote-archived-malformed'))?.archived).toBe(
      false
    );
  });
});

describe('payout plans and installment bills sync', () => {
  const PLAN_ID = 'a9000000-0000-4000-8000-000000000001';
  const BILL_ID = 'b9000000-0000-4000-8000-000000000001';
  const DELETE_PLAN_ID = 'a9000000-0000-4000-8000-000000000002';

  const planRecord = {
    id: PLAN_ID,
    payoutDate: '2026-12-15',
    label: 'Dec 15 Payout',
    incomeSources: [{ id: 'inc-1', label: 'Salary', amount: 25000 }],
    allocations: [
      {
        id: 'alloc-1',
        label: 'Rent',
        accountId: 'acct-bank',
        amount: 10000,
        fractionLabel: '1/4',
        dueDay: 1,
        checked: false,
        includeInTransferChecklist: true,
        linkedInstallmentAccountId: null,
      },
    ],
    savingsSplits: [
      { id: 'split-1', accountId: 'acct-sav', label: 'Emergency', pct: 50, checked: false },
    ],
    transferChecklistAccountId: 'acct-gotyme',
    notes: 'Remote notes',
    createdAt: 1000,
    updatedAt: 2000,
  };

  const billRecord = {
    id: BILL_ID,
    accountId: 'acct-cc',
    billingDay: 5,
    purchaseDate: '2026-01-10',
    product: 'Phone',
    totalAmount: 12000,
    paidTerms: 1,
    totalTerms: 12,
    monthlyBill: 1000,
    sharedSplitRatio: 0.5,
    active: true,
    notes: null,
    createdAt: 1000,
    updatedAt: 2000,
  };

  it('maps payout plan and installment bill fields to snake_case outbound', () => {
    const remotePlan = preparePayloadForRemote(planRecord);
    expect(remotePlan).toMatchObject({
      id: PLAN_ID,
      payout_date: '2026-12-15',
      label: 'Dec 15 Payout',
      income_sources: planRecord.incomeSources,
      allocations: planRecord.allocations,
      savings_splits: planRecord.savingsSplits,
      transfer_checklist_account_id: 'acct-gotyme',
      notes: 'Remote notes',
      created_at: iso(1000),
      updated_at: iso(2000),
    });
    expect(remotePlan.payoutDate).toBeUndefined();
    expect(remotePlan.transferChecklistAccountId).toBeUndefined();

    const remoteBill = preparePayloadForRemote(billRecord);
    expect(remoteBill).toMatchObject({
      id: BILL_ID,
      account_id: 'acct-cc',
      billing_day: 5,
      purchase_date: '2026-01-10',
      product: 'Phone',
      total_amount: 12000,
      paid_terms: 1,
      total_terms: 12,
      monthly_bill: 1000,
      shared_split_ratio: 0.5,
      active: true,
      notes: null,
      created_at: iso(1000),
      updated_at: iso(2000),
    });
    expect(remoteBill.accountId).toBeUndefined();
    expect(remoteBill.billingDay).toBeUndefined();
    expect(remoteBill.monthlyBill).toBeUndefined();
  });

  it('pullStore converts snake_case tables back to camelCase while preserving JSONB arrays', async () => {
    state.pulls.payout_plans = [
      {
        id: PLAN_ID,
        user_id: USER,
        payout_date: '2026-12-15',
        label: 'Dec 15 Payout',
        income_sources: planRecord.incomeSources,
        allocations: planRecord.allocations,
        savings_splits: planRecord.savingsSplits,
        transfer_checklist_account_id: 'acct-gotyme',
        notes: 'Remote notes',
        created_at: iso(1000),
        updated_at: iso(5000),
        deleted_at: null,
        revision: 2,
      },
    ];
    state.pulls.installment_bills = [
      {
        id: BILL_ID,
        user_id: USER,
        account_id: 'acct-cc',
        billing_day: 5,
        purchase_date: '2026-01-10',
        product: 'Phone',
        total_amount: 12000,
        paid_terms: 1,
        total_terms: 12,
        monthly_bill: 1000,
        shared_split_ratio: 0.5,
        active: true,
        notes: null,
        created_at: iso(1000),
        updated_at: iso(5000),
        deleted_at: null,
        revision: 3,
      },
    ];

    await pullStore(STORES.PAYOUT_PLANS, USER, 1);
    await pullStore(STORES.INSTALLMENT_BILLS, USER, 1);

    const db = await getDB();
    const savedPlan = await db.get(STORES.PAYOUT_PLANS, PLAN_ID);
    expect(savedPlan).toMatchObject({
      id: PLAN_ID,
      payoutDate: '2026-12-15',
      label: 'Dec 15 Payout',
      incomeSources: planRecord.incomeSources,
      allocations: planRecord.allocations,
      savingsSplits: planRecord.savingsSplits,
      transferChecklistAccountId: 'acct-gotyme',
      notes: 'Remote notes',
      createdAt: 1000,
      updatedAt: 5000,
    });
    expect(savedPlan).not.toHaveProperty('payout_date');
    expect(savedPlan).not.toHaveProperty('income_sources');

    const savedBill = await db.get(STORES.INSTALLMENT_BILLS, BILL_ID);
    expect(savedBill).toMatchObject({
      id: BILL_ID,
      accountId: 'acct-cc',
      billingDay: 5,
      purchaseDate: '2026-01-10',
      product: 'Phone',
      totalAmount: 12000,
      paidTerms: 1,
      totalTerms: 12,
      monthlyBill: 1000,
      sharedSplitRatio: 0.5,
      active: true,
      notes: null,
      createdAt: 1000,
      updatedAt: 5000,
    });
    expect(savedBill).not.toHaveProperty('billing_day');
    expect(savedBill).not.toHaveProperty('monthly_bill');
  });

  it('routes payout plan and installment bill writes through apply_revision_write including delete', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null }),
    );
    state.remoteGeneration = 1;
    state.revisionRpcEnabled = true;
    const plansTablePayloads: Record<string, unknown>[] = [];
    let revision = 1;
    state.rpc = (params) => {
      if (params.p_store === 'payout_plans' && params.p_record) {
        plansTablePayloads.push(params.p_record as Record<string, unknown>);
      }
      return {
        data: { status: 'applied', revision: revision++ },
        error: null,
      };
    };

    const db = await getDB();
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queue-plan-create',
      storeName: STORES.PAYOUT_PLANS,
      recordId: PLAN_ID,
      operation: 'create',
      payload: planRecord,
      timestamp: 1,
      retryCount: 0,
      ownerId: USER,
      state: 'pending',
    });
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queue-bill-create',
      storeName: STORES.INSTALLMENT_BILLS,
      recordId: BILL_ID,
      operation: 'create',
      payload: billRecord,
      timestamp: 2,
      retryCount: 0,
      ownerId: USER,
      state: 'pending',
    });
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queue-plan-delete',
      storeName: STORES.PAYOUT_PLANS,
      recordId: DELETE_PLAN_ID,
      operation: 'delete',
      payload: null,
      timestamp: 3,
      retryCount: 0,
      ownerId: USER,
      state: 'pending',
      expectedRevision: 2,
    });

    await processSyncQueue(1);

    expect(await getSyncQueueCount()).toBe(0);
    expect(state.upserts).toHaveLength(0);
    const revisionCalls = state.rpcCalls.filter(
      (call) => call.name === 'apply_revision_write',
    );
    expect(revisionCalls).toHaveLength(3);

    const planCreate = revisionCalls.find((call) => call.params.p_operation === 'create' && call.params.p_store === 'payout_plans');
    expect(planCreate?.params).toMatchObject({
      p_store: 'payout_plans',
      p_operation: 'create',
      p_record_id: PLAN_ID,
      p_expected_revision: 0,
      p_operation_id: 'queue-plan-create',
    });
    expect(planCreate?.params.p_record).toMatchObject({
      id: PLAN_ID,
      user_id: USER,
      payout_date: '2026-12-15',
      income_sources: planRecord.incomeSources,
      allocations: planRecord.allocations,
      savings_splits: planRecord.savingsSplits,
      transfer_checklist_account_id: 'acct-gotyme',
      created_at: iso(1000),
      updated_at: iso(2000),
    });
    expect(plansTablePayloads[0]).not.toHaveProperty('payoutDate');

    const billCreate = revisionCalls.find((call) => call.params.p_store === 'installment_bills');
    expect(billCreate?.params).toMatchObject({
      p_store: 'installment_bills',
      p_operation: 'create',
      p_record_id: BILL_ID,
      p_expected_revision: 0,
      p_operation_id: 'queue-bill-create',
    });
    expect(billCreate?.params.p_record).toMatchObject({
      id: BILL_ID,
      user_id: USER,
      account_id: 'acct-cc',
      billing_day: 5,
      purchase_date: '2026-01-10',
      product: 'Phone',
      total_amount: 12000,
      paid_terms: 1,
      total_terms: 12,
      monthly_bill: 1000,
      shared_split_ratio: 0.5,
      active: true,
    });

    const planDelete = revisionCalls.find((call) => call.params.p_operation === 'delete');
    expect(planDelete?.params).toMatchObject({
      p_store: 'payout_plans',
      p_operation: 'delete',
      p_record_id: DELETE_PLAN_ID,
      p_expected_revision: 2,
      p_record: null,
      p_operation_id: 'queue-plan-delete',
    });

    expect(await db.get(STORES.SYNC_META, `payoutPlans:${PLAN_ID}`)).toMatchObject({
      revision: 1,
    });
    expect(await db.get(STORES.SYNC_META, `installmentBills:${BILL_ID}`)).toMatchObject({
      revision: 2,
    });
  });

  it('compares JSONB arrays when reconciling a create conflict, but blocks real array differences', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null }),
    );
    state.remoteGeneration = 1;
    state.revisionRpcEnabled = true;
    state.rpc = () => ({
      data: { status: 'conflict', revision: 1 },
      error: null,
    });

    const db = await getDB();
    const localPlan = { ...planRecord, updatedAt: 2000 };
    const remotePlan = {
      ...preparePayloadForRemote({ ...localPlan, userId: USER }),
      revision: 1,
      dataset_generation: undefined,
    };
    state.pulls.payout_plans = [remotePlan];
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queue-identical-create',
      storeName: STORES.PAYOUT_PLANS,
      recordId: PLAN_ID,
      operation: 'create',
      payload: localPlan,
      timestamp: 1,
      retryCount: 0,
      ownerId: USER,
      state: 'pending',
    });

    await processSyncQueue(1);
    expect(await getSyncQueueCount()).toBe(0);
    expect(await db.get(STORES.SYNC_META, `payoutPlans:${PLAN_ID}`)).toMatchObject({
      revision: 1,
    });

    const DIFFERENT_PLAN_ID = 'a9000000-0000-4000-8000-000000000003';
    const differentLocal = {
      ...planRecord,
      id: DIFFERENT_PLAN_ID,
      allocations: [
        {
          ...planRecord.allocations[0],
          amount: 11111,
        },
      ],
    };
    state.pulls.payout_plans = [
      ...state.pulls.payout_plans,
      {
        ...preparePayloadForRemote({ ...differentLocal, userId: USER }),
        allocations: [
          {
            ...planRecord.allocations[0],
            amount: 22222,
          },
        ],
        revision: 1,
      },
    ];
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queue-different-create',
      storeName: STORES.PAYOUT_PLANS,
      recordId: DIFFERENT_PLAN_ID,
      operation: 'create',
      payload: differentLocal,
      timestamp: 2,
      retryCount: 0,
      ownerId: USER,
      state: 'pending',
    });

    await processSyncQueue(1);
    const remaining = await db.get(STORES.SYNC_QUEUE, 'queue-different-create');
    expect(remaining).toMatchObject({
      state: 'blocked',
      blockReason: 'revision',
    });
  });
});

describe('Phase 3 ledger semantics sync', () => {
  it('maps Phase 3 transaction and budget target fields to snake_case and back', async () => {
    const localTx = {
      id: 'tx-p3',
      amount: 100,
      date: '2026-12-02',
      type: 'transaction',
      category: 'Transfer',
      fromAccount: 'a1',
      toAccount: 'a2',
      description: 'Move',
      entryKind: 'standard',
      feeAmount: 15,
      feeCategory: 'Bank Fees',
      categoryId: 'cat-1',
      feeCategoryId: 'cat-fee',
      createdAt: 1000,
      updatedAt: 2000,
    };
    const remote = preparePayloadForRemote(localTx);
    expect(remote).toMatchObject({
      entry_kind: 'standard',
      fee_amount: 15,
      fee_category: 'Bank Fees',
      category_id: 'cat-1',
      fee_category_id: 'cat-fee',
    });
    expect(remote.entryKind).toBeUndefined();
    expect(remote.feeAmount).toBeUndefined();

    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    state.pulls.transactions = [
      {
        id: 'remote-p3',
        amount: 25,
        date: '2026-12-03',
        type: 'expense',
        category: 'Old Food',
        from_account: 'a1',
        to_account: null,
        description: 'Refund',
        entry_kind: 'refund',
        fee_amount: 0,
        fee_category: null,
        category_id: 'cat-food',
        fee_category_id: null,
        created_at: iso(1000),
        updated_at: iso(5000),
        deleted_at: null,
        dataset_generation: 1,
      },
    ];
    state.pulls.budget_targets = [
      {
        id: 'remote-bt',
        category: 'Old Food',
        category_id: 'cat-food',
        month: null,
        amount: 500,
        created_at: iso(1000),
        updated_at: iso(5000),
        deleted_at: null,
        dataset_generation: 1,
      },
    ];

    await pullStore(STORES.TRANSACTIONS, USER, 1);
    await pullStore(STORES.BUDGET_TARGETS, USER, 1);

    const db = await getDB();
    expect(await db.get(STORES.TRANSACTIONS, 'remote-p3')).toMatchObject({
      id: 'remote-p3',
      entryKind: 'refund',
      feeAmount: 0,
      feeCategory: null,
      categoryId: 'cat-food',
      feeCategoryId: null,
      fromAccount: 'a1',
      toAccount: null,
      createdAt: 1000,
      updatedAt: 5000,
    });
    expect(await db.get(STORES.BUDGET_TARGETS, 'remote-bt')).toMatchObject({
      id: 'remote-bt',
      category: 'Old Food',
      categoryId: 'cat-food',
      month: null,
      amount: 500,
    });
  });

  it('defaults Phase 3 fields when pulling legacy transaction rows without them', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null })
    );
    state.pulls.transactions = [
      {
        id: 'legacy-tx',
        amount: 10,
        date: '2026-12-01',
        type: 'expense',
        category: 'Food',
        from_account: 'a1',
        to_account: null,
        description: 'Legacy',
        created_at: iso(1000),
        updated_at: iso(5000),
        deleted_at: null,
        dataset_generation: 1,
      },
    ];

    await pullStore(STORES.TRANSACTIONS, USER, 1);
    const db = await getDB();
    expect(await db.get(STORES.TRANSACTIONS, 'legacy-tx')).toMatchObject({
      id: 'legacy-tx',
      entryKind: 'standard',
      feeAmount: 0,
      feeCategory: null,
      categoryId: null,
      feeCategoryId: null,
    });
  });
});

describe('templates and occurrence resolutions sync', () => {
  const TEMPLATE_ID = 'c9000000-0000-4000-8000-000000000001';
  const RESOLUTION_ID = 'd9000000-0000-4000-8000-000000000001';
  const DELETE_TEMPLATE_ID = 'c9000000-0000-4000-8000-000000000002';

  const templateRecord = {
    id: TEMPLATE_ID,
    name: 'Internet Bill',
    type: 'expense',
    entryKind: 'standard',
    amount: 1699,
    category: 'Utilities',
    categoryId: 'cat-util',
    fromAccount: 'acct-checking',
    toAccount: null,
    description: 'Monthly',
    feeAmount: 0,
    feeCategory: null,
    feeCategoryId: null,
    schedule: {
      cadence: 'monthly',
      dayOfMonth: 15,
      isLastDay: false,
      semiMonthlyDays: null,
      anchorDate: '2026-01-01',
      active: true,
    },
    sortOrder: 1000,
    createdAt: 1000,
    updatedAt: 2000,
  };

  const resolutionRecord = {
    id: RESOLUTION_ID,
    occurrenceKey: `template:${TEMPLATE_ID}:2026-03-15`,
    sourceKind: 'template',
    sourceId: TEMPLATE_ID,
    dueDate: '2026-03-15',
    status: 'logged',
    transactionId: 'tx-due-1',
    resolvedAt: 3000,
    createdAt: 4000,
    updatedAt: 5000,
  };

  it('maps template and occurrence resolution fields to snake_case with timestamp and default handling', () => {
    const remoteTemplate = preparePayloadForRemote(templateRecord);
    expect(remoteTemplate).toMatchObject({
      id: TEMPLATE_ID,
      name: 'Internet Bill',
      type: 'expense',
      entry_kind: 'standard',
      amount: 1699,
      category: 'Utilities',
      category_id: 'cat-util',
      from_account: 'acct-checking',
      to_account: null,
      description: 'Monthly',
      fee_amount: 0,
      fee_category: null,
      fee_category_id: null,
      schedule: templateRecord.schedule,
      sort_order: 1000,
      created_at: iso(1000),
      updated_at: iso(2000),
    });
    expect(remoteTemplate.entryKind).toBeUndefined();
    expect(remoteTemplate.fromAccount).toBeUndefined();

    const defaults = preparePayloadForRemote({
      id: 'tpl-min',
      name: 'Coffee',
      type: 'expense',
      entryKind: 'standard',
      category: 'Food',
    });
    expect(defaults).toMatchObject({
      entry_kind: 'standard',
      description: '',
      fee_amount: 0,
      sort_order: 0,
    });
    expect(typeof defaults.created_at).toBe('string');
    expect(typeof defaults.updated_at).toBe('string');

    const remoteResolution = preparePayloadForRemote(resolutionRecord);
    expect(remoteResolution).toMatchObject({
      id: RESOLUTION_ID,
      occurrence_key: resolutionRecord.occurrenceKey,
      source_kind: 'template',
      source_id: TEMPLATE_ID,
      due_date: '2026-03-15',
      status: 'logged',
      transaction_id: 'tx-due-1',
      resolved_at: iso(3000),
      created_at: iso(4000),
      updated_at: iso(5000),
    });
    expect(remoteResolution.occurrenceKey).toBeUndefined();
    expect(remoteResolution.resolvedAt).toBeUndefined();

    const resolutionDefaults = preparePayloadForRemote({
      id: 'occ-min',
      occurrenceKey: 'manual:key',
      sourceKind: 'template',
      sourceId: TEMPLATE_ID,
      dueDate: '2026-03-15',
      status: 'skipped',
      transactionId: null,
    });
    expect(typeof resolutionDefaults.resolved_at).toBe('string');
    expect(typeof resolutionDefaults.created_at).toBe('string');
    expect(typeof resolutionDefaults.updated_at).toBe('string');
  });

  it('pullStore converts snake_case template and occurrence rows back to camelCase', async () => {
    state.pulls.transaction_templates = [
      {
        id: TEMPLATE_ID,
        user_id: USER,
        name: 'Internet Bill',
        type: 'expense',
        entry_kind: 'standard',
        amount: 1699,
        category: 'Utilities',
        category_id: 'cat-util',
        from_account: 'acct-checking',
        to_account: null,
        description: 'Monthly',
        fee_amount: 0,
        fee_category: null,
        fee_category_id: null,
        schedule: templateRecord.schedule,
        sort_order: 1000,
        created_at: iso(1000),
        updated_at: iso(5000),
        deleted_at: null,
        revision: 2,
      },
    ];
    state.pulls.occurrence_resolutions = [
      {
        id: RESOLUTION_ID,
        user_id: USER,
        occurrence_key: resolutionRecord.occurrenceKey,
        source_kind: 'template',
        source_id: TEMPLATE_ID,
        due_date: '2026-03-15',
        status: 'logged',
        transaction_id: 'tx-due-1',
        resolved_at: iso(3000),
        created_at: iso(4000),
        updated_at: iso(5000),
        deleted_at: null,
        revision: 3,
      },
    ];

    await pullStore(STORES.TRANSACTION_TEMPLATES, USER, 1);
    await pullStore(STORES.OCCURRENCE_RESOLUTIONS, USER, 1);

    const db = await getDB();
    const savedTemplate = await db.get(STORES.TRANSACTION_TEMPLATES, TEMPLATE_ID);
    expect(savedTemplate).toMatchObject({
      id: TEMPLATE_ID,
      name: 'Internet Bill',
      entryKind: 'standard',
      amount: 1699,
      categoryId: 'cat-util',
      fromAccount: 'acct-checking',
      toAccount: null,
      feeAmount: 0,
      schedule: templateRecord.schedule,
      sortOrder: 1000,
      createdAt: 1000,
      updatedAt: 5000,
    });
    expect(savedTemplate).not.toHaveProperty('entry_kind');
    expect(savedTemplate).not.toHaveProperty('from_account');

    const savedResolution = await db.get(STORES.OCCURRENCE_RESOLUTIONS, RESOLUTION_ID);
    expect(savedResolution).toMatchObject({
      id: RESOLUTION_ID,
      occurrenceKey: resolutionRecord.occurrenceKey,
      sourceKind: 'template',
      sourceId: TEMPLATE_ID,
      dueDate: '2026-03-15',
      status: 'logged',
      transactionId: 'tx-due-1',
      resolvedAt: 3000,
      createdAt: 4000,
      updatedAt: 5000,
    });
    expect(savedResolution).not.toHaveProperty('occurrence_key');
    expect(savedResolution).not.toHaveProperty('resolved_at');
  });

  it('routes template and occurrence resolution writes and deletes through apply_revision_write', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null }),
    );
    state.remoteGeneration = 1;
    state.revisionRpcEnabled = true;
    let revision = 1;
    state.rpc = () => ({
      data: { status: 'applied', revision: revision++ },
      error: null,
    });

    const db = await getDB();
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queue-template-create',
      storeName: STORES.TRANSACTION_TEMPLATES,
      recordId: TEMPLATE_ID,
      operation: 'create',
      payload: templateRecord,
      timestamp: 1,
      retryCount: 0,
      ownerId: USER,
      state: 'pending',
    });
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queue-occurrence-create',
      storeName: STORES.OCCURRENCE_RESOLUTIONS,
      recordId: RESOLUTION_ID,
      operation: 'create',
      payload: resolutionRecord,
      timestamp: 2,
      retryCount: 0,
      ownerId: USER,
      state: 'pending',
    });
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queue-template-delete',
      storeName: STORES.TRANSACTION_TEMPLATES,
      recordId: DELETE_TEMPLATE_ID,
      operation: 'delete',
      payload: null,
      timestamp: 3,
      retryCount: 0,
      ownerId: USER,
      state: 'pending',
      expectedRevision: 2,
    });

    await processSyncQueue(1);

    expect(await getSyncQueueCount()).toBe(0);
    expect(state.upserts).toHaveLength(0);
    const revisionCalls = state.rpcCalls.filter(
      (call) => call.name === 'apply_revision_write',
    );
    expect(revisionCalls).toHaveLength(3);

    const templateCreate = revisionCalls.find(
      (call) => call.params.p_store === 'transaction_templates' && call.params.p_operation === 'create',
    );
    expect(templateCreate?.params).toMatchObject({
      p_store: 'transaction_templates',
      p_operation: 'create',
      p_record_id: TEMPLATE_ID,
      p_expected_revision: 0,
      p_operation_id: 'queue-template-create',
    });
    expect(templateCreate?.params.p_record).toMatchObject({
      id: TEMPLATE_ID,
      user_id: USER,
      entry_kind: 'standard',
      category_id: 'cat-util',
      from_account: 'acct-checking',
      fee_amount: 0,
      sort_order: 1000,
      created_at: iso(1000),
      updated_at: iso(2000),
    });

    const occurrenceCreate = revisionCalls.find(
      (call) => call.params.p_store === 'occurrence_resolutions',
    );
    expect(occurrenceCreate?.params).toMatchObject({
      p_store: 'occurrence_resolutions',
      p_operation: 'create',
      p_record_id: RESOLUTION_ID,
      p_expected_revision: 0,
      p_operation_id: 'queue-occurrence-create',
    });
    expect(occurrenceCreate?.params.p_record).toMatchObject({
      id: RESOLUTION_ID,
      user_id: USER,
      occurrence_key: resolutionRecord.occurrenceKey,
      source_kind: 'template',
      source_id: TEMPLATE_ID,
      due_date: '2026-03-15',
      status: 'logged',
      transaction_id: 'tx-due-1',
      resolved_at: iso(3000),
    });

    const templateDelete = revisionCalls.find(
      (call) => call.params.p_operation === 'delete',
    );
    expect(templateDelete?.params).toMatchObject({
      p_store: 'transaction_templates',
      p_operation: 'delete',
      p_record_id: DELETE_TEMPLATE_ID,
      p_expected_revision: 2,
      p_record: null,
      p_operation_id: 'queue-template-delete',
    });

    expect(await db.get(STORES.SYNC_META, `transactionTemplates:${TEMPLATE_ID}`)).toMatchObject({
      revision: 1,
    });
    expect(
      await db.get(STORES.SYNC_META, `occurrenceResolutions:${RESOLUTION_ID}`),
    ).toMatchObject({ revision: 2 });
  });

  it('blocks new-store writes as upgrade-required when the server does not serve the store', async () => {
    await putDatasetReplacementMarker(
      marker({ status: 'applied', generation: 1, snapshot: null }),
    );
    state.remoteGeneration = 1;
    state.revisionRpcEnabled = true;
    state.rpc = () => ({
      data: null,
      error: { message: 'apply_revision_write does not serve store transaction_templates' },
    });

    const db = await getDB();
    await db.put(STORES.SYNC_QUEUE, {
      id: 'queue-template-missing-store',
      storeName: STORES.TRANSACTION_TEMPLATES,
      recordId: TEMPLATE_ID,
      operation: 'create',
      payload: templateRecord,
      timestamp: 1,
      retryCount: 0,
      ownerId: USER,
      state: 'pending',
    });

    await processSyncQueue(1);

    const entry = await db.get(STORES.SYNC_QUEUE, 'queue-template-missing-store');
    expect(entry).toMatchObject({
      state: 'blocked',
      blockReason: 'upgrade',
      operation: 'create',
      recordId: TEMPLATE_ID,
    });
    expect(entry?.payload).toEqual(templateRecord);
  });

  it('formats and masks template and occurrence resolution sync presentation records', () => {
    expect(storeLabel('transactionTemplates')).toBe('Quick Add Template');
    expect(storeLabel('occurrenceResolutions')).toBe('Due Item Status');

    const visible = describeSyncRecord('transactionTemplates', {
      name: 'Internet Bill',
      category: 'Utilities',
      amount: 1699,
    });
    expect(visible).toBe('Quick Add Template · Internet Bill · Utilities · ₱1,699.00');
    const masked = describeSyncRecord(
      'transactionTemplates',
      { name: 'Internet Bill', category: 'Utilities', amount: 1699 },
      true,
    );
    expect(masked).toContain('****');
    expect(masked).not.toMatch(/₱\s?\d/);
    expect(
      describeSyncRecord('transactionTemplates', {
        name: 'Morning Coffee',
        category: 'Food',
        amount: null,
      }),
    ).toContain('Variable');

    const resolution = describeSyncRecord('occurrenceResolutions', {
      occurrenceKey: 'template:secret:2026-03-15',
      sourceId: 'secret-source-uuid',
      status: 'logged',
      dueDate: '2026-03-15',
    });
    expect(resolution).toBe('Due Item Status · Logged · 2026-03-15');
    expect(resolution).not.toContain('secret');
    expect(
      describeSyncRecord('occurrenceResolutions', {
        occurrenceKey: 'template:secret:2026-03-15',
        sourceId: 'secret-source-uuid',
        status: 'skipped',
        dueDate: '2026-03-16',
      }),
    ).toBe('Due Item Status · Skipped · 2026-03-16');

    const comparableTemplate = extractComparableFields(
      'transactionTemplates',
      {
        name: 'Internet Bill',
        type: 'transaction',
        entryKind: 'standard',
        category: 'Utilities',
        amount: 5000,
        feeAmount: 15,
        feeCategory: 'Bank Fees',
      },
      true,
    );
    expect(comparableTemplate).toEqual(
      expect.arrayContaining([
        { label: 'Name', value: 'Internet Bill', money: false },
        { label: 'Category', value: 'Utilities', money: false },
        { label: 'Amount', value: '****', money: true },
        { label: 'Fee amount', value: '****', money: true },
      ]),
    );
    expect(JSON.stringify(comparableTemplate)).not.toMatch(/₱\s?\d/);
    const unmaskedFee = extractComparableFields(
      'transactionTemplates',
      { name: 'Top Up', type: 'transaction', category: 'Bank Fees', amount: 5000, feeAmount: 15 },
      false,
    ).find((field) => field.label === 'Fee amount');
    expect(unmaskedFee?.money).toBe(true);
    expect(unmaskedFee?.value).toContain('15');
    const comparableResolution = extractComparableFields('occurrenceResolutions', {
      occurrenceKey: 'template:secret:2026-03-15',
      sourceId: 'secret-source-uuid',
      status: 'logged',
      dueDate: '2026-03-15',
    });
    expect(comparableResolution).toEqual([
      { label: 'Status', value: 'Logged', money: false },
      { label: 'Due date', value: '2026-03-15', money: false },
    ]);
  });
});
