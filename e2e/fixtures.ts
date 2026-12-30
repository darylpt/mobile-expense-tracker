// ============================================================
// Shared test fixtures and seed helpers for E2E tests
// ============================================================

import { type BrowserContext, type Page, type Route } from '@playwright/test';

// ── Seed data types ────────────────────────────────────────────

export interface SeedAccount {
  id: string;
  name: string;
  startingBalance: number;
  archived?: boolean;
  accountClass?: string;
  accountType?: string;
  includeInSpendableTotal?: boolean;
  creditLimit?: number | null;
  statementDay?: number | null;
  paymentDueDay?: number | null;
  rollupGroup?: string | null;
}

export interface SeedCategory {
  id: string;
  name: string;
  type: string;
}

export interface SeedTransaction {
  id?: string;
  amount: number;
  date: string;
  type: string;
  category: string;
  fromAccount: string | null;
  toAccount: string | null;
  description?: string;
  entryKind?: string;
  feeAmount?: number;
  feeCategory?: string | null;
  feeCategoryId?: string | null;
  categoryId?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

export interface SeedTransactionTemplate {
  id: string;
  name: string;
  type: string;
  entryKind?: string;
  amount: number | null;
  category: string;
  categoryId?: string | null;
  fromAccount?: string | null;
  toAccount?: string | null;
  description?: string;
  feeAmount?: number;
  feeCategory?: string | null;
  feeCategoryId?: string | null;
  schedule?: Record<string, unknown> | null;
  sortOrder?: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface SeedOccurrenceResolution {
  id: string;
  occurrenceKey: string;
  sourceKind: string;
  sourceId: string;
  dueDate: string;
  status: 'logged' | 'skipped';
  transactionId: string | null;
  resolvedAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface SeedBudgetTarget {
  id: string;
  category: string;
  categoryId?: string | null;
  month: string | null;
  amount: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface SeedCashDenomination {
  id?: string;
  accountId: string | null;
  date: string;
  denomination: number;
  count: number;
}

export interface SeedData {
  accounts: SeedAccount[];
  categories: SeedCategory[];
  transactions: SeedTransaction[];
  budgetTargets?: SeedBudgetTarget[];
  transactionTemplates?: SeedTransactionTemplate[];
  occurrenceResolutions?: SeedOccurrenceResolution[];
  cashDenominations?: SeedCashDenomination[];
}

// ── Default seed data ──────────────────────────────────────────

export const DEFAULT_SEED: SeedData = {
  accounts: [
    { id: 'bank-a', name: 'Bank A', startingBalance: 10000 },
    { id: 'bank-b', name: 'Bank B', startingBalance: 5000 },
    { id: 'cash', name: 'Cash', startingBalance: 2000 },
    // Unreferenced — for delete-succeeds test
    { id: 'gcash', name: 'Gcash', startingBalance: 0 },
  ],
  categories: [
    { id: 'food', name: 'Food', type: 'expense' },
    { id: 'paycheck', name: 'Paycheck', type: 'income' },
    { id: 'savings-transfer', name: 'Savings Transfer', type: 'transaction' },
    // Unreferenced — for delete-succeeds test
    { id: 'bonus', name: 'Bonus', type: 'income' },
  ],
  transactions: [
    {
      amount: 50000,
      date: '2026-06-01',
      type: 'income',
      category: 'Paycheck',
      fromAccount: null,
      toAccount: 'bank-a',
    },
    {
      amount: 1500,
      date: '2026-06-02',
      type: 'expense',
      category: 'Food',
      fromAccount: 'cash',
      toAccount: null,
    },
    {
      amount: 5000,
      date: '2026-06-03',
      type: 'transaction',
      category: 'Savings Transfer',
      fromAccount: 'bank-a',
      toAccount: 'bank-b',
    },
  ],
};

// ── IndexedDB seed helper ──────────────────────────────────────

/**
 * Wipes all IndexedDB data and re-seeds with the given data.
 * Call this in `beforeEach` so tests start from a known state.
 */
export async function seedIndexedDB(page: Page, data: SeedData): Promise<void> {
  await page.goto('/');
  await page.getByText('No data yet').first().waitFor();

  await page.evaluate(async (seedData) => {
    const opened = Promise.withResolvers<IDBDatabase>();
    const req = indexedDB.open('expense-tracker-db');
    req.onsuccess = (ev) => opened.resolve((ev.target as IDBOpenDBRequest).result);
    req.onerror = () => opened.reject(req.error);
    const db = await opened.promise;

    // Clear all stores in one readwrite transaction
    const storeNames = Array.from(db.objectStoreNames);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      for (const name of storeNames) {
        tx.objectStore(name).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    // Seed accounts, categories, transactions, and optional template/resolution rows
    const now = Date.now();
    const stores = ['accounts', 'categories', 'transactions'];
    if (seedData.transactionTemplates && seedData.transactionTemplates.length > 0) {
      stores.push('transactionTemplates');
    }
    if (seedData.occurrenceResolutions && seedData.occurrenceResolutions.length > 0) {
      stores.push('occurrenceResolutions');
    }
    if (seedData.budgetTargets && seedData.budgetTargets.length > 0) {
      stores.push('budgetTargets');
    }
    if (seedData.cashDenominations && seedData.cashDenominations.length > 0) {
      stores.push('cashDenominations');
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      for (const a of seedData.accounts) {
        tx.objectStore('accounts').add({
          ...a,
          archived: a.archived === true,
        });
      }
      for (const c of seedData.categories) {
        tx.objectStore('categories').add(c);
      }
      for (const t of seedData.transactions) {
        tx.objectStore('transactions').add({
          ...t,
          id: t.id ?? 'seed-' + Math.random().toString(36).slice(2, 10),
          createdAt: t.createdAt ?? now,
          updatedAt: t.updatedAt ?? now,
        });
      }
      if (seedData.transactionTemplates && seedData.transactionTemplates.length > 0) {
        const store = tx.objectStore('transactionTemplates');
        for (const template of seedData.transactionTemplates) {
          store.put({
            entryKind: 'standard',
            description: '',
            feeAmount: 0,
            feeCategory: null,
            feeCategoryId: null,
            categoryId: null,
            fromAccount: null,
            toAccount: null,
            schedule: null,
            createdAt: now,
            updatedAt: now,
            ...template,
          });
        }
      }
      if (seedData.occurrenceResolutions && seedData.occurrenceResolutions.length > 0) {
        const store = tx.objectStore('occurrenceResolutions');
        for (const resolution of seedData.occurrenceResolutions) {
          store.put(resolution);
        }
      }
      if (seedData.budgetTargets && seedData.budgetTargets.length > 0) {
        const store = tx.objectStore('budgetTargets');
        for (const target of seedData.budgetTargets) {
          store.put({
            categoryId: null,
            createdAt: now,
            updatedAt: now,
            ...target,
          });
        }
      }
      if (seedData.cashDenominations && seedData.cashDenominations.length > 0) {
        const store = tx.objectStore('cashDenominations');
        for (const record of seedData.cashDenominations) {
          store.put({
            id:
              record.id ??
              'seed-cd-' + Math.random().toString(36).slice(2, 10),
            ...record,
          });
        }
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    });
  }, data);
}

// ── Currency parser helper ─────────────────────────────────────

/** Parse a `₱1,234.56` formatted string back to a number. */
export function parseCurrency(text: string): number {
  return parseFloat(text.replace(/[₱$,]/g, ''));
}


// ── Deterministic sync / conflict fixture scenarios ─────────────

export const SYNTHETIC_SUPABASE_ORIGIN = 'https://synthetic.supabase.co';
export const SYNTHETIC_AUTH_STORAGE_KEY = 'sb-synthetic-auth-token';
export const SYNC_USER_ID = '11111111-1111-4111-8111-111111111111';
export const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';

export type SyncScenarioName =
  | 'local-only'
  | 'synced'
  | 'offline-pending'
  | 'paused'
  | 'revision-conflict-edit'
  | 'blocked-local-delete'
  | 'manual-conflict'
  | 'remote-tombstone-archive'
  | 'dataset-conflict'
  | 'ownership-locked'
  | 'upgrade-required'
  | 'duplicate-synced-occurrence';

export interface SyncScenarioOptions {
  /** Absolute URL override (used by the blank-env local-only static export). */
  url?: string;
  theme?: 'light' | 'twilight' | 'system';
  systemDark?: boolean;
  reducedMotion?: boolean;
  /** Freeze RPC responses until the returned release() is called. */
  deferRpc?: boolean;
  transactionTemplates?: Record<string, unknown>[];
  occurrenceResolutions?: Record<string, unknown>[];
}

export interface SyncScenarioHandle {
  requests: string[];
  releaseRpc: () => void;
}

interface ScenarioFixture {
  queue?: Record<string, unknown>[];
  deletions?: Record<string, unknown>[];
  markers?: Record<string, unknown>[];
  remoteRows?: Record<string, Record<string, unknown>[]>;
  transactionTemplates?: Record<string, unknown>[];
  occurrenceResolutions?: Record<string, unknown>[];
  lastSyncOffsetMs?: number | null;
  offline?: boolean;
  rpcMode?: 'applied' | 'conflict' | 'upgrade' | 'manual' | 'defer';
}

export const FIXTURE_ACCOUNT_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
export const FIXTURE_CATEGORY_ID = 'bbbbbbbb-0000-4000-8000-000000000001';
const FIXTURE_BILL_A = 'cccccccc-0000-4000-8000-000000000001';
const FIXTURE_BILL_B = 'cccccccc-0000-4000-8000-000000000002';
const FIXTURE_STOCK_ID = 'dddddddd-0000-4000-8000-000000000001';
export const FIXTURE_TEMPLATE_ID = 'eeeeeeee-0000-4000-8000-000000000001';
export const FIXTURE_TRANSACTION_ID = 'ffffffff-0000-4000-8000-000000000001';

function fixtureTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function fixtureOccurrenceKeyForTemplate(templateId = FIXTURE_TEMPLATE_ID): string {
  return `template:${templateId}:${fixtureTodayIso()}`;
}

function scenarioFixture(scenario: SyncScenarioName): ScenarioFixture {
  const now = Date.now();
  const billPayload = (id: string, product: string, monthlyBill: number) => ({
    id,
    accountId: FIXTURE_ACCOUNT_ID,
    billingDay: 5,
    purchaseDate: '2026-01-10',
    product,
    totalAmount: monthlyBill * 12,
    paidTerms: 1,
    totalTerms: 12,
    monthlyBill,
    sharedSplitRatio: 1,
    active: true,
    notes: null,
    createdAt: now - 86_400_000,
    updatedAt: now - 3_600_000,
  });
  const billRemote = (id: string, product: string, monthlyBill: number) => ({
    id,
    user_id: SYNC_USER_ID,
    account_id: FIXTURE_ACCOUNT_ID,
    billing_day: 5,
    purchase_date: '2026-01-10',
    product,
    total_amount: monthlyBill * 12,
    paid_terms: 2,
    total_terms: 12,
    monthly_bill: monthlyBill,
    shared_split_ratio: 1,
    active: true,
    notes: null,
    revision: 4,
    created_at: new Date(now - 86_400_000).toISOString(),
    updated_at: new Date(now - 600_000).toISOString(),
    deleted_at: null,
  });

  switch (scenario) {
    case 'synced':
      return { lastSyncOffsetMs: 120_000, rpcMode: 'applied' };
    case 'offline-pending':
      return {
        offline: true,
        queue: [
          {
            id: 'offline-pending-1', storeName: 'installmentBills', recordId: FIXTURE_BILL_A,
            operation: 'update', payload: billPayload(FIXTURE_BILL_A, 'MacBook Pro', 4500),
            timestamp: now - 1000, retryCount: 0, ownerId: SYNC_USER_ID, state: 'pending',
          },
          {
            id: 'offline-pending-2', storeName: 'stocks', recordId: FIXTURE_STOCK_ID,
            operation: 'update',
            payload: { id: FIXTURE_STOCK_ID, ticker: 'BPI', name: 'BPI', sortOrder: 0 },
            timestamp: now - 500, retryCount: 0, ownerId: SYNC_USER_ID, state: 'pending',
          },
        ],
      };
    case 'paused':
      return {
        queue: [
          {
            id: 'paused-1', storeName: 'installmentBills', recordId: FIXTURE_BILL_A,
            operation: 'update', payload: billPayload(FIXTURE_BILL_A, 'MacBook Pro', 4500),
            timestamp: now - 2000, retryCount: 5, ownerId: SYNC_USER_ID, state: 'paused',
            lastError: 'Failed to fetch',
          },
          {
            id: 'paused-2', storeName: 'stocks', recordId: FIXTURE_STOCK_ID,
            operation: 'update',
            payload: { id: FIXTURE_STOCK_ID, ticker: 'BPI', name: 'BPI', sortOrder: 0 },
            timestamp: now - 1000, retryCount: 5, ownerId: SYNC_USER_ID, state: 'paused',
            lastError: 'Failed to fetch',
          },
        ],
        remoteRows: {
          installment_bills: [billRemote(FIXTURE_BILL_A, 'MacBook Pro', 4500)],
        },
      };
    case 'revision-conflict-edit':
      return {
        queue: [
          {
            id: 'revision-edit-1', storeName: 'installmentBills', recordId: FIXTURE_BILL_A,
            operation: 'update', payload: billPayload(FIXTURE_BILL_A, 'MacBook Pro', 4500),
            timestamp: now - 1000, retryCount: 0, ownerId: SYNC_USER_ID,
            state: 'blocked', blockReason: 'revision',
            lastError: 'Server revision conflict; the queued edit needs reconciliation.',
          },
        ],
        remoteRows: {
          installment_bills: [billRemote(FIXTURE_BILL_A, 'MacBook Pro', 5200)],
        },
        rpcMode: 'conflict',
      };
    case 'blocked-local-delete': {
      const stockSnapshot = {
        id: FIXTURE_STOCK_ID, ticker: 'BPI', type: 'stock', name: 'BPI',
        currentPrice: 125.5, priceUpdatedAt: now - 86_400_000,
        sortOrder: 0, createdAt: now - 10_000_000, updatedAt: now - 10_000,
      };
      return {
        queue: [
          {
            id: 'blocked-delete-1', storeName: 'stocks', recordId: FIXTURE_STOCK_ID,
            operation: 'delete', payload: null, timestamp: now - 1000, retryCount: 0,
            ownerId: SYNC_USER_ID, state: 'blocked', blockReason: 'revision',
            lastError: 'Server revision conflict; the queued edit needs reconciliation.',
          },
        ],
        deletions: [
          {
            id: 'local-delete:blocked-delete-1', storeName: 'stocks',
            recordId: FIXTURE_STOCK_ID, payload: stockSnapshot, deletedAt: now - 1000,
            reason: 'local-delete', remoteDeletedAt: null, ownerId: SYNC_USER_ID,
            queueEntryId: 'blocked-delete-1', cascadeGroupId: null,
          },
        ],
        remoteRows: {
          stocks: [
            {
              id: FIXTURE_STOCK_ID, user_id: SYNC_USER_ID, ticker: 'BPI',
              type: 'stock', name: 'BPI', current_price: 130,
              price_updated_at: new Date(now - 300_000).toISOString(),
              sort_order: 0, revision: 3,
              created_at: new Date(now - 10_000_000).toISOString(),
              updated_at: new Date(now - 60_000).toISOString(),
              deleted_at: null,
            },
          ],
        },
        rpcMode: 'conflict',
      };
    }
    case 'manual-conflict':
      return {
        queue: [
          {
            id: 'manual-conflict-1', storeName: 'installmentBills', recordId: FIXTURE_BILL_A,
            operation: 'update', payload: billPayload(FIXTURE_BILL_A, 'Tablet', 2500),
            timestamp: now - 2000, retryCount: 0, ownerId: SYNC_USER_ID,
            state: 'blocked', blockReason: 'manual',
            lastError: 'This upload predates revision receipt fingerprints; reconcile it manually.',
          },
          {
            id: 'manual-conflict-2', storeName: 'installmentBills', recordId: FIXTURE_BILL_B,
            operation: 'update', payload: billPayload(FIXTURE_BILL_B, 'MacBook Pro', 4500),
            timestamp: now - 1000, retryCount: 0, ownerId: SYNC_USER_ID,
            state: 'blocked', blockReason: 'revision',
            lastError: 'Server revision conflict; the queued edit needs reconciliation.',
          },
        ],
        remoteRows: {
          installment_bills: [
            billRemote(FIXTURE_BILL_A, 'Tablet Cloud', 2800),
            billRemote(FIXTURE_BILL_B, 'MacBook Pro', 5200),
          ],
        },
        rpcMode: 'conflict',
      };
    case 'remote-tombstone-archive':
      return {
        deletions: [
          {
            id: 'archive-tombstone-1', storeName: 'stocks', recordId: FIXTURE_STOCK_ID,
            payload: {
              id: FIXTURE_STOCK_ID, ticker: 'BPI', type: 'stock', name: 'BPI',
              currentPrice: 125.5, sortOrder: 0, createdAt: now - 1_000_000,
              updatedAt: now - 100_000,
            },
            deletedAt: now - 86_400_000, reason: 'remote-tombstone',
            remoteDeletedAt: new Date(now - 86_400_000).toISOString(),
            ownerId: SYNC_USER_ID,
          },
          {
            id: 'archive-stale-1', storeName: 'installmentBills', recordId: FIXTURE_BILL_B,
            payload: billPayload(FIXTURE_BILL_B, 'Laptop', 2500),
            deletedAt: now - 172_800_000, reason: 'stale-dataset-generation',
            remoteDeletedAt: null, ownerId: SYNC_USER_ID,
          },
        ],
      };
    case 'dataset-conflict':
      return {
        markers: [
          {
            userId: SYNC_USER_ID, generation: 4, snapshotId: 'snapshot-conflict',
            status: 'conflict', snapshot: null, remoteGeneration: 5, attempts: 1,
            lastError: 'Another device replaced your cloud data with a newer import. Local managed edits are waiting.',
            updatedAt: now - 60_000,
          },
        ],
      };
    case 'ownership-locked':
      return {
        queue: [
          {
            id: 'ownership-1', storeName: 'stocks', recordId: FIXTURE_STOCK_ID,
            operation: 'update', payload: { id: FIXTURE_STOCK_ID, ticker: 'BPI', name: 'BPI' },
            timestamp: now - 1000, retryCount: 0, ownerId: OTHER_USER_ID, state: 'pending',
          },
        ],
      };
    case 'upgrade-required':
      return {
        queue: [
          {
            id: 'upgrade-1', storeName: 'installmentBills', recordId: FIXTURE_BILL_A,
            operation: 'update', payload: billPayload(FIXTURE_BILL_A, 'MacBook Pro', 4500),
            timestamp: now - 1000, retryCount: 0, ownerId: SYNC_USER_ID,
            state: 'blocked', blockReason: 'upgrade',
            lastError: 'The revision sync service is unavailable. Refresh or update the app before syncing again.',
          },
        ],
        rpcMode: 'upgrade',
      };
    case 'duplicate-synced-occurrence': {
      const today = fixtureTodayIso();
      const dayOfMonth = Number(today.slice(8, 10));
      const anchorDate = `${today.slice(0, 8)}01`;
      return {
        transactionTemplates: [
          {
            id: FIXTURE_TEMPLATE_ID,
            name: 'Duplicate Guard Bill',
            type: 'expense',
            entryKind: 'standard',
            amount: 120,
            category: 'Food',
            categoryId: FIXTURE_CATEGORY_ID,
            fromAccount: FIXTURE_ACCOUNT_ID,
            toAccount: null,
            description: 'Duplicate guard fixture',
            feeAmount: 0,
            feeCategory: null,
            feeCategoryId: null,
            schedule: {
              cadence: 'monthly',
              dayOfMonth,
              isLastDay: false,
              anchorDate,
              active: true,
            },
            sortOrder: 0,
            createdAt: now - 86_400_000,
            updatedAt: now - 3_600_000,
          },
        ],
        occurrenceResolutions: [],
        remoteRows: {
          transaction_templates: [
            {
              id: FIXTURE_TEMPLATE_ID,
              user_id: SYNC_USER_ID,
              name: 'Duplicate Guard Bill',
              type: 'expense',
              entry_kind: 'standard',
              amount: 120,
              category: 'Food',
              category_id: FIXTURE_CATEGORY_ID,
              from_account: FIXTURE_ACCOUNT_ID,
              to_account: null,
              description: 'Duplicate guard fixture',
              fee_amount: 0,
              fee_category: null,
              fee_category_id: null,
              schedule: {
                cadence: 'monthly',
                dayOfMonth,
                isLastDay: false,
                anchorDate,
                active: true,
              },
              sort_order: 0,
              revision: 1,
              created_at: new Date(now - 86_400_000).toISOString(),
              updated_at: new Date(now - 3_600_000).toISOString(),
              deleted_at: null,
            },
          ],
          occurrence_resolutions: [],
          transactions: [
            {
              id: FIXTURE_TRANSACTION_ID,
              user_id: SYNC_USER_ID,
              amount: 120,
              date: today,
              type: 'expense',
              entry_kind: 'standard',
              category: 'Food',
              category_id: FIXTURE_CATEGORY_ID,
              from_account: FIXTURE_ACCOUNT_ID,
              to_account: null,
              description: 'Synced duplicate guard entry',
              fee_amount: 0,
              fee_category: null,
              fee_category_id: null,
              revision: 1,
              created_at: new Date(now - 3_600_000).toISOString(),
              updated_at: new Date(now - 3_600_000).toISOString(),
              deleted_at: null,
            },
          ],
        },
        rpcMode: 'applied',
      };
    }
    case 'local-only':
    default:
      return {};
  }
}

/**
 * Deterministic synthetic Supabase route mock. Handles the auth getUser call,
 * table GETs (returning per-scenario remote rows), and RPC POSTs; aborts all
 * other non-loopback origins so no live service is ever contacted.
 */
export async function installSyncNetworkMock(
  context: BrowserContext,
  fixture: ScenarioFixture,
  requests: string[],
  deferController?: { release?: () => void; wait?: Promise<void> },
): Promise<void> {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  };
  await context.route('**/*', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const isLoopback =
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '::1' ||
      url.hostname === '[::1]';
    if (isLoopback) {
      await route.continue();
      return;
    }
    if (url.origin !== SYNTHETIC_SUPABASE_ORIGIN) {
      requests.push(`ABORTED ${url.origin}${url.pathname}`);
      await route.abort();
      return;
    }
    requests.push(`${request.method()} ${url.pathname}${url.search}`);
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    if (url.pathname.startsWith('/auth/v1/user')) {
      await route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify({
          id: SYNC_USER_ID,
          aud: 'authenticated',
          role: 'authenticated',
          email: 'synthetic@example.invalid',
          app_metadata: {},
          user_metadata: {},
          created_at: '2026-01-01T00:00:00Z',
        }),
      });
      return;
    }
    if (url.pathname.startsWith('/auth/v1/')) {
      await route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      return;
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = url.pathname.slice('/rest/v1/rpc/'.length);
      if (deferController?.wait) {
        deferController.release ??= () => {};
        await deferController.wait;
      }
      const mode = fixture.rpcMode ?? 'applied';
      let body: unknown;
      if (mode === 'upgrade') {
        await route.fulfill({
          status: 403,
          headers: { ...cors, 'content-type': 'application/json' },
          body: JSON.stringify({ code: '42501', message: 'permission denied' }),
        });
        return;
      }
      if (fn === 'apply_revision_write') {
        if (mode === 'conflict') {
          body = { status: 'conflict', revision: 4 };
        } else if (mode === 'manual') {
          body = { status: 'manual_reconciliation', reason: 'legacy_receipt', revision: 4 };
        } else {
          body = { status: 'applied', revision: 5 };
        }
      } else if (fn === 'apply_managed_write') {
        body = { status: 'applied', generation: 0 };
      } else if (fn === 'replace_user_dataset') {
        body = { status: 'applied', generation: 1 };
      } else {
        body = {};
      }
      await route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return;
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.slice('/rest/v1/'.length);
      if (request.method() !== 'GET') {
        await route.fulfill({
          status: 403,
          headers: { ...cors, 'content-type': 'application/json' },
          body: JSON.stringify({ code: '42501', message: 'permission denied' }),
        });
        return;
      }
      if (table === 'dataset_generations') {
        const accept = request.headers()['accept'] ?? '';
        const payload = accept.includes('vnd.pgrst.object')
          ? { generation: 0 }
          : [{ generation: 0 }];
        await route.fulfill({
          status: 200,
          headers: { ...cors, 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        return;
      }
      let rows = [...(fixture.remoteRows?.[table] ?? [])];
      for (const [key, value] of url.searchParams.entries()) {
        if (!value.startsWith('eq.')) continue;
        const expected = value.slice(3);
        if (key === 'id' || key === 'user_id') {
          rows = rows.filter((row) => String(row[key] ?? '') === expected);
        }
      }
      await route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify(rows),
      });
      return;
    }
    await route.fulfill({ status: 404, headers: cors, body: '{}' });
  });
}

async function seedSyncStores(
  page: Page,
  scenario: SyncScenarioName,
  fixture: ScenarioFixture,
): Promise<void> {
  await page.evaluate(
    async ({ scenarioName, fixtureData, accountId, categoryId, billA, billB }) => {
      const opened = Promise.withResolvers<IDBDatabase>();
      const request = indexedDB.open('expense-tracker-db');
      request.onsuccess = () => opened.resolve(request.result);
      request.onerror = () => opened.reject(request.error);
      const db = await opened.promise;
      const storeNames = Array.from(db.objectStoreNames);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeNames, 'readwrite');
        for (const name of storeNames) tx.objectStore(name).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      await new Promise<void>((resolve, reject) => {
        const storesToSeed = [
          'accounts', 'categories', 'installmentBills', 'balanceSnapshots',
          'syncQueue', 'syncDeletions', 'datasetMarkers',
        ];
        if (db.objectStoreNames.contains('transactionTemplates')) {
          storesToSeed.push('transactionTemplates');
        }
        if (db.objectStoreNames.contains('occurrenceResolutions')) {
          storesToSeed.push('occurrenceResolutions');
        }
        const tx = db.transaction(storesToSeed, 'readwrite');
        const now = Date.now();
        if (scenarioName !== 'local-only') {
          tx.objectStore('accounts').add({
            id: accountId, name: 'BPI Credit Card', startingBalance: -15000,
            sortOrder: 0, accountClass: 'liability', accountType: 'credit_card',
            includeInSpendableTotal: false, creditLimit: 50000,
            statementDay: 5, paymentDueDay: 25, rollupGroup: null,
            archived: false, createdAt: now, updatedAt: now,
          });
          tx.objectStore('categories').add({
            id: categoryId, name: 'Food', type: 'expense', sortOrder: 0,
            createdAt: now, updatedAt: now,
          });
        }
        if (scenarioName === 'revision-conflict-edit' || scenarioName === 'manual-conflict' || scenarioName === 'paused' || scenarioName === 'offline-pending') {
          const billFor = (id: string, product: string, monthlyBill: number) => ({
            id, accountId, billingDay: 5, purchaseDate: '2026-01-10', product,
            totalAmount: monthlyBill * 12, paidTerms: 1, totalTerms: 12,
            monthlyBill, sharedSplitRatio: 1, active: true, notes: null,
            createdAt: now - 86_400_000, updatedAt: now - 3_600_000,
          });
          tx.objectStore('installmentBills').put(billFor(billA, scenarioName === 'manual-conflict' ? 'Tablet' : 'MacBook Pro', scenarioName === 'manual-conflict' ? 2500 : 4500));
          if (scenarioName === 'manual-conflict') {
            tx.objectStore('installmentBills').put(billFor(billB, 'MacBook Pro', 4500));
          }
        }
        if (scenarioName === 'upgrade-required') {
          tx.objectStore('installmentBills').put({
            id: billA, accountId, billingDay: 5, purchaseDate: '2026-01-10',
            product: 'MacBook Pro', totalAmount: 54000, paidTerms: 1,
            totalTerms: 12, monthlyBill: 4500, sharedSplitRatio: 1,
            active: true, notes: null, createdAt: now - 86_400_000,
            updatedAt: now - 3_600_000,
          });
        }
        for (const template of fixtureData.transactionTemplates ?? []) {
          if (db.objectStoreNames.contains('transactionTemplates')) {
            tx.objectStore('transactionTemplates').put(template);
          }
        }
        for (const resolution of fixtureData.occurrenceResolutions ?? []) {
          if (db.objectStoreNames.contains('occurrenceResolutions')) {
            tx.objectStore('occurrenceResolutions').put(resolution);
          }
        }
        for (const entry of fixtureData.queue ?? []) {
          tx.objectStore('syncQueue').put(entry);
        }
        for (const snapshot of fixtureData.deletions ?? []) {
          tx.objectStore('syncDeletions').put(snapshot);
        }
        for (const marker of fixtureData.markers ?? []) {
          tx.objectStore('datasetMarkers').put(marker);
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      });
    },
    {
      scenarioName: scenario,
      fixtureData: {
        queue: fixture.queue ?? [],
        deletions: fixture.deletions ?? [],
        markers: fixture.markers ?? [],
        transactionTemplates: fixture.transactionTemplates ?? [],
        occurrenceResolutions: fixture.occurrenceResolutions ?? [],
      },
      accountId: FIXTURE_ACCOUNT_ID,
      categoryId: FIXTURE_CATEGORY_ID,
      billA: FIXTURE_BILL_A,
      billB: FIXTURE_BILL_B,
    },
  );
}

/**
 * Deterministic Design Checker fixture. Works for the blank-env local-only
 * static export (`local-only`) and the synthetic authenticated shell (all
 * other scenarios). Seeds IndexedDB v21 directly (18 stores) and reloads once
 * so the app boots against the seeded state.
 */
export async function seedSyncScenario(
  page: Page,
  scenario: SyncScenarioName,
  options: SyncScenarioOptions = {},
): Promise<SyncScenarioHandle> {
  const fixture = scenarioFixture(scenario);
  if (options.transactionTemplates && options.transactionTemplates.length > 0) {
    fixture.transactionTemplates = [
      ...(fixture.transactionTemplates ?? []),
      ...options.transactionTemplates,
    ];
  }
  if (options.occurrenceResolutions && options.occurrenceResolutions.length > 0) {
    fixture.occurrenceResolutions = [
      ...(fixture.occurrenceResolutions ?? []),
      ...options.occurrenceResolutions,
    ];
  }
  const requests: string[] = [];
  const deferController: { release?: () => void; wait?: Promise<void> } = {};
  if (options.deferRpc || fixture.rpcMode === 'defer') {
    const deferred = Promise.withResolvers<void>();
    deferController.wait = deferred.promise;
    deferController.release = () => deferred.resolve();
  }
  await installSyncNetworkMock(page.context(), fixture, requests, deferController);

  const theme = options.theme ?? 'light';
  const systemDark = options.systemDark ?? false;
  await page.emulateMedia({
    colorScheme:
      theme === 'twilight'
        ? 'dark'
        : theme === 'system'
          ? systemDark
            ? 'dark'
            : 'light'
          : 'light',
    reducedMotion: options.reducedMotion ? 'reduce' : 'no-preference',
  });

  if (scenario !== 'local-only') {
    const lastSync = fixture.lastSyncOffsetMs
      ? Date.now() - fixture.lastSyncOffsetMs
      : null;
    await page.addInitScript(
      ({ userId, storageKey, themePref, lastSyncTime }) => {
        try {
          const now = Math.floor(Date.now() / 1000);
          localStorage.setItem(storageKey, JSON.stringify({
            access_token: 'synthetic-access-token',
            refresh_token: 'synthetic-refresh-token',
            expires_at: now + 3600,
            expires_in: 3600,
            token_type: 'bearer',
            user: {
              id: userId,
              aud: 'authenticated',
              role: 'authenticated',
              email: 'synthetic@example.invalid',
              app_metadata: {},
              user_metadata: {},
              created_at: '2026-01-01T00:00:00Z',
            },
          }));
          localStorage.setItem('lastUserId', userId);
          localStorage.setItem('expense_tracker_theme_v1', themePref);
          if (lastSyncTime !== null) {
            localStorage.setItem('last_sync_time', String(lastSyncTime));
          } else {
            localStorage.removeItem('last_sync_time');
          }
        } catch {
          // about:blank has no storage; navigation gets the init script.
        }
      },
      {
        userId: SYNC_USER_ID,
        storageKey: SYNTHETIC_AUTH_STORAGE_KEY,
        themePref: theme,
        lastSyncTime: lastSync,
      },
    );
  } else if (theme !== 'light' || options.systemDark) {
    await page.addInitScript(
      ({ themePref }) => {
        try { localStorage.setItem('expense_tracker_theme_v1', themePref); } catch {}
      },
      { themePref: theme },
    );
  }

  const target = options.url ?? '/settings?section=preferences#cloud-sync';
  await page.goto(target);
  await page.waitForSelector('#main-content');
  if (target.includes('/settings')) {
    await page.waitForSelector('#cloud-sync');
  }
  await page.waitForLoadState('networkidle');
  if (scenario === 'offline-pending' && fixture.offline) {
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.waitForTimeout(50);
  }
  await seedSyncStores(page, scenario, fixture);

  if (scenario !== 'offline-pending' && scenario !== 'local-only') {
    await page.reload();
    await page.waitForSelector('#main-content');
    if (target.includes('/settings')) {
      await page.waitForSelector('#cloud-sync');
    }
  } else {
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('sync-status-changed'));
      window.dispatchEvent(new Event('storage'));
    });
  }
  return {
    requests,
    releaseRpc: () => deferController.release?.(),
  };
}

/**
 * Simulate a concurrent sync pull landing a resolution while QuickAddSheet is
 * open. Writes the resolution directly to local IndexedDB (as remoteToLocalRecord
 * would) and notifies mounted consumers.
 */
export async function seedOccurrenceResolutionRecord(
  page: Page,
  resolution: SeedOccurrenceResolution,
): Promise<void> {
  await page.evaluate(async (record) => {
    const opened = Promise.withResolvers<IDBDatabase>();
    const request = indexedDB.open('expense-tracker-db');
    request.onsuccess = () => opened.resolve(request.result);
    request.onerror = () => opened.reject(request.error);
    const db = await opened.promise;
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('occurrenceResolutions', 'readwrite');
        tx.objectStore('occurrenceResolutions').put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, resolution);
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('sync-complete'));
  });
}
