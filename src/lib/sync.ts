// ============================================================
// sync.ts — Local-First Background Sync
//
// Outbox pattern:
//   Every local CRUD enqueues a sync entry in IndexedDB.
//   processSyncQueue() pushes local changes to Supabase.
//   pullFromSupabase() fetches remote changes and merges into IDB.
//
// Soft-delete strategy:
//   "Delete" operations set deleted_at on Supabase (never hard-delete).
//   During pull, records with deleted_at set are purged from local IDB.
//
// LWW conflict resolution:
//   Push: Supabase's BEFORE UPDATE trigger (prevent_older_update)
//         silently rejects updates where incoming updated_at ≤ existing.
//   Pull: Per-record updated_at comparison — newer wins.
// ============================================================

'use client';

import { supabase } from './supabase';
import {
  getDB,
  ensureUuids,
  type SyncMetaEntry,
  type SyncQueueEntry,
  getDatasetReplacementMarker,
  prepareConflictReplacement,
  setActiveDatasetGeneration,
  adoptUnownedQueueEntries,
  getSyncBaseline,
  putSyncBaseline,
  getSyncQueueCount,
  getActiveDatasetGeneration,
  getLocalDeleteSnapshotByQueueId,
  getRecoverableSyncDeletions,
} from './idb';
import { STORES, LAST_USER_STORAGE_KEY } from './constants';
import { generateId } from './utils';
import type { Account, Transaction } from '@/types';
import { normalizeAccountMetadata } from './account-types';
import { normalizeTransactionSemantics } from './transaction-semantics';
import { normalizeDividendRecord } from './dividends';
import { normalizeTransactionTemplate } from './templates';
import { normalizeOccurrenceResolution } from './due-suggestions';
import type { OccurrenceResolution, TransactionTemplate } from '@/types';
import {
  LOCAL_DATASET_OWNER,
  isManagedStore,
  MANAGED_STORES,
  type DatasetReplacementMarker,
} from './dataset-replacement';
// SyncQueueEntry and SyncOperation types live in idb.ts (data layer)

// ============================================================
// Transform helpers: camelCase ↔ snake_case
// ============================================================

/** Fields that need renaming between IDB (camelCase) and Supabase (snake_case). */
const FIELD_MAP: Record<string, string> = {
  fromAccount: 'from_account',
  toAccount: 'to_account',
  startingBalance: 'starting_balance',
  accountClass: 'account_class',
  accountType: 'account_type',
  includeInSpendableTotal: 'include_in_spendable_total',
  creditLimit: 'credit_limit',
  statementDay: 'statement_day',
  paymentDueDay: 'payment_due_day',
  rollupGroup: 'rollup_group',
  archived: 'archived',
  totalAmount: 'total_amount',
  splitMode: 'split_mode',
  savingsSubSplit: 'savings_sub_split',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  deletedAt: 'deleted_at',
  userId: 'user_id',
  sortOrder: 'sort_order',
  currentPrice: 'current_price',
  priceUpdatedAt: 'price_updated_at',
  stockId: 'stock_id',
  pricePerShare: 'price_per_share',
  sharesReceived: 'shares_received',
  accountId: 'account_id',
  useSubSplit: 'use_sub_split',
  subSplits: 'sub_splits',
  exDate: 'ex_date',
  payDate: 'pay_date',
  dividendYield: 'dividend_yield',
  qty: 'qty',
  rate: 'rate',
  fee: 'fee',
  payoutDate: 'payout_date',
  incomeSources: 'income_sources',
  allocations: 'allocations',
  savingsSplits: 'savings_splits',
  transferChecklistAccountId: 'transfer_checklist_account_id',
  notes: 'notes',
  billingDay: 'billing_day',
  purchaseDate: 'purchase_date',
  product: 'product',
  paidTerms: 'paid_terms',
  totalTerms: 'total_terms',
  monthlyBill: 'monthly_bill',
  sharedSplitRatio: 'shared_split_ratio',
  active: 'active',
  entryKind: 'entry_kind',
  feeAmount: 'fee_amount',
  feeCategory: 'fee_category',
  categoryId: 'category_id',
  feeCategoryId: 'fee_category_id',
  occurrenceKey: 'occurrence_key',
  sourceKind: 'source_kind',
  sourceId: 'source_id',
  dueDate: 'due_date',
  transactionId: 'transaction_id',
  resolvedAt: 'resolved_at',
};


/** Reverse map: snake_case → camelCase */
const REVERSE_FIELD_MAP: Record<string, string> = {};
for (const [camel, snake] of Object.entries(FIELD_MAP)) {
  REVERSE_FIELD_MAP[snake] = camel;
}

function camelToSnake(record: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    const mapped = FIELD_MAP[key];
    result[mapped ?? key] = value;
  }
  return result;
}

function snakeToCamel(record: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    const mapped = REVERSE_FIELD_MAP[key];
    const camelKey = mapped ?? key;
    // Convert TIMESTAMPTZ strings to ms numbers for IDB compatibility
    if (
      (camelKey === 'createdAt' ||
        camelKey === 'updatedAt' ||
        camelKey === 'deletedAt' ||
        camelKey === 'resolvedAt') &&
      typeof value === 'string'
    ) {
      result[camelKey] = new Date(value).getTime();
    } else {
      result[camelKey] = value;
    }
  }
  return result as Record<string, unknown>;
}

// ============================================================
// Core sync operations
// ============================================================

/**
 * A managed write was fenced because another device advanced the dataset
 * generation. The queue entry that hit this is kept; backgroundSync turns the
 * conflict into a durable conflict marker instead of retrying or dropping it.
 */
class ManagedWriteConflictError extends Error {
  readonly generation: number | null;

  constructor(generation: number | null, message = 'Cloud dataset generation changed during write.') {
    super(message);
    this.name = 'ManagedWriteConflictError';
    this.generation = generation;
  }
}

/**
 * The server row changed since the baseline this client recorded. Retrying
 * cannot fix it: the local mutation must be resolved against the new revision.
 */
class RemoteRevisionChangedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RemoteRevisionChangedError';
  }
}

/**
 * The server has a receipt for this operation id but cannot prove it is the
 * same request (a legacy receipt without a fingerprint, or changed content).
 * Retrying cannot fix it; keep the entry for manual reconciliation.
 */
class ManualRevisionReconciliationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManualRevisionReconciliationError';
  }
}

/**
 * The server rejected the revision protocol or returned a row without a
 * numeric revision. Retrying cannot fix it: the user must refresh/update the
 * app (or the server must apply the required migration) before this work can
 * sync. The queued payload stays on disk.
 */
export class UpgradeRequiredSyncError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UpgradeRequiredSyncError';
  }
}

export interface SyncFailureSummary {
  paused: number;
  blocked: number;
  manual: number;
  ownership: number;
  upgrade: number;
}

export interface SyncStatusOverview extends SyncFailureSummary {
  pending: number;
  recoverableDeletionsCount: number;
  datasetMarkerStatus: DatasetReplacementMarker['status'] | null;
  datasetMarkerError: string | null;
  lastSyncTime: number | null;
}

export interface SyncIssueItem {
  entry: SyncQueueEntry;
  bucket: 'paused' | 'revision' | 'manual' | 'upgrade';
  localSnapshot: Record<string, unknown> | null;
  localRecord: Record<string, unknown> | null;
}

export type CloudComparisonResult =
  | { status: 'found'; record: Record<string, unknown>; updatedAt: number | null }
  | { status: 'deleted'; deletedAt: number | null }
  | { status: 'missing' }
  | { status: 'offline' }
  | { status: 'error' };

function errorCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

function errorStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const record = error as Record<string, unknown>;
  for (const key of ['status', 'statusCode', 'status_code']) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}

function isUpgradeRequiredFailure(error: unknown): boolean {
  const code = errorCode(error);
  if (code === 'PGRST202' || code === '42501') return true;
  if (errorStatus(error) === 403) return true;
  return /does not serve store/i.test(errorMessage(error));
}

function samePersistedValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((value, index) => samePersistedValue(value, right[index]));
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftEntries = Object.entries(leftRecord).filter(([, value]) => value !== undefined);
  const rightKeys = Object.keys(rightRecord).filter(
    (key) => rightRecord[key] !== undefined,
  );
  if (leftEntries.length !== rightKeys.length) return false;
  return leftEntries.every(
    ([key, value]) =>
      Object.hasOwn(rightRecord, key) &&
      rightRecord[key] !== undefined &&
      samePersistedValue(value, rightRecord[key]),
  );
}

/**
 * Fields the server owns. They are never part of a business payload and never
 * part of the acknowledgement comparison: a pulled row carries them, and a
 * comparison that included them would report a false conflict.
 */
const SERVER_METADATA_FIELDS = ['revision', 'user_id', 'dataset_generation'] as const;

function withoutServerMetadata(payload: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...payload };
  for (const field of SERVER_METADATA_FIELDS) delete copy[field];
  return copy;
}

/**
 * True when the persisted row carries every intended business value. A missing
 * expected field fails: "the server stored something else" must never read as
 * success.
 */
function persistedMatchesIntended(
  row: Record<string, unknown>,
  intended: Record<string, unknown>,
): boolean {
  return Object.entries(intended).every(([key, value]) => {
    if (value === undefined) return true;
    if (!Object.hasOwn(row, key)) return false;
    return samePersistedValue(row[key], value);
  });
}

/** The compare-and-set token a server row currently carries. */
function rowRevision(row: Record<string, unknown>): string | null {
  return ((row.updated_at as string | undefined) ??
    (row.created_at as string | undefined) ??
    null);
}

function rowRevisionNumber(row: Record<string, unknown>): number | null {
  return typeof row.revision === 'number' && Number.isFinite(row.revision)
    ? row.revision
    : null;
}

async function fetchRemoteRow(
  tableName: string,
  recordId: string,
  userId: string,
): Promise<Record<string, unknown> | undefined> {
  const { data, error } = await supabase!
    .from(tableName)
    .select('*')
    .eq('id', recordId)
    .eq('user_id', userId);
  if (error) throw error;
  return data?.[0];
}


/**
 * Stores served by the transactional revision RPC (migration 009). Everything
 * else keeps its existing path, including the managed generation fence.
 */
const REVISION_PROTOCOL_STORES: Record<string, true> = {
  [STORES.STOCKS]: true,
  [STORES.STOCK_TRANSACTIONS]: true,
  [STORES.DIVIDENDS]: true,
  [STORES.BALANCE_SNAPSHOTS]: true,
  [STORES.PAYOUT_PLANS]: true,
  [STORES.INSTALLMENT_BILLS]: true,
  [STORES.TRANSACTION_TEMPLATES]: true,
  [STORES.OCCURRENCE_RESOLUTIONS]: true,
};

type RevisionProtocolState = 'unknown' | 'available' | 'absent';
let revisionProtocolState: RevisionProtocolState = 'unknown';

interface RevisionWriteResponse {
  status: 'applied' | 'replayed' | 'conflict' | 'manual_reconciliation';
  revision: number | null;
  reason: string | null;
}

function readRevisionWriteResponse(value: unknown): RevisionWriteResponse | null {
  if (typeof value !== 'object' || value === null) return null;
  const { status, revision, reason } = value as {
    status?: unknown; revision?: unknown; reason?: unknown;
  };
  if (status !== 'applied' && status !== 'replayed' && status !== 'conflict' &&
    status !== 'manual_reconciliation') return null;
  return {
    status,
    revision: typeof revision === 'number' && Number.isFinite(revision) ? revision : null,
    reason: typeof reason === 'string' ? reason : null,
  };
}

/**
 * Try the transactional revision write. Capability absence (`PGRST202`),
 * permission rejection (`42501`/HTTP 403), or an unsupported store throws
 * `UpgradeRequiredSyncError` so the entry blocks as `upgrade`; there is no
 * silent direct PostgREST DML fallback. Other errors propagate for retry.
 */
/** Test seam: forget the capability-probe result. */
export function resetRevisionProtocolState(): void {
  revisionProtocolState = 'unknown';
}

interface RevisionWriteOutcome {
  handled: boolean;
  revision: number | null;
}

async function tryRevisionWrite(
  entry: { id: string; storeName: string; recordId: string; operation: string },
  userId: string,
  expectedRevision: number,
  record: Record<string, unknown> | null,
): Promise<RevisionWriteOutcome> {
  if (revisionProtocolState === 'absent') {
    throw new UpgradeRequiredSyncError(
      'The revision sync service is unavailable. Refresh or update the app before syncing again.',
    );
  }
  const tableName = storeNameToTable(entry.storeName);
  const { data, error } = await supabase!.rpc('apply_revision_write', {
    p_store: tableName,
    p_operation: entry.operation,
    p_record_id: entry.recordId,
    p_expected_revision: expectedRevision,
    p_record: record,
    p_operation_id: entry.id,
  });
  if (error) {
    if (isUpgradeRequiredFailure(error)) {
      if (errorCode(error) === 'PGRST202') revisionProtocolState = 'absent';
      throw new UpgradeRequiredSyncError(
        errorCode(error) === 'PGRST202'
          ? 'The revision sync service is unavailable. Refresh or update the app before syncing again.'
          : 'The server rejected this change. Refresh or update the app before syncing again.',
      );
    }
    throw error;
  }
  revisionProtocolState = 'available';
  const response = readRevisionWriteResponse(data);
  if (!response) throw new Error('Revision write returned an unexpected response.');
  if (response.status === 'manual_reconciliation') {
    throw new ManualRevisionReconciliationError(
      response.reason === 'legacy_receipt'
        ? 'This upload predates revision receipt fingerprints; reconcile it manually.'
        : 'This operation id was already used with different content; reconcile this upload manually.',
    );
  }
  if (response.status === 'conflict') {
    if (entry.operation === 'create') {
      if (response.revision === null) {
        throw new ManualRevisionReconciliationError(
          'This record id is already used outside this account; reconcile or discard the local create manually.',
        );
      }
      const remote = await fetchRemoteRow(tableName, entry.recordId, userId);
      if (remote?.deleted_at) {
        throw new ManualRevisionReconciliationError(
          'The cloud row for this record id is deleted; reconcile or discard the local create manually.',
        );
      }
      if (remote && record &&
          persistedMatchesIntended(remote, withoutServerMetadata(record))) {
        const remoteRevision = rowRevisionNumber(remote);
        if (remoteRevision === null) {
          throw new UpgradeRequiredSyncError(
            'The cloud returned a row without a numeric revision. Refresh or update the app before syncing again.',
          );
        }
        // The create already exists with exactly the intended business values.
        return { handled: true, revision: remoteRevision };
      }
    }
    throw new RemoteRevisionChangedError(
      'Server revision conflict; the queued edit needs reconciliation.',
    );
  }
  if (response.revision === null) {
    throw new UpgradeRequiredSyncError(
      'The cloud did not return a numeric revision. Refresh or update the app before syncing again.',
    );
  }
  return { handled: true, revision: response.revision };
}

function assertManagedWriteApplied(data: unknown, action: 'write' | 'delete'): void {
  const response = readManagedWriteResponse(data);
  if (response?.status === 'conflict') {
    throw new ManagedWriteConflictError(response.generation);
  }
  if (response?.status !== 'applied') {
    throw new Error(`Cloud dataset generation changed during ${action}.`);
  }
}

class StaleSyncCycleError extends Error {}

async function requireAppliedGeneration(userId: string, generation: number): Promise<void> {
  const current = await getDatasetReplacementMarker(userId);
  if (!current || current.status !== 'applied' || current.generation !== generation) {
    throw new StaleSyncCycleError('Local dataset changed during sync.');
  }
}

/**
 * Process the local sync queue — push pending changes to Supabase.
 * Skips if offline or Supabase is not configured.
 *
 * A managed entry stamped below the active generation is a post-snapshot edit
 * from a tab whose in-memory generation is stale. It raises a managed conflict
 * before any write or pull so the queue and local rows are preserved for
 * explicit resolution instead of being dropped as superseded.
 *
 * enqueueSyncEntry() is in idb.ts (called after each local CRUD).
 */
export async function processSyncQueue(generation: number): Promise<void> {
  if (!navigator.onLine || !supabase) return;

  // Clear previous failure count — we're retrying now
  try { localStorage.removeItem('sync_failed_count'); } catch { /* ignore */ }

  // Resolve current user — bail if no session
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  await requireAppliedGeneration(user.id, generation);
  const db = await getDB();

  // Read — single read-only transaction  (ponytail: getAllFromIndex preserves FIFO order from the index)
  let allEntries = await db.getAllFromIndex(STORES.SYNC_QUEUE, 'byTimestamp');
  if (allEntries.length === 0) return;

  // Work written before the cache had an owner can be claimed only when the
  // verified marker already names this account. Entries stamped for another
  // account are never reassigned.
  let cacheOwner: string | null = null;
  try {
    cacheOwner = localStorage.getItem(LAST_USER_STORAGE_KEY);
  } catch { /* unavailable */ }
  if (cacheOwner === user.id) {
    const adopted = await adoptUnownedQueueEntries(user.id);
    if (adopted > 0) {
      allEntries = await db.getAllFromIndex(STORES.SYNC_QUEUE, 'byTimestamp');
    }
  }

  // A replacement transaction clears managed entries atomically, so an
  // older-generation entry that still exists was enqueued afterwards by a tab
  // whose in-memory generation is stale. It is a post-snapshot edit, not a
  // superseded write, so preserve it and let explicit resolution decide.
  if (
    allEntries.some(
      (entry) =>
        isManagedStore(entry.storeName) && (entry.datasetGeneration ?? 0) !== generation
    )
  ) {
    throw new ManagedWriteConflictError(generation);
  }

  // ── 2. Process — network calls OUTSIDE any IndexedDB transaction ──
  // Collect write operations to apply in a fresh transaction below.
  // IndexedDB transactions auto-commit when control returns to the event loop,
  // so we cannot hold one open across an await boundary.
  const drops: Array<{
    id: string;
    storeName: string;
    recordId: string;
    operation: string;
    revision: number | null;
    baselineRevision?: string | null;
  }> = [];
  const retries: Array<typeof allEntries[number]> = [];
  let conflict: ManagedWriteConflictError | null = null;
  let managedFailure: unknown = null;
  const appliedRevisions = new Map<string, number>();
  const blockedRecords = new Set<string>();

  const incrementFailedCount = () => {
    try {
      const prev = parseInt(localStorage.getItem('sync_failed_count') ?? '0', 10);
      localStorage.setItem('sync_failed_count', String(prev + 1));
    } catch { /* localStorage unavailable */ }
  };

  for (const entry of allEntries) {
    const recordKey = `${entry.storeName}:${entry.recordId}`;
    // Paused work waits for an explicit retry; revision/manual/upgrade blocks
    // wait for an explicit resolution or app refresh. None is attempted or
    // dropped automatically.
    if (entry.state === 'paused') {
      blockedRecords.add(recordKey);
      continue;
    }
    if (entry.state === 'blocked' &&
      (entry.blockReason === 'revision' ||
        entry.blockReason === 'manual' ||
        entry.blockReason === 'upgrade')) {
      blockedRecords.add(recordKey);
      continue;
    }

    // Ownership must be provable. Unstamped work is claimed only through the
    // marker-matched adoption above; anything still unowned or stamped for
    // another account is blocked in place, never replayed under this one.
    if (!entry.ownerId || entry.ownerId !== user.id) {
      blockedRecords.add(recordKey);
      if (entry.state !== 'blocked') {
        await db.put(STORES.SYNC_QUEUE, {
          ...entry,
          state: 'blocked',
          blockReason: 'ownership',
          lastError: entry.ownerId
            ? 'Queued work belongs to a different account'
            : 'Queued work has no proven owner',
        });
        incrementFailedCount();
      }
      continue;
    }

    if (blockedRecords.has(recordKey)) continue;

    const persistExpectedRevision = async (expected: number) => {
      if (entry.expectedRevision !== undefined) return;
      const current = await db.get(STORES.SYNC_QUEUE, entry.id);
      if (!current) {
        throw new StaleSyncCycleError('Queue entry changed during sync.');
      }
      await db.put(STORES.SYNC_QUEUE, { ...entry, expectedRevision: expected });
      entry.expectedRevision = expected;
    };

    try {
      const tableName = storeNameToTable(entry.storeName);
      const managed = isManagedStore(entry.storeName);
      await requireAppliedGeneration(user.id, generation);
      let appliedRevision: number | null = null;
      let appliedBaseline: string | null | undefined;
      let satisfiedDrop = false;

      switch (entry.operation) {
        case 'create':
        case 'update': {
          // Stamp user_id and the dataset generation on outgoing payload before transform
          const payload: Record<string, unknown> = {
            ...(entry.payload as Record<string, unknown>),
            userId: user.id,
          };
          if (managed) {
            payload.dataset_generation = generation;
            if (entry.storeName !== STORES.CASH_DENOMINATIONS &&
              typeof payload.updatedAt !== 'number') payload.updatedAt = Date.now();
          }
          // Cast dates from ms-number to ISO string for Postgres
          const remotePayload = preparePayloadForRemote(payload);
          if (managed) {
            const { data, error } = await supabase.rpc('apply_managed_write', {
              p_generation: generation,
              p_store: tableName,
              p_operation: entry.operation,
              p_record_id: entry.recordId,
              p_record: remotePayload,
            });
            if (error) throw error;
            assertManagedWriteApplied(data, 'write');
            const { data: persisted, error: readError } = await supabase.from(tableName)
              .select('*').eq('user_id', user.id).eq('id', entry.recordId);
            if (readError) throw readError;
            const row = persisted?.find((record) => record.id === entry.recordId);
            if (!row || row.deleted_at ||
              (entry.storeName !== STORES.CASH_DENOMINATIONS &&
                new Date(row.updated_at).getTime() !== new Date(remotePayload.updated_at as string).getTime()) ||
              Object.entries(remotePayload).some(([key, value]) =>
                key !== 'created_at' && key !== 'updated_at' && value !== undefined &&
                Object.hasOwn(row, key) &&
                !samePersistedValue(row[key], value))) {
              throw new ManagedWriteConflictError(
                generation, 'Managed write was not persisted; local edit remains queued.'
              );
            }
          } else {
            // Non-managed stores write only through the transactional revision
            // RPC. There is no silent direct PostgREST DML fallback: a server
            // without the RPC (or rejecting the write) blocks as upgrade-required.
            if (!REVISION_PROTOCOL_STORES[entry.storeName]) {
              throw new UpgradeRequiredSyncError(
                'This record type requires a newer sync protocol. Refresh or update the app before syncing again.',
              );
            }
            const intended = withoutServerMetadata(remotePayload);
            const revisionKey = `${entry.storeName}:${entry.recordId}`;
            let expected: number | null | undefined;

            if (entry.operation === 'create') {
              expected = entry.expectedRevision ?? 0;
            } else {
              expected =
                entry.expectedRevision ??
                appliedRevisions.get(revisionKey) ??
                (await getSyncBaseline(entry.storeName, entry.recordId))?.revision;
              if (typeof expected !== 'number') {
                // Missing local numeric revision: read-only SELECT only. Never
                // direct DML. Resolve safely: satisfied, backfill, manual,
                // revision, or upgrade when the remote row lacks a revision.
                const remote = await fetchRemoteRow(tableName, entry.recordId, user.id);
                if (!remote || remote.deleted_at) {
                  throw new ManualRevisionReconciliationError(
                    'Cloud row is deleted; reconcile or discard this local edit manually.',
                  );
                }
                if (persistedMatchesIntended(remote, intended)) {
                  // The server already holds exactly the intended business values.
                  const matchedRevision = rowRevisionNumber(remote);
                  if (matchedRevision !== null) {
                    appliedRevisions.set(revisionKey, matchedRevision);
                  }
                  drops.push({
                    id: entry.id,
                    storeName: entry.storeName,
                    recordId: entry.recordId,
                    operation: entry.operation,
                    revision: matchedRevision,
                    baselineRevision: rowRevision(remote),
                  });
                  satisfiedDrop = true;
                  break;
                }
                const remoteRevision = rowRevisionNumber(remote);
                if (remoteRevision === null) {
                  throw new UpgradeRequiredSyncError(
                    'The cloud row has no numeric revision. Refresh or update the app before syncing again.',
                  );
                }
                const baseline = await getSyncBaseline(entry.storeName, entry.recordId);
                if (
                  baseline?.baselineRevision &&
                  baseline.baselineRevision === rowRevision(remote) &&
                  !entry.requiresRevisionRpc
                ) {
                  await putSyncBaseline(
                    entry.storeName,
                    entry.recordId,
                    user.id,
                    rowRevision(remote),
                    remoteRevision,
                  );
                  expected = remoteRevision;
                  appliedBaseline = rowRevision(remote);
                } else if (entry.requiresRevisionRpc) {
                  throw new ManualRevisionReconciliationError(
                    'This resolved edit cannot be verified without a numeric revision; reconcile or discard it manually.',
                  );
                } else {
                  throw new RemoteRevisionChangedError(
                    'Remote row changed since the recorded baseline; the queued edit needs reconciliation.',
                  );
                }
              }
            }

            if (typeof expected !== 'number') {
              throw new ManualRevisionReconciliationError(
                'The revision RPC cannot be used because no numeric revision is available; reconcile or discard this resolved update manually.',
              );
            }
            await persistExpectedRevision(expected);
            const outcome = await tryRevisionWrite(
              entry,
              user.id,
              expected,
              remotePayload,
            );
            if (!outcome.handled) {
              throw new UpgradeRequiredSyncError(
                'The revision sync service is unavailable. Refresh or update the app before syncing again.',
              );
            }
            appliedRevision = outcome.revision;
            if (typeof outcome.revision === 'number') {
              appliedRevisions.set(revisionKey, outcome.revision);
            }
          }
          break;
        }
        case 'delete': {
          if (managed) {
            const { data, error } = await supabase.rpc('apply_managed_write', {
              p_generation: generation,
              p_store: tableName,
              p_operation: 'delete',
              p_record_id: entry.recordId,
              p_record: null,
            });
            if (error) throw error;
            assertManagedWriteApplied(data, 'delete');
          } else {
            if (!REVISION_PROTOCOL_STORES[entry.storeName]) {
              throw new UpgradeRequiredSyncError(
                'This record type requires a newer sync protocol. Refresh or update the app before syncing again.',
              );
            }
            const revisionKey = `${entry.storeName}:${entry.recordId}`;
            let expected: number | null | undefined =
              entry.expectedRevision ??
              appliedRevisions.get(revisionKey) ??
              (await getSyncBaseline(entry.storeName, entry.recordId))?.revision;

            if (typeof expected !== 'number') {
              const remote = await fetchRemoteRow(tableName, entry.recordId, user.id);
              if (!remote || remote.deleted_at) {
                // Already satisfied locally: drop the delete and its snapshot.
                drops.push({
                  id: entry.id,
                  storeName: entry.storeName,
                  recordId: entry.recordId,
                  operation: entry.operation,
                  revision: null,
                });
                satisfiedDrop = true;
                break;
              }
              const remoteRevision = rowRevisionNumber(remote);
              if (remoteRevision === null) {
                throw new UpgradeRequiredSyncError(
                  'The cloud row has no numeric revision. Refresh or update the app before syncing again.',
                );
              }
              const baseline = await getSyncBaseline(entry.storeName, entry.recordId);
              if (
                baseline?.baselineRevision &&
                baseline.baselineRevision === rowRevision(remote)
              ) {
                await putSyncBaseline(
                  entry.storeName,
                  entry.recordId,
                  user.id,
                  rowRevision(remote),
                  remoteRevision,
                );
                expected = remoteRevision;
                appliedBaseline = rowRevision(remote);
              } else {
                throw new RemoteRevisionChangedError(
                  'No recorded baseline for this delete; it needs reconciliation.',
                );
              }
            }
            await persistExpectedRevision(expected);
            const outcome = await tryRevisionWrite(entry, user.id, expected, null);
            if (!outcome.handled) {
              throw new UpgradeRequiredSyncError(
                'The revision sync service is unavailable. Refresh or update the app before syncing again.',
              );
            }
            appliedRevision = outcome.revision;
            if (typeof outcome.revision === 'number') {
              appliedRevisions.set(revisionKey, outcome.revision);
            }
          }
          break;
        }
      }

      if (satisfiedDrop) continue;

      // Success — drop from the queue and persist any revision in the same
      // final transaction so an interrupted cleanup retries the same request.
      drops.push({
        id: entry.id,
        storeName: entry.storeName,
        recordId: entry.recordId,
        operation: entry.operation,
        revision: appliedRevision,
        ...(appliedBaseline !== undefined ? { baselineRevision: appliedBaseline } : {}),
      });
    } catch (err) {
      if (err instanceof StaleSyncCycleError) throw err;
      if (err instanceof UpgradeRequiredSyncError) {
        blockedRecords.add(recordKey);
        retries.push({ ...entry, state: 'blocked', blockReason: 'upgrade', lastError: err.message });
        incrementFailedCount();
        continue;
      }
      if (err instanceof ManualRevisionReconciliationError) {
        // Never fall back to a direct write or drop the payload: the operation
        // id is already tied to content the server cannot verify or match.
        blockedRecords.add(recordKey);
        retries.push({ ...entry, state: 'blocked', blockReason: 'manual', lastError: err.message });
        incrementFailedCount();
        continue;
      }
      if (err instanceof RemoteRevisionChangedError) {
        // Not retryable: the local mutation needs reconciling with the row the
        // server now holds. Keep it, blocked, with its payload.
        blockedRecords.add(recordKey);
        retries.push({ ...entry, state: 'blocked', blockReason: 'revision', lastError: err.message });
        incrementFailedCount();
        continue;
      }
      if (err instanceof ManagedWriteConflictError) {
        conflict = err;
        break;
      }
      if (isManagedStore(entry.storeName)) {
        managedFailure = err;
        break;
      }
      if (isUpgradeRequiredFailure(err)) {
        blockedRecords.add(recordKey);
        retries.push({
          ...entry,
          state: 'blocked',
          blockReason: 'upgrade',
          lastError: errorMessage(err),
        });
        incrementFailedCount();
        continue;
      }
      blockedRecords.add(recordKey);
      console.warn('[Sync] Failed to sync entry, retrying later:', entry.id, err);
      entry.retryCount++;
      entry.lastError = errorMessage(err);
      if (entry.retryCount >= 5) {
        // Never delete work because it failed: pause it with its payload so the
        // user can retry or export it.
        console.warn('[Sync] Pausing queue entry after 5 failed attempts:', entry.id);
        retries.push({ ...entry, state: 'paused' });
        incrementFailedCount();
      } else {
        retries.push(entry);
      }
    }
  }

  // ── 3. Write — fresh readwrite transaction (no network calls) ──
  const tx = db.transaction(
    [STORES.SYNC_QUEUE, STORES.DATASET_MARKERS, STORES.SYNC_META, STORES.SYNC_DELETIONS],
    'readwrite',
  );
  const currentMarker = await tx.objectStore(STORES.DATASET_MARKERS).get(user.id);
  if (!currentMarker || currentMarker.status !== 'applied' || currentMarker.generation !== generation) {
    await tx.done;
    throw new StaleSyncCycleError('Local dataset changed during sync.');
  }
  const queue = tx.objectStore(STORES.SYNC_QUEUE);
  const meta = tx.objectStore(STORES.SYNC_META);
  const deletions = tx.objectStore(STORES.SYNC_DELETIONS);
  for (const drop of drops) {
    await queue.delete(drop.id);
    if (drop.operation === 'delete') {
      await deletions.delete(`local-delete:${drop.id}`);
    }
    if (drop.revision !== null || drop.baselineRevision !== undefined) {
      const entry: SyncMetaEntry = {
        id: `${drop.storeName}:${drop.recordId}`,
        storeName: drop.storeName,
        recordId: drop.recordId,
        ownerId: user.id,
        baselineRevision: drop.baselineRevision ?? null,
        revision: drop.revision,
        updatedAt: Date.now(),
      };
      await meta.put(entry);
    }
  }
  for (const entry of retries) {
    // A dataset replacement may have deleted this entry while the network
    // call was in flight. Only re-put entries that still exist.
    const current = await queue.get(entry.id);
    if (current) await queue.put(entry);
  }
  await tx.done;

  if (conflict) throw conflict;
  if (managedFailure) throw managedFailure;
}

/**
 * Pull all remote records for a store and merge into local IDB.
 *
 * Merge logic (per-record):
 *   - Remote deleted_at set → remove from local IDB (ghost-record prevention)
 *   - Remote updated_at > local updatedAt → take remote (LWW)
 *   - Otherwise → keep local
 *   - Records only in remote (new) → add locally
 *   - Records only in local → keep locally (not yet synced)
 */
export async function pullStore(
  storeName: string,
  userId: string,
  generation: number
): Promise<boolean> {
  if (!supabase) return false;

  const tableName = storeNameToTable(storeName);
  const { data: remoteRecords, error } = await supabase
    .from(tableName)
    .select('*')
    .eq('user_id', userId);

  if (error) {
    console.error(`[Sync] Failed to pull ${storeName}:`, error);
    return false;
  }

  if (!remoteRecords || remoteRecords.length === 0) return true;

  const managed = isManagedStore(storeName);
  const isStale = (record: Record<string, unknown>): boolean => {
    if (!managed) return false;
    const remoteGeneration = Number(record.dataset_generation ?? 0);
    return Number.isFinite(remoteGeneration) && remoteGeneration < generation;
  };

  const db = await getDB();
  const tx = db.transaction(
    managed
      ? [storeName, STORES.DATASET_MARKERS, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS, STORES.SYNC_META]
      : [storeName, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS, STORES.SYNC_META],
    'readwrite',
  );
  if (managed) {
    const current = await tx.objectStore(STORES.DATASET_MARKERS).get(userId);
    if (!current || current.status !== 'applied' || current.generation !== generation) {
      await tx.done;
      throw new StaleSyncCycleError('Local dataset changed during pull.');
    }
  }
  // Every store's pending work is preserved, managed or not: a queued row is
  // newer than whatever the pull would write over it.
  const pendingIds = new Set(
    (await tx.objectStore(STORES.SYNC_QUEUE).getAll())
      .filter((entry) => entry.storeName === storeName)
      .map((entry) => entry.recordId),
  );
  const localStore = tx.objectStore(storeName);
  const localRecords = await localStore.getAll();

  const remoteMap = new Map<string, Record<string, unknown>>();
  for (const r of remoteRecords) {
    remoteMap.set(r.id as string, r);
  }

  const toWrite: Record<string, unknown>[] = [];
  const toDeleteIds: string[] = [];

  for (const local of localRecords) {
    const remote = remoteMap.get(local.id as string);
    if (pendingIds.has(local.id as string) || !remote) {
      // Local-only — may not yet be synced. Keep it.
      toWrite.push(local as unknown as Record<string, unknown>);
    } else if (remote.deleted_at || isStale(remote)) {
      // Remote soft-deleted, or the row belongs to a superseded dataset generation.
      toDeleteIds.push(local.id as string);
    } else if (storeName === STORES.CASH_DENOMINATIONS) {
      // Cash denominations have no updated_at column, so LWW timestamps are
      // NaN. Adopt a remote account scope onto an unresolved local row only
      // when the local row has no pending queued entry (handled above);
      // preserve local non-null scopes and all other local fields.
      const localRow = local as unknown as Record<string, unknown>;
      const localAccountId = localRow.accountId;
      const remoteAccountId =
        typeof remote.account_id === 'string' && remote.account_id.length > 0
          ? remote.account_id
          : null;
      if (
        (localAccountId === null || localAccountId === undefined || localAccountId === '') &&
        remoteAccountId
      ) {
        toWrite.push({ ...localRow, accountId: remoteAccountId });
      } else {
        toWrite.push(localRow);
      }
    } else {
      const localUpdated = (local as Record<string, unknown>).updatedAt as number;
      const remoteUpdated = new Date(remote.updated_at as string).getTime();
      if (remoteUpdated > localUpdated) {
        toWrite.push(remoteToLocalRecord(storeName, remote));
      } else {
        // Local is same or newer — keep local
        toWrite.push(local as unknown as Record<string, unknown>);
      }
    }
    remoteMap.delete(local.id as string);
  }

  // Remaining in remoteMap are new remote-only records (skip deleted and stale)
  for (const [, remote] of remoteMap.entries()) {
    if (!pendingIds.has(remote.id as string) && !remote.deleted_at && !isStale(remote)) {
      toWrite.push(remoteToLocalRecord(storeName, remote));
    }
  }

  const cacheBelongsToUser = localStorage.getItem('lastUserId') === userId;
  if (!cacheBelongsToUser) {
    await tx.done;
    return false;
  }

  // Apply: archive purged rows, delete them, write merged
  const deletionStore = tx.objectStore(STORES.SYNC_DELETIONS);
  const localById = new Map(localRecords.map((record) => [String(record.id), record]));
  for (const id of toDeleteIds) {
    const record = localById.get(id);
    const remote = remoteRecords.find((row) => row.id === id);
    if (record) {
      // The local copy is the only remaining evidence of this record. Keep a
      // recoverable snapshot rather than deleting it irreversibly.
      await deletionStore.put({
        id: `remote-delete:${storeName}:${id}:${Date.now()}`,
        storeName,
        recordId: id,
        payload: record,
        deletedAt: Date.now(),
        reason: remote?.deleted_at ? 'remote-tombstone' : 'stale-dataset-generation',
        remoteDeletedAt: (remote?.deleted_at as string) ?? null,
        ownerId: userId,
      });
    }
    await localStore.delete(id);
  }
  for (const record of toWrite) {
    await localStore.put(record);
  }

  // Baselines belong to the same transaction as the merge: a crash must not
  // leave rows updated with stale tokens. Rows with queued local work keep the
  // baseline they already had, so their CAS still fails if the cloud moved.
  if (cacheBelongsToUser) {
    const metaStore = tx.objectStore(STORES.SYNC_META);
    for (const remote of remoteRecords) {
      const id = String(remote.id ?? '');
      if (!id || remote.deleted_at || isStale(remote) || pendingIds.has(id)) continue;
      await metaStore.put({
        id: `${storeName}:${id}`,
        storeName,
        recordId: id,
        ownerId: userId,
        baselineRevision: rowRevision(remote),
        revision: typeof remote.revision === 'number' ? remote.revision : null,
        updatedAt: Date.now(),
      });
    }
  }

  await tx.done;
  return true;
}

// ============================================================
// Dataset replacement
// ============================================================

interface ReplaceDatasetResponse {
  status: 'applied' | 'conflict';
  generation: number;
}

function readReplaceDatasetResponse(value: unknown): ReplaceDatasetResponse | null {
  if (typeof value !== 'object' || value === null) return null;
  if (!('status' in value) || !('generation' in value)) return null;
  const { status, generation } = value;
  if (status !== 'applied' && status !== 'conflict') return null;
  if (typeof generation !== 'number' || !Number.isFinite(generation)) return null;
  return { status, generation };
}

function readRemoteGeneration(value: unknown): number | null {
  if (typeof value !== 'object' || value === null || !('generation' in value)) return null;
  const generation = value.generation;
  if (typeof generation !== 'number' || !Number.isFinite(generation)) return 0;
  return generation;
}

interface ManagedWriteResponse {
  status: 'applied' | 'conflict';
  generation: number | null;
}

function readManagedWriteResponse(value: unknown): ManagedWriteResponse | null {
  if (typeof value !== 'object' || value === null || !('status' in value)) return null;
  const status = value.status;
  if (status !== 'applied' && status !== 'conflict') return null;
  const rawGeneration = 'generation' in value ? value.generation : null;
  const generation =
    typeof rawGeneration === 'number' && Number.isFinite(rawGeneration) ? rawGeneration : null;
  return { status, generation };
}

function toRemoteManagedRecord<T extends object>(
  record: T,
  userId: string,
  generation: number
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) payload[key] = value;
  payload.userId = userId;
  payload.dataset_generation = generation;
  return preparePayloadForRemote(payload);
}

/**
 * Read the current remote dataset generation. Returns null when the lookup
 * fails, so the caller can leave local data and the queue untouched.
 */
export async function fetchRemoteGeneration(userId: string): Promise<number | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('dataset_generations')
    .select('generation')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    console.error('[Sync] Failed to read dataset generation:', error);
    return null;
  }
  if (data === null) return 0;
  return readRemoteGeneration(data);
}

async function adoptLocalReplacementMarker(userId: string): Promise<void> {
  if (userId === LOCAL_DATASET_OWNER) return;

  const db = await getDB();
  const tx = db.transaction(STORES.DATASET_MARKERS, 'readwrite');
  const markers = tx.objectStore(STORES.DATASET_MARKERS);

  const existing = await markers.get(userId);
  const local = existing ? null : await markers.get(LOCAL_DATASET_OWNER);
  if (existing || !local || local.status === 'applied') {
    await tx.done;
    return;
  }

  await markers.put({ ...local, userId, updatedAt: Date.now() });
  await markers.delete(LOCAL_DATASET_OWNER);
  await tx.done;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) return null;
  return Object.fromEntries(Object.entries(value));
}

/**
 * True when the current applied marker still represents the marker a
 * reconciliation started from. Any replacement, import, or resolution in the
 * meantime produces a different identity and must win.
 */
function isSameAppliedMarker(
  current: DatasetReplacementMarker | null,
  expected: DatasetReplacementMarker
): current is DatasetReplacementMarker {
  return (
    current !== null &&
    current.userId === expected.userId &&
    current.status === 'applied' &&
    current.generation === expected.generation &&
    current.snapshotId === expected.snapshotId
  );
}

/** True when the current marker is the exact marker an RPC attempt started from. */
function isSameReplacementMarker(
  current: DatasetReplacementMarker | null,
  expected: DatasetReplacementMarker
): current is DatasetReplacementMarker {
  return (
    current !== null &&
    current.userId === expected.userId &&
    current.snapshotId === expected.snapshotId &&
    current.generation === expected.generation &&
    current.status === expected.status
  );
}

interface ReplacementCommit {
  marker: DatasetReplacementMarker | null;
  committed: boolean;
}

/**
 * Commit an RPC outcome only if the marker is still the one the attempt read.
 * A newer import may have committed its own marker while the RPC was in flight;
 * in that case the newer marker and its snapshot win and nothing is written.
 */
async function commitReplacementMarker(
  expected: DatasetReplacementMarker,
  next: DatasetReplacementMarker
): Promise<ReplacementCommit> {
  const db = await getDB();
  let replayTime = 0;
  if (next.status === 'applied' && expected.status !== 'applied') {
    for (const store of MANAGED_STORES) {
      for (const row of await fetchAllRemoteRows(storeNameToTable(store), expected.userId)) {
        replayTime = Math.max(replayTime, new Date(row.updated_at as string).getTime() || 0);
      }
    }
  }
  const tx = db.transaction([STORES.DATASET_MARKERS, STORES.SYNC_QUEUE], 'readwrite');
  const markers = tx.objectStore(STORES.DATASET_MARKERS);
  const current = (await markers.get(expected.userId)) ?? null;
  if (!isSameReplacementMarker(current, expected)) {
    await tx.done;
    return { marker: current, committed: false };
  }
  if (next.status === 'applied' && expected.status !== 'applied') {
    const queue = tx.objectStore(STORES.SYNC_QUEUE);
    const entries = await queue.index('byTimestamp').getAll();
    for (const entry of entries) {
      const payload = asRecord(entry.payload);
      if (!isManagedStore(entry.storeName) || entry.storeName === STORES.CASH_DENOMINATIONS || !payload) continue;
      replayTime = Math.max(replayTime + 1, Number(payload.updatedAt) || 0);
      await queue.put({ ...entry, payload: { ...payload, updatedAt: replayTime } });
    }
  }
  await markers.put(next);
  await tx.done;
  return { marker: next, committed: true };
}

async function fetchAllRemoteRows(
  table: string,
  userId: string
): Promise<Record<string, unknown>[]> {
  if (!supabase) throw new Error('Supabase is not configured.');

  const pageSize = 1000;
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .eq('user_id', userId)
      .order('id')
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;

    for (const value of data) {
      const record = asRecord(value);
      if (record) rows.push(record);
    }
    if (data.length < pageSize) break;
  }
  return rows;
}

async function reconcileManagedSnapshot(
  userId: string,
  marker: DatasetReplacementMarker,
  generation: number
): Promise<DatasetReplacementMarker> {
  const remote = new Map<string, Record<string, unknown>[]>();
  for (const storeName of MANAGED_STORES) {
    const rows = await fetchAllRemoteRows(storeNameToTable(storeName), userId);
    remote.set(
      storeName,
      rows.filter(
        (row) => !row.deleted_at && Number(row.dataset_generation ?? 0) >= generation
      )
    );
  }

  const db = await getDB();
  const tx = db.transaction(
    [...MANAGED_STORES, STORES.SYNC_QUEUE, STORES.DATASET_MARKERS],
    'readwrite'
  );
  const markers = tx.objectStore(STORES.DATASET_MARKERS);
  const currentMarker = (await markers.get(userId)) ?? null;

  // A concurrent import or replacement committed its own marker while the
  // remote pages were fetched. Preserve its stores, queue, and marker; the new
  // pending/conflict state is what backgroundSync must act on next.
  if (!isSameAppliedMarker(currentMarker, marker)) {
    await tx.done;
    return currentMarker ?? marker;
  }

  const queued = await tx.objectStore(STORES.SYNC_QUEUE).getAll();

  if (queued.some((entry) => isManagedStore(entry.storeName))) {
    const [accounts, categories, transactions, cashDenominations, payouts, budgetTargets] =
      await Promise.all([
        tx.objectStore(STORES.ACCOUNTS).getAll(),
        tx.objectStore(STORES.CATEGORIES).getAll(),
        tx.objectStore(STORES.TRANSACTIONS).getAll(),
        tx.objectStore(STORES.CASH_DENOMINATIONS).getAll(),
        tx.objectStore(STORES.PAYOUTS).getAll(),
        tx.objectStore(STORES.BUDGET_TARGETS).getAll(),
      ]);
    const conflicted: DatasetReplacementMarker = {
      ...currentMarker,
      status: 'conflict',
      remoteGeneration: generation,
      snapshot: { accounts, categories, transactions, cashDenominations, payouts, budgetTargets },
      snapshotId: crypto.randomUUID(),
      lastError: 'Another device replaced your cloud data with a newer import. Local managed edits are waiting.',
      updatedAt: Date.now(),
    };
    await markers.put(conflicted);
    await tx.done;
    return conflicted;
  }

  for (const storeName of MANAGED_STORES) {
    const store = tx.objectStore(storeName);
    await store.clear();
    for (const row of remote.get(storeName) ?? []) {
      await store.put(remoteToLocalRecord(storeName, row) as never);
    }
  }

  const updated: DatasetReplacementMarker = {
    ...currentMarker,
    status: 'applied',
    generation,
    snapshot: null,
    remoteGeneration: null,
    lastError: null,
    updatedAt: Date.now(),
  };
  await markers.put(updated);
  await tx.done;

  setActiveDatasetGeneration(generation);
  return updated;
}

/**
 * Turn a managed write fenced by the RPC into a durable conflict marker. The
 * marker is re-read inside the snapshot transaction so a concurrent import or
 * reconciliation is not overwritten with this cycle's stale view. Queue
 * entries are left untouched for the explicit resolution flow.
 */
async function recordManagedConflict(
  marker: DatasetReplacementMarker,
  remoteGeneration: number
): Promise<void> {
  const db = await getDB();
  const tx = db.transaction([...MANAGED_STORES, STORES.DATASET_MARKERS], 'readwrite');
  const markers = tx.objectStore(STORES.DATASET_MARKERS);
  const current = await markers.get(marker.userId);
  if (!current || current.status !== 'applied' || current.generation !== marker.generation) {
    await tx.done;
    return;
  }

  const [accounts, categories, transactions, cashDenominations, payouts, budgetTargets] =
    await Promise.all([
      tx.objectStore(STORES.ACCOUNTS).getAll(),
      tx.objectStore(STORES.CATEGORIES).getAll(),
      tx.objectStore(STORES.TRANSACTIONS).getAll(),
      tx.objectStore(STORES.CASH_DENOMINATIONS).getAll(),
      tx.objectStore(STORES.PAYOUTS).getAll(),
      tx.objectStore(STORES.BUDGET_TARGETS).getAll(),
    ]);
  const conflicted: DatasetReplacementMarker = {
    ...current,
    status: 'conflict',
    remoteGeneration,
    snapshot: { accounts, categories, transactions, cashDenominations, payouts, budgetTargets },
    snapshotId: crypto.randomUUID(),
    lastError: remoteGeneration === current.generation
      ? 'Cloud records conflict with local edits. Local managed edits are waiting for explicit resolution.'
      : 'Another device replaced your cloud data with a newer import. Local managed edits are waiting.',
    updatedAt: Date.now(),
  };
  await markers.put(conflicted);
  await tx.done;
}

/**
 * Read the user's marker and create the initial applied marker in the same
 * readwrite transaction. A concurrent import can commit its pending marker
 * while the remote generation is fetched; the transaction sees that marker and
 * returns it untouched instead of overwriting it with the default.
 *
 * The initial marker starts at generation 0, never at the observed remote
 * generation: an absent marker means this client has never reconciled with a
 * replacement, so any remote generation above 0 must go through the
 * authoritative snapshot reconcile. Seeding it at the remote generation would
 * make the strict `remoteGeneration > marker.generation` check skip that
 * reconcile and a later pull would keep stale local-only managed rows.
 */
async function readOrCreateInitialMarker(
  userId: string
): Promise<DatasetReplacementMarker> {
  const db = await getDB();
  const tx = db.transaction(STORES.DATASET_MARKERS, 'readwrite');
  const markers = tx.objectStore(STORES.DATASET_MARKERS);

  const existing = (await markers.get(userId)) ?? null;
  if (existing) {
    await tx.done;
    return existing;
  }

  const created: DatasetReplacementMarker = {
    userId,
    generation: 0,
    snapshotId: '',
    status: 'applied',
    snapshot: null,
    remoteGeneration: null,
    attempts: 0,
    lastError: null,
    updatedAt: Date.now(),
  };
  await markers.put(created);
  await tx.done;
  return created;
}

async function ensureLocalGeneration(
  userId: string
): Promise<DatasetReplacementMarker | null> {
  await adoptLocalReplacementMarker(userId);

  const remoteGeneration = await fetchRemoteGeneration(userId);
  if (remoteGeneration === null) return null;

  const marker = await readOrCreateInitialMarker(userId);
  setActiveDatasetGeneration(marker.generation);

  if (marker.status !== 'applied') return marker;

  if (remoteGeneration > marker.generation) {
    return reconcileManagedSnapshot(userId, marker, remoteGeneration);
  }

  return marker;
}

function buildReplacementParams(
  marker: DatasetReplacementMarker
): Record<string, unknown> | null {
  const snapshot = marker.snapshot;
  if (!snapshot) return null;

  return {
    p_snapshot_id: marker.snapshotId,
    p_generation: marker.generation,
    p_accounts: snapshot.accounts.map((record) =>
      toRemoteManagedRecord(record, marker.userId, marker.generation)
    ),
    p_categories: snapshot.categories.map((record) =>
      toRemoteManagedRecord(record, marker.userId, marker.generation)
    ),
    p_transactions: snapshot.transactions.map((record) =>
      toRemoteManagedRecord(record, marker.userId, marker.generation)
    ),
    p_cash_denominations: snapshot.cashDenominations.map((record) =>
      toRemoteManagedRecord(record, marker.userId, marker.generation)
    ),
    p_payouts: snapshot.payouts.map((record) =>
      toRemoteManagedRecord(record, marker.userId, marker.generation)
    ),
    p_budget_targets: snapshot.budgetTargets.map((record) =>
      toRemoteManagedRecord(record, marker.userId, marker.generation)
    ),
  };
}

/**
 * Apply the durable replacement snapshot through the transactional RPC.
 * A failed attempt keeps the marker and snapshot so it stays actionable and
 * retries with the same snapshot ID, which the RPC treats as idempotent.
 */
export async function applyDatasetReplacement(
  userId: string
): Promise<DatasetReplacementMarker | null> {
  if (!supabase) return null;

  const marker = await getDatasetReplacementMarker(userId);
  if (!marker || marker.status === 'applied') return marker;

  if (!marker.snapshot) {
    const failed: DatasetReplacementMarker = {
      ...marker,
      status: 'failed',
      attempts: marker.attempts + 1,
      lastError: 'The replacement snapshot is missing. Import the CSV again.',
      updatedAt: Date.now(),
    };
    const commit = await commitReplacementMarker(marker, failed);
    return commit.marker;
  }

  const params = buildReplacementParams(marker);
  if (!params) return marker;

  const { data, error } = await supabase.rpc('replace_user_dataset', params);

  if (error) {
    const failed: DatasetReplacementMarker = {
      ...marker,
      status: 'failed',
      attempts: marker.attempts + 1,
      lastError: error.message.trim().split('\n')[0].slice(0, 200),
      updatedAt: Date.now(),
    };
    const commit = await commitReplacementMarker(marker, failed);
    return commit.marker;
  }

  const response = readReplaceDatasetResponse(data);
  if (response?.status === 'conflict') {
    const conflicted: DatasetReplacementMarker = {
      ...marker,
      status: 'conflict',
      remoteGeneration: response.generation,
      attempts: marker.attempts + 1,
      lastError: 'Another device replaced your cloud data with a newer import.',
      updatedAt: Date.now(),
    };
    const commit = await commitReplacementMarker(marker, conflicted);
    return commit.marker;
  }

  if (response?.status === 'applied') {
    const applied: DatasetReplacementMarker = {
      ...marker,
      status: 'applied',
      generation: response.generation,
      snapshot: null,
      remoteGeneration: null,
      lastError: null,
      updatedAt: Date.now(),
    };
    const commit = await commitReplacementMarker(marker, applied);
    if (commit.committed) setActiveDatasetGeneration(applied.generation);
    return commit.marker;
  }

  const failed: DatasetReplacementMarker = {
    ...marker,
    status: 'failed',
    attempts: marker.attempts + 1,
    lastError: 'Cloud replacement returned an unexpected response.',
    updatedAt: Date.now(),
  };
  const commit = await commitReplacementMarker(marker, failed);
  return commit.marker;
}

/**
 * Rebuild and apply a conflicted replacement. Preparation re-reads the marker
 * inside its own transaction and derives the next generation from that fresh
 * view; when the marker is no longer a conflict (for example a concurrent
 * import landed), nothing is rebuilt or applied.
 */
export async function resolveReplacementConflict(
  userId: string
): Promise<DatasetReplacementMarker | null> {
  const prepared = await prepareConflictReplacement(userId);
  if (!prepared) return getDatasetReplacementMarker(userId);

  return applyDatasetReplacement(userId);
}

// ============================================================
// Orchestration
// ============================================================

// Module-level guard — prevents concurrent sync cycles from compounding
// retry storms (e.g. mount + online event + manual "Sync now" at the same time).
let syncInFlight = false;

/**
 * Run a full sync cycle: push local changes, then pull fresh data.
 * Called on app mount (background) and when transitioning online→offline.
 */
export async function backgroundSync(): Promise<void> {
  if (!supabase || syncInFlight) return; // not configured or already running
  syncInFlight = true;

  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    // 0. Migrate any legacy slug IDs to proper UUIDs before syncing
    await ensureUuids();

    // 1. Resolve the dataset generation. Management of the six CSV stores is
    //    gated on the durable replacement marker being applied.
    const marker = await ensureLocalGeneration(user.id);
    if (!marker) return;

    let active = marker;
    if (active.status === 'conflict') {
      // Only the explicit conflict-resolution flow may adopt a new generation.
      window.dispatchEvent(new CustomEvent('sync-complete', { detail: { userId: user.id } }));
      return;
    }
    if (active.status !== 'applied') {
      active = (await applyDatasetReplacement(user.id)) ?? active;
      if (active.status !== 'applied') {
        window.dispatchEvent(new CustomEvent('sync-complete', { detail: { userId: user.id } }));
        return;
      }
    }

    // 2. Push local changes with the applied generation. A managed write
    //    fenced by a newer remote generation stops the cycle: the queue entry
    //    stays put and local edits become a durable conflict marker, with no
    //    pull from the superseding remote snapshot.
    try {
      await processSyncQueue(active.generation);
    } catch (err) {
      if (!(err instanceof ManagedWriteConflictError)) throw err;
      await recordManagedConflict(active, err.generation ?? active.generation + 1);
      window.dispatchEvent(new CustomEvent('sync-complete', { detail: { userId: user.id } }));
      return;
    }

    // 3. Pull fresh data for all stores
    const allStores = [
      STORES.TRANSACTIONS,
      STORES.ACCOUNTS,
      STORES.CATEGORIES,
      STORES.CASH_DENOMINATIONS,
      STORES.PAYOUTS,
      STORES.PAYOUT_PLANS,
      STORES.INSTALLMENT_BILLS,
      STORES.BUDGET_TARGETS,
      STORES.BALANCE_SNAPSHOTS,
      STORES.STOCKS,
      STORES.STOCK_TRANSACTIONS,
      STORES.DIVIDENDS,
      STORES.TRANSACTION_TEMPLATES,
      STORES.OCCURRENCE_RESOLUTIONS,
    ];

    // Sequential to avoid concurrent IDB transactions
    let allPulled = true;
    for (const store of allStores) {
      await requireAppliedGeneration(user.id, active.generation);
      const pulled = await pullStore(store, user.id, active.generation);
      if (!pulled) allPulled = false;
    }

    // `last_sync_time` is advanced only by this single writer and only when
    // every pull succeeded, the queue is completely empty, and the dataset
    // marker for this user is applied at the cycle's generation.
    if (allPulled && (await getSyncQueueCount()) === 0) {
      const markerNow = await getDatasetReplacementMarker(user.id);
      if (
        markerNow &&
        markerNow.status === 'applied' &&
        markerNow.generation === active.generation
      ) {
        try {
          localStorage.setItem('last_sync_time', Date.now().toString());
        } catch { /* localStorage unavailable */ }
      }
    }

    // Notify pages that fresh remote data is available in IDB
    window.dispatchEvent(new CustomEvent('sync-complete', { detail: { userId: user.id } }));
  } catch (err) {
    console.error('[Sync] background sync failed:', err);
    // ponytail: silent failure. User's UI is intact from IDB cache.
    // Add a toast if offline-notification is desired.
  } finally {
    syncInFlight = false;
  }
}

// ============================================================
// Helpers
// ============================================================

/**
 * Map internal store name (camelCase) to Supabase table name (snake_case).
 * Matches the table names defined in 001_schema.sql.
 */
function storeNameToTable(storeName: string): string {
  const map: Record<string, string> = {
    transactions: 'transactions',
    accounts: 'accounts',
    categories: 'categories',
    cashDenominations: 'cash_denominations',
    payouts: 'payouts',
    payoutPlans: 'payout_plans',
    installmentBills: 'installment_bills',
    budgetTargets: 'budget_targets',
    stocks: 'stocks',
    stockTransactions: 'stock_transactions',
    dividends: 'dividends',
    balanceSnapshots: 'balance_snapshots',
    transactionTemplates: 'transaction_templates',
    occurrenceResolutions: 'occurrence_resolutions',
  };
  return map[storeName] ?? storeName;
}

function remoteToLocalRecord(storeName: string, record: Record<string, unknown>): Record<string, unknown> {
  if (storeName === STORES.DIVIDENDS) return normalizeDividendRecord(record);
  const camel = snakeToCamel(record);
  if (storeName === STORES.ACCOUNTS) {
    return {
      ...camel,
      ...normalizeAccountMetadata(camel as unknown as Account),
    };
  }
  if (storeName === STORES.TRANSACTIONS) {
    return normalizeTransactionSemantics(
      camel as unknown as Partial<Transaction>
    ) as unknown as Record<string, unknown>;
  }
  if (storeName === STORES.BUDGET_TARGETS) {
    return {
      ...camel,
      categoryId:
        typeof camel.categoryId === 'string' && camel.categoryId.length > 0
          ? camel.categoryId
          : null,
    };
  }
  if (storeName === STORES.TRANSACTION_TEMPLATES) {
    return normalizeTransactionTemplate(
      camel as unknown as Partial<TransactionTemplate> &
        Pick<TransactionTemplate, 'id'>,
    ) as unknown as Record<string, unknown>;
  }
  if (storeName === STORES.OCCURRENCE_RESOLUTIONS) {
    return normalizeOccurrenceResolution(
      camel as unknown as Partial<OccurrenceResolution> &
        Pick<OccurrenceResolution, 'id'>,
    ) as unknown as Record<string, unknown>;
  }
  if (storeName === STORES.CASH_DENOMINATIONS) {
    return {
      ...camel,
      accountId:
        typeof camel.accountId === 'string' && camel.accountId.length > 0
          ? camel.accountId
          : null,
    };
  }
  return camel;
}


/**
 * Convert a local payload (camelCase, ms timestamps) to
 * Supabase format (snake_case, ISO timestamps, no deleted_at).
 */
export function preparePayloadForRemote(
  payload: Record<string, unknown> | null
): Record<string, unknown> {
  if (!payload) return {};

  const isDividend = payload.stockId != null && (
    'exDate' in payload ||
    'payDate' in payload ||
    'qty' in payload ||
    'rate' in payload ||
    'dividendYield' in payload
  );
  const compatiblePayload = isDividend
    ? { ...payload, ...normalizeDividendRecord(payload) }
    : payload;
  const converted = camelToSnake(compatiblePayload);

  if (isDividend && (converted.date == null || converted.date === '')) {
    converted.date = converted.ex_date;
  }

  const isCashDenomination =
    'denomination' in converted && 'count' in converted && 'date' in converted;
  // Never send null/undefined account_id for a cash denomination: the managed
  // write RPC preserves the existing remote scope only when the key is absent.
  if (isCashDenomination && (converted.account_id === null || converted.account_id === undefined)) {
    delete converted.account_id;
  }

  // Convert ms timestamps to ISO strings for Postgres
  for (const key of ['created_at', 'updated_at', 'resolved_at']) {
    if (typeof converted[key] === 'number') {
      converted[key] = new Date(converted[key] as number).toISOString();
    }
  }

  // Strip deleted_at outbound — soft-delete is set via separate update
  delete converted.deleted_at;
  // Server-owned metadata must never be echoed back as business data.
  delete converted.revision;

  // Non-managed revision-protocol rows are inserted through
  // jsonb_populate_record, so omitted NOT NULL columns become NULL instead of
  // taking table defaults. Fill the defaults every create/update carries.
  const nowIso = new Date().toISOString();
  const hasStockShape = 'ticker' in converted;
  const hasStockTransactionShape =
    'stock_id' in converted &&
    ('shares' in converted || 'price_per_share' in converted || 'total_amount' in converted);
  const hasBalanceSnapshotShape =
    'account_id' in converted &&
    !isCashDenomination &&
    !('stock_id' in converted) &&
    !('billing_day' in converted) &&
    !('product' in converted);
  const hasTemplateShape =
    'entry_kind' in converted && 'name' in converted && !('stock_id' in converted);
  const hasOccurrenceResolutionShape =
    'occurrence_key' in converted && 'source_kind' in converted;

  if (hasStockShape) {
    if (converted.sort_order === undefined || converted.sort_order === null) {
      converted.sort_order = 0;
    }
    if (converted.created_at == null) converted.created_at = nowIso;
    if (converted.updated_at == null) converted.updated_at = nowIso;
  }
  if (hasStockTransactionShape) {
    if (converted.fees === undefined || converted.fees === null) converted.fees = 0;
    if (converted.created_at == null) converted.created_at = nowIso;
    if (converted.updated_at == null) converted.updated_at = nowIso;
  }
  if (hasBalanceSnapshotShape) {
    if (converted.value === undefined || converted.value === null) converted.value = 0;
    if (converted.use_sub_split === undefined || converted.use_sub_split === null) {
      converted.use_sub_split = false;
    }
    if (converted.sub_splits === undefined || converted.sub_splits === null) {
      converted.sub_splits = [];
    }
    if (converted.created_at == null) converted.created_at = nowIso;
    if (converted.updated_at == null) converted.updated_at = nowIso;
  }
  if (isDividend) {
    if (converted.qty === undefined || converted.qty === null) converted.qty = 0;
    if (converted.rate === undefined || converted.rate === null) converted.rate = 0;
    if (converted.fee === undefined || converted.fee === null) converted.fee = 0;
    if (converted.created_at == null) converted.created_at = nowIso;
    if (converted.updated_at == null) converted.updated_at = nowIso;
  }
  if (hasTemplateShape) {
    if (converted.entry_kind === undefined || converted.entry_kind === null) {
      converted.entry_kind = 'standard';
    }
    if (converted.description === undefined || converted.description === null) {
      converted.description = '';
    }
    if (converted.fee_amount === undefined || converted.fee_amount === null) {
      converted.fee_amount = 0;
    }
    if (converted.sort_order === undefined || converted.sort_order === null) {
      converted.sort_order = 0;
    }
    if (converted.created_at == null) converted.created_at = nowIso;
    if (converted.updated_at == null) converted.updated_at = nowIso;
  }
  if (hasOccurrenceResolutionShape) {
    if (converted.resolved_at == null) converted.resolved_at = nowIso;
    if (converted.created_at == null) converted.created_at = nowIso;
    if (converted.updated_at == null) converted.updated_at = nowIso;
  }

  return converted;
}

/** Number of sync entries paused after repeated failures (never dropped). */
export function getFailedSyncCount(): number {
  try {
    return parseInt(localStorage.getItem('sync_failed_count') ?? '0', 10);
  } catch {
    return 0;
  }
}

function notifySyncChanged(userId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('sync-status-changed'));
  window.dispatchEvent(new CustomEvent('sync-complete', { detail: { userId } }));
}

function asRecordPayload(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

async function tableForStore(storeName: string): Promise<string> {
  return storeNameToTable(storeName);
}

/**
 * Re-arm a single paused or upgrade-blocked entry for the next cycle.
 * Payloads are untouched; upgrade retries also clear the capability probe.
 */
export async function retrySyncEntry(entryId: string, userId: string): Promise<boolean> {
  const db = await getDB();
  const tx = db.transaction(STORES.SYNC_QUEUE, 'readwrite');
  const queue = tx.objectStore(STORES.SYNC_QUEUE);
  const entry = await queue.get(entryId);
  if (!entry || entry.ownerId !== userId) {
    await tx.done;
    return false;
  }
  const isPaused = entry.state === 'paused';
  const isUpgrade = entry.state === 'blocked' && entry.blockReason === 'upgrade';
  if (!isPaused && !isUpgrade) {
    await tx.done;
    return false;
  }
  await queue.put({
    ...entry,
    state: 'pending',
    blockReason: undefined,
    retryCount: 0,
    lastError: null,
  });
  await tx.done;
  if (isUpgrade) {
    resetRevisionProtocolState();
  } else {
    clearFailedSyncCount();
  }
  notifySyncChanged(userId);
  return true;
}

/** Re-arm every upgrade-blocked entry owned by the verified account. */
export async function retryUpgradeBlockedEntries(userId: string): Promise<number> {
  const db = await getDB();
  const entries = await db.getAll(STORES.SYNC_QUEUE);
  let retried = 0;
  for (const entry of entries) {
    if (
      entry.ownerId !== userId ||
      entry.state !== 'blocked' ||
      entry.blockReason !== 'upgrade'
    ) {
      continue;
    }
    if (await retrySyncEntry(entry.id, userId)) retried += 1;
  }
  if (retried > 0) {
    resetRevisionProtocolState();
    clearFailedSyncCount();
  }
  return retried;
}

/**
 * Re-arm paused entries for the next cycle. Payloads are untouched, so this
 * cannot lose work; it only clears the failure counter.
 */
export async function retryPausedEntries(userId: string): Promise<number> {
  const db = await getDB();
  const entries = await db.getAll(STORES.SYNC_QUEUE);
  let resumed = 0;
  for (const entry of entries) {
    if (entry.state !== 'paused' || entry.ownerId !== userId) continue;
    if (await retrySyncEntry(entry.id, userId)) resumed += 1;
  }
  if (resumed > 0) clearFailedSyncCount();
  return resumed;
}

/**
 * "Keep this device's edit": resolve one revision-blocked entry on top of the
 * row the server holds now. Creating over a tombstone or editing a deleted
 * row becomes manual. A delete whose row is already tombstoned is satisfied.
 */
export async function keepLocalRevisionEntry(
  entryId: string,
  userId: string,
): Promise<'requeued' | 'satisfied' | 'manual' | 'unavailable'> {
  const db = await getDB();
  const entry = await db.get(STORES.SYNC_QUEUE, entryId);
  if (
    !entry ||
    entry.ownerId !== userId ||
    entry.state !== 'blocked' ||
    entry.blockReason !== 'revision'
  ) {
    return 'unavailable';
  }
  if (!navigator.onLine || !supabase) return 'unavailable';

  let remote: Record<string, unknown> | undefined;
  try {
    remote = await fetchRemoteRow(
      storeNameToTable(entry.storeName),
      entry.recordId,
      userId,
    );
  } catch {
    return 'unavailable';
  }
  if (!remote) return 'unavailable';

  if (remote.deleted_at) {
    if (entry.operation === 'delete') {
      const tx = db.transaction(
        [STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
        'readwrite',
      );
      await tx.objectStore(STORES.SYNC_QUEUE).delete(entry.id);
      await tx.objectStore(STORES.SYNC_DELETIONS).delete(`local-delete:${entry.id}`);
      await tx.done;
      notifySyncChanged(userId);
      return 'satisfied';
    }
    await db.put(STORES.SYNC_QUEUE, {
      ...entry,
      expectedRevision: undefined,
      requiresRevisionRpc: false,
      state: 'blocked',
      blockReason: 'manual',
      lastError:
        entry.operation === 'create'
          ? 'Cloud row is deleted; reconcile or discard this local create manually.'
          : 'Cloud row is deleted; reconcile or discard this update manually.',
    });
    notifySyncChanged(userId);
    return 'manual';
  }

  await putSyncBaseline(
    entry.storeName,
    entry.recordId,
    userId,
    rowRevision(remote),
    rowRevisionNumber(remote),
  );

  if (entry.operation === 'create') {
    await db.put(STORES.SYNC_QUEUE, {
      ...entry,
      operation: 'update',
      expectedRevision: undefined,
      requiresRevisionRpc: true,
      state: 'pending',
      blockReason: undefined,
      retryCount: 0,
      lastError: null,
    });
  } else {
    await db.put(STORES.SYNC_QUEUE, {
      ...entry,
      expectedRevision: undefined,
      requiresRevisionRpc: true,
      state: 'pending',
      blockReason: undefined,
      retryCount: 0,
      lastError: null,
    });
  }
  notifySyncChanged(userId);
  return 'requeued';
}

/**
 * Re-apply revision-blocked work on top of the row the server holds now. This
 * is the explicit choice to keep the local payload: the current remote revision
 * becomes the baseline, so the next push can prove that base. Work whose remote
 * row is gone stays blocked — creating it again is a separate decision.
 */
export async function resolveRevisionBlockedUploads(userId: string): Promise<number> {
  const db = await getDB();
  const entries = await db.getAll(STORES.SYNC_QUEUE);
  let resolved = 0;
  for (const entry of entries) {
    if (
      entry.ownerId !== userId ||
      entry.state !== 'blocked' ||
      entry.blockReason !== 'revision'
    ) {
      continue;
    }
    const outcome = await keepLocalRevisionEntry(entry.id, userId);
    if (outcome === 'requeued' || outcome === 'satisfied') resolved += 1;
  }
  return resolved;
}

/**
 * "Use cloud copy": drop the local queued change and apply the current server
 * row (or its tombstone) locally in one transaction.
 */
export async function useCloudCopyForEntry(
  entryId: string,
  userId: string,
): Promise<'applied' | 'deleted' | 'restored-local' | 'unavailable'> {
  const db = await getDB();
  const entry = await db.get(STORES.SYNC_QUEUE, entryId);
  if (!entry || entry.ownerId !== userId) return 'unavailable';
  if (!navigator.onLine || !supabase) return 'unavailable';

  let remote: Record<string, unknown> | undefined;
  try {
    remote = await fetchRemoteRow(
      storeNameToTable(entry.storeName),
      entry.recordId,
      userId,
    );
  } catch {
    return 'unavailable';
  }

  if (!remote) {
    if (entry.operation === 'delete') {
      const tx = db.transaction(
        [STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
        'readwrite',
      );
      await tx.objectStore(STORES.SYNC_QUEUE).delete(entry.id);
      await tx.objectStore(STORES.SYNC_DELETIONS).delete(`local-delete:${entry.id}`);
      await tx.done;
      notifySyncChanged(userId);
      return 'deleted';
    }
    return 'unavailable';
  }

  if (remote.deleted_at) {
    const tx = db.transaction(
      [entry.storeName, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
      'readwrite',
    );
    const store = tx.objectStore(entry.storeName as never);
    const existingLocal = asRecordPayload(
      await store.get(entry.recordId as never),
    );
    if (existingLocal) {
      await tx.objectStore(STORES.SYNC_DELETIONS).put({
        id: `remote-delete:${entry.storeName}:${entry.recordId}:${Date.now()}`,
        storeName: entry.storeName,
        recordId: entry.recordId,
        payload: existingLocal,
        deletedAt: Date.now(),
        reason: 'remote-tombstone',
        remoteDeletedAt:
          typeof remote.deleted_at === 'string'
            ? remote.deleted_at
            : (remote.deleted_at as unknown as string) ?? null,
        ownerId: userId,
      });
    }
    await store.delete(entry.recordId as never);
    await tx.objectStore(STORES.SYNC_QUEUE).delete(entry.id);
    await tx.objectStore(STORES.SYNC_DELETIONS).delete(`local-delete:${entry.id}`);
    await tx.done;
    notifySyncChanged(userId);
    return 'deleted';
  }

  const localRecord = remoteToLocalRecord(entry.storeName, remote);
  const tx = db.transaction(
    [entry.storeName, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS, STORES.SYNC_META],
    'readwrite',
  );
  await tx.objectStore(entry.storeName as never).put(localRecord as never);
  await tx.objectStore(STORES.SYNC_META).put({
    id: `${entry.storeName}:${entry.recordId}`,
    storeName: entry.storeName,
    recordId: entry.recordId,
    ownerId: userId,
    baselineRevision: rowRevision(remote),
    revision: rowRevisionNumber(remote),
    updatedAt: Date.now(),
  } satisfies SyncMetaEntry);
  await tx.objectStore(STORES.SYNC_QUEUE).delete(entry.id);
  await tx.objectStore(STORES.SYNC_DELETIONS).delete(`local-delete:${entry.id}`);
  await tx.done;
  notifySyncChanged(userId);
  return entry.operation === 'delete' ? 'restored-local' : 'applied';
}

/**
 * Explicitly discard one manual-reconciliation block. Never writes to the
 * server; removes only the local queued payload for the verified account.
 */
export async function discardManualEntry(entryId: string, userId: string): Promise<boolean> {
  const db = await getDB();
  const tx = db.transaction(
    [STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite',
  );
  const queue = tx.objectStore(STORES.SYNC_QUEUE);
  const entry = await queue.get(entryId);
  if (
    !entry ||
    entry.ownerId !== userId ||
    entry.state !== 'blocked' ||
    entry.blockReason !== 'manual'
  ) {
    await tx.done;
    return false;
  }
  await queue.delete(entryId);
  await tx.objectStore(STORES.SYNC_DELETIONS).delete(`local-delete:${entryId}`);
  await tx.done;
  notifySyncChanged(userId);
  return true;
}

/**
 * Explicitly discard manual-reconciliation blocks after the operator has
 * reviewed them. Never writes to the server.
 */
export async function discardManualBlockedUploads(userId: string): Promise<number> {
  const db = await getDB();
  const entries = await db.getAll(STORES.SYNC_QUEUE);
  let discarded = 0;
  for (const entry of entries) {
    if (
      entry.ownerId === userId &&
      entry.state === 'blocked' &&
      entry.blockReason === 'manual'
    ) {
      if (await discardManualEntry(entry.id, userId)) discarded += 1;
    }
  }
  return discarded;
}

/**
 * Restore a locally deleted record (safe, non-destructive):
 *   - online with an active cloud row -> restore the cloud copy;
 *   - offline / cloud unavailable -> restore the local pre-delete snapshot;
 *   - cloud row already tombstoned -> restore as a NEW UUID copy (never
 *     resurrect a remote tombstone under its deleted id).
 */
export async function restoreBlockedDelete(
  entryId: string,
  userId: string,
): Promise<'restored-cloud' | 'restored-local' | 'restored-new-copy' | 'unavailable'> {
  const db = await getDB();
  const entry = await db.get(STORES.SYNC_QUEUE, entryId);
  if (
    !entry ||
    entry.ownerId !== userId ||
    entry.operation !== 'delete' ||
    entry.state !== 'blocked'
  ) {
    return 'unavailable';
  }
  const snapshot = await getLocalDeleteSnapshotByQueueId(entryId);
  const snapshotRecord = asRecordPayload(snapshot?.payload);
  const storeName = entry.storeName;

  // Parent/duplicate invariants shared by both restore paths.
  const restoreGuardsPass = async (
    record: Record<string, unknown> | null,
    recordId: string,
  ): Promise<boolean> => {
    if (!record) return false;
    if (
      storeName === STORES.STOCK_TRANSACTIONS ||
      storeName === STORES.DIVIDENDS
    ) {
      const stockId =
        typeof record.stockId === 'string' ? record.stockId : '';
      if (!stockId) return false;
      const parentStock = await db.get(STORES.STOCKS, stockId);
      if (!parentStock) return false;
    }
    if (storeName === STORES.BALANCE_SNAPSHOTS) {
      const accountId =
        typeof record.accountId === 'string' && record.accountId
          ? record.accountId
          : recordId;
      const parentAccount = await db.get(STORES.ACCOUNTS, accountId);
      if (!parentAccount) return false;
      const existing = await db.getAll(STORES.BALANCE_SNAPSHOTS);
      if (
        existing.some(
          (item) => item.id === accountId || item.accountId === accountId,
        )
      ) {
        return false;
      }
    }
    return true;
  };

  let remote: Record<string, unknown> | undefined;
  let remoteUnavailable = true;
  if (navigator.onLine && supabase) {
    try {
      remote = await fetchRemoteRow(
        storeNameToTable(storeName),
        entry.recordId,
        userId,
      );
      remoteUnavailable = false;
    } catch {
      remoteUnavailable = true;
    }
  }

  if (!remoteUnavailable) {
    if (remote && !remote.deleted_at) {
      const localRecord = remoteToLocalRecord(storeName, remote);
      if (!(await restoreGuardsPass(localRecord, entry.recordId))) {
        return 'unavailable';
      }
      const tx = db.transaction(
        [storeName, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS, STORES.SYNC_META],
        'readwrite',
      );
      await tx.objectStore(storeName as never).put(localRecord as never);
      await tx.objectStore(STORES.SYNC_META).put({
        id: `${storeName}:${entry.recordId}`,
        storeName,
        recordId: entry.recordId,
        ownerId: userId,
        baselineRevision: rowRevision(remote),
        revision: rowRevisionNumber(remote),
        updatedAt: Date.now(),
      } satisfies SyncMetaEntry);
      await tx.objectStore(STORES.SYNC_QUEUE).delete(entry.id);
      await tx.objectStore(STORES.SYNC_DELETIONS).delete(`local-delete:${entry.id}`);
      await tx.done;
      notifySyncChanged(userId);
      return 'restored-cloud';
    }

    if (remote?.deleted_at) {
      // Never resurrect a tombstone under its deleted UUID: create a new copy.
      if (!snapshotRecord) return 'unavailable';
      const accountId =
        storeName === STORES.BALANCE_SNAPSHOTS
          ? typeof snapshotRecord.accountId === 'string' && snapshotRecord.accountId
            ? snapshotRecord.accountId
            : entry.recordId
          : undefined;
      const guardCandidate =
        accountId !== undefined
          ? { ...snapshotRecord, accountId }
          : snapshotRecord;
      if (!(await restoreGuardsPass(guardCandidate, entry.recordId))) {
        return 'unavailable';
      }
      const newId = generateId();
      const now = Date.now();
      const restored = {
        ...guardCandidate,
        id: newId,
        updatedAt: now,
        createdAt: typeof snapshotRecord.createdAt === 'number'
          ? snapshotRecord.createdAt
          : now,
      };
      const queueBefore = await db.getAll(STORES.SYNC_QUEUE);
      const nextTimestamp =
        queueBefore.reduce(
          (max, item) => Math.max(max, Number(item.timestamp) || 0),
          Date.now(),
        ) + 1;
      const tx = db.transaction(
        [storeName, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
        'readwrite',
      );
      await tx.objectStore(storeName as never).put(restored as never);
      const syncStore = tx.objectStore(STORES.SYNC_QUEUE);
      syncStore.add({
        id: generateId(),
        storeName,
        recordId: newId,
        operation: 'create',
        payload: restored,
        timestamp: nextTimestamp,
        retryCount: 0,
        datasetGeneration: getActiveDatasetGeneration(),
        ownerId: userId,
        state: 'pending',
      } satisfies SyncQueueEntry);
      await syncStore.delete(entry.id);
      await tx.objectStore(STORES.SYNC_DELETIONS).delete(`local-delete:${entry.id}`);
      await tx.done;
      notifySyncChanged(userId);
      return 'restored-new-copy';
    }
  }

  // Offline / fetch unavailable / cloud row missing: restore the local snapshot.
  if (!snapshotRecord) return 'unavailable';
  const accountId =
    storeName === STORES.BALANCE_SNAPSHOTS
      ? typeof snapshotRecord.accountId === 'string' && snapshotRecord.accountId
        ? snapshotRecord.accountId
        : entry.recordId
      : undefined;
  const guardCandidate =
    accountId !== undefined
      ? { ...snapshotRecord, accountId }
      : snapshotRecord;
  if (!(await restoreGuardsPass(guardCandidate, entry.recordId))) {
    return 'unavailable';
  }
  const now = Date.now();
  const restored = {
    ...guardCandidate,
    id: entry.recordId,
    updatedAt: typeof snapshotRecord.updatedAt === 'number'
      ? snapshotRecord.updatedAt
      : now,
  };
  const tx = db.transaction(
    [storeName, STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
    'readwrite',
  );
  await tx.objectStore(storeName as never).put(restored as never);
  await tx.objectStore(STORES.SYNC_QUEUE).delete(entry.id);
  await tx.objectStore(STORES.SYNC_DELETIONS).delete(`local-delete:${entry.id}`);
  await tx.done;
  notifySyncChanged(userId);
  return 'restored-local';
}

/**
 * "Delete from cloud" for a blocked local delete: confirm deletion on top of
 * whatever the cloud currently holds by pinning the queue entry to its latest
 * revision and re-queueing it.
 */
export async function confirmBlockedDelete(
  entryId: string,
  userId: string,
): Promise<'requeued' | 'satisfied' | 'unavailable'> {
  const db = await getDB();
  const entry = await db.get(STORES.SYNC_QUEUE, entryId);
  if (
    !entry ||
    entry.ownerId !== userId ||
    entry.operation !== 'delete' ||
    entry.state !== 'blocked'
  ) {
    return 'unavailable';
  }
  if (!navigator.onLine || !supabase) return 'unavailable';

  let remote: Record<string, unknown> | undefined;
  try {
    remote = await fetchRemoteRow(
      storeNameToTable(entry.storeName),
      entry.recordId,
      userId,
    );
  } catch {
    return 'unavailable';
  }
  if (!remote || remote.deleted_at) {
    const tx = db.transaction(
      [STORES.SYNC_QUEUE, STORES.SYNC_DELETIONS],
      'readwrite',
    );
    await tx.objectStore(STORES.SYNC_QUEUE).delete(entry.id);
    await tx.objectStore(STORES.SYNC_DELETIONS).delete(`local-delete:${entry.id}`);
    await tx.done;
    notifySyncChanged(userId);
    return 'satisfied';
  }

  await putSyncBaseline(
    entry.storeName,
    entry.recordId,
    userId,
    rowRevision(remote),
    rowRevisionNumber(remote),
  );
  await db.put(STORES.SYNC_QUEUE, {
    ...entry,
    expectedRevision: undefined,
    requiresRevisionRpc: true,
    state: 'pending',
    blockReason: undefined,
    retryCount: 0,
    lastError: null,
  });
  notifySyncChanged(userId);
  return 'requeued';
}

/** Fetch the current cloud row for a local-vs-cloud comparison card. */
export async function fetchCloudComparisonRow(
  storeName: string,
  recordId: string,
  userId: string,
): Promise<CloudComparisonResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { status: 'offline' };
  }
  if (!supabase) return { status: 'error' };
  let data: Record<string, unknown>[] | null;
  try {
    const response = await supabase
      .from(await tableForStore(storeName))
      .select('*')
      .eq('id', recordId)
      .eq('user_id', userId);
    if (response.error) return { status: 'error' };
    data = (response.data as Record<string, unknown>[] | null) ?? null;
  } catch {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { status: 'offline' };
    }
    return { status: 'error' };
  }
  const row = data?.[0];
  if (!row) return { status: 'missing' };
  if (row.deleted_at) {
    const raw = row.deleted_at;
    const deletedAt =
      typeof raw === 'string' ? new Date(raw).getTime() : null;
    return {
      status: 'deleted',
      deletedAt:
        typeof deletedAt === 'number' && Number.isFinite(deletedAt)
          ? deletedAt
          : null,
    };
  }
  const record = remoteToLocalRecord(storeName, row);
  const rawUpdated = record.updatedAt;
  const updatedAt =
    typeof rawUpdated === 'number'
      ? rawUpdated
      : typeof row.updated_at === 'string'
        ? new Date(row.updated_at).getTime()
        : null;
  return {
    status: 'found',
    record,
    updatedAt:
      typeof updatedAt === 'number' && Number.isFinite(updatedAt)
        ? updatedAt
        : null,
  };
}

/** Outstanding failures for one verified authenticated account. */
export async function getSyncFailureSummary(userId: string): Promise<SyncFailureSummary> {
  const db = await getDB();
  const entries = await db.getAll(STORES.SYNC_QUEUE);
  const summary: SyncFailureSummary = {
    paused: 0,
    blocked: 0,
    manual: 0,
    ownership: 0,
    upgrade: 0,
  };
  for (const entry of entries) {
    if (entry.state === 'blocked' && entry.blockReason === 'ownership') {
      summary.ownership += 1;
      continue;
    }
    if (entry.ownerId !== userId && entry.state !== 'blocked') {
      summary.ownership += 1;
      continue;
    }
    if (entry.ownerId !== userId) continue;
    if (entry.state === 'paused') {
      summary.paused += 1;
    } else if (entry.state === 'blocked') {
      if (entry.blockReason === 'manual') summary.manual += 1;
      else if (entry.blockReason === 'upgrade') summary.upgrade += 1;
      else if (entry.blockReason === 'ownership') summary.ownership += 1;
      else summary.blocked += 1;
    }
  }
  return summary;
}

export async function getSyncStatusOverview(userId: string): Promise<SyncStatusOverview> {
  const db = await getDB();
  const [summary, entries, recoverable, marker] = await Promise.all([
    getSyncFailureSummary(userId),
    db.getAll(STORES.SYNC_QUEUE),
    getRecoverableSyncDeletions(userId),
    getDatasetReplacementMarker(userId),
  ]);
  const pending = entries.filter(
    (entry) =>
      entry.ownerId === userId &&
      (entry.state === undefined || entry.state === 'pending'),
  ).length;
  let lastSyncTime: number | null = null;
  try {
    const raw = localStorage.getItem('last_sync_time');
    if (raw) {
      const parsed = parseInt(raw, 10);
      if (Number.isFinite(parsed)) lastSyncTime = parsed;
    }
  } catch { /* localStorage unavailable */ }
  return {
    ...summary,
    pending,
    recoverableDeletionsCount: recoverable.length,
    datasetMarkerStatus: marker?.status ?? null,
    datasetMarkerError: marker?.lastError ?? null,
    lastSyncTime,
  };
}

/** Owned paused/blocked entries for the itemized Needs your decision list. */
export async function getSyncIssueItems(userId: string): Promise<SyncIssueItem[]> {
  const db = await getDB();
  const entries = await db.getAllFromIndex(STORES.SYNC_QUEUE, 'byTimestamp');
  const items: SyncIssueItem[] = [];
  for (const entry of entries) {
    if (entry.ownerId !== userId) continue;
    let bucket: SyncIssueItem['bucket'] | null = null;
    if (entry.state === 'paused') bucket = 'paused';
    else if (entry.state === 'blocked') {
      if (entry.blockReason === 'manual') bucket = 'manual';
      else if (entry.blockReason === 'upgrade') bucket = 'upgrade';
      else if (entry.blockReason === 'ownership') continue;
      else bucket = 'revision';
    }
    if (!bucket) continue;
    const snapshot = await getLocalDeleteSnapshotByQueueId(entry.id);
    let localRecord: Record<string, unknown> | null = null;
    try {
      const row = await db.get(entry.storeName as never, entry.recordId as never);
      localRecord = asRecordPayload(row);
    } catch {
      localRecord = null;
    }
    items.push({
      entry,
      bucket,
      localSnapshot: asRecordPayload(snapshot?.payload),
      localRecord,
    });
  }
  return items;
}

/** Clear the failed sync counter (call after retry). */
export function clearFailedSyncCount(): void {
  try {
    localStorage.removeItem('sync_failed_count');
  } catch { /* ignore */ }
}
